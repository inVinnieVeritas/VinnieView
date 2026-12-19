import type {
  MarketBriefCadence,
  MarketBriefDayOfWeek,
  MarketBriefDepth,
  MarketBriefProximityPct,
  MarketBriefSettings,
} from '../types/trading.ts';
import {
  escapeTelegramHtml,
  formatTelegramPrice,
  formatTelegramSymbolLabel,
  formatTimeframeBadge,
  getLatestEmaValue,
  resolveServerAlertSource,
  type CronAlertCondition,
  type CronAlertTimeframe,
  type CronAlertTriggerOn,
  type CronAlertType,
} from './cronAlerts.ts';

export const MARKET_BRIEF_TIMEZONE = 'Europe/Brussels';

export const MARKET_BRIEF_COMMON_TIMEZONES: readonly string[] = [
  'Europe/Brussels',
  'UTC',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Tokyo',
] as const;

export const MARKET_BRIEF_DAYS: readonly { value: MarketBriefDayOfWeek; label: string }[] = [
  { value: 'monday', label: 'Monday' },
  { value: 'tuesday', label: 'Tuesday' },
  { value: 'wednesday', label: 'Wednesday' },
  { value: 'thursday', label: 'Thursday' },
  { value: 'friday', label: 'Friday' },
  { value: 'saturday', label: 'Saturday' },
  { value: 'sunday', label: 'Sunday' },
] as const;

export const MARKET_BRIEF_PROXIMITY_OPTIONS: readonly MarketBriefProximityPct[] = [2, 3, 5] as const;

const VALID_CADENCES = new Set<MarketBriefCadence>(['off', 'daily', 'weekly']);
const VALID_DEPTHS = new Set<MarketBriefDepth>(['basic', 'detailed']);
const VALID_DAYS = new Set<MarketBriefDayOfWeek>([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);
const VALID_PROXIMITY = new Set<MarketBriefProximityPct>([2, 3, 5]);

export function isValidIanaTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string') return false;
  const trimmed = timeZone.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function resolveMarketBriefTimeZone(timeZone: unknown): string {
  if (isValidIanaTimeZone(timeZone)) {
    return timeZone.trim();
  }
  return MARKET_BRIEF_TIMEZONE;
}

export const DEFAULT_MARKET_BRIEF_SETTINGS: MarketBriefSettings = {
  cadence: 'off',
  dayOfWeek: 'saturday',
  depth: 'basic',
  timezone: MARKET_BRIEF_TIMEZONE,
  includePortfolioPnl: true,
  includeWatchlistMovers: true,
  includeApproachingAlerts: true,
  approachingThresholdPct: 3,
  includeAiRecap: true,
};

export function createDefaultMarketBriefSettings(): MarketBriefSettings {
  return { ...DEFAULT_MARKET_BRIEF_SETTINGS };
}

export function sanitizeMarketBriefSettings(raw: unknown): MarketBriefSettings {
  const defaults = createDefaultMarketBriefSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;

  const cadence: MarketBriefCadence =
    typeof obj.cadence === 'string' && VALID_CADENCES.has(obj.cadence as MarketBriefCadence)
      ? (obj.cadence as MarketBriefCadence)
      : defaults.cadence;

  const rawDay = typeof obj.dayOfWeek === 'string' ? obj.dayOfWeek.trim().toLowerCase() : '';
  const dayOfWeek: MarketBriefDayOfWeek = VALID_DAYS.has(rawDay as MarketBriefDayOfWeek)
    ? (rawDay as MarketBriefDayOfWeek)
    : defaults.dayOfWeek;

  const rawDepth = typeof obj.depth === 'string' ? obj.depth.trim().toLowerCase() : '';
  const depth: MarketBriefDepth = VALID_DEPTHS.has(rawDepth as MarketBriefDepth)
    ? (rawDepth as MarketBriefDepth)
    : defaults.depth;

  const timezone = resolveMarketBriefTimeZone(obj.timezone);

  const rawThreshold = Number(obj.approachingThresholdPct);
  const approachingThresholdPct: MarketBriefProximityPct = VALID_PROXIMITY.has(
    rawThreshold as MarketBriefProximityPct
  )
    ? (rawThreshold as MarketBriefProximityPct)
    : defaults.approachingThresholdPct;

  return {
    cadence,
    dayOfWeek,
    depth,
    timezone,
    includePortfolioPnl:
      typeof obj.includePortfolioPnl === 'boolean'
        ? obj.includePortfolioPnl
        : defaults.includePortfolioPnl,
    includeWatchlistMovers:
      typeof obj.includeWatchlistMovers === 'boolean'
        ? obj.includeWatchlistMovers
        : defaults.includeWatchlistMovers,
    includeApproachingAlerts:
      typeof obj.includeApproachingAlerts === 'boolean'
        ? obj.includeApproachingAlerts
        : defaults.includeApproachingAlerts,
    approachingThresholdPct,
    includeAiRecap:
      typeof obj.includeAiRecap === 'boolean' ? obj.includeAiRecap : defaults.includeAiRecap,
  };
}

export function getMarketBriefDayOfWeek(
  date: Date = new Date(),
  timeZone: string = MARKET_BRIEF_TIMEZONE
): MarketBriefDayOfWeek {
  const safeTimeZone = resolveMarketBriefTimeZone(timeZone);
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTimeZone,
    weekday: 'long',
  })
    .format(date)
    .toLowerCase();

  if (VALID_DAYS.has(formatted as MarketBriefDayOfWeek)) {
    return formatted as MarketBriefDayOfWeek;
  }
  return 'saturday';
}

