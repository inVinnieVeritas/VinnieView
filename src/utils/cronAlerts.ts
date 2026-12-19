export type CronAlertType = 'price' | 'ema';
export type CronStaticAlertCondition = 'above' | 'below' | 'cross';
export type CronEmaAlertCondition = 'crosses_above' | 'crosses_below' | 'within_pct';
export type CronAlertCondition = CronStaticAlertCondition | CronEmaAlertCondition;
export type CronAlertTriggerOn = 'candle_close' | 'live_price';
export type CronAlertTimeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w' | '1M';
export type CronAlertSource = 'binance' | 'kraken' | 'kucoin' | 'okx' | 'dex' | 'yahoo' | 'ratio';

export const ALLOWED_EMA_ALERT_TIMEFRAMES: readonly CronAlertTimeframe[] = [
  '1m',
  '5m',
  '15m',
  '1h',
  '4h',
  '1d',
  '1w',
  '1M',
] as const;

export const EMA_ALERT_TIMEFRAME_SET = new Set<string>(ALLOWED_EMA_ALERT_TIMEFRAMES);

export interface EvaluableAlert {
  active: boolean;
  triggered?: boolean;
  triggeredAt?: number | null;
  condition: CronAlertCondition;
  targetPrice: number;
}

export interface EmaBarPoint {
  timestamp: number;
  close: number;
}

export interface EvaluableEmaAlert {
  active: boolean;
  triggered?: boolean;
  triggeredAt?: number | null;
  condition: CronEmaAlertCondition;
  emaPeriod: number;
  emaTimeframe: CronAlertTimeframe;
  emaTriggerOn: CronAlertTriggerOn;
  withinPct?: number;
  createdAt?: number;
}

export interface EmaEvaluationResult {
  triggered: boolean;
  emaValue: number | null;
  evaluatedPrice: number | null;
  evaluatedBarTime: number | null;
  distancePct: number | null;
}

const BINANCE_COMPACT_RE = /^[A-Z0-9]{1,16}(USDT|USDC|EUR)$/;
const BINANCE_SLASH_RE = /^([A-Z0-9]{1,16})\/(USDT|USDC|EUR|USD)$/;
const KRAKEN_CANONICAL_RE = /^KRAKEN:([A-Z0-9]{1,20})-(USD|USDT|USDC|EUR)$/;
const KUCOIN_CANONICAL_RE = /^KUCOIN:([A-Z0-9]{1,20})-(USDT|USDC|EUR)$/;
const OKX_CANONICAL_RE = /^OKX:([A-Z0-9]{1,20})-(USDT|USDC|EUR)$/;
const DEX_CANONICAL_RE =
  /^DEX:(solana|eth|base|arbitrum|bsc|polygon|avax|optimism|sui|ton):([A-Z0-9]{1,16}):([a-zA-Z0-9]{20,66})$/;

const DEX_CHAIN_SHORT_LABELS: Record<string, string> = {
  solana: 'SOL',
  eth: 'ETH',
  base: 'BASE',
  arbitrum: 'ARB',
  bsc: 'BSC',
  polygon: 'POL',
  avax: 'AVAX',
  optimism: 'OP',
  sui: 'SUI',
  ton: 'TON',
};

export function isCronEmaCondition(value: unknown): value is CronEmaAlertCondition {
  return value === 'crosses_above' || value === 'crosses_below' || value === 'within_pct';
}

export function isCronStaticCondition(value: unknown): value is CronStaticAlertCondition {
  return value === 'above' || value === 'below' || value === 'cross';
}

export function isCronAlertTimeframe(value: unknown): value is CronAlertTimeframe {
  return typeof value === 'string' && EMA_ALERT_TIMEFRAME_SET.has(value);
}

export function getTimeframeDurationMs(timeframe: CronAlertTimeframe): number {
  switch (timeframe) {
    case '1m':
      return 60_000;
    case '5m':
      return 5 * 60_000;
    case '15m':
      return 15 * 60_000;
    case '1h':
      return 60 * 60_000;
    case '4h':
      return 4 * 60 * 60_000;
    case '1d':
      return 24 * 60 * 60_000;
    case '1w':
      return 7 * 24 * 60 * 60_000;
    case '1M':
      return 30 * 24 * 60 * 60_000;
  }
}

export function formatTimeframeBadge(timeframe: CronAlertTimeframe): string {
  switch (timeframe) {
    case '1d':
      return '1D';
    case '1w':
      return '1W';
    case '1M':
      return '1M';
    default:
      return timeframe;
  }
}

