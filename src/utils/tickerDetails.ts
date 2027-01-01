import { isDemoMode } from './demoMode';
import {
  PINNED_AI_LEVEL_COLOR,
  PINNED_AI_LEVEL_DUPLICATE_TOLERANCE,
  PINNED_AI_LEVEL_LINE_WIDTH,
  buildPinnedAiLevelDrawing,
  formatPinnedAiLevelLabel,
  getAiTaLevelKey,
  getKeyFactsCacheKey,
  hasMatchingHorizontalDrawing,
  looksLikeRawKeyFactsJson,
  parseKeyFactsTimeframe,
  sanitizeStructuredKeyFacts,
  synthesizeKeyFactsSummary,
  type AiTaLevel,
  type AiTaLevelType,
  type CachedKeyFacts,
  type KeyFactsBias,
  type KeyFactsMetrics,
  type KeyFactsTimeframe,
  type StructuredKeyFacts,
} from './keyFacts';

export {
  PINNED_AI_LEVEL_COLOR,
  PINNED_AI_LEVEL_DUPLICATE_TOLERANCE,
  PINNED_AI_LEVEL_LINE_WIDTH,
  buildPinnedAiLevelDrawing,
  formatPinnedAiLevelLabel,
  getAiTaLevelKey,
  getKeyFactsCacheKey,
  hasMatchingHorizontalDrawing,
  looksLikeRawKeyFactsJson,
  parseKeyFactsTimeframe,
  sanitizeStructuredKeyFacts,
  synthesizeKeyFactsSummary,
  type AiTaLevel,
  type AiTaLevelType,
  type CachedKeyFacts,
  type KeyFactsBias,
  type KeyFactsMetrics,
  type KeyFactsTimeframe,
  type StructuredKeyFacts,
};

