import type { SerializedDrawing } from '../types/trading';

export type KeyFactsTimeframe = '1D' | '1W';
export type KeyFactsBias = 'bullish' | 'neutral' | 'bearish';
export type AiTaLevelType = 'support' | 'resistance' | 'target';

export interface AiTaLevel {
  type: AiTaLevelType;
  price: number;
  label: string;
  note: string;
}

export interface KeyFactsMetrics {
  rsi: number | null;
  volumeRatio: number | null;
  rating: string | null;
}

export interface StructuredKeyFacts {
  timeframe: KeyFactsTimeframe;
  bias: KeyFactsBias;
  regime: string;
  metrics: KeyFactsMetrics;
  levels: AiTaLevel[];
  trigger: string;
}

export interface CachedKeyFacts {
  symbol: string;
  timeframe: KeyFactsTimeframe;
  summary: string;
  structured?: StructuredKeyFacts;
  generatedAt: number;
  model?: string;
}

export interface KeyFactsCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ClassicPivotLevels {
  pp: number;
  r1: number;
  s1: number;
}

export interface MovingAverageEntry {
  kind: 'EMA' | 'SMA';
  period: 20 | 21 | 50 | 200;
  label: 'EMA 21' | 'EMA 50' | 'EMA 200' | 'SMA 20' | 'SMA 50' | 'SMA 200';
  value: number;
  distancePct: number;
  formatted: string;
}

export interface MovingAveragesContext {
  ema21: number | null;
  ema50: number | null;
  ema200: number | null;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  available: MovingAverageEntry[];
  stackSummary: string | null;
}

export interface KeyFactsGroundContext {
  timeframe: KeyFactsTimeframe;
  barCount: number;
  supportLevels: number[];
  resistanceLevels: number[];
  swingHighs: number[];
  swingLows: number[];
  pivot: ClassicPivotLevels | null;
  high52w: number | null;
  low52w: number | null;
  rsi14: number | null;
  volumeRatio: number | null;
  volumeLabel: 'Vol vs 30d' | 'Vol vs 12w';
  technicalsRating: string | null;
  sma50: number | null;
  sma200: number | null;
  movingAverages: MovingAveragesContext;
  trendPosition: 'above_major_mas' | 'below_major_mas' | 'mixed' | null;
  changePct: number | null;
}

export function getAiTaLevelKey(
  level: Pick<AiTaLevel, 'type' | 'price'>,
  index: number
): string {
  return `${level.type}:${level.price}:${index}`;
}

export const AI_LEVEL_MIN_SPOT_RATIO = 0.25;
export const AI_LEVEL_MAX_SPOT_RATIO = 3.0;
export const MAX_AI_TA_LEVELS = 4;

const DAY_MS = 86_400_000;
const VALID_BIASES = new Set<KeyFactsBias>(['bullish', 'neutral', 'bearish']);
const VALID_LEVEL_TYPES = new Set<AiTaLevelType>(['support', 'resistance', 'target']);

export function parseKeyFactsTimeframe(
  raw: unknown
): { ok: true; timeframe: KeyFactsTimeframe } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, timeframe: '1D' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Invalid timeframe. Expected "1D" or "1W".' };
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized === '' || normalized === '1D') {
    return { ok: true, timeframe: '1D' };
  }
  if (normalized === '1W') {
    return { ok: true, timeframe: '1W' };
  }
  return { ok: false, error: 'Invalid timeframe. Expected "1D" or "1W".' };
}

export function getKeyFactsCacheKey(symbol: string, timeframe: KeyFactsTimeframe): string {
  return `${symbol.trim().toUpperCase()}:${timeframe}`;
}

/**
 * Returns the UTC Monday 00:00:00.000Z timestamp for the ISO week containing `timestampMs`.
 */
export function getUtcWeekStartMs(timestampMs: number): number {
  const d = new Date(timestampMs);
  const utcDay = d.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const daysSinceMonday = (utcDay + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday);
}