export function formatMarketBriefDateLabel(
  date: Date = new Date(),
  timeZone: string = MARKET_BRIEF_TIMEZONE
): string {
  const safeTimeZone = resolveMarketBriefTimeZone(timeZone);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTimeZone,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function getBrusselsDayOfWeek(date: Date = new Date()): MarketBriefDayOfWeek {
  return getMarketBriefDayOfWeek(date, MARKET_BRIEF_TIMEZONE);
}

export function formatBrusselsDateLabel(date: Date = new Date()): string {
  return formatMarketBriefDateLabel(date, MARKET_BRIEF_TIMEZONE);
}

export function shouldRunMarketBrief(
  settings: MarketBriefSettings,
  options: { force?: boolean; now?: Date } = {}
): {
  shouldRun: boolean;
  reason?: 'off' | 'not-scheduled-day';
  brusselsDay: MarketBriefDayOfWeek;
  localDay: MarketBriefDayOfWeek;
  timeZone: string;
} {
  const now = options.now ?? new Date();
  const timeZone = resolveMarketBriefTimeZone(settings.timezone);
  const localDay = getMarketBriefDayOfWeek(now, timeZone);

  if (options.force) {
    return { shouldRun: true, brusselsDay: localDay, localDay, timeZone };
  }

  if (settings.cadence === 'off') {
    return { shouldRun: false, reason: 'off', brusselsDay: localDay, localDay, timeZone };
  }

  if (settings.cadence === 'weekly' && settings.dayOfWeek !== localDay) {
    return {
      shouldRun: false,
      reason: 'not-scheduled-day',
      brusselsDay: localDay,
      localDay,
      timeZone,
    };
  }

  return { shouldRun: true, brusselsDay: localDay, localDay, timeZone };
}

export interface BriefDailyBar {
  timestamp: number;
  close: number;
}

/**
 * Standard Wilder-smoothed RSI (default period 14), matching TradingView & klinecharts.
 */
export function computeWilderRsi(closes: readonly number[], period = 14): number | null {
  const n = Math.trunc(period);
  if (!Number.isFinite(n) || n < 2 || closes.length < n + 1) return null;

  const valid = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (valid.length < n + 1) return null;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= n; i++) {
    const diff = valid[i] - valid[i - 1];
    if (diff > 0) gainSum += diff;
    else if (diff < 0) lossSum += -diff;
  }

  let avgGain = gainSum / n;
  let avgLoss = lossSum / n;

  for (let i = n + 1; i < valid.length; i++) {
    const diff = valid[i] - valid[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (n - 1) + gain) / n;
    avgLoss = (avgLoss * (n - 1) + loss) / n;
  }

  if (avgLoss === 0) {
    return avgGain === 0 ? 50 : 100;
  }
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function getLatestRsiValue(
  bars: readonly BriefDailyBar[],
  period = 14,
  livePrice?: number | null
): number | null {
  if (!Array.isArray(bars) || bars.length < period + 1) return null;
  const closes = bars.map((b) => b.close);
  if (
    typeof livePrice === 'number' &&
    Number.isFinite(livePrice) &&
    livePrice > 0 &&
    closes.length > 0
  ) {
    closes[closes.length - 1] = livePrice;
  }
  return computeWilderRsi(closes, period);
}

export type BriefAssetClass = 'crypto' | 'stocks';

export function classifyBriefAssetClass(symbol: string): BriefAssetClass {
  const source = resolveServerAlertSource(symbol);
  return source === 'yahoo' ? 'stocks' : 'crypto';
}

export interface BriefSymbolTechnicals {
  rsi14: number | null;
  ema50: number | null;
  ema200: number | null;
  distEma50Pct: number | null;
  distEma200Pct: number | null;
  emaTrendBadge: string | null;
}

export function computeBriefSymbolTechnicals(
  bars: readonly BriefDailyBar[],
  livePrice?: number | null
): BriefSymbolTechnicals {
  const validBars = Array.isArray(bars)
    ? bars.filter((b) => Number.isFinite(b.timestamp) && Number.isFinite(b.close) && b.close > 0)
    : [];
  const price =
    typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : validBars.length > 0
        ? validBars[validBars.length - 1].close
        : null;

  const rsi14 = getLatestRsiValue(validBars, 14, price);
  const ema50 = getLatestEmaValue(validBars, 50, price);
  const ema200 = getLatestEmaValue(validBars, 200, price);

  const distEma50Pct =
    price !== null && ema50 !== null && ema50 > 0 ? ((price - ema50) / ema50) * 100 : null;
  const distEma200Pct =
    price !== null && ema200 !== null && ema200 > 0 ? ((price - ema200) / ema200) * 100 : null;

  let emaTrendBadge: string | null = null;
  if (price !== null) {
    if (ema50 !== null && ema200 !== null) {
      if (price >= ema50 && price >= ema200) emaTrendBadge = '>EMA50/200';
      else if (price <= ema50 && price <= ema200) emaTrendBadge = '<EMA50/200';
      else emaTrendBadge = 'Between 50/200';
    } else if (ema50 !== null) {
      emaTrendBadge = price >= ema50 ? '>EMA50' : '<EMA50';
    }
  }

  return {
    rsi14,
    ema50,
    ema200,
    distEma50Pct,
    distEma200Pct,
    emaTrendBadge,
  };
}

/**
 * Computes percentage change over `lookbackDays` (e.g. 7d / 1W) from daily bars
 * plus optional live price, anchored to the bar closest to `latestTimestamp - lookbackDays * 86400s`.
 */
export function computePeriodChangePctFromDailyBars(
  bars: readonly BriefDailyBar[],
  livePrice?: number | null,
  lookbackDays = 7
): number | null {
  if (!Array.isArray(bars) || bars.length < 2) return null;
  const valid = bars.filter(
    (b) => Number.isFinite(b.timestamp) && Number.isFinite(b.close) && b.close > 0
  );
  if (valid.length < 2) return null;

  const latestBar = valid[valid.length - 1];
  const currentPrice =
    typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : latestBar.close;

  const targetTs = latestBar.timestamp - lookbackDays * 24 * 60 * 60 * 1000;
  let anchorBar = valid[0];
  let bestDiff = Math.abs(valid[0].timestamp - targetTs);

  for (let i = 1; i < valid.length - 1; i++) {
    const diff = Math.abs(valid[i].timestamp - targetTs);
    if (diff <= bestDiff) {
      bestDiff = diff;
      anchorBar = valid[i];
    }
  }

  if (!anchorBar || anchorBar.close <= 0) return null;
  return ((currentPrice - anchorBar.close) / anchorBar.close) * 100;
}

export interface BriefPortfolioHoldingInput {
  symbol: string;
  assetType: 'crypto' | 'stock';
  quantity: number;
  avgBuyPrice: number;
  currency: string;
}

export interface BriefPortfolioHoldingResult {
  symbol: string;
  label: string;
  assetClass: BriefAssetClass;
  valueUsd: number;
  costBasisUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  livePrice: number;
  technicals?: BriefSymbolTechnicals | null;
}

export interface BriefPortfolioSummary {
  totalValueUsd: number;
  totalCostBasisUsd: number;
  totalUnrealizedPnlUsd: number;
  totalUnrealizedPnlPct: number;
  valuedHoldingsCount: number;
  totalHoldingsCount: number;
  topWinner: BriefPortfolioHoldingResult | null;
  topLoser: BriefPortfolioHoldingResult | null;
  holdings: BriefPortfolioHoldingResult[];
}

export function computePortfolioBriefSummary(
  holdings: readonly BriefPortfolioHoldingInput[],
  livePrices: ReadonlyMap<string, number>,
  fxRatesToUsd: ReadonlyMap<string, number>,
  technicalsBySymbol?: ReadonlyMap<string, BriefSymbolTechnicals>
): BriefPortfolioSummary {
  let totalValueUsd = 0;
  let totalCostBasisUsd = 0;
  const valued: BriefPortfolioHoldingResult[] = [];

  for (const h of holdings) {
    if (!Number.isFinite(h.quantity) || h.quantity <= 0) continue;
    if (!Number.isFinite(h.avgBuyPrice) || h.avgBuyPrice < 0) continue;

    const livePrice = livePrices.get(h.symbol);
    if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
      continue;
    }

    const cur = (h.currency || 'USD').trim().toUpperCase();
    const fx = cur === 'USD' || cur === 'USDT' || cur === 'USDC' ? 1 : (fxRatesToUsd.get(cur) ?? 1);
    const safeFx = Number.isFinite(fx) && fx > 0 ? fx : 1;

    const valueUsd = h.quantity * livePrice * safeFx;
    const costBasisUsd = h.quantity * h.avgBuyPrice * safeFx;
    const unrealizedPnlUsd = valueUsd - costBasisUsd;
    const unrealizedPnlPct = costBasisUsd > 0 ? (unrealizedPnlUsd / costBasisUsd) * 100 : 0;

    totalValueUsd += valueUsd;
    totalCostBasisUsd += costBasisUsd;

    valued.push({
      symbol: h.symbol,
      label: formatTelegramSymbolLabel(h.symbol),
      assetClass: h.assetType === 'stock' ? 'stocks' : classifyBriefAssetClass(h.symbol),
      valueUsd,
      costBasisUsd,
      unrealizedPnlUsd,
      unrealizedPnlPct,
      livePrice,
      ...(technicalsBySymbol?.has(h.symbol)
        ? { technicals: technicalsBySymbol.get(h.symbol) ?? null }
        : {}),
    });
  }

  const totalUnrealizedPnlUsd = totalValueUsd - totalCostBasisUsd;
  const totalUnrealizedPnlPct =
    totalCostBasisUsd > 0 ? (totalUnrealizedPnlUsd / totalCostBasisUsd) * 100 : 0;

  const sortedByPct = [...valued].sort((a, b) => b.unrealizedPnlPct - a.unrealizedPnlPct);
  const topWinner = sortedByPct.length > 0 ? sortedByPct[0] : null;
  const topLoser =
    sortedByPct.length > 1
      ? sortedByPct[sortedByPct.length - 1]
      : sortedByPct.length === 1 && sortedByPct[0].unrealizedPnlPct < 0
        ? sortedByPct[0]
        : null;

  return {
    totalValueUsd,
    totalCostBasisUsd,
    totalUnrealizedPnlUsd,
    totalUnrealizedPnlPct,
    valuedHoldingsCount: valued.length,
    totalHoldingsCount: holdings.length,
    topWinner,
    topLoser,
    holdings: sortedByPct,
  };
}

