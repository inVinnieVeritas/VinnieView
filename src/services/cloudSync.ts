import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  extractFirestoreErrorCode,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import type {
  ChartDisplaySettings,
  IndicatorSettings,
  MarketBriefSettings,
  PortfolioHolding,
  PriceAlert,
  PushSubscriptionRecord,
  SerializedDrawing,
  TimeframeInterval,
  WatchlistCollapsedSections,
  WatchlistFlagValue,
  WorkspaceState,
} from '../types/trading';
import {
  MAX_ALERTS,
  resolveAlertSource,
  sanitizePriceAlert,
} from '../utils/alerts';
import { sanitizeMarketBriefSettings } from '../utils/marketBrief';
import { sanitizeHoldingsList } from '../utils/portfolio';
import {
  appendWatchlistSymbol,
  createDefaultWorkspace,
  MAX_DRAWINGS_PER_SYMBOL,
  MAX_WATCHLIST_ITEMS,
  migrateLegacyInterval,
  migrateLegacySymbol,
  normalizeWatchlistSymbol,
  sanitizeCollapsedWatchlistSections,
  sanitizeDisplay,
  sanitizeDrawing,
  sanitizeIndicators,
  sanitizeWatchlist,
  sanitizeWatchlistFlags,
  sanitizeWorkspace,
  stripUndefinedDeep,
  symbolToDocKey,
} from '../utils/storage';

function isAuthenticatedOwner(uid: string): boolean {
  return Boolean(db && uid && auth?.currentUser && auth.currentUser.uid === uid);
}

export interface CloudWorkspaceLoadResult {
  exists: boolean;
  workspace: WorkspaceState;
}

export interface RemoteWorkspaceMeta {
  activeSymbol: string;
  activeInterval: TimeframeInterval;
  watchlist: string[];
  watchlistFlags?: Record<string, WatchlistFlagValue>;
  collapsedWatchlistSections?: WatchlistCollapsedSections;
  indicators: IndicatorSettings;
  display: ChartDisplaySettings;
  marketBrief?: MarketBriefSettings;
  pushSubscription?: PushSubscriptionRecord | null;
  updatedAt: number;
  fromCache?: boolean;
}

export interface SaveCloudWatchlistOptions {
  allowEmptyWatchlist?: boolean;
}

