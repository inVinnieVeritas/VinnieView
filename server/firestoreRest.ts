import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { MarketBriefSettings } from '../src/types/trading.ts';
import {
  isCronAlertTimeframe,
  isCronEmaCondition,
  isCronStaticCondition,
  resolveServerAlertSource,
  type CronAlertCondition,
  type CronAlertSource,
  type CronAlertTimeframe,
  type CronAlertTriggerOn,
  type CronAlertType,
} from '../src/utils/cronAlerts.ts';
import {
  sanitizeMarketBriefSettings,
  type BriefPortfolioHoldingInput,
} from '../src/utils/marketBrief.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface FirebaseAppletClientConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  idToken: string;
}

export interface ServerAlertRecord {
  id: string;
  ownerId: string;
  symbol: string;
  source: CronAlertSource;
  alertType: CronAlertType;
  condition: CronAlertCondition;
  targetPrice: number;
  emaPeriod?: number;
  emaTimeframe?: CronAlertTimeframe;
  emaTriggerOn?: CronAlertTriggerOn;
  withinPct?: number;
  note?: string;
  active: boolean;
  triggeredAt: number | null;
  createdAt?: number;
  fromFirestoreRest?: boolean;
  fromMirror?: boolean;
  idToken?: string;
}

export interface ServerTriggeredRecord {
  id: string;
  triggeredAt: number;
  triggeredPrice: number;
  triggeredEmaValue?: number;
}

export interface MirrorAlertEntry {
  id: string;
  symbol: string;
  source: CronAlertSource;
  alertType: CronAlertType;
  condition: CronAlertCondition;
  targetPrice: number;
  emaPeriod?: number;
  emaTimeframe?: CronAlertTimeframe;
  emaTriggerOn?: CronAlertTriggerOn;
  withinPct?: number;
  createdAt: number;
}

export interface FirestoreAlertMirrorSnapshot {
  alerts: MirrorAlertEntry[];
  triggered: ServerTriggeredRecord[];
}

export interface ServerBriefSnapshot {
  settings: MarketBriefSettings;
  watchlist: string[];
  portfolio: BriefPortfolioHoldingInput[];
  updatedAt: number;
}

export interface HeaderReadableRequest {
  header(name: string): string | undefined;
}

export const ALERT_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
export const MAX_ALERTS_PER_USER = 100;
export const MAX_BRIEF_WATCHLIST_ITEMS = 200;
export const MAX_BRIEF_PORTFOLIO_ITEMS = 200;

export interface LoadFirebaseAppletClientConfigOptions {
  configPath?: string;
  env?: Record<string, string | undefined>;
  readJson?: (configPath: string) => Record<string, unknown> | null;
}

let cachedFirebaseAppletConfig: FirebaseAppletClientConfig | null | undefined;

function readFirebaseConfigFromEnv(
  env: Record<string, string | undefined> | undefined
): FirebaseAppletClientConfig | null {
  if (!env) return null;
  const projectId =
    typeof env.VITE_FIREBASE_PROJECT_ID === 'string' ? env.VITE_FIREBASE_PROJECT_ID.trim() : '';
  const apiKey =
    typeof env.VITE_FIREBASE_API_KEY === 'string' ? env.VITE_FIREBASE_API_KEY.trim() : '';
  if (!projectId || !apiKey) return null;
  const firestoreDatabaseId =
    typeof env.VITE_FIREBASE_FIRESTORE_DATABASE_ID === 'string' &&
    env.VITE_FIREBASE_FIRESTORE_DATABASE_ID.trim()
      ? env.VITE_FIREBASE_FIRESTORE_DATABASE_ID.trim()
      : '(default)';
  return { projectId, apiKey, firestoreDatabaseId };
}