export interface BriefWatchlistQuote {
  symbol: string;
  label: string;
  assetClass?: BriefAssetClass;
  price: number;
  changePct: number;
  technicals?: BriefSymbolTechnicals | null;
}

export interface BriefWatchlistMovers {
  periodLabel: '24h' | '7d';
  totalQuoted: number;
  gainers: BriefWatchlistQuote[];
  losers: BriefWatchlistQuote[];
}

export function computeWatchlistMovers(
  quotes: readonly BriefWatchlistQuote[],
  periodLabel: '24h' | '7d',
  limit = 3
): BriefWatchlistMovers {
  const valid = quotes.filter(
    (q) => Number.isFinite(q.price) && q.price > 0 && Number.isFinite(q.changePct)
  );
  const sortedDesc = [...valid].sort((a, b) => b.changePct - a.changePct);
  const gainers = sortedDesc.filter((q) => q.changePct > 0).slice(0, limit);
  const losers = [...valid]
    .sort((a, b) => a.changePct - b.changePct)
    .filter((q) => q.changePct < 0)
    .slice(0, limit);

  return {
    periodLabel,
    totalQuoted: valid.length,
    gainers,
    losers,
  };
}

export interface BriefAlertInput {
  id: string;
  symbol: string;
  alertType?: CronAlertType;
  condition: CronAlertCondition;
  targetPrice: number;
  emaPeriod?: number;
  emaTimeframe?: CronAlertTimeframe;
  emaTriggerOn?: CronAlertTriggerOn;
  withinPct?: number;
  active: boolean;
  triggered?: boolean;
  triggeredAt?: number | null;
}