function buildWorkspaceCreatePayload(uid: string, workspace: WorkspaceState) {
  const clean = sanitizeWorkspace(workspace);
  return stripUndefinedDeep({
    ownerId: uid,
    activeSymbol: clean.activeSymbol,
    activeInterval: clean.activeInterval,
    watchlist: clean.watchlist,
    watchlistFlags: clean.watchlistFlags ?? {},
    collapsedWatchlistSections: {
      crypto: Boolean(clean.collapsedWatchlistSections?.crypto),
      stocks: Boolean(clean.collapsedWatchlistSections?.stocks),
      ratios: Boolean(clean.collapsedWatchlistSections?.ratios),
    },
    indicators: clean.indicators,
    display: clean.display,
    ...(clean.marketBrief ? { marketBrief: clean.marketBrief } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

function buildWorkspaceUpdatePayload(
  workspace: WorkspaceState,
  options?: SaveCloudWatchlistOptions
) {
  const clean = sanitizeWorkspace(workspace);
  const includeWatchlist = clean.watchlist.length > 0 || Boolean(options?.allowEmptyWatchlist);
  return stripUndefinedDeep({
    activeSymbol: clean.activeSymbol,
    activeInterval: clean.activeInterval,
    ...(includeWatchlist ? { watchlist: clean.watchlist } : {}),
    watchlistFlags: clean.watchlistFlags ?? {},
    collapsedWatchlistSections: {
      crypto: Boolean(clean.collapsedWatchlistSections?.crypto),
      stocks: Boolean(clean.collapsedWatchlistSections?.stocks),
      ratios: Boolean(clean.collapsedWatchlistSections?.ratios),
    },
    indicators: clean.indicators,
    display: clean.display,
    ...(clean.marketBrief ? { marketBrief: clean.marketBrief } : {}),
    updatedAt: serverTimestamp(),
  });
}

function cleanDrawingsForFirestore(drawings: SerializedDrawing[]): SerializedDrawing[] {
  const cleaned: SerializedDrawing[] = [];
  const seenIds = new Set<string>();
  for (const d of drawings) {
    const item = sanitizeDrawing(d);
    if (!item || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    cleaned.push(item);
    if (cleaned.length >= MAX_DRAWINGS_PER_SYMBOL) break;
  }
  return cleaned;
}

const knownUserDocs = new Set<string>();
const userWorkspaceWriteQueues = new Map<string, Promise<void>>();

/**
 * Serializes all writes to /users/{uid} per user so overlapping metadata and
 * watchlist mutations always commit in strict chronological order.
 */
function enqueueUserWorkspaceWrite<T>(uid: string, task: () => Promise<T>): Promise<T> {
  const previous = userWorkspaceWriteQueues.get(uid) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  userWorkspaceWriteQueues.set(uid, tail);
  return run;
}

export async function loadCloudWorkspace(uid: string): Promise<CloudWorkspaceLoadResult> {
  if (!db) {
    return {
      exists: false,
      workspace: createDefaultWorkspace(),
    };
  }
  const userDocPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userDocPath);
  }

  if (!userSnap.exists()) {
    knownUserDocs.delete(uid);
    return {
      exists: false,
      workspace: createDefaultWorkspace(),
    };
  }

  knownUserDocs.add(uid);

  const userData = userSnap.data();
  const drawingsCollectionPath = `users/${uid}/symbolDrawings`;
  const drawingsQuery = query(
    collection(db, 'users', uid, 'symbolDrawings'),
    where('ownerId', '==', uid)
  );

  let drawingsSnap;
  try {
    drawingsSnap = await getDocs(drawingsQuery);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, drawingsCollectionPath);
  }

  const drawingsBySymbol: Record<string, SerializedDrawing[]> = {};
  drawingsSnap.forEach((docSnap) => {
    const data = docSnap.data();
    const migratedSym = migrateLegacySymbol(data.symbol);
    if (migratedSym && Array.isArray(data.drawings)) {
      const cleaned = cleanDrawingsForFirestore(data.drawings as SerializedDrawing[]);
      if (cleaned.length > 0) {
        const existing = drawingsBySymbol[migratedSym] ?? [];
        drawingsBySymbol[migratedSym] = cleanDrawingsForFirestore([...existing, ...cleaned]);
      }
    }
  });

  const workspace = sanitizeWorkspace({
    activeSymbol: userData.activeSymbol,
    activeInterval: userData.activeInterval,
    watchlist: userData.watchlist,
    watchlistFlags: userData.watchlistFlags,
    collapsedWatchlistSections: userData.collapsedWatchlistSections,
    indicators: userData.indicators,
    display: userData.display,
    marketBrief: userData.marketBrief,
    drawingsBySymbol,
    updatedAt:
      userData.updatedAt && typeof userData.updatedAt.toMillis === 'function'
        ? userData.updatedAt.toMillis()
        : Date.now(),
  });

  return { exists: true, workspace };
}

/**
 * Live cross-device listener for workspace metadata (watchlist, flags, collapsed sections, indicators, display/scale, active symbol/interval, marketBrief).
 * Ignores snapshots triggered by local pending writes to prevent echo re-renders.
 */
export function subscribeToWorkspaceMeta(
  uid: string,
  onRemoteUpdate: (meta: RemoteWorkspaceMeta) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  if (!db) return () => {};
  const userRef = doc(db, 'users', uid);
  return onSnapshot(
    userRef,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      if (!snapshot.exists()) return;

      knownUserDocs.add(uid);
      try {
        const data = snapshot.data();
        const defaults = createDefaultWorkspace();
        const rawWatchlist = data.watchlist;
        const sanitizedWatchlist = Array.isArray(rawWatchlist)
          ? sanitizeWatchlist(rawWatchlist)
          : defaults.watchlist;
        const watchlist =
          Array.isArray(rawWatchlist) && rawWatchlist.length > 0 && sanitizedWatchlist.length === 0
            ? defaults.watchlist
            : sanitizedWatchlist;
        const watchlistFlags = sanitizeWatchlistFlags(data.watchlistFlags, watchlist);
        const collapsedWatchlistSections = sanitizeCollapsedWatchlistSections(
          data.collapsedWatchlistSections
        );
        const marketBrief = data.marketBrief
          ? sanitizeMarketBriefSettings(data.marketBrief)
          : undefined;
        const meta: RemoteWorkspaceMeta = {
          activeSymbol: migrateLegacySymbol(data.activeSymbol) ?? defaults.activeSymbol,
          activeInterval: migrateLegacyInterval(data.activeInterval),
          watchlist,
          ...(watchlistFlags !== undefined ? { watchlistFlags } : {}),
          ...(collapsedWatchlistSections ? { collapsedWatchlistSections } : {}),
          indicators: sanitizeIndicators(data.indicators),
          display: sanitizeDisplay(data.display),
          ...(marketBrief ? { marketBrief } : {}),
          ...(data.pushSubscription !== undefined
            ? { pushSubscription: parsePushSubscriptionRecord(data.pushSubscription) }
            : {}),
          updatedAt:
            data.updatedAt && typeof data.updatedAt.toMillis === 'function'
              ? data.updatedAt.toMillis()
              : Date.now(),
          fromCache: Boolean(snapshot.metadata.fromCache),
        };
        onRemoteUpdate(meta);
      } catch (err) {
        onError?.(err);
      }
    },
    (error) => {
      onError?.(error);
    }
  );
}

/**
 * Live cross-device listener attached ONLY to the currently active symbol's drawings document.
 * Caller detaches this Unsubscribe whenever switching tickers or signing out.
 * Ignores snapshots triggered by local pending writes to prevent infinite re-render loops.
 */
export function subscribeToSymbolDrawings(
  uid: string,
  symbol: string,
  onRemoteDrawings: (normalizedSymbol: string, drawings: SerializedDrawing[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const normalizedSymbol = migrateLegacySymbol(symbol);
  if (!normalizedSymbol) {
    return () => {};
  }
  const key = symbolToDocKey(normalizedSymbol);
  if (!key) {
    return () => {};
  }

  if (!db) {
    return () => {};
  }

  const drawingRef = doc(db, 'users', uid, 'symbolDrawings', key);
  return onSnapshot(
    drawingRef,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;

      if (!snapshot.exists()) {
        onRemoteDrawings(normalizedSymbol, []);
        return;
      }

      const data = snapshot.data();
      const cleaned = Array.isArray(data.drawings)
        ? cleanDrawingsForFirestore(data.drawings as SerializedDrawing[])
        : [];
      onRemoteDrawings(normalizedSymbol, cleaned);
    },
    (error) => {
      onError?.(error);
    }
  );
}

async function upsertUserWorkspaceFields(
  uid: string,
  fields: Record<string, unknown>,
  workspaceFallback: WorkspaceState
): Promise<void> {
  if (!db || !isAuthenticatedOwner(uid)) {
    console.warn(
      `[cloudSync] Skipping workspace write for users/${uid}: Firebase Auth is not ready or UID mismatch.`
    );
    return;
  }

  const userDocPath = `users/${uid}`;
  const userDocRef = doc(db, 'users', uid);

  // Strip undefined recursively and always include ownerId so both initial creation
  // and subsequent updates succeed atomically. Use mergeFields on the top-level keys
  // being written so map fields like watchlistFlags replace cleanly instead of deep-merging
  // stale keys back from Firestore.
  const sanitizedFields = stripUndefinedDeep({
    ...(knownUserDocs.has(uid) ? {} : buildWorkspaceCreatePayload(uid, workspaceFallback)),
    ownerId: uid,
    ...fields,
  });

  try {
    await setDoc(userDocRef, sanitizedFields, {
      mergeFields: Object.keys(sanitizedFields),
    });
    knownUserDocs.add(uid);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userDocPath);
  }
}

export async function saveCloudWorkspaceMeta(
  uid: string,
  workspace: WorkspaceState,
  options?: SaveCloudWatchlistOptions
): Promise<void> {
  if (!isAuthenticatedOwner(uid)) return;
  return enqueueUserWorkspaceWrite(uid, async () => {
    await upsertUserWorkspaceFields(uid, buildWorkspaceUpdatePayload(workspace, options), workspace);
  });
}

/**
 * Persists only the sanitized ChartDisplaySettings (including Display & Typography
 * tickerFontSize and rowDensity) to /users/{uid}, stripping any undefined fields.
 */
export async function saveCloudDisplaySettings(
  uid: string,
  display: ChartDisplaySettings,
  workspaceFallback: WorkspaceState
): Promise<void> {
  if (!isAuthenticatedOwner(uid)) return;
  const cleanDisplay = stripUndefinedDeep(sanitizeDisplay(display));
  const fallbackWithDisplay: WorkspaceState = {
    ...workspaceFallback,
    display: cleanDisplay,
  };
  return enqueueUserWorkspaceWrite(uid, async () => {
    await upsertUserWorkspaceFields(
      uid,
      stripUndefinedDeep({
        display: cleanDisplay,
        updatedAt: serverTimestamp(),
      }),
      fallbackWithDisplay
    );
  });
}

/**
 * Persists Scheduled Market Brief settings to /users/{uid}.
 */
export async function saveCloudMarketBrief(
  uid: string,
  marketBrief: MarketBriefSettings,
  workspaceFallback: WorkspaceState
): Promise<void> {
  if (!isAuthenticatedOwner(uid)) return;
  const cleanBrief = stripUndefinedDeep(sanitizeMarketBriefSettings(marketBrief));
  const fallbackWithBrief: WorkspaceState = {
    ...workspaceFallback,
    marketBrief: cleanBrief,
  };
  return enqueueUserWorkspaceWrite(uid, async () => {
    await upsertUserWorkspaceFields(
      uid,
      stripUndefinedDeep({
        marketBrief: cleanBrief,
        updatedAt: serverTimestamp(),
      }),
      fallbackWithBrief
    );
  });
}

/**
 * Atomically appends a normalized symbol alongside the current local watchlist
 * using arrayUnion(...merged) so Firestore never collapses to a single-item list
 * even if the remote document was previously empty or missing entries, while
 * preserving concurrent additions from other devices.
 */
export async function addCloudWatchlistSymbol(
  uid: string,
  symbol: string,
  workspaceFallback: WorkspaceState
): Promise<void> {
  if (!isAuthenticatedOwner(uid)) return;
  const normalized = normalizeWatchlistSymbol(symbol);
  if (!normalized) {
    console.error('[cloudSync] Refusing to persist invalid watchlist symbol:', symbol);
    return;
  }

  const fallbackWatchlist = Array.isArray(workspaceFallback?.watchlist)
    ? sanitizeWatchlist(workspaceFallback.watchlist)
    : [];
  const mergedWatchlist = appendWatchlistSymbol(fallbackWatchlist, normalized).watchlist.slice(
    0,
    MAX_WATCHLIST_ITEMS
  );
  if (mergedWatchlist.length === 0) return;

  const safeFallback: WorkspaceState = {
    ...workspaceFallback,
    activeSymbol: normalized,
    watchlist: mergedWatchlist,
  };

  return enqueueUserWorkspaceWrite(uid, async () => {
    await upsertUserWorkspaceFields(
      uid,
      stripUndefinedDeep({
        activeSymbol: normalized,
        watchlist: arrayUnion(...mergedWatchlist),
        updatedAt: serverTimestamp(),
      }),
      safeFallback
    );
  });
}

/**
 * Immediately persists Watchlist removals, reordering, or flag changes via
 * serialized top-level field update, refusing accidental empty overwrites unless
 * explicitly permitted (deleting the final remaining ticker).
 */
export async function saveCloudWatchlistUpdate(
  uid: string,
  workspace: WorkspaceState,
  options?: SaveCloudWatchlistOptions
): Promise<void> {
  if (!isAuthenticatedOwner(uid)) return;
  const clean = sanitizeWorkspace(workspace);
  const allowWatchlistWrite = clean.watchlist.length > 0 || Boolean(options?.allowEmptyWatchlist);
  return enqueueUserWorkspaceWrite(uid, async () => {
    await upsertUserWorkspaceFields(
      uid,
      stripUndefinedDeep({
        ...(allowWatchlistWrite ? { watchlist: clean.watchlist } : {}),
        watchlistFlags: clean.watchlistFlags ?? {},
        updatedAt: serverTimestamp(),
      }),
      clean
    );
  });
}

export async function saveCloudSymbolDrawings(
  uid: string,
  symbol: string,
  drawings: SerializedDrawing[],
  workspaceFallback: WorkspaceState
): Promise<void> {
  if (!db || !isAuthenticatedOwner(uid)) return;
  const normalizedSymbol = migrateLegacySymbol(symbol);
  if (!normalizedSymbol) return;
  const key = symbolToDocKey(normalizedSymbol);
  if (!key) return;

  const userRef = doc(db, 'users', uid);
  const drawingPath = `users/${uid}/symbolDrawings/${key}`;
  const drawingRef = doc(db, 'users', uid, 'symbolDrawings', key);
  const cleaned = stripUndefinedDeep(cleanDrawingsForFirestore(drawings));

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  if (!userSnap.exists()) {
    // Atomically create parent workspace + drawing doc via writeBatch (satisfies existsAfter Master Gate)
    const batch = writeBatch(db);
    batch.set(userRef, buildWorkspaceCreatePayload(uid, workspaceFallback));
    if (cleaned.length > 0) {
      batch.set(
        drawingRef,
        stripUndefinedDeep({
          ownerId: uid,
          symbol: normalizedSymbol,
          drawings: cleaned,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    try {
      await batch.commit();
      knownUserDocs.add(uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, drawingPath);
    }
    return;
  }

  let existingDrawingSnap;
  try {
    existingDrawingSnap = await getDoc(drawingRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, drawingPath);
  }

  if (cleaned.length === 0) {
    if (existingDrawingSnap.exists()) {
      try {
        await deleteDoc(drawingRef);
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, drawingPath);
      }
    }
    return;
  }

  if (existingDrawingSnap.exists()) {
    try {
      await updateDoc(
        drawingRef,
        stripUndefinedDeep({
          drawings: cleaned,
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, drawingPath);
    }
  } else {
    try {
      await setDoc(
        drawingRef,
        stripUndefinedDeep({
          ownerId: uid,
          symbol: normalizedSymbol,
          drawings: cleaned,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, drawingPath);
    }
  }
}

export async function saveFullCloudWorkspace(
  uid: string,
  workspace: WorkspaceState
): Promise<void> {
  if (!db || !isAuthenticatedOwner(uid)) return;
  const clean = sanitizeWorkspace(workspace);
  await saveCloudWorkspaceMeta(uid, clean);

  // Sync all symbol drawings documents
  const drawingsCollectionPath = `users/${uid}/symbolDrawings`;
  const existingQuery = query(
    collection(db, 'users', uid, 'symbolDrawings'),
    where('ownerId', '==', uid)
  );
  let existingSnap;
  try {
    existingSnap = await getDocs(existingQuery);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, drawingsCollectionPath);
  }

  const existingKeys = new Set<string>();
  existingSnap.forEach((d) => existingKeys.add(d.id));

  const targetEntries = Object.entries(clean.drawingsBySymbol);
  const targetKeys = new Set<string>();

  for (const [symbol, list] of targetEntries) {
    const key = symbolToDocKey(symbol);
    if (!key) continue;
    targetKeys.add(key);
    await saveCloudSymbolDrawings(uid, symbol, list, clean);
  }

  // Delete removed or migrated-away symbol drawing sets
  for (const oldKey of existingKeys) {
    if (!targetKeys.has(oldKey)) {
      const oldPath = `users/${uid}/symbolDrawings/${oldKey}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'symbolDrawings', oldKey));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, oldPath);
      }
    }
  }
}

export interface CloudPortfolioLoadResult {
  exists: boolean;
  holdings: PortfolioHolding[];
}

export async function loadCloudPortfolio(uid: string): Promise<CloudPortfolioLoadResult> {
  if (!db) {
    return { exists: false, holdings: [] };
  }
  const portfolioPath = `users/${uid}/portfolio/holdings`;
  const portfolioRef = doc(db, 'users', uid, 'portfolio', 'holdings');

  let snap;
  try {
    snap = await getDoc(portfolioRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, portfolioPath);
  }

  if (!snap.exists()) {
    return { exists: false, holdings: [] };
  }

  const data = snap.data();
  const holdings = Array.isArray(data.holdings)
    ? sanitizeHoldingsList(data.holdings)
    : [];
  return { exists: true, holdings };
}

export interface SaveCloudPortfolioOptions {
  allowEmpty?: boolean;
}

/**
 * Live cross-device listener for /users/{uid}/portfolio/holdings.
 * Ignores snapshots triggered by local pending writes or empty offline cache misses
 * so stale/empty responses never overwrite loaded holdings and transactions.
 */
export function subscribeToPortfolioHoldings(
  uid: string,
  onRemoteHoldings: (holdings: PortfolioHolding[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  if (!db) return () => {};
  const portfolioRef = doc(db, 'users', uid, 'portfolio', 'holdings');
  return onSnapshot(
    portfolioRef,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      if (!snapshot.exists()) {
        if (snapshot.metadata.fromCache) return;
        onRemoteHoldings([]);
        return;
      }
      const data = snapshot.data();
      const cleaned = Array.isArray(data.holdings)
        ? sanitizeHoldingsList(data.holdings)
        : [];
      if (cleaned.length === 0 && snapshot.metadata.fromCache) return;
      onRemoteHoldings(cleaned);
    },
    (error) => {
      onError?.(error);
    }
  );
}

export async function saveCloudPortfolioHoldings(
  uid: string,
  holdings: PortfolioHolding[],
  workspaceFallback: WorkspaceState,
  options?: SaveCloudPortfolioOptions
): Promise<void> {
  if (!db || !isAuthenticatedOwner(uid)) return;
  const userRef = doc(db, 'users', uid);
  const portfolioPath = `users/${uid}/portfolio/holdings`;
  const portfolioRef = doc(db, 'users', uid, 'portfolio', 'holdings');
  const cleaned = stripUndefinedDeep(sanitizeHoldingsList(holdings));

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  if (!userSnap.exists()) {
    // Atomically create parent workspace + portfolio holdings doc (satisfies parentWorkspaceExistsAfter Master Gate)
    const batch = writeBatch(db);
    batch.set(userRef, buildWorkspaceCreatePayload(uid, workspaceFallback));
    batch.set(
      portfolioRef,
      stripUndefinedDeep({
        ownerId: uid,
        holdings: cleaned,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    try {
      await batch.commit();
      knownUserDocs.add(uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, portfolioPath);
    }
    return;
  }

  let existingSnap;
  try {
    existingSnap = await getDoc(portfolioRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, portfolioPath);
  }

  if (existingSnap.exists()) {
    if (cleaned.length === 0 && !options?.allowEmpty) {
      const existingData = existingSnap.data();
      const existingHoldings = Array.isArray(existingData?.holdings)
        ? sanitizeHoldingsList(existingData.holdings)
        : [];
      if (existingHoldings.length > 0) {
        return;
      }
    }
    try {
      await updateDoc(
        portfolioRef,
        stripUndefinedDeep({
          holdings: cleaned,
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, portfolioPath);
    }
  } else {
    try {
      await setDoc(
        portfolioRef,
        stripUndefinedDeep({
          ownerId: uid,
          holdings: cleaned,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, portfolioPath);
    }
  }
}

function parsePushSubscriptionRecord(raw: unknown): PushSubscriptionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  if (!endpoint || !endpoint.startsWith('https://') || endpoint.length > 1024) return null;

  const p256dh =
    typeof obj.p256dh === 'string' && obj.p256dh.trim().length > 0 && obj.p256dh.trim().length <= 256
      ? obj.p256dh.trim()
      : undefined;
  const auth =
    typeof obj.auth === 'string' && obj.auth.trim().length > 0 && obj.auth.trim().length <= 128
      ? obj.auth.trim()
      : undefined;
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
      ? Math.trunc(obj.updatedAt)
      : Date.now();

  return {
    endpoint,
    ...(p256dh ? { p256dh } : {}),
    ...(auth ? { auth } : {}),
    updatedAt,
  };
}

function parseFirestoreAlertDoc(docId: string, data: Record<string, unknown>): PriceAlert | null {
  const createdAt =
    data.createdAt && typeof (data.createdAt as { toMillis?: () => number }).toMillis === 'function'
      ? (data.createdAt as { toMillis: () => number }).toMillis()
      : Date.now();
  const updatedAt =
    data.updatedAt && typeof (data.updatedAt as { toMillis?: () => number }).toMillis === 'function'
      ? (data.updatedAt as { toMillis: () => number }).toMillis()
      : createdAt;

  let triggeredAt: number | null = null;
  if (
    data.triggeredAt &&
    typeof (data.triggeredAt as { toMillis?: () => number }).toMillis === 'function'
  ) {
    triggeredAt = (data.triggeredAt as { toMillis: () => number }).toMillis();
  } else if (typeof data.triggeredAt === 'number' && Number.isFinite(data.triggeredAt) && data.triggeredAt >= 0) {
    triggeredAt = Math.trunc(data.triggeredAt);
  }

  const isMarkedTriggered = data.triggered === true || triggeredAt !== null;
  const active = isMarkedTriggered ? false : data.active;

  return sanitizePriceAlert({
    id: docId,
    symbol: data.symbol,
    source: data.source,
    alertType: data.alertType,
    condition: data.condition,
    targetPrice: data.targetPrice,
    emaPeriod: data.emaPeriod,
    emaTimeframe: data.emaTimeframe,
    emaTriggerOn: data.emaTriggerOn,
    withinPct: data.withinPct,
    lastEmaValue: data.lastEmaValue,
    note: data.note,
    active,
    triggeredAt: triggeredAt ?? (data.triggered === true ? updatedAt : null),
    createdAt,
    updatedAt,
  });
}

export async function loadCloudAlerts(uid: string): Promise<PriceAlert[]> {
  if (!db) return [];
  const alertsPath = `users/${uid}/alerts`;
  const alertsQuery = query(
    collection(db, 'users', uid, 'alerts'),
    where('ownerId', '==', uid)
  );

  let snap;
  try {
    snap = await getDocs(alertsQuery);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, alertsPath);
  }

  const list: PriceAlert[] = [];
  snap.forEach((docSnap) => {
    const parsed = parseFirestoreAlertDoc(docSnap.id, docSnap.data());
    if (parsed) list.push(parsed);
  });

  return list.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_ALERTS);
}

/**
 * Live cross-device listener for /users/{uid}/alerts.
 * Includes where('ownerId', '==', uid) to satisfy Firestore Pillar 8 allow list rule.
 */
export function subscribeToAlerts(
  uid: string,
  onRemoteAlerts: (alerts: PriceAlert[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  if (!db) return () => {};
  const alertsQuery = query(
    collection(db, 'users', uid, 'alerts'),
    where('ownerId', '==', uid)
  );
  return onSnapshot(
    alertsQuery,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      const list: PriceAlert[] = [];
      snapshot.forEach((docSnap) => {
        const parsed = parseFirestoreAlertDoc(docSnap.id, docSnap.data());
        if (parsed) list.push(parsed);
      });
      onRemoteAlerts(list.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_ALERTS));
    },
    (error) => {
      onError?.(error);
    }
  );
}

function buildAlertFirestorePayload(
  uid: string,
  clean: PriceAlert,
  isCreate: boolean
): Record<string, unknown> {
  const isEma = clean.alertType === 'ema';
  return stripUndefinedDeep({
    ownerId: uid,
    symbol: clean.symbol,
    source: resolveAlertSource(clean.symbol),
    alertType: isEma ? 'ema' : 'price',
    condition: clean.condition,
    targetPrice: clean.targetPrice,
    ...(isEma && clean.emaPeriod !== undefined ? { emaPeriod: Math.trunc(clean.emaPeriod) } : {}),
    ...(isEma && clean.emaTimeframe ? { emaTimeframe: clean.emaTimeframe } : {}),
    ...(isEma && clean.emaTriggerOn ? { emaTriggerOn: clean.emaTriggerOn } : {}),
    ...(isEma && clean.condition === 'within_pct' && clean.withinPct !== undefined
      ? { withinPct: clean.withinPct }
      : {}),
    ...(isEma && clean.lastEmaValue !== undefined ? { lastEmaValue: clean.lastEmaValue } : {}),
    note: clean.note ?? '',
    active: clean.active,
    triggered: clean.triggeredAt !== null,
    triggeredAt: clean.triggeredAt,
    ...(isCreate ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export async function createCloudAlert(
  uid: string,
  alert: PriceAlert,
  workspaceFallback: WorkspaceState
): Promise<void> {
  if (!db || !isAuthenticatedOwner(uid)) return;
  const clean = sanitizePriceAlert(alert);
  if (!clean) return;

  const userRef = doc(db, 'users', uid);
  const alertPath = `users/${uid}/alerts/${clean.id}`;
  const alertRef = doc(db, 'users', uid, 'alerts', clean.id);

  const payload = buildAlertFirestorePayload(uid, clean, true);

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  if (!userSnap.exists()) {
    const batch = writeBatch(db);
    batch.set(userRef, buildWorkspaceCreatePayload(uid, workspaceFallback));
    batch.set(alertRef, payload);
    try {
      await batch.commit();
      knownUserDocs.add(uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, alertPath);
    }
    return;
  }

  try {
    await setDoc(alertRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, alertPath);
  }
}

export async function updateCloudAlert(uid: string, alert: PriceAlert): Promise<void> {
  if (!db || !isAuthenticatedOwner(uid)) return;
  const clean = sanitizePriceAlert(alert);
  if (!clean) return;

  const alertPath = `users/${uid}/alerts/${clean.id}`;
  const alertRef = doc(db, 'users', uid, 'alerts', clean.id);

  try {
    await setDoc(alertRef, buildAlertFirestorePayload(uid, clean, false), { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, alertPath);
  }
}

export async function deleteCloudAlert(uid: string, alertId: string): Promise<void> {
  if (!db || !isAuthenticatedOwner(uid)) return;
  const alertPath = `users/${uid}/alerts/${alertId}`;
  const alertRef = doc(db, 'users', uid, 'alerts', alertId);
  try {
    await deleteDoc(alertRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, alertPath);
  }
}

export async function loadCloudPushSubscription(
  uid: string
): Promise<PushSubscriptionRecord | null> {
  if (!db) return null;
  const userDocPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) return null;
    return parsePushSubscriptionRecord(snap.data().pushSubscription);
  } catch (error) {
    const code = extractFirestoreErrorCode(error) ?? 'unknown';
    console.error(`[cloudSync] Failed to load push subscription [${code}] (${userDocPath}):`, error);
    return null;
  }
}

export async function saveCloudPushSubscription(
  uid: string,
  subscription: PushSubscriptionRecord | null,
  workspaceFallback: WorkspaceState
): Promise<void> {
  if (!isAuthenticatedOwner(uid)) return;
  const cleanSub = subscription ? parsePushSubscriptionRecord(subscription) : null;
  return enqueueUserWorkspaceWrite(uid, async () => {
    await upsertUserWorkspaceFields(
      uid,
      stripUndefinedDeep({
        pushSubscription: cleanSub,
        updatedAt: serverTimestamp(),
      }),
      workspaceFallback
    );
  });
}