export const ALERT_OUTLIER_DEVIATION_THRESHOLD = 0.1; // 10%
export const ALERT_SPOT_CONFIRM_MAX_DISAGREEMENT = 0.05; // 5%
export const ALERT_EMA_CLOSE_MAX_DISAGREEMENT = 0.35; // 35% sanity bound for candle-close EMA vs live spot
export const ALERT_SPOT_REJECTION_COOLDOWN_MS = 30_000; // 30s per-alert cooldown after a rejected spot check

export function resolveServerAlertSource(symbol: string): CronAlertSource {
  const trimmed = symbol.trim();
  if (trimmed.toUpperCase().startsWith('RATIO:')) return 'ratio';
  if (DEX_CANONICAL_RE.test(trimmed)) return 'dex';
  const upper = trimmed.toUpperCase();
  if (KRAKEN_CANONICAL_RE.test(upper)) return 'kraken';
  if (KUCOIN_CANONICAL_RE.test(upper)) return 'kucoin';
  if (OKX_CANONICAL_RE.test(upper)) return 'okx';
  if (BINANCE_COMPACT_RE.test(upper) || BINANCE_SLASH_RE.test(upper)) return 'binance';
  return 'yahoo';
}

/**
 * Normalizes any alert or quote symbol into a strict venue-preserving canonical key
 * so different assets or venues never collide (e.g., BTCUSDT !== BNBUSDT, BTCUSDT !== OKX:BTC-USDT).
 */
export function normalizeAlertSymbolKey(symbol: string | null | undefined): string {
  if (typeof symbol !== 'string') return '';
  const trimmed = symbol.trim();
  if (!trimmed) return '';

  if (/^ratio:/i.test(trimmed)) {
    const rest = trimmed.slice(6);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      const a = normalizeAlertSymbolKey(rest.slice(0, slashIdx));
      const b = normalizeAlertSymbolKey(rest.slice(slashIdx + 1));
      if (a && b) return `RATIO:${a}/${b}`;
    }
    return trimmed.toUpperCase();
  }

  if (/^dex:/i.test(trimmed)) {
    const parts = trimmed.split(':');
    if (parts.length >= 4) {
      const chain = parts[1].trim().toLowerCase();
      const ticker = parts[2].trim().toUpperCase();
      const pool = parts.slice(3).join(':').trim();
      return `DEX:${chain}:${ticker}:${pool}`;
    }
  }

  const upper = trimmed.toUpperCase();
  if (
    upper.startsWith('KRAKEN:') ||
    upper.startsWith('KUCOIN:') ||
    upper.startsWith('OKX:')
  ) {
    return upper;
  }

  const slashMatch = BINANCE_SLASH_RE.exec(upper);
  if (slashMatch) {
    const base = slashMatch[1] === 'XBT' ? 'BTC' : slashMatch[1];
    const quote = slashMatch[2] === 'USD' ? 'USDT' : slashMatch[2];
    return `${base}${quote}`;
  }

  return upper;
}

export function doesQuoteSymbolMatchAlert(
  alertSymbol: string | null | undefined,
  quoteSymbol: string | null | undefined
): boolean {
  const a = normalizeAlertSymbolKey(alertSymbol);
  const q = normalizeAlertSymbolKey(quoteSymbol);
  return Boolean(a && q && a === q);
}

export function computeRelativePriceDeviation(
  candidatePrice: number,
  referencePrice: number | null | undefined
): number | null {
  if (
    !Number.isFinite(candidatePrice) ||
    candidatePrice <= 0 ||
    typeof referencePrice !== 'number' ||
    !Number.isFinite(referencePrice) ||
    referencePrice <= 0
  ) {
    return null;
  }
  return Math.abs(candidatePrice - referencePrice) / referencePrice;
}

export type SpotConfirmationReason =
  | 'invalid_price'
  | 'last_price_deviation'
  | 'target_deviation'
  | 'missing_history'
  | null;

export interface SpotConfirmationDecision {
  required: boolean;
  reason: SpotConfirmationReason;
  deviationFromTarget: number | null;
  deviationFromLast: number | null;
}