function readFirebaseConfigJsonFromDisk(configPath: string): Record<string, unknown> | null {
  if (!fs.existsSync(configPath)) return null;
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

export function loadFirebaseAppletClientConfig(
  configPathOrOptions: string | LoadFirebaseAppletClientConfigOptions = {}
): FirebaseAppletClientConfig | null {
  const options: LoadFirebaseAppletClientConfigOptions =
    typeof configPathOrOptions === 'string'
      ? { configPath: configPathOrOptions }
      : configPathOrOptions;

  // 1. Lazy environment variable precedence (matches browser VITE_FIREBASE_* precedence)
  const env = options.env !== undefined ? options.env : process.env;
  const fromEnv = readFirebaseConfigFromEnv(env);
  if (fromEnv) {
    return fromEnv;
  }

  // 2. Fallback to optional firebase-applet-config.json on disk
  const configPath =
    options.configPath ?? path.resolve(__dirname, '..', 'firebase-applet-config.json');
  try {
    const raw = options.readJson
      ? options.readJson(configPath)
      : readFirebaseConfigJsonFromDisk(configPath);
    if (!raw) return null;
    const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
    const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
    const firestoreDatabaseId =
      typeof raw.firestoreDatabaseId === 'string' && raw.firestoreDatabaseId.trim()
        ? raw.firestoreDatabaseId.trim()
        : '(default)';
    if (!projectId || !apiKey) return null;
    return { projectId, apiKey, firestoreDatabaseId };
  } catch (err) {
    console.error('[alerts] Failed to read firebase-applet-config.json:', err);
    return null;
  }
}

export function getFirebaseAppletClientConfig(): FirebaseAppletClientConfig | null {
  if (cachedFirebaseAppletConfig === undefined) {
    cachedFirebaseAppletConfig = loadFirebaseAppletClientConfig();
  }
  return cachedFirebaseAppletConfig;
}

export function extractBearerTokenFromHeader(authHeader: string | undefined): string | null {
  const header = authHeader ?? '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (token.length < 20 || token.length > 4096) return null;
  return token;
}

export function extractBearerToken(req: HeaderReadableRequest): string | null {
  return extractBearerTokenFromHeader(req.header('authorization'));
}

export async function verifyFirebaseIdToken(
  req: HeaderReadableRequest,
  options?: {
    config?: FirebaseAppletClientConfig | null;
    fetchImpl?: typeof fetch;
  }
): Promise<VerifiedFirebaseUser | null> {
  const idToken = extractBearerToken(req);
  const config = options?.config !== undefined ? options.config : getFirebaseAppletClientConfig();
  if (!idToken || !config) return null;

  const fetchFn = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
      config.apiKey
    )}`;
    const response = await fetchFn(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      users?: Array<{ localId?: string; email?: string }>;
    };
    const user = Array.isArray(json.users) ? json.users[0] : null;
    const uid = typeof user?.localId === 'string' ? user.localId.trim() : '';
    if (!uid || !ALERT_ID_REGEX.test(uid)) return null;
    const email = typeof user?.email === 'string' ? user.email.trim() : null;
    return { uid, email, idToken };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function readFirestoreFieldString(
  fields: Record<string, unknown>,
  key: string
): string | null {
  const raw = fields[key] as { stringValue?: unknown } | undefined;
  return typeof raw?.stringValue === 'string' ? raw.stringValue : null;
}

export function readFirestoreFieldBool(
  fields: Record<string, unknown>,
  key: string
): boolean | null {
  const raw = fields[key] as { booleanValue?: unknown } | undefined;
  return typeof raw?.booleanValue === 'boolean' ? raw.booleanValue : null;
}

export function readFirestoreFieldNumber(
  fields: Record<string, unknown>,
  key: string
): number | null {
  const raw = fields[key] as { doubleValue?: unknown; integerValue?: unknown } | undefined;
  if (typeof raw?.doubleValue === 'number' && Number.isFinite(raw.doubleValue)) {
    return raw.doubleValue;
  }
  if (typeof raw?.integerValue === 'string' || typeof raw?.integerValue === 'number') {
    const n = Number(raw.integerValue);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export function readFirestoreFieldTriggeredAt(fields: Record<string, unknown>): number | null {
  const raw = fields.triggeredAt as
    | { nullValue?: unknown; timestampValue?: unknown; integerValue?: unknown; doubleValue?: unknown }
    | undefined;
  if (!raw || raw.nullValue !== undefined) return null;
  if (typeof raw.timestampValue === 'string') {
    const parsed = Date.parse(raw.timestampValue);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }
  const numeric = readFirestoreFieldNumber(fields, 'triggeredAt');
  return numeric !== null && numeric >= 0 ? Math.trunc(numeric) : null;
}

export function buildFirestoreDocumentsBaseUrl(config: FirebaseAppletClientConfig): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(config.firestoreDatabaseId)}/documents`;
}