export interface BriefApproachingAlert {
  id: string;
  symbol: string;
  label: string;
  alertType: CronAlertType;
  condition: CronAlertCondition;
  currentPrice: number;
  referencePrice: number;
  distancePct: number; // signed: (current - ref) / ref * 100
  absDistancePct: number;
  emaPeriod?: number;
  emaTimeframe?: CronAlertTimeframe;
  withinPct?: number;
}

export function computeApproachingAlerts(
  alerts: readonly BriefAlertInput[],
  livePrices: ReadonlyMap<string, number>,
  emaValuesByAlertId: ReadonlyMap<string, number>,
  thresholdPct: number
): BriefApproachingAlert[] {
  const safeThreshold =
    Number.isFinite(thresholdPct) && thresholdPct > 0
      ? thresholdPct
      : DEFAULT_MARKET_BRIEF_SETTINGS.approachingThresholdPct;
  const results: BriefApproachingAlert[] = [];

  for (const alert of alerts) {
    if (!alert.active || alert.triggered === true || alert.triggeredAt != null) {
      continue;
    }

    const currentPrice = livePrices.get(alert.symbol);
    if (typeof currentPrice !== 'number' || !Number.isFinite(currentPrice) || currentPrice <= 0) {
      continue;
    }

    const isEma =
      alert.alertType === 'ema' && typeof alert.emaPeriod === 'number' && !!alert.emaTimeframe;
    const referencePrice = isEma ? emaValuesByAlertId.get(alert.id) : alert.targetPrice;

    if (
      typeof referencePrice !== 'number' ||
      !Number.isFinite(referencePrice) ||
      referencePrice <= 0
    ) {
      continue;
    }

    const distancePct = ((currentPrice - referencePrice) / referencePrice) * 100;
    const absDistancePct = Math.abs(distancePct);

    if (absDistancePct <= safeThreshold) {
      results.push({
        id: alert.id,
        symbol: alert.symbol,
        label: formatTelegramSymbolLabel(alert.symbol),
        alertType: isEma ? 'ema' : 'price',
        condition: alert.condition,
        currentPrice,
        referencePrice,
        distancePct,
        absDistancePct,
        ...(isEma
          ? {
              emaPeriod: Math.trunc(alert.emaPeriod!),
              emaTimeframe: alert.emaTimeframe,
              ...(typeof alert.withinPct === 'number' ? { withinPct: alert.withinPct } : {}),
            }
          : {}),
      });
    }
  }

  return results.sort((a, b) => a.absDistancePct - b.absDistancePct);
}

export interface MarketBriefPayload {
  cadence: 'daily' | 'weekly';
  depth?: MarketBriefDepth;
  dateLabel: string;
  timezone?: string;
  periodLabel: '24h' | '7d';
  portfolio?: BriefPortfolioSummary | null;
  watchlistMovers?: BriefWatchlistMovers | null;
  watchlistQuotesSnapshot?: BriefWatchlistQuote[];
  approachingAlerts?: BriefApproachingAlert[] | null;
  approachingThresholdPct: MarketBriefProximityPct;
  aiRecapBullets?: string[] | null;
  aiModelUsed?: string | null;
}

export const PRIMARY_BRIEF_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_BRIEF_GEMINI_MODEL = 'gemini-3.5-flash-lite';