function sortValidCandles(bars: readonly KeyFactsCandle[]): KeyFactsCandle[] {
  const valid = bars.filter(
    (b) =>
      b &&
      Number.isFinite(b.timestamp) &&
      b.timestamp > 0 &&
      Number.isFinite(b.open) &&
      b.open > 0 &&
      Number.isFinite(b.high) &&
      b.high > 0 &&
      Number.isFinite(b.low) &&
      b.low > 0 &&
      Number.isFinite(b.close) &&
      b.close > 0
  );
  if (valid.length <= 1) return valid.slice();
  const sorted = [...valid].sort((a, b) => a.timestamp - b.timestamp);
  const deduped: KeyFactsCandle[] = [];
  for (const bar of sorted) {
    if (deduped.length > 0 && deduped[deduped.length - 1].timestamp === bar.timestamp) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

/**
 * Aggregates daily OHLCV candles into UTC Monday-aligned weekly (`1W`) OHLCV candles.
 */
export function aggregateDailyToWeeklyCandles(
  dailyBars: readonly KeyFactsCandle[]
): KeyFactsCandle[] {
  const ordered = sortValidCandles(dailyBars);
  if (ordered.length === 0) return [];

  const buckets = new Map<number, KeyFactsCandle>();
  for (const bar of ordered) {
    const weekStart = getUtcWeekStartMs(bar.timestamp);
    const vol = Number.isFinite(bar.volume) && bar.volume > 0 ? bar.volume : 0;
    const existing = buckets.get(weekStart);
    if (!existing) {
      buckets.set(weekStart, {
        timestamp: weekStart,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: vol,
      });
    } else {
      if (bar.high > existing.high) existing.high = bar.high;
      if (bar.low < existing.low) existing.low = bar.low;
      existing.close = bar.close;
      existing.volume += vol;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function applySpotToLatestBar(
  bars: KeyFactsCandle[],
  spotPrice?: number | null
): KeyFactsCandle[] {
  if (bars.length === 0) return [];
  if (typeof spotPrice !== 'number' || !Number.isFinite(spotPrice) || spotPrice <= 0) {
    return bars;
  }
  const copy = bars.slice();
  const last = copy[copy.length - 1];
  copy[copy.length - 1] = {
    ...last,
    close: spotPrice,
    high: Math.max(last.high, spotPrice),
    low: Math.min(last.low, spotPrice),
  };
  return copy;
}

export function computeSma(values: readonly number[], period: number): number | null {
  if (!Number.isInteger(period) || period <= 0 || values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) return null;
    sum += v;
  }
  const sma = sum / period;
  return Number.isFinite(sma) ? sma : null;
}

export function computeEma(values: readonly number[], period: number): number | null {
  if (!Number.isInteger(period) || period <= 0 || values.length < period) return null;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) return null;
    sum += v;
  }
  let ema = sum / period;
  for (let i = period; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) return null;
    ema = (v - ema) * k + ema;
  }
  return Number.isFinite(ema) ? ema : null;
}

function computeSmaLast(values: readonly number[], period: number): number | null {
  return computeSma(values, period);
}

function computeEmaLast(values: readonly number[], period: number): number | null {
  return computeEma(values, period);
}

function roundMaPrice(value: number): number {
  if (value >= 100) return Number(value.toFixed(2));
  if (value >= 0.01) return Number(value.toFixed(4));
  if (value >= 0.0001) return Number(value.toFixed(6));
  return Number(value.toPrecision(4));
}

export function formatMaPrice(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (value >= 100) {
    return `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (value >= 10) return `$${value.toFixed(2)}`;
  if (value >= 0.01) return `$${value.toFixed(4)}`;
  if (value >= 0.0001) return `$${value.toFixed(6)}`;
  return `$${Number(value.toPrecision(4))}`;
}

export function formatMaDistanceFromSpot(
  label: MovingAverageEntry['label'],
  maValue: number,
  spotPrice: number
): { distancePct: number; formatted: string } {
  const rawPct =
    Number.isFinite(spotPrice) && spotPrice > 0
      ? ((maValue - spotPrice) / spotPrice) * 100
      : 0;
  const roundedPct = Number(rawPct.toFixed(1));
  const normalizedPct = Object.is(roundedPct, -0) ? 0 : roundedPct;
  const priceStr = formatMaPrice(maValue);

  if (normalizedPct === 0) {
    return {
      distancePct: 0,
      formatted: `${label}: ${priceStr} (0.0% at spot)`,
    };
  }
  if (normalizedPct > 0) {
    return {
      distancePct: normalizedPct,
      formatted: `${label}: ${priceStr} (+${normalizedPct.toFixed(1)}% above spot)`,
    };
  }
  return {
    distancePct: normalizedPct,
    formatted: `${label}: ${priceStr} (${normalizedPct.toFixed(1)}% below spot)`,
  };
}

function emptyMovingAveragesContext(): MovingAveragesContext {
  return {
    ema21: null,
    ema50: null,
    ema200: null,
    sma20: null,
    sma50: null,
    sma200: null,
    available: [],
    stackSummary: null,
  };
}

export function computeMovingAveragesContext(
  bars: readonly KeyFactsCandle[],
  spotPrice: number
): MovingAveragesContext {
  const ordered = sortValidCandles(bars);
  if (ordered.length === 0 || !Number.isFinite(spotPrice) || spotPrice <= 0) {
    return emptyMovingAveragesContext();
  }

  const closes = ordered.map((b) => b.close);
  const rawEma21 = computeEma(closes, 21);
  const rawEma50 = computeEma(closes, 50);
  const rawEma200 = computeEma(closes, 200);
  const rawSma20 = computeSma(closes, 20);
  const rawSma50 = computeSma(closes, 50);
  const rawSma200 = computeSma(closes, 200);

  const specs: Array<{
    kind: 'EMA' | 'SMA';
    period: 20 | 21 | 50 | 200;
    label: MovingAverageEntry['label'];
    raw: number | null;
  }> = [
    { kind: 'EMA', period: 21, label: 'EMA 21', raw: rawEma21 },
    { kind: 'EMA', period: 50, label: 'EMA 50', raw: rawEma50 },
    { kind: 'EMA', period: 200, label: 'EMA 200', raw: rawEma200 },
    { kind: 'SMA', period: 20, label: 'SMA 20', raw: rawSma20 },
    { kind: 'SMA', period: 50, label: 'SMA 50', raw: rawSma50 },
    { kind: 'SMA', period: 200, label: 'SMA 200', raw: rawSma200 },
  ];

  const available: MovingAverageEntry[] = [];
  for (const spec of specs) {
    if (spec.raw === null || !Number.isFinite(spec.raw) || spec.raw <= 0) continue;
    const { distancePct, formatted } = formatMaDistanceFromSpot(spec.label, spec.raw, spotPrice);
    available.push({
      kind: spec.kind,
      period: spec.period,
      label: spec.label,
      value: roundMaPrice(spec.raw),
      distancePct,
      formatted,
    });
  }

  let stackSummary: string | null = null;
  if (available.length > 0) {
    const belowSpot = available.filter((m) => m.distancePct < 0);
    const aboveSpot = available.filter((m) => m.distancePct > 0);
    const allAboveMAs = aboveSpot.length === 0 && belowSpot.length > 0;
    const allBelowMAs = belowSpot.length === 0 && aboveSpot.length > 0;

    if (allAboveMAs) {
      if (
        rawEma21 !== null &&
        rawEma50 !== null &&
        rawEma200 !== null &&
        rawEma21 > rawEma50 &&
        rawEma50 > rawEma200
      ) {
        stackSummary = 'Bullish stack: price above all available MAs (EMA 21 > EMA 50 > EMA 200)';
      } else if (rawSma50 !== null && rawSma200 !== null && rawSma50 > rawSma200) {
        stackSummary = 'Golden alignment: price above all available MAs (SMA 50 > SMA 200)';
      } else if (rawEma21 !== null && rawEma50 !== null && rawEma21 > rawEma50) {
        stackSummary = 'Bullish alignment: price above all available MAs (EMA 21 > EMA 50)';
      } else {
        stackSummary = 'Price above all available MAs';
      }
    } else if (allBelowMAs) {
      if (
        rawEma21 !== null &&
        rawEma50 !== null &&
        rawEma200 !== null &&
        rawEma21 < rawEma50 &&
        rawEma50 < rawEma200
      ) {
        stackSummary = 'Bearish stack: price below all available MAs (EMA 21 < EMA 50 < EMA 200)';
      } else if (rawSma50 !== null && rawSma200 !== null && rawSma50 < rawSma200) {
        stackSummary = 'Bearish alignment: price below all available MAs (SMA 50 < SMA 200)';
      } else if (rawEma21 !== null && rawEma50 !== null && rawEma21 < rawEma50) {
        stackSummary = 'Bearish alignment: price below all available MAs (EMA 21 < EMA 50)';
      } else {
        stackSummary = 'Price below all available MAs';
      }
    } else {
      const supportLabels = belowSpot.map((m) => m.label).join('/');
      const resistanceLabels = aboveSpot.map((m) => m.label).join('/');
      const crossNote =
        rawSma50 !== null && rawSma200 !== null
          ? rawSma50 > rawSma200
            ? '; SMA 50 > SMA 200 golden cross'
            : '; SMA 50 < SMA 200 bearish cross'
          : '';
      if (supportLabels && resistanceLabels) {
        stackSummary = `Mixed MA stack: price above ${supportLabels}, below ${resistanceLabels}${crossNote}`;
      } else {
        stackSummary = `Testing moving average cluster${crossNote}`;
      }
    }
  }

  return {
    ema21: rawEma21 !== null ? roundMaPrice(rawEma21) : null,
    ema50: rawEma50 !== null ? roundMaPrice(rawEma50) : null,
    ema200: rawEma200 !== null ? roundMaPrice(rawEma200) : null,
    sma20: rawSma20 !== null ? roundMaPrice(rawSma20) : null,
    sma50: rawSma50 !== null ? roundMaPrice(rawSma50) : null,
    sma200: rawSma200 !== null ? roundMaPrice(rawSma200) : null,
    available,
    stackSummary,
  };
}

function computeRsi14Series(closes: readonly number[], period = 14): number[] {
  if (closes.length <= period) return [];
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;

  const toRsi = (g: number, l: number): number => {
    if (l === 0) return g === 0 ? 50 : 100;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  };

  const out: number[] = [toRsi(avgGain, avgLoss)];
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out.push(toRsi(avgGain, avgLoss));
  }
  return out;
}

function computeRatingFromBars(bars: readonly KeyFactsCandle[]): {
  rsi14: number | null;
  rating: string | null;
} {
  if (bars.length < 10) return { rsi14: null, rating: null };
  const closes = bars.map((b) => b.close);
  const price = closes[closes.length - 1];
  const maPeriods = [10, 20, 30, 50, 100, 200];

  let scoreSum = 0;
  let evaluatedCount = 0;

  const recordMa = (val: number | null) => {
    if (val === null || !Number.isFinite(val)) return;
    evaluatedCount += 1;
    const diff = price - val;
    const eps = Math.abs(price) * 1e-9;
    if (diff > eps) scoreSum += 1;
    else if (diff < -eps) scoreSum -= 1;
  };

  for (const period of maPeriods) {
    recordMa(computeSmaLast(closes, period));
    recordMa(computeEmaLast(closes, period));
  }

  const rsiSeries = computeRsi14Series(closes, 14);
  const rsi14 = rsiSeries.length > 0 ? Number(rsiSeries[rsiSeries.length - 1].toFixed(1)) : null;
  if (rsiSeries.length >= 2) {
    evaluatedCount += 1;
    const curr = rsiSeries[rsiSeries.length - 1];
    const prev = rsiSeries[rsiSeries.length - 2];
    if (curr < 30 && curr > prev) scoreSum += 1;
    else if (curr > 70 && curr < prev) scoreSum -= 1;
  }

  if (closes.length >= 12) {
    evaluatedCount += 1;
    const currMom = closes[closes.length - 1] - closes[closes.length - 11];
    const prevMom = closes[closes.length - 2] - closes[closes.length - 12];
    const eps = Math.abs(price) * 1e-9;
    if (currMom - prevMom > eps) scoreSum += 1;
    else if (prevMom - currMom > eps) scoreSum -= 1;
  }

  if (evaluatedCount === 0) return { rsi14, rating: null };
  const score = Math.max(-1, Math.min(1, scoreSum / evaluatedCount));
  let rating = 'Neutral';
  if (score <= -0.5) rating = 'Strong Sell';
  else if (score <= -0.1) rating = 'Sell';
  else if (score < 0.1) rating = 'Neutral';
  else if (score < 0.5) rating = 'Buy';
  else rating = 'Strong Buy';

  return { rsi14, rating };
}

/**
 * Computes weekly volume ratio using the latest COMPLETED UTC week against the
 * preceding rolling window of completed weekly bars (default up to 12 weeks) so
 * mid-week in-progress volume never reads artificially depressed.
 */
export function computeWeeklyCompletedVolumeRatio(
  weeklyBars: readonly KeyFactsCandle[],
  nowMs = Date.now(),
  lookbackWeeks = 12
): number | null {
  const ordered = sortValidCandles(weeklyBars);
  if (ordered.length < 2) return null;

  const currentWeekStart = getUtcWeekStartMs(nowMs);
  const lastIdx = ordered.length - 1;
  const isLatestInProgress = ordered[lastIdx].timestamp >= currentWeekStart;
  const targetIdx = isLatestInProgress ? lastIdx - 1 : lastIdx;
  if (targetIdx < 1) return null;

  const targetVol = ordered[targetIdx].volume;
  if (!Number.isFinite(targetVol) || targetVol <= 0) return null;

  const historyStart = Math.max(0, targetIdx - lookbackWeeks);
  const priorVols = ordered
    .slice(historyStart, targetIdx)
    .map((b) => b.volume)
    .filter((v) => Number.isFinite(v) && v > 0);

  if (priorVols.length === 0) return null;
  const avgVol = priorVols.reduce((sum, v) => sum + v, 0) / priorVols.length;
  if (avgVol <= 0) return null;
  return Number((targetVol / avgVol).toFixed(2));
}

function computeDailyVolumeRatio(
  dailyBars: readonly KeyFactsCandle[],
  nowMs = Date.now()
): number | null {
  const ordered = sortValidCandles(dailyBars);
  if (ordered.length < 2) return null;

  // Prefer the latest completed daily candle if the final bar is mid-day UTC, or final bar if only 1 completed
  const todayUtcStart = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const lastIdx = ordered.length - 1;
  const isLatestInProgress = ordered[lastIdx].timestamp >= todayUtcStart;
  const targetIdx = isLatestInProgress && lastIdx >= 1 ? lastIdx - 1 : lastIdx;
  const targetVol = ordered[targetIdx]?.volume;
  if (!Number.isFinite(targetVol) || targetVol <= 0) return null;

  const historyStart = Math.max(0, targetIdx - 30);
  const priorVols = ordered
    .slice(historyStart, targetIdx)
    .map((b) => b.volume)
    .filter((v) => Number.isFinite(v) && v > 0);
  if (priorVols.length === 0) return null;
  const avgVol = priorVols.reduce((sum, v) => sum + v, 0) / priorVols.length;
  if (avgVol <= 0) return null;
  return Number((targetVol / avgVol).toFixed(2));
}

function dedupePrices(levels: readonly number[], desc: boolean, minPctGap = 0.012, maxCount = 3): number[] {
  const valid = levels.filter((v) => Number.isFinite(v) && v > 0);
  const sorted = [...valid].sort((a, b) => (desc ? b - a : a - b));
  const kept: number[] = [];
  for (const lvl of sorted) {
    if (!kept.some((k) => Math.abs(k - lvl) / Math.max(lvl, 1e-12) < minPctGap)) {
      kept.push(lvl);
    }
    if (kept.length >= maxCount) break;
  }
  return kept;
}

function extractFractalSwings(
  bars: readonly KeyFactsCandle[],
  spotPrice: number,
  radius = 2
): { swingHighs: number[]; swingLows: number[] } {
  const highs: number[] = [];
  const lows: number[] = [];
  const start = Math.max(radius, bars.length - 90);
  const end = bars.length - 1 - radius;
  for (let i = start; i <= end; i++) {
    const cur = bars[i];
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= radius; j++) {
      if (bars[i - j].high >= cur.high || bars[i + j].high > cur.high) isHigh = false;
      if (bars[i - j].low <= cur.low || bars[i + j].low < cur.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh && cur.high > spotPrice * 1.003) highs.push(cur.high);
    if (isLow && cur.low < spotPrice * 0.997) lows.push(cur.low);
  }
  return {
    swingHighs: dedupePrices(highs, false, 0.015, 3),
    swingLows: dedupePrices(lows, true, 0.015, 3),
  };
}

function extractClassicPivot(bars: readonly KeyFactsCandle[]): ClassicPivotLevels | null {
  if (bars.length < 2) return null;
  const completed = bars[bars.length - 2];
  if (!completed) return null;
  const pp = (completed.high + completed.low + completed.close) / 3;
  const r1 = 2 * pp - completed.low;
  const s1 = 2 * pp - completed.high;
  if (!Number.isFinite(pp) || pp <= 0) return null;
  return {
    pp: Number(pp.toFixed(pp >= 100 ? 2 : 4)),
    r1: Number(r1.toFixed(r1 >= 100 ? 2 : 4)),
    s1: Number(s1.toFixed(s1 >= 100 ? 2 : 4)),
  };
}

/**
 * Builds genuine timeframe-specific OHLCV swings, pivots, RSI(14), volume ratio,
 * and technical rating for either `1D` (daily bars) or `1W` (UTC-week aggregated bars).
 */
export function buildKeyFactsGroundContext(params: {
  dailyBars: readonly KeyFactsCandle[];
  timeframe: KeyFactsTimeframe;
  spotPrice: number;
  nowMs?: number;
  clientFallback?: {
    changePct?: number | null;
    supportLevels?: number[];
    resistanceLevels?: number[];
    high52w?: number | null;
    low52w?: number | null;
    rsi14?: number | null;
    volumeRatio?: number | null;
    technicalsRating?: string | null;
  };
}): KeyFactsGroundContext {
  const { timeframe, spotPrice, nowMs = Date.now(), clientFallback } = params;
  const sortedDaily = sortValidCandles(params.dailyBars);

  const seriesBars =
    timeframe === '1W'
      ? applySpotToLatestBar(aggregateDailyToWeeklyCandles(sortedDaily), spotPrice)
      : applySpotToLatestBar(sortedDaily, spotPrice);

  const volumeLabel: 'Vol vs 30d' | 'Vol vs 12w' =
    timeframe === '1W' ? 'Vol vs 12w' : 'Vol vs 30d';

  if (seriesBars.length === 0) {
    // Only use client fallback metrics on 1D when server history is unavailable;
    // never leak daily client metrics into 1W!
    const allowClientMetrics = timeframe === '1D';
    return {
      timeframe,
      barCount: 0,
      supportLevels: allowClientMetrics ? (clientFallback?.supportLevels ?? []).slice(0, 3) : [],
      resistanceLevels: allowClientMetrics ? (clientFallback?.resistanceLevels ?? []).slice(0, 3) : [],
      swingHighs: [],
      swingLows: [],
      pivot: null,
      high52w: clientFallback?.high52w ?? null,
      low52w: clientFallback?.low52w ?? null,
      rsi14: allowClientMetrics ? (clientFallback?.rsi14 ?? null) : null,
      volumeRatio: allowClientMetrics ? (clientFallback?.volumeRatio ?? null) : null,
      volumeLabel,
      technicalsRating: allowClientMetrics ? (clientFallback?.technicalsRating ?? null) : null,
      sma50: null,
      sma200: null,
      movingAverages: emptyMovingAveragesContext(),
      trendPosition: null,
      changePct: clientFallback?.changePct ?? null,
    };
  }

  const windows = timeframe === '1W' ? [12, 26, 52] : [20, 60, 180];
  const candidateSupports: number[] = [];
  const candidateResistances: number[] = [];

  for (const win of windows) {
    const slice = seriesBars.slice(-Math.min(win, seriesBars.length));
    let wHigh = -Infinity;
    let wLow = Infinity;
    for (const b of slice) {
      if (b.high > wHigh) wHigh = b.high;
      if (b.low < wLow) wLow = b.low;
    }
    if (wLow < spotPrice * 0.997) candidateSupports.push(wLow);
    if (wHigh > spotPrice * 1.003) candidateResistances.push(wHigh);
  }

  const yearWindow = timeframe === '1W' ? 52 : 252;
  const yearSlice = seriesBars.slice(-Math.min(yearWindow, seriesBars.length));
  let high52w = -Infinity;
  let low52w = Infinity;
  for (const b of yearSlice) {
    if (b.high > high52w) high52w = b.high;
    if (b.low < low52w) low52w = b.low;
  }

  const { swingHighs, swingLows } = extractFractalSwings(
    seriesBars,
    spotPrice,
    timeframe === '1W' ? 2 : 3
  );
  const pivot = extractClassicPivot(seriesBars);
  const { rsi14, rating } = computeRatingFromBars(seriesBars);

  const computedVolRatio =
    timeframe === '1W'
      ? computeWeeklyCompletedVolumeRatio(seriesBars, nowMs, 12)
      : computeDailyVolumeRatio(seriesBars, nowMs);

  const supportLevels = dedupePrices(
    [...candidateSupports, ...swingLows],
    true,
    timeframe === '1W' ? 0.02 : 0.012,
    3
  );
  const resistanceLevels = dedupePrices(
    [...candidateResistances, ...swingHighs],
    false,
    timeframe === '1W' ? 0.02 : 0.012,
    3
  );

  // Period change % (latest candle vs prior completed candle)
  let periodChangePct: number | null = clientFallback?.changePct ?? null;
  if (seriesBars.length >= 2) {
    const prevClose = seriesBars[seriesBars.length - 2].close;
    if (prevClose > 0) {
      periodChangePct = Number((((spotPrice - prevClose) / prevClose) * 100).toFixed(2));
    }
  }

  const movingAverages = computeMovingAveragesContext(seriesBars, spotPrice);
  const sma50 = movingAverages.sma50;
  const sma200 = movingAverages.sma200;
  let trendPosition: 'above_major_mas' | 'below_major_mas' | 'mixed' | null = null;
  if (sma50 !== null && sma200 !== null) {
    if (spotPrice > sma50 && spotPrice > sma200) trendPosition = 'above_major_mas';
    else if (spotPrice < sma50 && spotPrice < sma200) trendPosition = 'below_major_mas';
    else trendPosition = 'mixed';
  } else if (sma50 !== null) {
    trendPosition = spotPrice > sma50 ? 'above_major_mas' : 'below_major_mas';
  }

  return {
    timeframe,
    barCount: seriesBars.length,
    supportLevels,
    resistanceLevels,
    swingHighs,
    swingLows,
    pivot,
    high52w: Number.isFinite(high52w) ? high52w : (clientFallback?.high52w ?? null),
    low52w: Number.isFinite(low52w) ? low52w : (clientFallback?.low52w ?? null),
    rsi14: rsi14 ?? (timeframe === '1D' ? (clientFallback?.rsi14 ?? null) : null),
    volumeRatio:
      timeframe === '1D'
        ? (clientFallback?.volumeRatio ?? computedVolRatio)
        : computedVolRatio,
    volumeLabel,
    technicalsRating:
      rating ?? (timeframe === '1D' ? (clientFallback?.technicalsRating ?? null) : null),
    sma50,
    sma200,
    movingAverages,
    trendPosition,
    changePct: periodChangePct,
  };
}

function stripMarkdownAndControl(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function defaultLabelForLevelType(type: AiTaLevelType): string {
  if (type === 'target') return 'Target';
  if (type === 'resistance') return 'Resistance';
  return 'Support';
}

function cleanTriggerText(raw: unknown, timeframe: KeyFactsTimeframe): string {
  let text = stripMarkdownAndControl(raw, 200);
  // Strip common stale "currently trades at $X" lead-in clauses if the model emits them
  text = text.replace(
    /^(?:[A-Z0-9./-]+\s+)?(?:currently\s+)?trades?\s+(?:at|near|around)\s+\$?[\d,.]+(?:[KMB])?(?:\s*(?:,|and|while|with|—|-)\s*)?/i,
    ''
  );
  text = text.trim();
  if (text.length > 0) {
    // Capitalize first letter if lead-in strip left lowercase
    text = text.charAt(0).toUpperCase() + text.slice(1);
    // Keep strictly 1 crisp sentence
    const firstSentenceMatch = text.match(/^(.+?[.!?])(?:\s|$)/);
    if (firstSentenceMatch && firstSentenceMatch[1].length >= 16) {
      text = firstSentenceMatch[1].trim();
    }
    return text.slice(0, 180);
  }
  return timeframe === '1W'
    ? 'Watch for a decisive weekly close beyond key resistance or support to confirm directional expansion.'
    : 'Watch for a decisive daily close beyond key resistance or support to confirm directional follow-through.';
}

/**
 * Validates and normalizes structured Key Facts JSON (either from Gemini output or
 * browser cache), strictly filtering TA levels to finite positive numbers within
 * `[0.25 * spotPrice, 3.0 * spotPrice]` when `spotPrice` is supplied.
 */
export function sanitizeStructuredKeyFacts(
  raw: unknown,
  options: {
    timeframe: KeyFactsTimeframe;
    spotPrice?: number | null;
    groundedMetrics?: Partial<KeyFactsMetrics>;
  }
): StructuredKeyFacts | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const hasCoreField =
    typeof obj.bias === 'string' ||
    typeof obj.regime === 'string' ||
    Array.isArray(obj.levels) ||
    typeof obj.trigger === 'string';
  if (!hasCoreField) return null;

  const rawBias = typeof obj.bias === 'string' ? obj.bias.trim().toLowerCase() : '';
  let bias: KeyFactsBias = VALID_BIASES.has(rawBias as KeyFactsBias)
    ? (rawBias as KeyFactsBias)
    : 'neutral';

  const regimeRaw = stripMarkdownAndControl(obj.regime, 28);
  let regime = regimeRaw || 'Consolidation';

  const rawMetrics =
    obj.metrics && typeof obj.metrics === 'object'
      ? (obj.metrics as Record<string, unknown>)
      : {};

  const pickFiniteNum = (a: unknown, b: unknown, min: number, max: number, decimals: number): number | null => {
    for (const candidate of [a, b]) {
      if (candidate === null || candidate === undefined || candidate === '') continue;
      const n = Number(candidate);
      if (Number.isFinite(n) && n >= min && n <= max) {
        return Number(n.toFixed(decimals));
      }
    }
    return null;
  };

  const pickRating = (a: unknown, b: unknown): string | null => {
    for (const candidate of [a, b]) {
      const cleaned = stripMarkdownAndControl(candidate, 24);
      if (cleaned) return cleaned;
    }
    return null;
  };

  // Prefer server/grounded metrics when present so model cannot hallucinate RSI/Vol
  const metrics: KeyFactsMetrics = {
    rsi: pickFiniteNum(options.groundedMetrics?.rsi, rawMetrics.rsi, 0, 100, 1),
    volumeRatio: pickFiniteNum(
      options.groundedMetrics?.volumeRatio,
      rawMetrics.volumeRatio,
      0.01,
      100,
      2
    ),
    rating: pickRating(options.groundedMetrics?.rating, rawMetrics.rating),
  };

  // Enforce directional consistency between bias/regime and computed technicals rating
  const normalizedRating = metrics.rating?.trim().toLowerCase() ?? '';
  const isBearishRating =
    normalizedRating === 'strong sell' || normalizedRating === 'sell';
  const isStrongBullishRating = normalizedRating === 'strong buy';
  const lowerRegime = regime.toLowerCase();

  if (isBearishRating && bias === 'bullish') {
    bias = 'bearish';
    if (
      /\b(pullback|uptrend|breakout|rally|accumulation|bullish|expansion)\b/.test(lowerRegime)
    ) {
      regime =
        metrics.rsi !== null && metrics.rsi <= 35 ? 'Oversold Bounce' : 'Downtrend';
    }
  } else if (isStrongBullishRating && bias === 'bearish') {
    bias = 'bullish';
    if (/\b(downtrend|breakdown|capitulation|bearish|selloff)\b/.test(lowerRegime)) {
      regime =
        metrics.rsi !== null && metrics.rsi >= 70 ? 'Overbought Pullback' : 'Uptrend';
    }
  }

  const spot =
    typeof options.spotPrice === 'number' &&
    Number.isFinite(options.spotPrice) &&
    options.spotPrice > 0
      ? options.spotPrice
      : null;

  const rawLevels = Array.isArray(obj.levels) ? obj.levels : [];
  const validatedLevels: AiTaLevel[] = [];

  for (const item of rawLevels) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawType = typeof rec.type === 'string' ? rec.type.trim().toLowerCase() : '';
    if (!VALID_LEVEL_TYPES.has(rawType as AiTaLevelType)) continue;
    const type = rawType as AiTaLevelType;

    const price = Number(rec.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    if (spot !== null) {
      if (price < spot * AI_LEVEL_MIN_SPOT_RATIO || price > spot * AI_LEVEL_MAX_SPOT_RATIO) {
        continue;
      }
    }

    // Deduplicate levels within 0.35% of an already-accepted level
    const isDup = validatedLevels.some(
      (existing) => Math.abs(existing.price - price) / Math.max(price, 1e-12) < 0.0035
    );
    if (isDup) continue;

    const label = stripMarkdownAndControl(rec.label, 28) || defaultLabelForLevelType(type);
    const note = stripMarkdownAndControl(rec.note, 110);

    validatedLevels.push({
      type,
      price,
      label,
      note,
    });
    if (validatedLevels.length >= MAX_AI_TA_LEVELS) break;
  }

  // Order cleanly: target -> resistance -> support, descending by price within type
  const typeOrder: Record<AiTaLevelType, number> = {
    target: 0,
    resistance: 1,
    support: 2,
  };
  validatedLevels.sort((a, b) => {
    if (typeOrder[a.type] !== typeOrder[b.type]) {
      return typeOrder[a.type] - typeOrder[b.type];
    }
    return b.price - a.price;
  });

  const trigger = cleanTriggerText(obj.trigger, options.timeframe);

  return {
    timeframe: options.timeframe,
    bias,
    regime,
    metrics,
    levels: validatedLevels,
    trigger,
  };
}

/**
 * Strips optional markdown JSON fences and parses + sanitizes structured Key Facts JSON.
 */
export function parseStructuredKeyFactsFromRawText(
  rawText: string,
  options: {
    timeframe: KeyFactsTimeframe;
    spotPrice?: number | null;
    groundedMetrics?: Partial<KeyFactsMetrics>;
  }
): StructuredKeyFacts | null {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  } else {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      cleaned = cleaned.slice(firstBrace, lastBrace + 1);
    }
  }
  try {
    const parsed = JSON.parse(cleaned);
    return sanitizeStructuredKeyFacts(parsed, options);
  } catch {
    return null;
  }
}

/**
 * Detects raw or truncated Key Facts JSON fragments so neither the backend nor the
 * frontend cache/fallback ever renders or stores broken JSON as plain-text prose.
 */
export function looksLikeRawKeyFactsJson(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, '').trim();
  if (/"(?:bias|regime|levels|trigger|metrics)"\s*:/i.test(unfenced)) {
    return true;
  }
  if (
    unfenced.startsWith('{') &&
    (/"[^"]+"\s*:/.test(unfenced) || unfenced.length <= 2 || !unfenced.endsWith('}'))
  ) {
    return true;
  }
  return false;
}

export function synthesizeKeyFactsSummary(structured: StructuredKeyFacts): string {
  const biasLabel =
    structured.bias.charAt(0).toUpperCase() + structured.bias.slice(1);
  const parts: string[] = [`[${structured.timeframe}] ${biasLabel} · ${structured.regime}.`];
  if (structured.levels.length > 0) {
    const lvlStr = structured.levels
      .slice(0, 3)
      .map((l) => `${l.label} $${l.price >= 100 ? l.price.toLocaleString('en-US', { maximumFractionDigits: 2 }) : l.price}`)
      .join(', ');
    parts.push(`Key levels: ${lvlStr}.`);
  }
  parts.push(structured.trigger);
  return parts.join(' ');
}

export const PINNED_AI_LEVEL_COLOR = '#c084fc';
export const PINNED_AI_LEVEL_LINE_WIDTH = 1;
export const PINNED_AI_LEVEL_DUPLICATE_TOLERANCE = 0.0005;

export function formatPinnedAiLevelLabel(
  timeframe: KeyFactsTimeframe,
  level: Pick<AiTaLevel, 'type' | 'label'>
): string {
  const typeTag =
    level.type === 'target' ? 'Target' : level.type === 'resistance' ? 'Res' : 'Sup';
  const prefix = `AI ${timeframe} ${typeTag}`;
  const cleanLabel = stripMarkdownAndControl(level.label, 80);
  if (!cleanLabel) return prefix;
  if (/^(?:res|resistance|sup|support|target)$/i.test(cleanLabel)) {
    return prefix;
  }
  if (cleanLabel.toLowerCase().startsWith(prefix.toLowerCase())) {
    return cleanLabel.slice(0, 120);
  }
  return `${prefix} · ${cleanLabel}`.slice(0, 120);
}

export function hasMatchingHorizontalDrawing(
  drawings: readonly Pick<SerializedDrawing, 'name' | 'points'>[],
  price: number,
  toleranceRatio = PINNED_AI_LEVEL_DUPLICATE_TOLERANCE
): boolean {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return false;
  }
  const tol =
    typeof toleranceRatio === 'number' && Number.isFinite(toleranceRatio) && toleranceRatio >= 0
      ? toleranceRatio
      : PINNED_AI_LEVEL_DUPLICATE_TOLERANCE;
  const denom = Math.max(price, 1e-12);
  for (const drawing of drawings) {
    if (!drawing) continue;
    if (drawing.name !== 'horizontalStraightLine' && drawing.name !== 'horizontalRayLine') {
      continue;
    }
    if (!Array.isArray(drawing.points)) continue;
    for (const pt of drawing.points) {
      if (
        pt &&
        typeof pt.value === 'number' &&
        Number.isFinite(pt.value) &&
        pt.value > 0 &&
        Math.abs(pt.value - price) / denom <= tol
      ) {
        return true;
      }
    }
  }
  return false;
}

export function buildPinnedAiLevelDrawing(params: {
  timeframe: KeyFactsTimeframe;
  level: Pick<AiTaLevel, 'type' | 'price' | 'label'>;
  id?: string;
  anchorTimestamp?: number;
}): SerializedDrawing | null {
  const { timeframe, level, id, anchorTimestamp } = params;
  if (typeof level.price !== 'number' || !Number.isFinite(level.price) || level.price <= 0) {
    return null;
  }
  const resolvedId =
    typeof id === 'string' && id.trim().length > 0
      ? id.trim()
      : `drw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const point: { timestamp?: number; value: number } =
    typeof anchorTimestamp === 'number' && Number.isFinite(anchorTimestamp) && anchorTimestamp > 0
      ? { timestamp: Math.trunc(anchorTimestamp), value: level.price }
      : { value: level.price };

  return {
    id: resolvedId,
    name: 'horizontalStraightLine',
    points: [point],
    styles: {
      color: PINNED_AI_LEVEL_COLOR,
      lineStyle: 'solid',
      lineWidth: PINNED_AI_LEVEL_LINE_WIDTH,
    },
    lock: false,
    extendData: formatPinnedAiLevelLabel(timeframe, level),
  };
}