export function decodeUserFirestoreAlertRows(
  rows: ReadonlyArray<{ document?: { name?: string; fields?: Record<string, unknown> } }>,
  uid: string,
  idToken: string,
  isValidSymbol: (symbol: string) => boolean,
  nowMs = Date.now()
): ServerAlertRecord[] {
  const alerts: ServerAlertRecord[] = [];
  for (const row of rows) {
    const docName = row?.document?.name;
    const fields = row?.document?.fields;
    if (!docName || !fields) continue;
    const alertId = docName.split('/').pop() ?? '';
    if (!ALERT_ID_REGEX.test(alertId)) continue;

    const active = readFirestoreFieldBool(fields, 'active');
    const triggered = readFirestoreFieldBool(fields, 'triggered');
    const triggeredAt = readFirestoreFieldTriggeredAt(fields);
    if (active !== true || triggered === true || triggeredAt !== null) continue;

    const symbol = readFirestoreFieldString(fields, 'symbol')?.trim() ?? '';
    const rawAlertType = readFirestoreFieldString(fields, 'alertType');
    const rawCondition = readFirestoreFieldString(fields, 'condition') ?? '';
    const targetPrice = readFirestoreFieldNumber(fields, 'targetPrice') ?? 0;
    const note = readFirestoreFieldString(fields, 'note')?.trim() ?? undefined;
    const createdAtField = fields.createdAt as
      | { timestampValue?: unknown; integerValue?: unknown; doubleValue?: unknown }
      | undefined;
    let createdAt = nowMs;
    if (typeof createdAtField?.timestampValue === 'string') {
      const parsed = Date.parse(createdAtField.timestampValue);
      if (Number.isFinite(parsed) && parsed > 0) createdAt = parsed;
    } else {
      const numCreated = readFirestoreFieldNumber(fields, 'createdAt');
      if (numCreated !== null && numCreated > 0) createdAt = Math.trunc(numCreated);
    }

    if (!isValidSymbol(symbol)) continue;

    const isEma = rawAlertType === 'ema' || isCronEmaCondition(rawCondition);
    if (isEma) {
      if (!isCronEmaCondition(rawCondition)) continue;
      const emaPeriodRaw = readFirestoreFieldNumber(fields, 'emaPeriod');
      const emaPeriod = emaPeriodRaw !== null ? Math.trunc(emaPeriodRaw) : NaN;
      if (!Number.isFinite(emaPeriod) || emaPeriod < 2 || emaPeriod > 500) continue;
      const tfRaw = readFirestoreFieldString(fields, 'emaTimeframe') ?? '1d';
      const emaTimeframe: CronAlertTimeframe = isCronAlertTimeframe(tfRaw) ? tfRaw : '1d';
      const trigRaw = readFirestoreFieldString(fields, 'emaTriggerOn');
      const emaTriggerOn: CronAlertTriggerOn =
        trigRaw === 'live_price' ? 'live_price' : 'candle_close';
      const withinRaw = readFirestoreFieldNumber(fields, 'withinPct');
      const withinPct =
        rawCondition === 'within_pct'
          ? withinRaw !== null && withinRaw >= 0.05 && withinRaw <= 25
            ? Number(withinRaw.toFixed(2))
            : 1
          : undefined;

      alerts.push({
        id: alertId,
        ownerId: uid,
        symbol,
        source: resolveServerAlertSource(symbol),
        alertType: 'ema',
        condition: rawCondition,
        targetPrice: Number.isFinite(targetPrice) && targetPrice >= 0 ? targetPrice : 0,
        emaPeriod,
        emaTimeframe,
        emaTriggerOn,
        ...(withinPct !== undefined ? { withinPct } : {}),
        ...(note ? { note: note.slice(0, 200) } : {}),
        active: true,
        triggeredAt: null,
        createdAt,
        fromFirestoreRest: true,
        idToken,
      });
      continue;
    }

    if (!isCronStaticCondition(rawCondition)) continue;
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) continue;

    alerts.push({
      id: alertId,
      ownerId: uid,
      symbol,
      source: resolveServerAlertSource(symbol),
      alertType: 'price',
      condition: rawCondition,
      targetPrice,
      ...(note ? { note: note.slice(0, 200) } : {}),
      active: true,
      triggeredAt: null,
      createdAt,
      fromFirestoreRest: true,
      idToken,
    });
  }
  return alerts;
}