function serializeTechnicalsForPrompt(tech?: BriefSymbolTechnicals | null) {
  if (!tech) return undefined;
  return {
    rsi14: tech.rsi14 !== null ? Number(tech.rsi14.toFixed(1)) : null,
    ema50: tech.ema50 !== null ? Number(tech.ema50.toPrecision(6)) : null,
    ema200: tech.ema200 !== null ? Number(tech.ema200.toPrecision(6)) : null,
    distEma50Pct: tech.distEma50Pct !== null ? Number(tech.distEma50Pct.toFixed(2)) : null,
    distEma200Pct: tech.distEma200Pct !== null ? Number(tech.distEma200Pct.toFixed(2)) : null,
    emaTrend: tech.emaTrendBadge,
  };
}

export function buildAiMarketRecapPrompt(data: MarketBriefPayload): string {
  const depth: MarketBriefDepth = data.depth === 'detailed' ? 'detailed' : 'basic';
  const quotes = data.watchlistQuotesSnapshot ?? [];
  const advancers = quotes.filter((q) => q.changePct > 0).length;
  const decliners = quotes.filter((q) => q.changePct < 0).length;

  const cryptoQuotes = quotes.filter((q) => (q.assetClass ?? classifyBriefAssetClass(q.symbol)) === 'crypto');
  const stockQuotes = quotes.filter((q) => (q.assetClass ?? classifyBriefAssetClass(q.symbol)) === 'stocks');

  const groundedJson = {
    cadence: data.cadence,
    depth,
    period: data.periodLabel,
    dateBrussels: data.dateLabel,
    timezone: resolveMarketBriefTimeZone(data.timezone),
    breadth: {
      trackedCount: quotes.length,
      advancers,
      decliners,
      cryptoAdvancers: cryptoQuotes.filter((q) => q.changePct > 0).length,
      cryptoTotal: cryptoQuotes.length,
      stocksAdvancers: stockQuotes.filter((q) => q.changePct > 0).length,
      stocksTotal: stockQuotes.length,
    },
    portfolioContext: data.portfolio
      ? {
          overallBias:
            data.portfolio.totalUnrealizedPnlUsd > 0
              ? 'net_positive'
              : data.portfolio.totalUnrealizedPnlUsd < 0
                ? 'net_negative'
                : 'flat',
          topWinnerSymbol: data.portfolio.topWinner?.label ?? null,
          topLoserSymbol: data.portfolio.topLoser?.label ?? null,
          ...(depth === 'detailed'
            ? {
                holdingsTechnicals: data.portfolio.holdings.slice(0, 25).map((h) => ({
                  symbol: h.label,
                  assetClass: h.assetClass,
                  price: h.livePrice,
                  ...(serializeTechnicalsForPrompt(h.technicals) ?? {}),
                })),
              }
            : {}),
        }
      : null,
    watchlistMovers: data.watchlistMovers
      ? {
          period: data.watchlistMovers.periodLabel,
          gainers: data.watchlistMovers.gainers.map((g) => ({
            symbol: g.label,
            assetClass: g.assetClass ?? classifyBriefAssetClass(g.symbol),
            price: g.price,
            changePct: Number(g.changePct.toFixed(2)),
          })),
          losers: data.watchlistMovers.losers.map((l) => ({
            symbol: l.label,
            assetClass: l.assetClass ?? classifyBriefAssetClass(l.symbol),
            price: l.price,
            changePct: Number(l.changePct.toFixed(2)),
          })),
        }
      : null,
    watchlistQuotes: quotes.slice(0, depth === 'detailed' ? 50 : 30).map((q) => ({
      symbol: q.label,
      assetClass: q.assetClass ?? classifyBriefAssetClass(q.symbol),
      price: q.price,
      changePct: Number(q.changePct.toFixed(2)),
      ...(depth === 'detailed' ? serializeTechnicalsForPrompt(q.technicals) : {}),
    })),
    approachingAlerts: (data.approachingAlerts ?? []).slice(0, 12).map((a) => ({
      symbol: a.label,
      type: a.alertType,
      condition: a.condition,
      currentPrice: a.currentPrice,
      targetOrEma: a.referencePrice,
      distancePct: Number(a.distancePct.toFixed(2)),
      ema: a.alertType === 'ema' ? `${a.emaTimeframe ?? ''} EMA ${a.emaPeriod ?? ''}`.trim() : null,
    })),
  };

  if (depth === 'detailed') {
    return [
      'You are a concise cross-asset technical analyst writing the closing AI Market Recap for a detailed personal Telegram digest.',
      'The message ABOVE your recap already lists portfolio balances, itemized holding P&L, full watchlist technicals (price, change, RSI, EMA trend), and approaching alerts.',
      'Write strictly 4 to 5 concise bullet points (each starting with "- ") covering:',
      '1) Cross-asset sector rotation and divergence (e.g., crypto vs. quantum/tech equities, indices, or commodities/futures).',
      '2) Overbought or oversold RSI(14) setups and momentum extremes across the tracked tickers.',
      '3) Key EMA 50 / EMA 200 trend positioning, crossovers, or imminent retests (using distEma50Pct / distEma200Pct).',
      '4) Risk tone, market breadth, and the highest-conviction technical or alert levels to watch next.',
      'Rules:',
      '- NEVER repeat raw portfolio dollar balances or mechanically restate the full table of individual percentage moves already printed above.',
      '- Always use standard "$" and "%" symbols when referencing price levels, distances, or thresholds (e.g., "$95,000", "2.1%", never words like "dollars" or "percent" and no LaTeX).',
      '- Ground every observation strictly in LIVE_MARKET_JSON below. Never invent news events or external facts.',
      '- Keep each bullet under 28 words, plain text only (no markdown bold/italics/HTML/hashtags).',
      '- Output ONLY the 4-5 bullet lines and nothing else.',
      '',
      'LIVE_MARKET_JSON:',
      JSON.stringify(groundedJson),
    ].join('\n');
  }

  return [
    'You are a concise cross-asset trading desk analyst writing the closing AI Market Recap for a personal Telegram digest.',
    'The message ABOVE your recap already lists exact portfolio dollar totals, unrealized P&L figures, top gainers/losers with individual percentage moves, and approaching alerts.',
    'Write strictly 3 concise bullet points (each starting with "- ") that synthesize higher-level cross-asset themes:',
    '1) Cross-asset or sector divergence (e.g., equities, high-beta tech/quantum names, commodities/futures vs. crypto).',
    '2) Overall risk tone and market breadth across the tracked watchlist.',
    '3) Notable outliers, relative-strength clusters, or key technical/alert levels worth watching.',
    'Rules:',
    '- NEVER repeat raw portfolio dollar totals, total P&L figures, or individual ticker percentage lists already shown above.',
    '- When referencing any price level, threshold, or spread, use standard "$" and "%" symbols (e.g., "$95,000", "2%", not words like "dollars" or "percent" and no LaTeX).',
    '- Ground every observation strictly in the tickers and numbers in LIVE_MARKET_JSON below. Never invent news catalysts or external facts.',
    '- Keep each bullet under 26 words, plain text only (no markdown bold/italics/HTML/hashtags).',
    '- Output ONLY the 3 bullet lines and nothing else.',
    '',
    'LIVE_MARKET_JSON:',
    JSON.stringify(groundedJson),
  ].join('\n');
}