export function needsFreshSpotConfirmation(params: {
  candidatePrice: number;
  targetPrice?: number | null;
  lastValidPrice?: number | null;
  threshold?: number;
  requireWhenHistoryMissing?: boolean;
}): SpotConfirmationDecision {
  const threshold =
    typeof params.threshold === 'number' && Number.isFinite(params.threshold) && params.threshold > 0
      ? params.threshold
      : ALERT_OUTLIER_DEVIATION_THRESHOLD;

  if (!Number.isFinite(params.candidatePrice) || params.candidatePrice <= 0) {
    return {
      required: true,
      reason: 'invalid_price',
      deviationFromTarget: null,
      deviationFromLast: null,
    };
  }

  const deviationFromTarget = computeRelativePriceDeviation(
    params.candidatePrice,
    params.targetPrice
  );
  const deviationFromLast = computeRelativePriceDeviation(
    params.candidatePrice,
    params.lastValidPrice
  );

  if (deviationFromLast !== null && deviationFromLast > threshold) {
    return {
      required: true,
      reason: 'last_price_deviation',
      deviationFromTarget,
      deviationFromLast,
    };
  }

  if (deviationFromTarget !== null && deviationFromTarget > threshold) {
    return {
      required: true,
      reason: 'target_deviation',
      deviationFromTarget,
      deviationFromLast,
    };
  }

  if (
    params.requireWhenHistoryMissing &&
    (typeof params.lastValidPrice !== 'number' ||
      !Number.isFinite(params.lastValidPrice) ||
      params.lastValidPrice <= 0)
  ) {
    return {
      required: true,
      reason: 'missing_history',
      deviationFromTarget,
      deviationFromLast,
    };
  }

  return {
    required: false,
    reason: null,
    deviationFromTarget,
    deviationFromLast,
  };
}

export interface ConfirmedSpotValidationResult {
  confirmed: boolean;
  effectivePrice: number | null;
  reason:
    | 'confirmed'
    | 'spot_check_unavailable'
    | 'invalid_inputs'
    | 'spot_price_mismatch'
    | 'spot_condition_not_met';
  disagreementPct: number | null;
}

/**
 * Validates a candidate alert trigger against a freshly fetched single-symbol exchange spot price.
 * Always fails closed if the spot price is unavailable, disagrees sharply with the candidate price,
 * or does not satisfy the alert's trigger condition.
 */
export function validateConfirmedSpotTrigger(params: {
  alertType: CronAlertType;
  condition: CronAlertCondition;
  targetPrice: number;
  candidatePrice: number;
  confirmedSpotPrice: number | null;
  previousPrice?: number | null;
  withinPct?: number;
  emaTriggerOn?: CronAlertTriggerOn;
  maxDisagreementPct?: number;
}): ConfirmedSpotValidationResult {
  const {
    alertType,
    condition,
    targetPrice,
    candidatePrice,
    confirmedSpotPrice,
    previousPrice = null,
    withinPct,
    emaTriggerOn,
  } = params;

  if (
    !Number.isFinite(targetPrice) ||
    targetPrice <= 0 ||
    !Number.isFinite(candidatePrice) ||
    candidatePrice <= 0
  ) {
    return {
      confirmed: false,
      effectivePrice: null,
      reason: 'invalid_inputs',
      disagreementPct: null,
    };
  }

  if (
    confirmedSpotPrice === null ||
    !Number.isFinite(confirmedSpotPrice) ||
    confirmedSpotPrice <= 0
  ) {
    return {
      confirmed: false,
      effectivePrice: null,
      reason: 'spot_check_unavailable',
      disagreementPct: null,
    };
  }

  const maxDisagreement =
    typeof params.maxDisagreementPct === 'number' &&
    Number.isFinite(params.maxDisagreementPct) &&
    params.maxDisagreementPct > 0
      ? params.maxDisagreementPct
      : alertType === 'ema' && emaTriggerOn === 'candle_close'
        ? ALERT_EMA_CLOSE_MAX_DISAGREEMENT
        : ALERT_SPOT_CONFIRM_MAX_DISAGREEMENT;

  const disagreementPct = computeRelativePriceDeviation(candidatePrice, confirmedSpotPrice);
  if (disagreementPct === null || disagreementPct > maxDisagreement) {
    return {
      confirmed: false,
      effectivePrice: null,
      reason: 'spot_price_mismatch',
      disagreementPct,
    };
  }

  if (alertType === 'ema') {
    if (emaTriggerOn === 'candle_close') {
      return {
        confirmed: true,
        effectivePrice: candidatePrice,
        reason: 'confirmed',
        disagreementPct,
      };
    }

    const tolPct =
      typeof withinPct === 'number' && Number.isFinite(withinPct) && withinPct > 0 ? withinPct : 1;
    let met = false;
    if (condition === 'crosses_above') {
      met = confirmedSpotPrice >= targetPrice;
    } else if (condition === 'crosses_below') {
      met = confirmedSpotPrice <= targetPrice;
    } else if (condition === 'within_pct') {
      met = (Math.abs(confirmedSpotPrice - targetPrice) / targetPrice) * 100 <= tolPct;
    }

    return met
      ? {
          confirmed: true,
          effectivePrice: confirmedSpotPrice,
          reason: 'confirmed',
          disagreementPct,
        }
      : {
          confirmed: false,
          effectivePrice: null,
          reason: 'spot_condition_not_met',
          disagreementPct,
        };
  }

  let met = false;
  if (condition === 'above') {
    met = confirmedSpotPrice >= targetPrice;
  } else if (condition === 'below') {
    met = confirmedSpotPrice <= targetPrice;
  } else if (condition === 'cross') {
    if (previousPrice !== null && Number.isFinite(previousPrice) && previousPrice > 0) {
      const crossedUp = previousPrice < targetPrice && confirmedSpotPrice >= targetPrice;
      const crossedDown = previousPrice > targetPrice && confirmedSpotPrice <= targetPrice;
      met = crossedUp || crossedDown;
    } else {
      met = Math.abs(confirmedSpotPrice - targetPrice) / targetPrice <= 0.005;
    }
  }

  return met
    ? {
        confirmed: true,
        effectivePrice: confirmedSpotPrice,
        reason: 'confirmed',
        disagreementPct,
      }
    : {
        confirmed: false,
        effectivePrice: null,
        reason: 'spot_condition_not_met',
        disagreementPct,
      };
}

