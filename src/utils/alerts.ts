import type {
  PriceAlert,
  PriceAlertCondition,
  PriceAlertSource,
} from '../types/trading';
import { isDexSymbol, isOkxSymbol, isStockSymbol } from './market';

export const ALERTS_STORAGE_KEY = 'vinnieview_alerts_v1';
export const MAX_ALERTS = 100;

const VALID_CONDITIONS = new Set<PriceAlertCondition>(['above', 'below', 'cross']);
const VALID_SOURCES = new Set<PriceAlertSource>(['binance', 'okx', 'dex', 'yahoo']);
const VALID_ALERT_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function generateAlertId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `alert_${Date.now().toString(36)}_${rand}`;
}

export function resolveAlertSource(symbol: string): PriceAlertSource {
  if (isDexSymbol(symbol)) return 'dex';
  if (isOkxSymbol(symbol)) return 'okx';
  if (isStockSymbol(symbol)) return 'yahoo';
  return 'binance';
}

export function formatAlertConditionLabel(condition: PriceAlertCondition): string {
  switch (condition) {
    case 'above':
      return 'Crosses Above';
    case 'below':
      return 'Crosses Below';
    case 'cross':
      return 'Crosses';
  }
}

export function formatAlertConditionShort(condition: PriceAlertCondition): string {
  switch (condition) {
    case 'above':
      return '≥';
    case 'below':
      return '≤';
    case 'cross':
      return '×';
  }
}

export function sanitizePriceAlert(raw: unknown): PriceAlert | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const id = typeof obj.id === 'string' && VALID_ALERT_ID_RE.test(obj.id.trim())
    ? obj.id.trim()
    : generateAlertId();

  const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim() : '';
  if (!symbol || symbol.length > 110) return null;

  const source: PriceAlertSource =
    typeof obj.source === 'string' && VALID_SOURCES.has(obj.source as PriceAlertSource)
      ? (obj.source as PriceAlertSource)
      : resolveAlertSource(symbol);

  const condition: PriceAlertCondition =
    typeof obj.condition === 'string' && VALID_CONDITIONS.has(obj.condition as PriceAlertCondition)
      ? (obj.condition as PriceAlertCondition)
      : 'above';

  const targetPrice = Number(obj.targetPrice);
  if (!Number.isFinite(targetPrice) || targetPrice <= 0 || targetPrice > 1_000_000_000_000) {
    return null;
  }

  const rawNote = typeof obj.note === 'string' ? obj.note.trim().slice(0, 200) : '';
  const active = typeof obj.active === 'boolean' ? obj.active : true;

  let triggeredAt: number | null = null;
  if (obj.triggeredAt !== null && obj.triggeredAt !== undefined) {
    const parsedTrig = Number(obj.triggeredAt);
    if (Number.isFinite(parsedTrig) && parsedTrig >= 0 && parsedTrig <= 9_999_999_999_999) {
      triggeredAt = Math.trunc(parsedTrig);
    }
  }

  const now = Date.now();
  const parsedCreated = Number(obj.createdAt);
  const createdAt =
    Number.isFinite(parsedCreated) && parsedCreated > 0 ? Math.trunc(parsedCreated) : now;
  const parsedUpdated = Number(obj.updatedAt);
  const updatedAt =
    Number.isFinite(parsedUpdated) && parsedUpdated > 0 ? Math.trunc(parsedUpdated) : createdAt;

  return {
    id,
    symbol,
    source,
    condition,
    targetPrice,
    ...(rawNote ? { note: rawNote } : {}),
    active,
    triggeredAt,
    createdAt,
    updatedAt,
  };
}

export function sanitizeAlertsList(raw: unknown): PriceAlert[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleaned: PriceAlert[] = [];
  for (const item of raw) {
    const alert = sanitizePriceAlert(item);
    if (!alert || seen.has(alert.id)) continue;
    seen.add(alert.id);
    cleaned.push(alert);
    if (cleaned.length >= MAX_ALERTS) break;
  }
  return cleaned.sort((a, b) => b.createdAt - a.createdAt);
}

export function loadLocalAlerts(): PriceAlert[] {
  try {
    const raw = localStorage.getItem(ALERTS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeAlertsList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveLocalAlerts(alerts: PriceAlert[]): void {
  try {
    localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(sanitizeAlertsList(alerts)));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Evaluates whether an active price alert should trigger based on the latest price
 * and optionally the previous observed price for the symbol.
 */
export function evaluatePriceAlertTrigger(
  alert: PriceAlert,
  previousPrice: number | null,
  currentPrice: number
): boolean {
  if (!alert.active) return false;
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return false;
  if (!Number.isFinite(alert.targetPrice) || alert.targetPrice <= 0) return false;

  if (alert.condition === 'above') {
    return currentPrice >= alert.targetPrice;
  }

  if (alert.condition === 'below') {
    return currentPrice <= alert.targetPrice;
  }

  // 'cross': fires when price crosses target from either side, or lands squarely on target
  if (previousPrice === null || !Number.isFinite(previousPrice) || previousPrice <= 0) {
    const relDiff = Math.abs(currentPrice - alert.targetPrice) / alert.targetPrice;
    return relDiff <= 0.0001;
  }

  const crossedUp = previousPrice < alert.targetPrice && currentPrice >= alert.targetPrice;
  const crossedDown = previousPrice > alert.targetPrice && currentPrice <= alert.targetPrice;
  return crossedUp || crossedDown;
}

export function mergeAlerts(localAlerts: PriceAlert[], cloudAlerts: PriceAlert[]): PriceAlert[] {
  const map = new Map<string, PriceAlert>();
  for (const alert of cloudAlerts) {
    map.set(alert.id, alert);
  }
  for (const alert of localAlerts) {
    const existing = map.get(alert.id);
    if (!existing || alert.updatedAt > existing.updatedAt) {
      map.set(alert.id, alert);
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_ALERTS);
}

export function inferDefaultAlertCondition(
  targetPrice: number,
  currentPrice?: number | null
): PriceAlertCondition {
  if (!currentPrice || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return 'above';
  }
  return targetPrice < currentPrice ? 'below' : 'above';
}

/**
 * Reconciles an incoming Firestore onSnapshot alerts list with any locally in-flight
 * alert writes/deletes so cross-device updates apply immediately on the chart without
 * snapping back an active local drag or edit before its Firestore write commits.
 */
export function reconcileRemoteAlerts(
  remoteAlerts: PriceAlert[],
  pendingUpdates: ReadonlyMap<string, PriceAlert>,
  pendingDeletes: ReadonlySet<string>
): PriceAlert[] {
  const byId = new Map<string, PriceAlert>();

  for (const remote of remoteAlerts) {
    if (pendingDeletes.has(remote.id)) continue;
    const pending = pendingUpdates.get(remote.id);
    byId.set(remote.id, pending ?? remote);
  }

  for (const [id, pending] of pendingUpdates.entries()) {
    if (pendingDeletes.has(id)) continue;
    if (!byId.has(id)) {
      byId.set(id, pending);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_ALERTS);
}