export function parseGeminiRecapBullets(rawText: string, maxBullets = 3): string[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^[-•*]\s+/, '').replace(/^\d+\.\s+/, '').trim())
    .map((line) => line.replace(/\*\*(.*?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim())
    .filter((line) => line.length >= 6);

  return lines.slice(0, maxBullets);
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
      }>;
    };
  }>;
  error?: {
    message?: string;
    code?: number;
  };
}

function extractGeminiResponseText(json: GeminiGenerateContentResponse): string {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part) => part && part.thought !== true && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('\n')
    .trim();
}

export async function generateGeminiMarketRecap(
  data: MarketBriefPayload,
  options: {
    apiKey?: string | null;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {}
): Promise<{ bullets: string[] | null; model: string | null; error?: string }> {
  const apiKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : '';
  if (!apiKey) {
    return { bullets: null, model: null, error: 'missing-gemini-api-key' };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 25_000;
  const prompt = buildAiMarketRecapPrompt(data);
  const maxBullets = data.depth === 'detailed' ? 5 : 3;

  const attempts: Array<{
    model: string;
    generationConfig: Record<string, unknown>;
  }> = [
    {
      model: PRIMARY_BRIEF_GEMINI_MODEL,
      generationConfig: {
        thinkingConfig: { thinkingLevel: 'HIGH' },
        maxOutputTokens: 2048,
      },
    },
    {
      model: FALLBACK_BRIEF_GEMINI_MODEL,
      generationConfig: {
        maxOutputTokens: 1024,
      },
    },
  ];

  let lastError = 'gemini-request-failed';

  for (const attempt of attempts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(attempt.model)}:generateContent`;
      const response = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'User-Agent': 'aistudio-build',
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: prompt }],
            },
          ],
          generationConfig: attempt.generationConfig,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        lastError = `${attempt.model} HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 140)}` : ''}`;
        continue;
      }

      const payload = (await response.json()) as GeminiGenerateContentResponse;
      const text = extractGeminiResponseText(payload);
      const bullets = parseGeminiRecapBullets(text, maxBullets);
      if (bullets.length > 0) {
        return { bullets, model: attempt.model };
      }

      lastError = `${attempt.model} returned empty recap`;
    } catch (err) {
      lastError =
        err instanceof Error ? `${attempt.model}: ${err.message}` : `${attempt.model} request error`;
    } finally {
      clearTimeout(timer);
    }
  }

  return { bullets: null, model: null, error: lastError };
}