const KRAKEN_LEGACY_ASSET_ALIASES: Record<string, string> = {
  XBT: 'BTC',
  XXBT: 'BTC',
  XDG: 'DOGE',
  XXDG: 'DOGE',
  XETH: 'ETH',
  XXMR: 'XMR',
  XLTC: 'LTC',
  XXRP: 'XRP',
  XETC: 'ETC',
  XXLM: 'XLM',
  XZEC: 'ZEC',
  XREP: 'REP',
  XMLN: 'MLN',
  ZUSD: 'USD',
  ZEUR: 'EUR',
  ZGBP: 'GBP',
  ZCAD: 'CAD',
  ZJPY: 'JPY',
  ZAUD: 'AUD',
};

function normalizeKrakenAssetToken(token: string): string {
  const upper = token.trim().toUpperCase();
  return KRAKEN_LEGACY_ASSET_ALIASES[upper] ?? upper;
}

function normalizeKrakenUpstreamPair(rawKey: string): string | null {
  const upper = rawKey.trim().toUpperCase();
  if (!upper) return null;

  const slashOrDash = /^([A-Z0-9]{1,12})[/-]([A-Z0-9]{2,6})$/.exec(upper);
  if (slashOrDash) {
    const base = normalizeKrakenAssetToken(slashOrDash[1]);
    const quote = normalizeKrakenAssetToken(slashOrDash[2]);
    return `${base}-${quote}`;
  }

  for (const quoteSuffix of ['ZUSD', 'ZEUR', 'USDT', 'USDC', 'USD', 'EUR']) {
    if (upper.endsWith(quoteSuffix) && upper.length > quoteSuffix.length) {
      const rawBase = upper.slice(0, -quoteSuffix.length);
      const base = normalizeKrakenAssetToken(rawBase);
      const quote = normalizeKrakenAssetToken(quoteSuffix);
      return `${base}-${quote}`;
    }
  }
  return null;
}

/**
 * Verifies that an upstream single-symbol spot response matches the requested venue symbol,
 * mapping each exchange's native ticker conventions (Kraken pair aliases like XXBTZUSD,
 * OKX instId, Binance compact symbol, DEX pool address, and Yahoo continuous futures).
 */