export async function fetchUserFirestoreAlertsViaRest(
  uid: string,
  idToken: string,
  options: {
    isValidSymbol: (symbol: string) => boolean;
    config?: FirebaseAppletClientConfig | null;
    fetchImpl?: typeof fetch;
  }
): Promise<ServerAlertRecord[]> {
  const config = options.config !== undefined ? options.config : getFirebaseAppletClientConfig();
  if (!config) return [];
  const baseUrl = buildFirestoreDocumentsBaseUrl(config);
  const fetchFn = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchFn(`${baseUrl}/users/${encodeURIComponent(uid)}:runQuery`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'alerts' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerId' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
          limit: MAX_ALERTS_PER_USER,
        },
      }),
    });

    if (!response.ok) {
      console.error('[cron] Firestore REST alerts query failed:', response.status);
      return [];
    }

    const rows = (await response.json()) as Array<{
      document?: { name?: string; fields?: Record<string, unknown> };
    }>;
    if (!Array.isArray(rows)) return [];

    return decodeUserFirestoreAlertRows(rows, uid, idToken, options.isValidSymbol);
  } catch (err) {
    console.error('[cron] Firestore REST alerts query error:', err);
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

export function buildMarkAlertTriggeredCommitPayload(
  config: FirebaseAppletClientConfig,
  uid: string,
  alertId: string,
  computedEmaValue?: number
): { commitUrl: string; body: Record<string, unknown> } {
  const { projectId, firestoreDatabaseId } = config;
  const docPath = `projects/${projectId}/databases/${firestoreDatabaseId}/documents/users/${uid}/alerts/${alertId}`;
  const commitUrl = `${buildFirestoreDocumentsBaseUrl(config)}:commit`;

  const fields: Record<string, unknown> = {
    active: { booleanValue: false },
    triggered: { booleanValue: true },
  };
  const fieldPaths = ['active', 'triggered'];
  if (
    typeof computedEmaValue === 'number' &&
    Number.isFinite(computedEmaValue) &&
    computedEmaValue > 0
  ) {
    fields.targetPrice = { doubleValue: computedEmaValue };
    fields.lastEmaValue = { doubleValue: computedEmaValue };
    fieldPaths.push('targetPrice', 'lastEmaValue');
  }

  return {
    commitUrl,
    body: {
      writes: [
        {
          update: {
            name: docPath,
            fields,
          },
          updateMask: {
            fieldPaths,
          },
          updateTransforms: [
            { fieldPath: 'triggeredAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
    },
  };
}

export async function markFirestoreAlertTriggeredViaRest(
  uid: string,
  alertId: string,
  idToken: string,
  computedEmaValue?: number,
  options?: {
    config?: FirebaseAppletClientConfig | null;
    fetchImpl?: typeof fetch;
  }
): Promise<boolean> {
  const config = options?.config !== undefined ? options.config : getFirebaseAppletClientConfig();
  if (!config) return false;
  const { commitUrl, body } = buildMarkAlertTriggeredCommitPayload(
    config,
    uid,
    alertId,
    computedEmaValue
  );
  const fetchFn = options?.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchFn(commitUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.error('[cron] Firestore REST trigger commit failed:', response.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[cron] Firestore REST trigger commit error:', err);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export function getAlertMirrorKey(cronSecret = process.env.CRON_SECRET): string | null {
  const secret = cronSecret?.trim() ?? '';
  if (!secret) return null;
  return crypto
    .createHash('sha256')
    .update(`vinnieview-alert-mirror-v1:${secret}`, 'utf8')
    .digest('hex');
}

export function getAlertMirrorDocumentUrl(options?: {
  config?: FirebaseAppletClientConfig | null;
  cronSecret?: string;
}): string | null {
  const config = options?.config !== undefined ? options.config : getFirebaseAppletClientConfig();
  if (!config) return null;
  const mirrorKey = getAlertMirrorKey(options?.cronSecret);
  if (!mirrorKey) return null;
  return `${buildFirestoreDocumentsBaseUrl(config)}/alertMirrors/${mirrorKey}`;
}

export function decodeAlertMirrorDocument(
  doc: {
    fields?: {
      alerts?: {
        arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> };
      };
      triggered?: {
        arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> };
      };
    };
  },
  isValidSymbol: (symbol: string) => boolean,
  nowMs = Date.now()
): FirestoreAlertMirrorSnapshot {
  const alerts: MirrorAlertEntry[] = [];
  const rawAlerts = doc?.fields?.alerts?.arrayValue?.values ?? [];
  for (const entry of rawAlerts) {
    const f = entry?.mapValue?.fields;
    if (!f) continue;
    const id = readFirestoreFieldString(f, 'id')?.trim() ?? '';
    const symbol = readFirestoreFieldString(f, 'symbol')?.trim() ?? '';
    const rawAlertType = readFirestoreFieldString(f, 'alertType');
    const rawCondition = readFirestoreFieldString(f, 'condition') ?? '';
    const targetPrice = readFirestoreFieldNumber(f, 'targetPrice') ?? 0;
    const createdAt = readFirestoreFieldNumber(f, 'createdAt') ?? nowMs;
    if (!ALERT_ID_REGEX.test(id)) continue;
    if (!isValidSymbol(symbol)) continue;

    const isEma = rawAlertType === 'ema' || isCronEmaCondition(rawCondition);
    if (isEma) {
      if (!isCronEmaCondition(rawCondition)) continue;
      const emaPeriodRaw = readFirestoreFieldNumber(f, 'emaPeriod');
      const emaPeriod = emaPeriodRaw !== null ? Math.trunc(emaPeriodRaw) : NaN;
      if (!Number.isFinite(emaPeriod) || emaPeriod < 2 || emaPeriod > 500) continue;
      const tfRaw = readFirestoreFieldString(f, 'emaTimeframe') ?? '1d';
      const emaTimeframe: CronAlertTimeframe = isCronAlertTimeframe(tfRaw) ? tfRaw : '1d';
      const trigRaw = readFirestoreFieldString(f, 'emaTriggerOn');
      const emaTriggerOn: CronAlertTriggerOn =
        trigRaw === 'live_price' ? 'live_price' : 'candle_close';
      const withinRaw = readFirestoreFieldNumber(f, 'withinPct');
      const withinPct =
        rawCondition === 'within_pct'
          ? withinRaw !== null && withinRaw >= 0.05 && withinRaw <= 25
            ? Number(withinRaw.toFixed(2))
            : 1
          : undefined;

      alerts.push({
        id,
        symbol,
        source: resolveServerAlertSource(symbol),
        alertType: 'ema',
        condition: rawCondition,
        targetPrice: Number.isFinite(targetPrice) && targetPrice >= 0 ? targetPrice : 0,
        emaPeriod,
        emaTimeframe,
        emaTriggerOn,
        ...(withinPct !== undefined ? { withinPct } : {}),
        createdAt: Math.trunc(createdAt),
      });
      if (alerts.length >= MAX_ALERTS_PER_USER) break;
      continue;
    }

    if (!isCronStaticCondition(rawCondition)) continue;
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) continue;
    alerts.push({
      id,
      symbol,
      source: resolveServerAlertSource(symbol),
      alertType: 'price',
      condition: rawCondition,
      targetPrice,
      createdAt: Math.trunc(createdAt),
    });
    if (alerts.length >= MAX_ALERTS_PER_USER) break;
  }

  const triggered: ServerTriggeredRecord[] = [];
  const rawTriggered = doc?.fields?.triggered?.arrayValue?.values ?? [];
  for (const entry of rawTriggered) {
    const f = entry?.mapValue?.fields;
    if (!f) continue;
    const id = readFirestoreFieldString(f, 'id')?.trim() ?? '';
    const triggeredAt = readFirestoreFieldNumber(f, 'triggeredAt');
    const triggeredPrice = readFirestoreFieldNumber(f, 'triggeredPrice');
    const triggeredEmaValue = readFirestoreFieldNumber(f, 'triggeredEmaValue');
    if (!ALERT_ID_REGEX.test(id)) continue;
    if (triggeredAt === null || triggeredAt < 0) continue;
    if (triggeredPrice === null || triggeredPrice <= 0) continue;
    triggered.push({
      id,
      triggeredAt: Math.trunc(triggeredAt),
      triggeredPrice,
      ...(triggeredEmaValue !== null && triggeredEmaValue > 0 ? { triggeredEmaValue } : {}),
    });
    if (triggered.length >= MAX_ALERTS_PER_USER) break;
  }

  return { alerts, triggered };
}

export async function fetchAlertMirrorFromFirestore(options: {
  isValidSymbol: (symbol: string) => boolean;
  config?: FirebaseAppletClientConfig | null;
  cronSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<FirestoreAlertMirrorSnapshot | null> {
  const mirrorUrl = getAlertMirrorDocumentUrl({
    config: options.config,
    cronSecret: options.cronSecret,
  });
  if (!mirrorUrl) return null;
  const fetchFn = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchFn(mirrorUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) {
      return { alerts: [], triggered: [] };
    }
    if (!response.ok) {
      console.error('[cron] Firestore mirror GET failed:', response.status);
      return null;
    }

    const doc = (await response.json()) as {
      fields?: {
        alerts?: {
          arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> };
        };
        triggered?: {
          arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> };
        };
      };
    };

    return decodeAlertMirrorDocument(doc, options.isValidSymbol);
  } catch (err) {
    console.error('[cron] Firestore mirror GET error:', err);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function encodeAlertMirrorPatchBody(
  alerts: ReadonlyArray<MirrorAlertEntry>,
  triggered: ReadonlyArray<ServerTriggeredRecord>,
  nowMs = Date.now()
): { fields: Record<string, unknown> } {
  const trimmedAlerts = alerts.slice(0, MAX_ALERTS_PER_USER);
  const trimmedTriggered = triggered.slice(0, MAX_ALERTS_PER_USER);

  return {
    fields: {
      alerts: {
        arrayValue: {
          values: trimmedAlerts.map((a) => {
            const fields: Record<string, unknown> = {
              id: { stringValue: a.id },
              symbol: { stringValue: a.symbol },
              source: { stringValue: a.source },
              alertType: { stringValue: a.alertType },
              condition: { stringValue: a.condition },
              targetPrice: { doubleValue: a.targetPrice },
              createdAt: { integerValue: String(Math.trunc(a.createdAt)) },
            };
            if (a.alertType === 'ema' && typeof a.emaPeriod === 'number') {
              fields.emaPeriod = { integerValue: String(Math.trunc(a.emaPeriod)) };
              fields.emaTimeframe = { stringValue: a.emaTimeframe ?? '1d' };
              fields.emaTriggerOn = { stringValue: a.emaTriggerOn ?? 'candle_close' };
              if (a.condition === 'within_pct' && typeof a.withinPct === 'number') {
                fields.withinPct = { doubleValue: a.withinPct };
              }
            }
            return { mapValue: { fields } };
          }),
        },
      },
      triggered: {
        arrayValue: {
          values: trimmedTriggered.map((t) => {
            const fields: Record<string, unknown> = {
              id: { stringValue: t.id },
              triggeredAt: { integerValue: String(Math.trunc(t.triggeredAt)) },
              triggeredPrice: { doubleValue: t.triggeredPrice },
            };
            if (
              typeof t.triggeredEmaValue === 'number' &&
              Number.isFinite(t.triggeredEmaValue) &&
              t.triggeredEmaValue > 0
            ) {
              fields.triggeredEmaValue = { doubleValue: t.triggeredEmaValue };
            }
            return { mapValue: { fields } };
          }),
        },
      },
      updatedAt: { integerValue: String(Math.trunc(nowMs)) },
    },
  };
}

export async function patchAlertMirrorInFirestore(
  alerts: ReadonlyArray<MirrorAlertEntry>,
  triggered: ReadonlyArray<ServerTriggeredRecord>,
  options?: {
    config?: FirebaseAppletClientConfig | null;
    cronSecret?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<boolean> {
  const mirrorUrl = getAlertMirrorDocumentUrl({
    config: options?.config,
    cronSecret: options?.cronSecret,
  });
  if (!mirrorUrl) return false;

  const patchUrl =
    `${mirrorUrl}?updateMask.fieldPaths=alerts` +
    `&updateMask.fieldPaths=triggered` +
    `&updateMask.fieldPaths=updatedAt`;
  const body = encodeAlertMirrorPatchBody(alerts, triggered);
  const fetchFn = options?.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchFn(patchUrl, {
      method: 'PATCH',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.error('[cron] Firestore mirror PATCH failed:', response.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[cron] Firestore mirror PATCH error:', err);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export function getBriefMirrorKey(cronSecret = process.env.CRON_SECRET): string | null {
  const secret = cronSecret?.trim() ?? '';
  if (!secret) return null;
  return crypto
    .createHash('sha256')
    .update(`vinnieview-brief-mirror-v1:${secret}`, 'utf8')
    .digest('hex');
}

export function getBriefMirrorDocumentUrl(options?: {
  config?: FirebaseAppletClientConfig | null;
  cronSecret?: string;
}): string | null {
  const config = options?.config !== undefined ? options.config : getFirebaseAppletClientConfig();
  if (!config) return null;
  const mirrorKey = getBriefMirrorKey(options?.cronSecret);
  if (!mirrorKey) return null;
  return `${buildFirestoreDocumentsBaseUrl(config)}/briefMirrors/${mirrorKey}`;
}

export function decodeBriefMirrorDocument(
  doc: {
    fields?: {
      settings?: { mapValue?: { fields?: Record<string, unknown> } };
      watchlist?: { arrayValue?: { values?: Array<{ stringValue?: string }> } };
      portfolio?: {
        arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> };
      };
      updatedAt?: { integerValue?: string; doubleValue?: number };
    };
  },
  sanitizeWatchlist: (raw: unknown) => string[],
  sanitizePortfolio: (raw: unknown) => BriefPortfolioHoldingInput[],
  nowMs = Date.now()
): ServerBriefSnapshot {
  const sf = doc?.fields?.settings?.mapValue?.fields ?? {};
  const settings = sanitizeMarketBriefSettings({
    cadence: readFirestoreFieldString(sf, 'cadence') ?? undefined,
    dayOfWeek: readFirestoreFieldString(sf, 'dayOfWeek') ?? undefined,
    depth: readFirestoreFieldString(sf, 'depth') ?? undefined,
    includePortfolioPnl: readFirestoreFieldBool(sf, 'includePortfolioPnl') ?? undefined,
    includeWatchlistMovers: readFirestoreFieldBool(sf, 'includeWatchlistMovers') ?? undefined,
    includeApproachingAlerts: readFirestoreFieldBool(sf, 'includeApproachingAlerts') ?? undefined,
    approachingThresholdPct: readFirestoreFieldNumber(sf, 'approachingThresholdPct') ?? undefined,
    includeAiRecap: readFirestoreFieldBool(sf, 'includeAiRecap') ?? undefined,
  });

  const rawWatchlist = (doc?.fields?.watchlist?.arrayValue?.values ?? []).map(
    (v) => v?.stringValue ?? ''
  );
  const watchlist = sanitizeWatchlist(rawWatchlist);

  const rawPortfolio = (doc?.fields?.portfolio?.arrayValue?.values ?? []).map((entry) => {
    const f = entry?.mapValue?.fields;
    if (!f) return null;
    return {
      symbol: readFirestoreFieldString(f, 'symbol') ?? '',
      assetType: readFirestoreFieldString(f, 'assetType') ?? 'crypto',
      quantity: readFirestoreFieldNumber(f, 'quantity') ?? 0,
      avgBuyPrice: readFirestoreFieldNumber(f, 'avgBuyPrice') ?? 0,
      currency: readFirestoreFieldString(f, 'currency') ?? 'USD',
    };
  });
  const portfolio = sanitizePortfolio(rawPortfolio);
  const updatedAt = readFirestoreFieldNumber(doc?.fields ?? {}, 'updatedAt') ?? nowMs;

  return {
    settings,
    watchlist,
    portfolio,
    updatedAt: Math.trunc(updatedAt),
  };
}

export async function fetchBriefMirrorFromFirestore(options: {
  sanitizeWatchlist: (raw: unknown) => string[];
  sanitizePortfolio: (raw: unknown) => BriefPortfolioHoldingInput[];
  config?: FirebaseAppletClientConfig | null;
  cronSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<ServerBriefSnapshot | null> {
  const mirrorUrl = getBriefMirrorDocumentUrl({
    config: options.config,
    cronSecret: options.cronSecret,
  });
  if (!mirrorUrl) return null;
  const fetchFn = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchFn(mirrorUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      console.error('[brief] Firestore brief mirror GET failed:', response.status);
      return null;
    }

    const doc = (await response.json()) as {
      fields?: {
        settings?: { mapValue?: { fields?: Record<string, unknown> } };
        watchlist?: { arrayValue?: { values?: Array<{ stringValue?: string }> } };
        portfolio?: {
          arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, unknown> } }> };
        };
        updatedAt?: { integerValue?: string; doubleValue?: number };
      };
    };

    return decodeBriefMirrorDocument(doc, options.sanitizeWatchlist, options.sanitizePortfolio);
  } catch (err) {
    console.error('[brief] Firestore brief mirror GET error:', err);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function encodeBriefMirrorPatchBody(snapshot: ServerBriefSnapshot): {
  fields: Record<string, unknown>;
} {
  const s = sanitizeMarketBriefSettings(snapshot.settings);
  return {
    fields: {
      settings: {
        mapValue: {
          fields: {
            cadence: { stringValue: s.cadence },
            dayOfWeek: { stringValue: s.dayOfWeek },
            depth: { stringValue: s.depth },
            includePortfolioPnl: { booleanValue: s.includePortfolioPnl },
            includeWatchlistMovers: { booleanValue: s.includeWatchlistMovers },
            includeApproachingAlerts: { booleanValue: s.includeApproachingAlerts },
            approachingThresholdPct: { integerValue: String(s.approachingThresholdPct) },
            includeAiRecap: { booleanValue: s.includeAiRecap },
          },
        },
      },
      watchlist: {
        arrayValue: {
          values: snapshot.watchlist.slice(0, MAX_BRIEF_WATCHLIST_ITEMS).map((sym) => ({
            stringValue: sym,
          })),
        },
      },
      portfolio: {
        arrayValue: {
          values: snapshot.portfolio.slice(0, MAX_BRIEF_PORTFOLIO_ITEMS).map((h) => ({
            mapValue: {
              fields: {
                symbol: { stringValue: h.symbol },
                assetType: { stringValue: h.assetType },
                quantity: { doubleValue: h.quantity },
                avgBuyPrice: { doubleValue: h.avgBuyPrice },
                currency: { stringValue: h.currency },
              },
            },
          })),
        },
      },
      updatedAt: { integerValue: String(Math.trunc(snapshot.updatedAt)) },
    },
  };
}

export async function patchBriefMirrorInFirestore(
  snapshot: ServerBriefSnapshot,
  options?: {
    config?: FirebaseAppletClientConfig | null;
    cronSecret?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<boolean> {
  const mirrorUrl = getBriefMirrorDocumentUrl({
    config: options?.config,
    cronSecret: options?.cronSecret,
  });
  if (!mirrorUrl) return false;

  const patchUrl =
    `${mirrorUrl}?updateMask.fieldPaths=settings` +
    `&updateMask.fieldPaths=watchlist` +
    `&updateMask.fieldPaths=portfolio` +
    `&updateMask.fieldPaths=updatedAt`;
  const body = encodeBriefMirrorPatchBody(snapshot);
  const fetchFn = options?.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchFn(patchUrl, {
      method: 'PATCH',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.error('[brief] Firestore brief mirror PATCH failed:', response.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[brief] Firestore brief mirror PATCH error:', err);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