function formatSignedUsd(value: number): string {
  const sign = value >= 0 ? '+' : '-';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatUsd(value: number): string {
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedPct(value: number): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function formatApproachingConditionShort(alert: BriefApproachingAlert): string {
  if (alert.alertType === 'ema' && alert.emaPeriod && alert.emaTimeframe) {
    const tf = formatTimeframeBadge(alert.emaTimeframe);
    const dir =
      alert.condition === 'crosses_above'
        ? '↑'
        : alert.condition === 'crosses_below'
          ? '↓'
          : '±';
    return `${tf} EMA ${alert.emaPeriod} ${dir} $${formatTelegramPrice(alert.referencePrice)}`;
  }

  const symbol =
    alert.condition === 'above' ? '&gt;' : alert.condition === 'below' ? '&lt;' : '×';
  return `${symbol} $${formatTelegramPrice(alert.referencePrice)}`;
}

function formatTechnicalRowHtml(item: BriefWatchlistQuote): string {
  const dot = item.changePct >= 0 ? '🟢' : '🔴';
  const rsiPart =
    item.technicals?.rsi14 !== null && item.technicals?.rsi14 !== undefined
      ? ` | RSI ${Math.round(item.technicals.rsi14)}`
      : '';
  const emaPart = item.technicals?.emaTrendBadge
    ? ` | ${escapeTelegramHtml(item.technicals.emaTrendBadge)}`
    : '';
  return `• ${dot} <b>${escapeTelegramHtml(item.label)}</b> <code>$${formatTelegramPrice(item.price)}</code> (${escapeTelegramHtml(formatSignedPct(item.changePct))})${rsiPart}${emaPart}`;
}

function splitLongSectionByLines(section: string, maxChars: number): string[] {
  if (section.length <= maxChars) return [section];
  const lines = section.split('\n');
  const headerLine = lines[0] ?? '';
  const chunks: string[] = [];
  let current = '';

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current) {
      chunks.push(current);
      // Repeat section heading on continuation chunk if it fits cleanly
      const cont = headerLine && line !== headerLine ? `${headerLine} <i>(cont.)</i>\n${line}` : line;
      current = cont.length <= maxChars ? cont : line.slice(0, maxChars - 1) + '…';
    } else {
      chunks.push(line.slice(0, maxChars - 1) + '…');
      current = '';
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Formats the Telegram Market Brief as one or more HTML messages, automatically
 * splitting cleanly at section boundaries whenever length exceeds `maxCharsPerMessage`
 * (default 3,800 chars, safely below Telegram's 4,096-character limit).
 */
export function formatTelegramMarketBriefMessages(
  data: MarketBriefPayload,
  maxCharsPerMessage = 3800
): string[] {
  const depth: MarketBriefDepth = data.depth === 'detailed' ? 'detailed' : 'basic';
  const titleCadence = data.cadence === 'daily' ? 'Daily' : 'Weekly';
  const depthTag = depth === 'detailed' ? ' Detailed' : '';
  const displayTimezone = resolveMarketBriefTimeZone(data.timezone);
  const headerBlock = [
    `📊 <b>VinnieView ${titleCadence}${depthTag} Market Brief</b>`,
    `<i>${escapeTelegramHtml(data.dateLabel)} • ${escapeTelegramHtml(displayTimezone)}</i>`,
  ].join('\n');

  const sectionBlocks: string[] = [];

  // 1. Portfolio P&L section
  if (data.portfolio) {
    const lines: string[] = [`💼 <b>Portfolio P&amp;L</b>`];
    if (data.portfolio.valuedHoldingsCount === 0) {
      lines.push(`No valued portfolio holdings found.`);
    } else {
      const pnlEmoji = data.portfolio.totalUnrealizedPnlUsd >= 0 ? '🟢' : '🔴';
      lines.push(`Value: <b>${escapeTelegramHtml(formatUsd(data.portfolio.totalValueUsd))}</b>`);
      lines.push(
        `Unrealized: ${pnlEmoji} <b>${escapeTelegramHtml(formatSignedUsd(data.portfolio.totalUnrealizedPnlUsd))}</b> (${escapeTelegramHtml(formatSignedPct(data.portfolio.totalUnrealizedPnlPct))})`
      );

      if (depth === 'detailed') {
        for (const h of data.portfolio.holdings) {
          const hEmoji = h.unrealizedPnlUsd >= 0 ? '🟢' : '🔴';
          lines.push(
            `• ${hEmoji} <b>${escapeTelegramHtml(h.label)}</b> <code>$${formatTelegramPrice(h.livePrice)}</code> | ${escapeTelegramHtml(formatSignedPct(h.unrealizedPnlPct))} (${escapeTelegramHtml(formatSignedUsd(h.unrealizedPnlUsd))})`
          );
        }
      } else {
        if (data.portfolio.topWinner) {
          const w = data.portfolio.topWinner;
          lines.push(
            `Top Winner: <b>${escapeTelegramHtml(w.label)}</b> ${escapeTelegramHtml(formatSignedPct(w.unrealizedPnlPct))} (${escapeTelegramHtml(formatSignedUsd(w.unrealizedPnlUsd))})`
          );
        }
        if (data.portfolio.topLoser) {
          const l = data.portfolio.topLoser;
          lines.push(
            `Top Loser: <b>${escapeTelegramHtml(l.label)}</b> ${escapeTelegramHtml(formatSignedPct(l.unrealizedPnlPct))} (${escapeTelegramHtml(formatSignedUsd(l.unrealizedPnlUsd))})`
          );
        }
      }
    }
    sectionBlocks.push(lines.join('\n'));
  }

  // 2. Watchlist section (Basic: Top 3 Gainers & Losers | Detailed: Full Technical Roundup grouped by asset class)
  if (data.watchlistMovers) {
    const periodTag = data.watchlistMovers.periodLabel === '7d' ? '7D' : '24H';
    if (depth === 'detailed') {
      const allQuotes = (data.watchlistQuotesSnapshot ?? []).filter(
        (q) => Number.isFinite(q.price) && q.price > 0 && Number.isFinite(q.changePct)
      );
      if (allQuotes.length === 0) {
        sectionBlocks.push(
          [`📈 <b>Watchlist Technical Roundup (${periodTag})</b>`, `No watchlist quotes available.`].join(
            '\n'
          )
        );
      } else {
        const cryptoItems = allQuotes
          .filter((q) => (q.assetClass ?? classifyBriefAssetClass(q.symbol)) === 'crypto')
          .sort((a, b) => b.changePct - a.changePct);
        const stockItems = allQuotes
          .filter((q) => (q.assetClass ?? classifyBriefAssetClass(q.symbol)) === 'stocks')
          .sort((a, b) => b.changePct - a.changePct);

        if (cryptoItems.length > 0) {
          const lines = [`📈 <b>Watchlist Technical Roundup (${periodTag}) — Crypto</b>`];
          for (const item of cryptoItems) {
            lines.push(formatTechnicalRowHtml(item));
          }
          sectionBlocks.push(lines.join('\n'));
        }

        if (stockItems.length > 0) {
          const heading =
            cryptoItems.length > 0
              ? `🏛️ <b>Stocks / Indices / Futures (${periodTag})</b>`
              : `📈 <b>Watchlist Technical Roundup (${periodTag}) — Stocks / Indices / Futures</b>`;
          const lines = [heading];
          for (const item of stockItems) {
            lines.push(formatTechnicalRowHtml(item));
          }
          sectionBlocks.push(lines.join('\n'));
        }
      }
    } else {
      const lines: string[] = [`📈 <b>Watchlist Movers (${periodTag})</b>`];
      if (
        data.watchlistMovers.gainers.length === 0 &&
        data.watchlistMovers.losers.length === 0
      ) {
        lines.push(`No watchlist price movers available.`);
      } else {
        if (data.watchlistMovers.gainers.length > 0) {
          lines.push(`<i>Top Gainers</i>`);
          for (const item of data.watchlistMovers.gainers) {
            lines.push(
              `• 🟢 <b>${escapeTelegramHtml(item.label)}</b> <code>$${formatTelegramPrice(item.price)}</code> (${escapeTelegramHtml(formatSignedPct(item.changePct))})`
            );
          }
        }
        if (data.watchlistMovers.losers.length > 0) {
          lines.push(`<i>Top Losers</i>`);
          for (const item of data.watchlistMovers.losers) {
            lines.push(
              `• 🔴 <b>${escapeTelegramHtml(item.label)}</b> <code>$${formatTelegramPrice(item.price)}</code> (${escapeTelegramHtml(formatSignedPct(item.changePct))})`
            );
          }
        }
      }
      sectionBlocks.push(lines.join('\n'));
    }
  }

  // 3. Approaching Alerts section
  if (data.approachingAlerts !== null && data.approachingAlerts !== undefined) {
    const lines: string[] = [`🎯 <b>Approaching Alerts (≤ ${data.approachingThresholdPct}%)</b>`];
    if (data.approachingAlerts.length === 0) {
      lines.push(`No active alerts within ${data.approachingThresholdPct}% of triggering.`);
    } else {
      const alertSlice = depth === 'detailed' ? data.approachingAlerts : data.approachingAlerts.slice(0, 8);
      for (const alert of alertSlice) {
        const cond = formatApproachingConditionShort(alert);
        lines.push(
          `• <b>${escapeTelegramHtml(alert.label)}</b> ${cond} — now <code>$${formatTelegramPrice(alert.currentPrice)}</code> (${alert.absDistancePct.toFixed(2)}% away)`
        );
      }
    }
    sectionBlocks.push(lines.join('\n'));
  }

  // 4. AI Market Recap section
  if (data.aiRecapBullets && data.aiRecapBullets.length > 0) {
    const maxBullets = depth === 'detailed' ? 5 : 3;
    const lines: string[] = [`✨ <b>AI Market Recap</b>`];
    for (const bullet of data.aiRecapBullets.slice(0, maxBullets)) {
      lines.push(`• ${escapeTelegramHtml(bullet)}`);
    }
    sectionBlocks.push(lines.join('\n'));
  }

  if (sectionBlocks.length === 0) {
    sectionBlocks.push(`No brief sections are currently enabled in Settings.`);
  }

  // Fast path: everything fits comfortably in one Telegram message
  const singleMessage = [headerBlock, ...sectionBlocks].join('\n\n');
  if (singleMessage.length <= maxCharsPerMessage) {
    return [singleMessage];
  }

  // Split cleanly at section boundaries (and line boundaries if any single section exceeds budget)
  const effectiveLimit = Math.max(800, Math.min(3950, maxCharsPerMessage));
  const continuationReserve = 90;
  const normalizedBlocks: string[] = [];
  for (const block of sectionBlocks) {
    const pieces = splitLongSectionByLines(block, effectiveLimit - continuationReserve);
    normalizedBlocks.push(...pieces);
  }

  const rawMessages: string[] = [];
  let currentMsg = headerBlock;

  for (const block of normalizedBlocks) {
    const candidate = `${currentMsg}\n\n${block}`;
    if (candidate.length <= effectiveLimit) {
      currentMsg = candidate;
    } else {
      rawMessages.push(currentMsg);
      currentMsg = block;
    }
  }
  if (currentMsg) {
    rawMessages.push(currentMsg);
  }

  if (rawMessages.length <= 1) {
    return rawMessages;
  }

  // Prefix continuation messages with a clean Part header while staying within Telegram's limit
  const total = rawMessages.length;
  return rawMessages.map((msg, idx) => {
    if (idx === 0) return msg;
    const partHeader = `📊 <b>VinnieView ${titleCadence}${depthTag} Brief (Part ${idx + 1}/${total})</b>`;
    return `${partHeader}\n\n${msg}`;
  });
}

export function formatTelegramMarketBriefHtml(data: MarketBriefPayload): string {
  return formatTelegramMarketBriefMessages(data).join('\n\n');
}