export function verifyUpstreamSpotSymbolMatch(params: {
  source: CronAlertSource;
  requestedSymbol: string;
  upstreamSymbol?: string | null;
  expectedUpstreamKeys?: readonly string[];
}): boolean {
  const { source, requestedSymbol, upstreamSymbol, expectedUpstreamKeys } = params;
  const reqNorm = normalizeAlertSymbolKey(requestedSymbol);
  if (!reqNorm) return false;

  const cleanUpstream = typeof upstreamSymbol === 'string' ? upstreamSymbol.trim() : '';

  if (source === 'kucoin') {
    if (!cleanUpstream) return true; // KuCoin level1 endpoint omits symbol field in payload
    return `KUCOIN:${cleanUpstream.toUpperCase()}` === reqNorm;
  }

  if (!cleanUpstream) return false;

  if (expectedUpstreamKeys && expectedUpstreamKeys.length > 0) {
    const upLower = cleanUpstream.toLowerCase();
    for (const key of expectedUpstreamKeys) {
      if (key && key.trim().toLowerCase() === upLower) {
        return true;
      }
    }
  }

  if (source === 'binance') {
    return cleanUpstream.toUpperCase() === reqNorm;
  }

  if (source === 'okx') {
    return `OKX:${cleanUpstream.toUpperCase()}` === reqNorm;
  }

  if (source === 'kraken') {
    const match = KRAKEN_CANONICAL_RE.exec(reqNorm);
    if (!match) return false;
    const expectedPair = `${normalizeKrakenAssetToken(match[1])}-${normalizeKrakenAssetToken(match[2])}`;
    const parsedUpstream = normalizeKrakenUpstreamPair(cleanUpstream);
    return parsedUpstream === expectedPair;
  }

  if (source === 'dex') {
    const match = DEX_CANONICAL_RE.exec(reqNorm);
    if (!match) return false;
    return match[3].toLowerCase() === cleanUpstream.toLowerCase();
  }

  if (source === 'yahoo') {
    const upUpper = cleanUpstream.toUpperCase();
    if (upUpper === reqNorm) return true;
    // Continuous futures mapping: ES1! -> ES=F
    const futMatch = /^([A-Z0-9]{1,8})1!$/.exec(reqNorm);
    if (futMatch && upUpper === `${futMatch[1]}=F`) {
      return true;
    }
    return false;
  }

  return cleanUpstream.toUpperCase() === reqNorm;
}

export function isLivePricePlausibleForBars(
  livePrice: number | null | undefined,
  bars: readonly EmaBarPoint[],
  maxDeviation = ALERT_OUTLIER_DEVIATION_THRESHOLD
): boolean {
  if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
    return false;
  }
  if (!Array.isArray(bars) || bars.length === 0) return true;
  const lastClose = bars[bars.length - 1]?.close;
  if (typeof lastClose !== 'number' || !Number.isFinite(lastClose) || lastClose <= 0) {
    return true;
  }
  const dev = computeRelativePriceDeviation(livePrice, lastClose);
  return dev !== null && dev <= maxDeviation;
}

export function escapeTelegramHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatTelegramPrice(price: number): string {
  if (!Number.isFinite(price)) return '0';
  const abs = Math.abs(price);
  let decimals = 2;
  if (abs === 0) decimals = 2;
  else if (abs < 0.0001) decimals = 8;
  else if (abs < 0.01) decimals = 6;
  else if (abs < 1) decimals = 4;
  else if (abs < 100) decimals = 3;
  else decimals = 2;

  return price.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(2, decimals),
    maximumFractionDigits: decimals,
  });
}

export function formatTelegramSymbolLabel(symbol: string): string {
  const trimmed = symbol.trim();
  if (trimmed.toUpperCase().startsWith('RATIO:')) {
    const rest = trimmed.slice(6);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      const a = formatTelegramSymbolLabel(rest.slice(0, slashIdx));
      const b = formatTelegramSymbolLabel(rest.slice(slashIdx + 1));
      return `${a} / ${b}`;
    }
  }
  const dexMatch = DEX_CANONICAL_RE.exec(trimmed);
  if (dexMatch) {
    const chainLabel = DEX_CHAIN_SHORT_LABELS[dexMatch[1]] ?? dexMatch[1].toUpperCase();
    return `${dexMatch[2]} (${chainLabel} DEX)`;
  }

  const upper = trimmed.toUpperCase();
  const krakenMatch = KRAKEN_CANONICAL_RE.exec(upper);
  if (krakenMatch) {
    return `${krakenMatch[1]}/${krakenMatch[2]} (Kraken)`;
  }

  const kucoinMatch = KUCOIN_CANONICAL_RE.exec(upper);
  if (kucoinMatch) {
    return `${kucoinMatch[1]}/${kucoinMatch[2]} (KuCoin)`;
  }

  const okxMatch = OKX_CANONICAL_RE.exec(upper);
  if (okxMatch) {
    return `${okxMatch[1]}/${okxMatch[2]} (OKX)`;
  }

  if (BINANCE_SLASH_RE.test(upper)) {
    return upper;
  }

  const binanceMatch = /^([A-Z0-9]{1,16})(USDT|USDC|EUR)$/.exec(upper);
  if (binanceMatch) {
    return `${binanceMatch[1]}/${binanceMatch[2]}`;
  }

  return upper;
}