export interface DailyCandle {
  timestamp: number; // ms epoch
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface VolumeComparisonResult {
  currentVolume: number | null;
  avg30dVolume: number | null;
  ratio: number | null;
  /** Progress bar fill percentage in [0, 100], where 50% = 1.0x 30d avg and 100% = >= 2.0x avg */
  barPct: number;
  daysUsed: number;
}

export interface PerformanceTile {
  label: '1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y';
  returnPct: number | null;
}

export interface SeasonalPoint {
  /** Normalized position in [0, 1] across the calendar year (MM-DD aligned) */
  x: number;
  /** Cumulative YTD percentage return normalized to 0% on the year's first trading day */
  pct: number;
  /** MM-DD formatted label */
  dateLabel: string;
}

export interface SeasonalYearSeries {
  year: number;
  color: string;
  isCurrentYear: boolean;
  latestPct: number;
  points: SeasonalPoint[];
}

export interface SeasonalsChartData {
  years: SeasonalYearSeries[];
  minPct: number;
  maxPct: number;
}

export type TechnicalRating = 'Strong Sell' | 'Sell' | 'Neutral' | 'Buy' | 'Strong Buy';

export interface TechnicalsSummary {
  /** Aggregate score in [-1, +1] across evaluated MAs & oscillators */
  score: number;
  rating: TechnicalRating;
  buyCount: number;
  neutralCount: number;
  sellCount: number;
  evaluatedCount: number;
  maBuy: number;
  maNeutral: number;
  maSell: number;
  oscBuy: number;
  oscNeutral: number;
  oscSell: number;
  rsi14: number | null;
}

export interface SupportResistanceContext {
  supportLevels: number[];
  resistanceLevels: number[];
  high52w: number | null;
  low52w: number | null;
}

const DAY_MS = 86_400_000;
export const KEY_FACTS_STORAGE_KEY = 'vinnieview_key_facts_v1';
export const KEY_FACTS_TIMEFRAME_PREF_KEY = 'vinnieview_key_facts_tf_v1';
const MAX_CACHED_KEY_FACTS = 160;

const SEASONAL_COLORS_OLDEST_TO_NEWEST = ['#787b86', '#f59e0b', '#2962ff'] as const;

function sortValidCandles(bars: DailyCandle[]): DailyCandle[] {
  const valid = bars.filter(
    (b) =>
      Number.isFinite(b.timestamp) &&
      b.timestamp > 0 &&
      Number.isFinite(b.close) &&
      b.close > 0 &&
      Number.isFinite(b.high) &&
      Number.isFinite(b.low)
  );
  if (valid.length <= 1) return valid;
  let sorted = true;
  for (let i = 1; i < valid.length; i++) {
    if (valid[i].timestamp < valid[i - 1].timestamp) {
      sorted = false;
      break;
    }
  }
  const ordered = sorted ? valid : [...valid].sort((a, b) => a.timestamp - b.timestamp);
  // Deduplicate identical timestamps (keep last)
  const deduped: DailyCandle[] = [];
  for (const bar of ordered) {
    if (deduped.length > 0 && deduped[deduped.length - 1].timestamp === bar.timestamp) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

function applyLivePriceToCandles(bars: DailyCandle[], livePrice?: number | null): DailyCandle[] {
  if (bars.length === 0) return [];
  if (livePrice === undefined || livePrice === null || !Number.isFinite(livePrice) || livePrice <= 0) {
    return bars;
  }
  const copy = bars.slice();
  const last = copy[copy.length - 1];
  copy[copy.length - 1] = {
    ...last,
    close: livePrice,
    high: Math.max(last.high, livePrice),
    low: Math.min(last.low, livePrice),
  };
  return copy;
}

/**
 * Compares current 24h volume against the 30-day average daily volume calculated
 * locally from daily OHLCV candles.
 */
export function computeVolumeVs30dAvg(
  dailyBars: DailyCandle[],
  liveVolume24h?: number | null
): VolumeComparisonResult {
  const bars = sortValidCandles(dailyBars);
  const validLiveVol =
    liveVolume24h !== undefined &&
    liveVolume24h !== null &&
    Number.isFinite(liveVolume24h) &&
    liveVolume24h > 0
      ? liveVolume24h
      : null;

  const latestBarVol =
    bars.length > 0 && Number.isFinite(bars[bars.length - 1].volume) && bars[bars.length - 1].volume > 0
      ? bars[bars.length - 1].volume
      : null;

  const currentVolume = validLiveVol ?? latestBarVol;

  // Use up to 30 completed daily bars prior to the potentially in-progress final day
  const historicalSlice =
    bars.length >= 31 ? bars.slice(bars.length - 31, bars.length - 1) : bars.slice(-30);

  const positiveVols = historicalSlice
    .map((b) => b.volume)
    .filter((v) => Number.isFinite(v) && v > 0);

  if (positiveVols.length === 0) {
    return {
      currentVolume,
      avg30dVolume: null,
      ratio: null,
      barPct: currentVolume !== null ? 50 : 0,
      daysUsed: 0,
    };
  }

  const avg30dVolume = positiveVols.reduce((sum, v) => sum + v, 0) / positiveVols.length;
  if (currentVolume === null || avg30dVolume <= 0) {
    return {
      currentVolume,
      avg30dVolume,
      ratio: null,
      barPct: 0,
      daysUsed: positiveVols.length,
    };
  }

  const ratio = currentVolume / avg30dVolume;
  // Scale bar cleanly so 1.0x average sits at 50% and >=2.0x fills 100%
  const barPct = Math.max(2, Math.min(100, Math.round((ratio / 2) * 100)));

  return {
    currentVolume,
    avg30dVolume,
    ratio,
    barPct,
    daysUsed: positiveVols.length,
  };
}

function findHistoricalCloseForWindow(
  bars: DailyCandle[],
  targetTs: number,
  toleranceDays: number
): number | null {
  if (bars.length < 2) return null;
  const toleranceMs = toleranceDays * DAY_MS;

  // If the dataset starts significantly after the target timestamp, history is too short
  if (bars[0].timestamp > targetTs + toleranceMs) {
    return null;
  }

  // Prefer the latest bar at or before targetTs; if none (within tolerance), use earliest bar
  let bestIdx = -1;
  for (let i = bars.length - 2; i >= 0; i--) {
    if (bars[i].timestamp <= targetTs) {
      bestIdx = i;
      break;
    }
  }

  if (bestIdx === -1) {
    // Earliest bar is within tolerance after targetTs
    bestIdx = 0;
  } else if (targetTs - bars[bestIdx].timestamp > toleranceMs && bestIdx + 1 < bars.length - 1) {
    // Check if next bar is much closer to targetTs (e.g., holiday gap)
    const diffPrev = Math.abs(targetTs - bars[bestIdx].timestamp);
    const diffNext = Math.abs(bars[bestIdx + 1].timestamp - targetTs);
    if (diffNext < diffPrev) {
      bestIdx = bestIdx + 1;
    }
  }

  const close = bars[bestIdx]?.close;
  return Number.isFinite(close) && close > 0 ? close : null;
}

/**
 * Computes 1W, 1M, 3M, 6M, YTD, and 1Y percentage returns locally from daily candles.
 * Returns null for any window longer than available history (UI shows "N/A").
 */
export function computePerformanceGrid(
  dailyBars: DailyCandle[],
  livePrice?: number | null
): PerformanceTile[] {
  const ordered = sortValidCandles(dailyBars);
  if (ordered.length < 2) {
    return [
      { label: '1W', returnPct: null },
      { label: '1M', returnPct: null },
      { label: '3M', returnPct: null },
      { label: '6M', returnPct: null },
      { label: 'YTD', returnPct: null },
      { label: '1Y', returnPct: null },
    ];
  }

  const latestBar = ordered[ordered.length - 1];
  const latestClose =
    livePrice !== undefined && livePrice !== null && Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : latestBar.close;
  const latestTs = latestBar.timestamp;

  const calcPct = (baseClose: number | null): number | null => {
    if (baseClose === null || !Number.isFinite(baseClose) || baseClose <= 0) return null;
    const pct = ((latestClose - baseClose) / baseClose) * 100;
    return Number.isFinite(pct) ? pct : null;
  };

  // Rolling calendar windows with sensible weekend/holiday tolerances
  const base1W = findHistoricalCloseForWindow(ordered, latestTs - 7 * DAY_MS, 3);
  const base1M = findHistoricalCloseForWindow(ordered, latestTs - 30 * DAY_MS, 5);
  const base3M = findHistoricalCloseForWindow(ordered, latestTs - 90 * DAY_MS, 7);
  const base6M = findHistoricalCloseForWindow(ordered, latestTs - 180 * DAY_MS, 7);
  const base1Y = findHistoricalCloseForWindow(ordered, latestTs - 365 * DAY_MS, 10);

  // YTD: prefer last trading day of previous calendar year; otherwise first trading day of current year if in early Jan
  const currentYear = new Date(latestTs).getUTCFullYear();
  let baseYtd: number | null = null;
  for (let i = ordered.length - 2; i >= 0; i--) {
    const yr = new Date(ordered[i].timestamp).getUTCFullYear();
    if (yr < currentYear) {
      if (yr === currentYear - 1) {
        baseYtd = ordered[i].close;
      }
      break;
    }
  }
  if (baseYtd === null) {
    // Fallback to first trading day of current year if it is in the first 15 days of January
    const firstOfYear = ordered.find((b) => new Date(b.timestamp).getUTCFullYear() === currentYear);
    if (firstOfYear && firstOfYear.timestamp < latestTs) {
      const d = new Date(firstOfYear.timestamp);
      if (d.getUTCMonth() === 0 && d.getUTCDate() <= 15) {
        baseYtd = firstOfYear.close;
      }
    }
  }

  return [
    { label: '1W', returnPct: calcPct(base1W) },
    { label: '1M', returnPct: calcPct(base1M) },
    { label: '3M', returnPct: calcPct(base3M) },
    { label: '6M', returnPct: calcPct(base6M) },
    { label: 'YTD', returnPct: calcPct(baseYtd) },
    { label: '1Y', returnPct: calcPct(base1Y) },
  ];
}

function getDayOfYearFraction(ts: number): { x: number; dateLabel: string } {
  const d = new Date(ts);
  const year = d.getUTCFullYear();
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInYear = isLeap ? 366 : 365;
  const startOfYear = Date.UTC(year, 0, 1);
  const dayIndex = Math.max(0, Math.min(daysInYear - 1, Math.floor((ts - startOfYear) / DAY_MS)));
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return {
    x: daysInYear > 1 ? dayIndex / (daysInYear - 1) : 0,
    dateLabel: `${mm}-${dd}`,
  };
}

/**
 * Groups daily closes by calendar year (latest 3 years present), normalizing each year
 * to 0% on its first trading day so cumulative YTD % trajectories overlay cleanly by MM-DD.
 */
export function computeSeasonalsSeries(
  dailyBars: DailyCandle[],
  livePrice?: number | null,
  maxYears = 3
): SeasonalsChartData {
  const ordered = applyLivePriceToCandles(sortValidCandles(dailyBars), livePrice);
  if (ordered.length === 0) {
    return { years: [], minPct: -10, maxPct: 10 };
  }

  const byYear = new Map<number, DailyCandle[]>();
  for (const bar of ordered) {
    const year = new Date(bar.timestamp).getUTCFullYear();
    const list = byYear.get(year);
    if (list) {
      list.push(bar);
    } else {
      byYear.set(year, [bar]);
    }
  }

  const sortedYears = Array.from(byYear.keys())
    .filter((yr) => (byYear.get(yr)?.length ?? 0) >= 2)
    .sort((a, b) => a - b);

  const selectedYears = sortedYears.slice(-Math.max(1, maxYears));
  if (selectedYears.length === 0) {
    return { years: [], minPct: -10, maxPct: 10 };
  }

  const latestYear = selectedYears[selectedYears.length - 1];
  let minPct = 0;
  let maxPct = 0;

  const colorOffset = Math.max(0, SEASONAL_COLORS_OLDEST_TO_NEWEST.length - selectedYears.length);

  const years: SeasonalYearSeries[] = selectedYears.map((year, idx) => {
    const bars = byYear.get(year)!;
    const baseClose = bars[0].close;
    const points: SeasonalPoint[] = bars.map((bar) => {
      const { x, dateLabel } = getDayOfYearFraction(bar.timestamp);
      const pct = baseClose > 0 ? ((bar.close - baseClose) / baseClose) * 100 : 0;
      if (pct < minPct) minPct = pct;
      if (pct > maxPct) maxPct = pct;
      return { x, pct, dateLabel };
    });

    const color =
      SEASONAL_COLORS_OLDEST_TO_NEWEST[
        Math.min(SEASONAL_COLORS_OLDEST_TO_NEWEST.length - 1, colorOffset + idx)
      ];

    return {
      year,
      color,
      isCurrentYear: year === latestYear,
      latestPct: points[points.length - 1]?.pct ?? 0,
      points,
    };
  });

  // Add breathing room when flat
  if (Math.abs(maxPct - minPct) < 2) {
    minPct -= 5;
    maxPct += 5;
  }

  return { years, minPct, maxPct };
}

// --- Technical Indicator Calculations ---

function computeSmaLast(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) {
    sum += values[i];
  }
  return sum / period;
}

function computeSmaSeries(values: number[], period: number): number[] {
  if (values.length < period || period <= 0) return [];
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      out.push(sum / period);
    }
  }
  return out;
}

