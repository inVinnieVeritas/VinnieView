import type {
  AlertType,
  EmaAlertCondition,
  EmaAlertTriggerOn,
  PriceAlert,
  PriceAlertCondition,
  PriceAlertSource,
  StaticPriceAlertCondition,
  TimeframeInterval,
} from '../types/trading';
import {
  ALLOWED_EMA_ALERT_TIMEFRAMES,
  EMA_ALERT_TIMEFRAME_SET,
  doesQuoteSymbolMatchAlert,
  formatTimeframeBadge,
  isCronEmaCondition,
  isCronStaticCondition,
} from './cronAlerts';
import { isDexSymbol, isKrakenSymbol, isKucoinSymbol, isOkxSymbol, isStockSymbol } from './market';
import { isRatioSymbol } from './ratio';

export const ALERTS_STORAGE_KEY = 'vinnieview_alerts_v1';
export const MAX_ALERTS = 100;
export const DEFAULT_EMA_ALERT_TIMEFRAME: TimeframeInterval = '1d';
export const DEFAULT_EMA_ALERT_PERIOD = 200;
export const DEFAULT_EMA_WITHIN_PCT = 1;
export const PRIMARY_EMA_ALERT_TIMEFRAMES: readonly TimeframeInterval[] = ['1d', '1w'] as const;
export const SECONDARY_EMA_ALERT_TIMEFRAMES: readonly TimeframeInterval[] = [
  '1m',
  '5m',
  '15m',
  '1h',
  '4h',
  '1M',
] as const;

const VALID_SOURCES = new Set<PriceAlertSource>([
  'binance',
  'kraken',
  'kucoin',
  'okx',
  'dex',
  'yahoo',
  'ratio',
]);
const VALID_ALERT_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function isEmaAlert(alert: Pick<PriceAlert, 'alertType' | 'emaPeriod' | 'condition'>): boolean {
  return (
    alert.alertType === 'ema' ||
    (typeof alert.emaPeriod === 'number' && isCronEmaCondition(alert.condition))
  );
}

export function resolveDefaultEmaTimeframe(activeInterval?: TimeframeInterval): TimeframeInterval {
  if (activeInterval === '1w') return '1w';
  return '1d';
}

export function generateAlertId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `alert_${Date.now().toString(36)}_${rand}`;
}

export function resolveAlertSource(symbol: string): PriceAlertSource {
  if (isRatioSymbol(symbol)) return 'ratio';
  if (isDexSymbol(symbol)) return 'dex';
  if (isKrakenSymbol(symbol)) return 'kraken';
  if (isKucoinSymbol(symbol)) return 'kucoin';
  if (isOkxSymbol(symbol)) return 'okx';
  if (isStockSymbol(symbol)) return 'yahoo';
  return 'binance';
}

export function formatAlertConditionLabel(
  condition: PriceAlertCondition,
  withinPct?: number
): string {
  switch (condition) {
    case 'above':
    case 'crosses_above':
      return 'Crosses Above';
    case 'below':
    case 'crosses_below':
      return 'Crosses Below';
    case 'within_pct': {
      const pct =
        typeof withinPct === 'number' && Number.isFinite(withinPct) && withinPct > 0
          ? Number(withinPct.toFixed(2))
          : DEFAULT_EMA_WITHIN_PCT;
      return `Within ${pct}% of`;
    }
    case 'cross':
      return 'Crosses';
  }
}

export function formatAlertConditionShort(
  condition: PriceAlertCondition,
  withinPct?: number
): string {
  switch (condition) {
    case 'above':
    case 'crosses_above':
      return '≥';
    case 'below':
    case 'crosses_below':
      return '≤';
    case 'within_pct': {
      const pct =
        typeof withinPct === 'number' && Number.isFinite(withinPct) && withinPct > 0
          ? Number(withinPct.toFixed(2))
          : DEFAULT_EMA_WITHIN_PCT;
      return `±${pct}%`;
    }
    case 'cross':
      return '×';
  }
}

export function formatEmaAlertHeadline(
  alert: Pick<PriceAlert, 'emaPeriod' | 'emaTimeframe' | 'condition' | 'withinPct' | 'emaTriggerOn'>
): string {
  const tf = formatTimeframeBadge(alert.emaTimeframe ?? DEFAULT_EMA_ALERT_TIMEFRAME);
  const period = Math.trunc(alert.emaPeriod ?? DEFAULT_EMA_ALERT_PERIOD);
  const condLabel = formatAlertConditionLabel(alert.condition, alert.withinPct);
  const triggerLabel = alert.emaTriggerOn === 'live_price' ? 'Live' : 'Close';
  return `${tf} EMA ${period} · ${condLabel} (${triggerLabel})`;
}