export function formatConditionVerb(condition: CronAlertCondition, withinPct?: number): string {
  switch (condition) {
    case 'above':
    case 'crosses_above':
      return 'crossed above';
    case 'below':
    case 'crosses_below':
      return 'crossed below';
    case 'within_pct': {
      const pct =
        typeof withinPct === 'number' && Number.isFinite(withinPct) && withinPct > 0
          ? Number(withinPct.toFixed(2))
          : 1;
      return `moved within ${pct}% of`;
    }
    case 'cross':
      return 'crossed';
  }
}

/**
 * Standard Exponential Moving Average (SMA-seeded, k = 2 / (period + 1)),
 * matching TradingView and klinecharts EMA calculation.
 */
export function computeEmaSeries(closes: readonly number[], period: number): Array<number | null> {
  const n = Math.trunc(period);
  if (!Number.isFinite(n) || n < 2 || closes.length === 0) {
    return closes.map(() => null);
  }
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length < n) return out;

  let seedSum = 0;
  for (let i = 0; i < n; i++) {
    const c = closes[i];
    if (!Number.isFinite(c) || c <= 0) return out;
    seedSum += c;
  }

  let ema = seedSum / n;
  out[n - 1] = ema;
  const k = 2 / (n + 1);

  for (let i = n; i < closes.length; i++) {
    const c = closes[i];
    if (!Number.isFinite(c) || c <= 0) {
      out[i] = ema;
      continue;
    }
    ema = c * k + ema * (1 - k);
    out[i] = ema;
  }

  return out;
}

/**
 * Computes the latest dynamic EMA value from historical bars, optionally
 * incorporating a live streaming price into the latest candle.
 */
export function getLatestEmaValue(
  bars: readonly EmaBarPoint[],
  period: number,
  livePrice?: number | null
): number | null {
  const n = Math.trunc(period);
  if (!Number.isFinite(n) || n < 2 || bars.length < n) return null;

  const closes = bars.map((b) => b.close);
  if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0 && closes.length > 0) {
    closes[closes.length - 1] = livePrice;
  }

  const series = computeEmaSeries(closes, n);
  const last = series[series.length - 1];
  return typeof last === 'number' && Number.isFinite(last) && last > 0 ? last : null;
}

/**
 * Evaluates a dynamic timeframe-aware EMA alert against historical OHLC bars
 * (and optional live streaming price / previous observed price).
 *
 * - `candle_close`: Evaluates the most recently CLOSED candle of `emaTimeframe`
 *   (skipping an in-progress forming bar), and requires that candle to have closed
 *   at or after `alert.createdAt` so freshly created alerts wait for a real close.
 * - `live_price`: Evaluates the live price against the live EMA value (recomputing
 *   the current candle's EMA with `livePrice`), detecting real-time crosses or
 *   `within_pct` proximity.
 */
