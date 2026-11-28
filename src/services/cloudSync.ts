import {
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
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ChartDisplaySettings,
  IndicatorSettings,
  PortfolioHolding,
  SerializedDrawing,
  TimeframeInterval,
  WorkspaceState,
} from '../types/trading';
import { sanitizeHoldingsList } from '../utils/portfolio';
import {
  createDefaultWorkspace,
  MAX_DRAWINGS_PER_SYMBOL,
  migrateLegacyInterval,
  migrateLegacySymbol,
  sanitizeDisplay,
  sanitizeDrawing,
  sanitizeIndicators,
  sanitizeWatchlist,
  sanitizeWorkspace,
  symbolToDocKey,
} from '../utils/storage';

export interface CloudWorkspaceLoadResult {
  exists: boolean;
  workspace: WorkspaceState;
}

export interface RemoteWorkspaceMeta {
  activeSymbol: string;
  activeInterval: TimeframeInterval;
  watchlist: string[];
  indicators: IndicatorSettings;
  display: ChartDisplaySettings;
  updatedAt: number;
}

function buildWorkspaceCreatePayload(uid: string, workspace: WorkspaceState) {
  const clean = sanitizeWorkspace(workspace);
  return {
    ownerId: uid,
    activeSymbol: clean.activeSymbol,
    activeInterval: clean.activeInterval,
    watchlist: clean.watchlist,
    indicators: clean.indicators,
    display: clean.display,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildWorkspaceUpdatePayload(workspace: WorkspaceState) {
  const clean = sanitizeWorkspace(workspace);
  return {
    activeSymbol: clean.activeSymbol,
    activeInterval: clean.activeInterval,
    watchlist: clean.watchlist,
    indicators: clean.indicators,
    display: clean.display,
    updatedAt: serverTimestamp(),
  };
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

export async function loadCloudWorkspace(uid: string): Promise<CloudWorkspaceLoadResult> {
  const userDocPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userDocPath);
  }

  if (!userSnap.exists()) {
    return {
      exists: false,
      workspace: createDefaultWorkspace(),
    };
  }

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
    indicators: userData.indicators,
    display: userData.display,
    drawingsBySymbol,
    updatedAt:
      userData.updatedAt && typeof userData.updatedAt.toMillis === 'function'
        ? userData.updatedAt.toMillis()
        : Date.now(),
  });

  return { exists: true, workspace };
}

/**
 * Live cross-device listener for workspace metadata (watchlist, indicators, display/scale, active symbol/interval).
 * Ignores snapshots triggered by local pending writes to prevent echo re-renders.
 */
export function subscribeToWorkspaceMeta(
  uid: string,
  onRemoteUpdate: (meta: RemoteWorkspaceMeta) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const userRef = doc(db, 'users', uid);
  return onSnapshot(
    userRef,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      if (!snapshot.exists()) return;

      const data = snapshot.data();
      const defaults = createDefaultWorkspace();
      const meta: RemoteWorkspaceMeta = {
        activeSymbol: migrateLegacySymbol(data.activeSymbol) ?? defaults.activeSymbol,
        activeInterval: migrateLegacyInterval(data.activeInterval),
        watchlist: Array.isArray(data.watchlist)
          ? sanitizeWatchlist(data.watchlist)
          : defaults.watchlist,
        indicators: sanitizeIndicators(data.indicators),
        display: sanitizeDisplay(data.display),
        updatedAt:
          data.updatedAt && typeof data.updatedAt.toMillis === 'function'
            ? data.updatedAt.toMillis()
            : Date.now(),
      };
      onRemoteUpdate(meta);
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

export async function saveCloudWorkspaceMeta(
  uid: string,
  workspace: WorkspaceState
): Promise<void> {
  const userDocPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userDocPath);
  }

  if (existingSnap.exists()) {
    try {
      await updateDoc(userRef, buildWorkspaceUpdatePayload(workspace));
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, userDocPath);
    }
  } else {
    try {
      await setDoc(userRef, buildWorkspaceCreatePayload(uid, workspace));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userDocPath);
    }
  }
}

export async function saveCloudSymbolDrawings(
  uid: string,
  symbol: string,
  drawings: SerializedDrawing[],
  workspaceFallback: WorkspaceState
): Promise<void> {
  const normalizedSymbol = migrateLegacySymbol(symbol);
  if (!normalizedSymbol) return;
  const key = symbolToDocKey(normalizedSymbol);
  if (!key) return;

  const userRef = doc(db, 'users', uid);
  const drawingPath = `users/${uid}/symbolDrawings/${key}`;
  const drawingRef = doc(db, 'users', uid, 'symbolDrawings', key);
  const cleaned = cleanDrawingsForFirestore(drawings);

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
      batch.set(drawingRef, {
        ownerId: uid,
        symbol: normalizedSymbol,
        drawings: cleaned,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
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
      await updateDoc(drawingRef, {
        drawings: cleaned,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, drawingPath);
    }
  } else {
    try {
      await setDoc(drawingRef, {
        ownerId: uid,
        symbol: normalizedSymbol,
        drawings: cleaned,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, drawingPath);
    }
  }
}

export async function saveFullCloudWorkspace(
  uid: string,
  workspace: WorkspaceState
): Promise<void> {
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

/**
 * Live cross-device listener for /users/{uid}/portfolio/holdings.
 * Ignores snapshots triggered by local pending writes to prevent echo re-renders.
 */
export function subscribeToPortfolioHoldings(
  uid: string,
  onRemoteHoldings: (holdings: PortfolioHolding[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const portfolioRef = doc(db, 'users', uid, 'portfolio', 'holdings');
  return onSnapshot(
    portfolioRef,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      if (!snapshot.exists()) {
        onRemoteHoldings([]);
        return;
      }
      const data = snapshot.data();
      const cleaned = Array.isArray(data.holdings)
        ? sanitizeHoldingsList(data.holdings)
        : [];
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
  workspaceFallback: WorkspaceState
): Promise<void> {
  const userRef = doc(db, 'users', uid);
  const portfolioPath = `users/${uid}/portfolio/holdings`;
  const portfolioRef = doc(db, 'users', uid, 'portfolio', 'holdings');
  const cleaned = sanitizeHoldingsList(holdings);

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
    batch.set(portfolioRef, {
      ownerId: uid,
      holdings: cleaned,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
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
    try {
      await updateDoc(portfolioRef, {
        holdings: cleaned,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, portfolioPath);
    }
  } else {
    try {
      await setDoc(portfolioRef, {
        ownerId: uid,
        holdings: cleaned,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, portfolioPath);
    }
  }
}