export function sanitizePriceAlert(raw: unknown): PriceAlert | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const id =
    typeof obj.id === 'string' && VALID_ALERT_ID_RE.test(obj.id.trim())
      ? obj.id.trim()
      : generateAlertId();

  const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim() : '';
  if (!symbol || symbol.length > 110) return null;

  const source: PriceAlertSource =
    typeof obj.source === 'string' && VALID_SOURCES.has(obj.source as PriceAlertSource)
      ? (obj.source as PriceAlertSource)
      : resolveAlertSource(symbol);

  const alertType: AlertType =
    obj.alertType === 'ema' ||
    (obj.alertType === undefined && isCronEmaCondition(obj.condition))
      ? 'ema'
      : 'price';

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

  if (alertType === 'ema') {
    const condition: EmaAlertCondition = isCronEmaCondition(obj.condition)
      ? obj.condition
      : obj.condition === 'below'
        ? 'crosses_below'
        : 'crosses_above';

    const parsedPeriod = Number(obj.emaPeriod);
    if (!Number.isFinite(parsedPeriod) || parsedPeriod < 2 || parsedPeriod > 500) {
      return null;
    }
    const emaPeriod = Math.trunc(parsedPeriod);

    const emaTimeframe: TimeframeInterval =
      typeof obj.emaTimeframe === 'string' && EMA_ALERT_TIMEFRAME_SET.has(obj.emaTimeframe)
        ? (obj.emaTimeframe as TimeframeInterval)
        : DEFAULT_EMA_ALERT_TIMEFRAME;

    const emaTriggerOn: EmaAlertTriggerOn =
      obj.emaTriggerOn === 'live_price' ? 'live_price' : 'candle_close';

    let withinPct: number | undefined;
    if (condition === 'within_pct') {
      const parsedPct = Number(obj.withinPct);
      withinPct =
        Number.isFinite(parsedPct) && parsedPct >= 0.05 && parsedPct <= 25
          ? Number(parsedPct.toFixed(2))
          : DEFAULT_EMA_WITHIN_PCT;
    }

    const parsedTarget = Number(obj.targetPrice);
    const targetPrice =
      Number.isFinite(parsedTarget) && parsedTarget >= 0 && parsedTarget <= 1_000_000_000_000
        ? parsedTarget
        : 0;

    const parsedLastEma =
      obj.lastEmaValue !== null && obj.lastEmaValue !== undefined ? Number(obj.lastEmaValue) : NaN;
    const lastEmaValue =
      Number.isFinite(parsedLastEma) && parsedLastEma > 0 && parsedLastEma <= 1_000_000_000_000
        ? parsedLastEma
        : targetPrice > 0
          ? targetPrice
          : null;

    return {
      id,
      symbol,
      source,
      alertType: 'ema',
      condition,
      targetPrice: lastEmaValue ?? targetPrice,
      emaPeriod,
      emaTimeframe,
      emaTriggerOn,
      ...(withinPct !== undefined ? { withinPct } : {}),
      ...(lastEmaValue !== null ? { lastEmaValue } : {}),
      ...(rawNote ? { note: rawNote } : {}),
      active,
      triggeredAt,
      createdAt,
      updatedAt,
    };
  }

  const condition: StaticPriceAlertCondition = isCronStaticCondition(obj.condition)
    ? obj.condition
    : 'above';

  const targetPrice = Number(obj.targetPrice);
  if (!Number.isFinite(targetPrice) || targetPrice <= 0 || targetPrice > 1_000_000_000_000) {
    return null;
  }

  return {
    id,
    symbol,
    source,
    alertType: 'price',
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
 * Evaluates whether a static active price alert should trigger based on the latest price
 * and optionally the previous observed price for the symbol.
 * Dynamic EMA alerts are evaluated separately via `evaluateEmaAlertOnBars`.
 */
export function evaluatePriceAlertTrigger(
  alert: PriceAlert,
  previousPrice: number | null,
  currentPrice: number,
  quoteSymbol?: string | null
): boolean {
  if (!alert.active) return false;
  if (isEmaAlert(alert)) return false;
  if (quoteSymbol !== undefined && !doesQuoteSymbolMatchAlert(alert.symbol, quoteSymbol)) {
    return false;
  }
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return false;
  if (!Number.isFinite(alert.targetPrice) || alert.targetPrice <= 0) return false;

  if (alert.condition === 'above') {
    return currentPrice >= alert.targetPrice;
  }

  if (alert.condition === 'below') {
    return currentPrice <= alert.targetPrice;
  }

  if (alert.condition !== 'cross') return false;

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
): StaticPriceAlertCondition {
  if (!currentPrice || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return 'above';
  }
  return targetPrice < currentPrice ? 'below' : 'above';
}

export { ALLOWED_EMA_ALERT_TIMEFRAMES };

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