export function evaluateEmaAlertOnBars(
  alert: EvaluableEmaAlert,
  bars: readonly EmaBarPoint[],
  options: {
    nowMs?: number;
    livePrice?: number | null;
    previousObservedPrice?: number | null;
  } = {}
): EmaEvaluationResult {
  const empty: EmaEvaluationResult = {
    triggered: false,
    emaValue: null,
    evaluatedPrice: null,
    evaluatedBarTime: null,
    distancePct: null,
  };

  const period = Math.trunc(alert.emaPeriod);
  if (!Number.isFinite(period) || period < 2 || period > 500) return empty;
  if (!Array.isArray(bars) || bars.length < period + 1) return empty;

  const nowMs = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const intervalMs = getTimeframeDurationMs(alert.emaTimeframe);
  const livePrice =
    typeof options.livePrice === 'number' && Number.isFinite(options.livePrice) && options.livePrice > 0
      ? options.livePrice
      : null;
  const previousObservedPrice =
    typeof options.previousObservedPrice === 'number' &&
    Number.isFinite(options.previousObservedPrice) &&
    options.previousObservedPrice > 0
      ? options.previousObservedPrice
      : null;

  const closes = bars.map((b) => b.close);
  if (alert.emaTriggerOn === 'live_price' && livePrice !== null) {
    closes[closes.length - 1] = livePrice;
  }

  const emaSeries = computeEmaSeries(closes, period);
  const latestIdx = bars.length - 1;
  const latestEma = emaSeries[latestIdx];
  const latestPrice = closes[latestIdx];
  const latestDistancePct =
    latestEma !== null && latestEma > 0 && Number.isFinite(latestPrice)
      ? ((latestPrice - latestEma) / latestEma) * 100
      : null;

  const canTrigger =
    alert.active &&
    alert.triggered !== true &&
    (alert.triggeredAt === null || alert.triggeredAt === undefined);

  const withinPct =
    typeof alert.withinPct === 'number' && Number.isFinite(alert.withinPct) && alert.withinPct > 0
      ? alert.withinPct
      : 1;

  if (alert.emaTriggerOn === 'candle_close') {
    const lastBar = bars[latestIdx];
    const lastBarStillOpen = nowMs < lastBar.timestamp + intervalMs;
    const closedIdx = lastBarStillOpen ? latestIdx - 1 : latestIdx;
    const prevIdx = closedIdx - 1;

    if (prevIdx < 0) {
      return {
        triggered: false,
        emaValue: latestEma,
        evaluatedPrice: latestPrice,
        evaluatedBarTime: lastBar.timestamp,
        distancePct: latestDistancePct,
      };
    }

    const closedBar = bars[closedIdx];
    const prevBar = bars[prevIdx];
    const closedEma = emaSeries[closedIdx];
    const prevEma = emaSeries[prevIdx];

    if (closedEma === null || prevEma === null || closedEma <= 0 || prevEma <= 0) {
      return {
        triggered: false,
        emaValue: latestEma,
        evaluatedPrice: latestPrice,
        evaluatedBarTime: closedBar.timestamp,
        distancePct: latestDistancePct,
      };
    }

    const closedDistPct = ((closedBar.close - closedEma) / closedEma) * 100;
    const closedAtMs = closedBar.timestamp + intervalMs;
    const createdAt = typeof alert.createdAt === 'number' && Number.isFinite(alert.createdAt) ? alert.createdAt : 0;

    // Never fire on a historical candle that already closed before the alert was created
    if (!canTrigger || closedAtMs < createdAt) {
      return {
        triggered: false,
        emaValue: latestEma ?? closedEma,
        evaluatedPrice: livePrice ?? closedBar.close,
        evaluatedBarTime: closedBar.timestamp,
        distancePct: latestDistancePct ?? closedDistPct,
      };
    }

    let matched = false;
    if (alert.condition === 'crosses_above') {
      matched = prevBar.close < prevEma && closedBar.close >= closedEma;
    } else if (alert.condition === 'crosses_below') {
      matched = prevBar.close > prevEma && closedBar.close <= closedEma;
    } else if (alert.condition === 'within_pct') {
      matched = Math.abs(closedDistPct) <= withinPct;
    }

    return {
      triggered: matched,
      emaValue: matched ? closedEma : (latestEma ?? closedEma),
      evaluatedPrice: matched ? closedBar.close : (livePrice ?? closedBar.close),
      evaluatedBarTime: closedBar.timestamp,
      distancePct: matched ? closedDistPct : (latestDistancePct ?? closedDistPct),
    };
  }

  // Trigger mode: live_price
  const prevIdx = latestIdx - 1;
  const prevEma = prevIdx >= 0 ? emaSeries[prevIdx] : null;
  const prevBarClose = prevIdx >= 0 ? bars[prevIdx].close : null;

  if (latestEma === null || latestEma <= 0 || !Number.isFinite(latestPrice) || latestPrice <= 0) {
    return empty;
  }

  if (!canTrigger) {
    return {
      triggered: false,
      emaValue: latestEma,
      evaluatedPrice: latestPrice,
      evaluatedBarTime: bars[latestIdx].timestamp,
      distancePct: latestDistancePct,
    };
  }

  let matched = false;
  if (alert.condition === 'within_pct') {
    matched = latestDistancePct !== null && Math.abs(latestDistancePct) <= withinPct;
  } else if (alert.condition === 'crosses_above') {
    const crossedFromTick =
      previousObservedPrice !== null && previousObservedPrice < latestEma && latestPrice >= latestEma;
    const crossedFromPrevBar =
      previousObservedPrice === null &&
      prevBarClose !== null &&
      prevEma !== null &&
      prevBarClose < prevEma &&
      latestPrice >= latestEma;
    matched = crossedFromTick || crossedFromPrevBar;
  } else if (alert.condition === 'crosses_below') {
    const crossedFromTick =
      previousObservedPrice !== null && previousObservedPrice > latestEma && latestPrice <= latestEma;
    const crossedFromPrevBar =
      previousObservedPrice === null &&
      prevBarClose !== null &&
      prevEma !== null &&
      prevBarClose > prevEma &&
      latestPrice <= latestEma;
    matched = crossedFromTick || crossedFromPrevBar;
  }

  return {
    triggered: matched,
    emaValue: latestEma,
    evaluatedPrice: latestPrice,
    evaluatedBarTime: bars[latestIdx].timestamp,
    distancePct: latestDistancePct,
  };
}