function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length < period || period <= 0) return [];
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let ema = sum / period;
  out.push(ema);
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = (values[i] - ema) * k + ema;
    out.push(ema);
  }
  return out;
}

function computeRsiSeries(closes: number[], period = 14): number[] {
  if (closes.length <= period) return [];
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  const toRsi = (g: number, l: number) => {
    if (l === 0 && g === 0) return 50;
    if (l === 0) return 100;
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

function computeMacdLast(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): { macd: number; signal: number } | null {
  if (closes.length < slowPeriod + signalPeriod - 1) return null;
  const emaFast = computeEmaSeries(closes, fastPeriod);
  const emaSlow = computeEmaSeries(closes, slowPeriod);
  const offset = slowPeriod - fastPeriod;
  const macdSeries: number[] = [];
  for (let i = 0; i < emaSlow.length; i++) {
    macdSeries.push(emaFast[i + offset] - emaSlow[i]);
  }
  const signalSeries = computeEmaSeries(macdSeries, signalPeriod);
  if (signalSeries.length === 0) return null;
  return {
    macd: macdSeries[macdSeries.length - 1],
    signal: signalSeries[signalSeries.length - 1],
  };
}

function computeStochasticLast(
  bars: DailyCandle[],
  kPeriod = 14,
  smoothK = 3,
  smoothD = 3
): { k: number; d: number } | null {
  if (bars.length < kPeriod + smoothK + smoothD - 2) return null;
  const rawK: number[] = [];
  for (let i = kPeriod - 1; i < bars.length; i++) {
    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (bars[j].high > highest) highest = bars[j].high;
      if (bars[j].low < lowest) lowest = bars[j].low;
    }
    const range = highest - lowest;
    rawK.push(range > 0 ? ((bars[i].close - lowest) / range) * 100 : 50);
  }
  const kSeries = computeSmaSeries(rawK, smoothK);
  const dSeries = computeSmaSeries(kSeries, smoothD);
  if (kSeries.length === 0 || dSeries.length === 0) return null;
  return {
    k: kSeries[kSeries.length - 1],
    d: dSeries[dSeries.length - 1],
  };
}

function computeCciSeries(bars: DailyCandle[], period = 20): number[] {
  if (bars.length < period) return [];
  const tps = bars.map((b) => (b.high + b.low + b.close) / 3);
  const out: number[] = [];
  for (let i = period - 1; i < tps.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += tps[j];
    const sma = sum / period;
    let mdSum = 0;
    for (let j = i - period + 1; j <= i; j++) mdSum += Math.abs(tps[j] - sma);
    const md = mdSum / period;
    out.push(md > 0 ? (tps[i] - sma) / (0.015 * md) : 0);
  }
  return out;
}

export function mapTechnicalScoreToRating(score: number): TechnicalRating {
  if (score < -0.5) return 'Strong Sell';
  if (score < -0.1) return 'Sell';
  if (score <= 0.1) return 'Neutral';
  if (score <= 0.5) return 'Buy';
  return 'Strong Buy';
}

/**
 * Computes local TradingView-style Technicals aggregate score across:
 * - 10 Moving Averages: SMA/EMA 10, 20, 50, 100, 200 (+1 if price > MA, -1 if price < MA, 0 if equal)
 * - 5 Oscillators: RSI(14), MACD(12,26,9), Stochastic(14,3,3), CCI(20), Momentum(10)
 */
export function computeTechnicalsSummary(
  dailyBars: DailyCandle[],
  livePrice?: number | null
): TechnicalsSummary {
  const bars = applyLivePriceToCandles(sortValidCandles(dailyBars), livePrice);
  if (bars.length < 10) {
    return {
      score: 0,
      rating: 'Neutral',
      buyCount: 0,
      neutralCount: 0,
      sellCount: 0,
      evaluatedCount: 0,
      maBuy: 0,
      maNeutral: 0,
      maSell: 0,
      oscBuy: 0,
      oscNeutral: 0,
      oscSell: 0,
      rsi14: null,
    };
  }

  const closes = bars.map((b) => b.close);
  const price = closes[closes.length - 1];
  const maPeriods = [10, 20, 50, 100, 200] as const;

  let maBuy = 0;
  let maNeutral = 0;
  let maSell = 0;
  let scoreSum = 0;
  let evaluatedCount = 0;

  const recordMaSignal = (val: number | null) => {
    if (val === null || !Number.isFinite(val)) return;
    evaluatedCount += 1;
    // Small epsilon to avoid floating point noise on flat series
    const diff = price - val;
    const eps = Math.abs(price) * 1e-9;
    if (diff > eps) {
      maBuy += 1;
      scoreSum += 1;
    } else if (diff < -eps) {
      maSell += 1;
      scoreSum -= 1;
    } else {
      maNeutral += 1;
    }
  };

  for (const period of maPeriods) {
    recordMaSignal(computeSmaLast(closes, period));
    const emaSeries = computeEmaSeries(closes, period);
    recordMaSignal(emaSeries.length > 0 ? emaSeries[emaSeries.length - 1] : null);
  }

  let oscBuy = 0;
  let oscNeutral = 0;
  let oscSell = 0;

  const recordOscSignal = (sig: -1 | 0 | 1) => {
    evaluatedCount += 1;
    scoreSum += sig;
    if (sig > 0) oscBuy += 1;
    else if (sig < 0) oscSell += 1;
    else oscNeutral += 1;
  };

  // 1. RSI(14): +1 if < 30 and rising, -1 if > 70 and falling, else 0
  const rsiSeries = computeRsiSeries(closes, 14);
  const rsi14 = rsiSeries.length > 0 ? rsiSeries[rsiSeries.length - 1] : null;
  if (rsiSeries.length >= 2) {
    const curr = rsiSeries[rsiSeries.length - 1];
    const prev = rsiSeries[rsiSeries.length - 2];
    if (curr < 30 && curr > prev) recordOscSignal(1);
    else if (curr > 70 && curr < prev) recordOscSignal(-1);
    else recordOscSignal(0);
  }

  // 2. MACD(12, 26, 9): +1 if MACD > Signal, -1 if MACD < Signal, else 0
  const macd = computeMacdLast(closes, 12, 26, 9);
  if (macd) {
    const diff = macd.macd - macd.signal;
    const eps = Math.max(Math.abs(price) * 1e-9, 1e-12);
    if (diff > eps) recordOscSignal(1);
    else if (diff < -eps) recordOscSignal(-1);
    else recordOscSignal(0);
  }

  // 3. Stochastic(14, 3, 3): +1 if %K < 20 && %D < 20 && %K > %D; -1 if %K > 80 && %D > 80 && %K < %D
  const stoch = computeStochasticLast(bars, 14, 3, 3);
  if (stoch) {
    if (stoch.k < 20 && stoch.d < 20 && stoch.k > stoch.d) recordOscSignal(1);
    else if (stoch.k > 80 && stoch.d > 80 && stoch.k < stoch.d) recordOscSignal(-1);
    else recordOscSignal(0);
  }

  // 4. CCI(20): +1 if < -100 and rising, -1 if > 100 and falling, else 0
  const cciSeries = computeCciSeries(bars, 20);
  if (cciSeries.length >= 2) {
    const curr = cciSeries[cciSeries.length - 1];
    const prev = cciSeries[cciSeries.length - 2];
    if (curr < -100 && curr > prev) recordOscSignal(1);
    else if (curr > 100 && curr < prev) recordOscSignal(-1);
    else recordOscSignal(0);
  }

  // 5. Momentum(10): close[i] - close[i - 10]; +1 if rising, -1 if falling, else 0
  if (closes.length >= 12) {
    const currMom = closes[closes.length - 1] - closes[closes.length - 11];
    const prevMom = closes[closes.length - 2] - closes[closes.length - 12];
    const eps = Math.abs(price) * 1e-9;
    if (currMom - prevMom > eps) recordOscSignal(1);
    else if (prevMom - currMom > eps) recordOscSignal(-1);
    else recordOscSignal(0);
  }

  const score = evaluatedCount > 0 ? Math.max(-1, Math.min(1, scoreSum / evaluatedCount)) : 0;

  return {
    score,
    rating: mapTechnicalScoreToRating(score),
    buyCount: maBuy + oscBuy,
    neutralCount: maNeutral + oscNeutral,
    sellCount: maSell + oscSell,
    evaluatedCount,
    maBuy,
    maNeutral,
    maSell,
    oscBuy,
    oscNeutral,
    oscSell,
    rsi14,
  };
}

/**
 * Extracts key support and resistance price zones from daily candles for the
 * opt-in Key Facts AI market brief prompt.
 */
export function computeSupportResistanceLevels(
  dailyBars: DailyCandle[],
  livePrice?: number | null
): SupportResistanceContext {
  const bars = applyLivePriceToCandles(sortValidCandles(dailyBars), livePrice);
  if (bars.length === 0) {
    return { supportLevels: [], resistanceLevels: [], high52w: null, low52w: null };
  }

  const price = bars[bars.length - 1].close;
  const last252 = bars.slice(-252);
  let high52w = -Infinity;
  let low52w = Infinity;
  for (const b of last252) {
    if (b.high > high52w) high52w = b.high;
    if (b.low < low52w) low52w = b.low;
  }

  const windows = [20, 60, 180];
  const candidateSupports: number[] = [];
  const candidateResistances: number[] = [];

  for (const win of windows) {
    const slice = bars.slice(-Math.min(win, bars.length));
    let wHigh = -Infinity;
    let wLow = Infinity;
    for (const b of slice) {
      if (b.high > wHigh) wHigh = b.high;
      if (b.low < wLow) wLow = b.low;
    }
    if (wLow < price * 0.997) candidateSupports.push(wLow);
    if (wHigh > price * 1.003) candidateResistances.push(wHigh);
  }

  // Deduplicate levels within 1.2% of each other
  const dedupeLevels = (levels: number[], desc: boolean): number[] => {
    const sorted = [...levels].sort((a, b) => (desc ? b - a : a - b));
    const kept: number[] = [];
    for (const lvl of sorted) {
      if (!kept.some((k) => Math.abs(k - lvl) / Math.max(lvl, 1e-12) < 0.012)) {
        kept.push(lvl);
      }
      if (kept.length >= 2) break;
    }
    return kept;
  };

  return {
    supportLevels: dedupeLevels(candidateSupports, true),
    resistanceLevels: dedupeLevels(candidateResistances, false),
    high52w: Number.isFinite(high52w) ? high52w : null,
    low52w: Number.isFinite(low52w) ? low52w : null,
  };
}

// --- Key Facts localStorage Cache (Zero Auto-Fetch, Keyed by SYMBOL:TIMEFRAME) ---

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveKeyFactsStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadKeyFactsTimeframePreference(storage?: StorageLike | null): KeyFactsTimeframe {
  const store = resolveKeyFactsStorage(storage);
  if (!store) return '1D';
  try {
    const raw = store.getItem(KEY_FACTS_TIMEFRAME_PREF_KEY);
    const parsed = parseKeyFactsTimeframe(raw);
    return parsed.ok ? parsed.timeframe : '1D';
  } catch {
    return '1D';
  }
}

export function saveKeyFactsTimeframePreference(
  timeframe: KeyFactsTimeframe,
  storage?: StorageLike | null
): void {
  const store = resolveKeyFactsStorage(storage);
  if (!store) return;
  try {
    store.setItem(KEY_FACTS_TIMEFRAME_PREF_KEY, timeframe);
  } catch {
    // Ignore storage errors
  }
}

function readKeyFactsStore(storage?: StorageLike | null): Record<string, Record<string, unknown>> {
  const store = resolveKeyFactsStorage(storage);
  if (!store) return {};
  try {
    const raw = store.getItem(KEY_FACTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, Record<string, unknown>>;
  } catch {
    return {};
  }
}

function normalizeCachedKeyFactsEntry(
  rawEntry: unknown,
  fallbackSymbol: string,
  timeframe: KeyFactsTimeframe
): CachedKeyFacts | null {
  if (!rawEntry || typeof rawEntry !== 'object') return null;
  const obj = rawEntry as Record<string, unknown>;
  const symbol =
    typeof obj.symbol === 'string' && obj.symbol.trim()
      ? obj.symbol.trim().toUpperCase()
      : fallbackSymbol;
  const generatedAt =
    typeof obj.generatedAt === 'number' && Number.isFinite(obj.generatedAt)
      ? obj.generatedAt
      : Date.now();
  const model = typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim() : undefined;

  const structured = obj.structured
    ? sanitizeStructuredKeyFacts(obj.structured, { timeframe })
    : null;

  const rawSummary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  const summaryIsCorruptedJson = looksLikeRawKeyFactsJson(rawSummary);
  if (!structured && summaryIsCorruptedJson) {
    return null;
  }

  const summary =
    (!summaryIsCorruptedJson ? rawSummary : '') ||
    (structured ? synthesizeKeyFactsSummary(structured) : '');
  if (!summary && !structured) return null;

  return {
    symbol,
    timeframe,
    summary,
    ...(structured ? { structured } : {}),
    generatedAt,
    ...(model ? { model } : {}),
  };
}

function isRawEntryCorruptedJson(rawEntry: unknown, timeframe: KeyFactsTimeframe): boolean {
  if (!rawEntry || typeof rawEntry !== 'object') return false;
  const obj = rawEntry as Record<string, unknown>;
  const structured = obj.structured
    ? sanitizeStructuredKeyFacts(obj.structured, { timeframe })
    : null;
  if (structured) return false;
  const rawSummary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  return looksLikeRawKeyFactsJson(rawSummary);
}

export function hasCorruptedCachedKeyFacts(
  symbol: string,
  timeframe: KeyFactsTimeframe = '1D',
  storage?: StorageLike | null
): boolean {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (!normalizedSymbol) return false;
  const store = readKeyFactsStore(storage);
  const tfKey = getKeyFactsCacheKey(normalizedSymbol, timeframe);
  if (tfKey in store) {
    return isRawEntryCorruptedJson(store[tfKey], timeframe);
  }
  if (timeframe === '1D' && normalizedSymbol in store) {
    return isRawEntryCorruptedJson(store[normalizedSymbol], '1D');
  }
  return false;
}

export function loadCachedKeyFacts(
  symbol: string,
  timeframe: KeyFactsTimeframe = '1D',
  storage?: StorageLike | null
): CachedKeyFacts | null {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (!normalizedSymbol) return null;
  const store = readKeyFactsStore(storage);
  const tfKey = getKeyFactsCacheKey(normalizedSymbol, timeframe);
  const direct = normalizeCachedKeyFactsEntry(store[tfKey], normalizedSymbol, timeframe);
  if (direct) return direct;

  // Backwards compatibility: legacy single-key plain-text entries map cleanly to 1D fallback
  if (timeframe === '1D') {
    return normalizeCachedKeyFactsEntry(store[normalizedSymbol], normalizedSymbol, '1D');
  }
  return null;
}

export function saveCachedKeyFacts(
  symbol: string,
  summaryOrPayload:
    | string
    | {
        summary?: string;
        structured?: StructuredKeyFacts | null;
        timeframe?: KeyFactsTimeframe;
      },
  generatedAt = Date.now(),
  model?: string,
  storage?: StorageLike | null
): CachedKeyFacts {
  const normalizedSymbol = symbol.trim().toUpperCase();
  const timeframe: KeyFactsTimeframe =
    typeof summaryOrPayload === 'string'
      ? '1D'
      : summaryOrPayload.timeframe ?? summaryOrPayload.structured?.timeframe ?? '1D';
  const structured =
    typeof summaryOrPayload === 'string' ? undefined : (summaryOrPayload.structured ?? undefined);
  const rawSummary =
    typeof summaryOrPayload === 'string'
      ? summaryOrPayload.trim()
      : (summaryOrPayload.summary ?? '').trim();
  const summaryIsCorruptedJson = looksLikeRawKeyFactsJson(rawSummary);
  const summary =
    (!summaryIsCorruptedJson ? rawSummary : '') ||
    (structured ? synthesizeKeyFactsSummary(structured) : '');

  const entry: CachedKeyFacts = {
    symbol: normalizedSymbol,
    timeframe,
    summary,
    ...(structured ? { structured } : {}),
    generatedAt,
    ...(model ? { model } : {}),
  };

  // Never persist corrupted raw/truncated JSON strings without a valid structured payload
  if (!structured && summaryIsCorruptedJson) {
    return entry;
  }

  const storeObj = resolveKeyFactsStorage(storage);
  if (storeObj) {
    try {
      const store = readKeyFactsStore(storeObj);
      const cacheKey = getKeyFactsCacheKey(normalizedSymbol, timeframe);
      store[cacheKey] = entry as unknown as Record<string, unknown>;
      const keys = Object.keys(store);
      if (keys.length > MAX_CACHED_KEY_FACTS) {
        const sorted = keys.sort((a, b) => {
          const aTs = typeof store[a]?.generatedAt === 'number' ? (store[a].generatedAt as number) : 0;
          const bTs = typeof store[b]?.generatedAt === 'number' ? (store[b].generatedAt as number) : 0;
          return aTs - bTs;
        });
        for (const oldKey of sorted.slice(0, keys.length - MAX_CACHED_KEY_FACTS)) {
          delete store[oldKey];
        }
      }
      if (!isDemoMode()) {
        storeObj.setItem(KEY_FACTS_STORAGE_KEY, JSON.stringify(store));
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  return entry;
}

export function formatRelativeAge(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return 'Updated just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Updated ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Updated ${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `Updated ${diffDays}d ago`;
}

export function formatCompactUsd(value: number | null | undefined, prefix = '$'): string {
  if (value === undefined || value === null || !Number.isFinite(value) || value < 0) return '—';
  if (value >= 1e12) return `${prefix}${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `${prefix}${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${prefix}${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${prefix}${(value / 1e3).toFixed(1)}K`;
  return `${prefix}${value.toFixed(value >= 10 ? 0 : 2)}`;
}