export function evaluateServerAlertTrigger(
  alert: EvaluableAlert,
  previousPrice: number | null,
  currentPrice: number
): boolean {
  if (!alert.active || alert.triggered === true || (alert.triggeredAt !== null && alert.triggeredAt !== undefined)) {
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

  if (alert.condition !== 'cross') {
    return false;
  }

  if (previousPrice === null || !Number.isFinite(previousPrice) || previousPrice <= 0) {
    const relDiff = Math.abs(currentPrice - alert.targetPrice) / alert.targetPrice;
    return relDiff <= 0.0005;
  }

  const crossedUp = previousPrice < alert.targetPrice && currentPrice >= alert.targetPrice;
  const crossedDown = previousPrice > alert.targetPrice && currentPrice <= alert.targetPrice;
  return crossedUp || crossedDown;
}

export function formatTelegramAlertMessage(params: {
  symbol: string;
  alertType?: CronAlertType;
  condition: CronAlertCondition;
  targetPrice: number;
  triggeredPrice: number;
  emaPeriod?: number;
  emaTimeframe?: CronAlertTimeframe;
  emaTriggerOn?: CronAlertTriggerOn;
  withinPct?: number;
  note?: string;
}): string {
  const ticker = escapeTelegramHtml(formatTelegramSymbolLabel(params.symbol));
  const verb = formatConditionVerb(params.condition, params.withinPct);
  const currentFmt = formatTelegramPrice(params.triggeredPrice);
  const targetFmt = formatTelegramPrice(params.targetPrice);

  const lines: string[] = [];

  if (params.alertType === 'ema' && typeof params.emaPeriod === 'number' && params.emaTimeframe) {
    const tfBadge = formatTimeframeBadge(params.emaTimeframe);
    const modeLabel = params.emaTriggerOn === 'live_price' ? 'Live Price' : 'Candle Close';
    lines.push(`🔔 <b>VinnieView EMA Alert</b>`);
    lines.push(`<b>${ticker}</b> ${verb} <b>${escapeTelegramHtml(tfBadge)} EMA ${Math.trunc(params.emaPeriod)}</b>`);
    lines.push(`Triggered Price: <code>$${currentFmt}</code>`);
    lines.push(`${escapeTelegramHtml(tfBadge)} EMA ${Math.trunc(params.emaPeriod)}: <code>$${targetFmt}</code>`);
    lines.push(`Trigger Mode: ${modeLabel}`);
  } else {
    lines.push(`🔔 <b>VinnieView Price Alert</b>`);
    lines.push(`<b>${ticker}</b> ${verb} <b>$${targetFmt}</b>`);
    lines.push(`Triggered Price: <code>$${currentFmt}</code>`);
    lines.push(`Target Price: <code>$${targetFmt}</code>`);
  }

  const cleanNote = typeof params.note === 'string' ? params.note.trim().slice(0, 200) : '';
  if (cleanNote) {
    lines.push(`Note: ${escapeTelegramHtml(cleanNote)}`);
  }

  return lines.join('\n');
}

export function formatTelegramTestMessage(userEmail?: string | null): string {
  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines = [
    `✅ <b>VinnieView Telegram Connected</b>`,
    `Your Telegram alert delivery is working.`,
    `Sent: <code>${escapeTelegramHtml(timestamp)}</code>`,
  ];
  if (userEmail && userEmail.trim()) {
    lines.push(`Account: ${escapeTelegramHtml(userEmail.trim())}`);
  }
  return lines.join('\n');
}
