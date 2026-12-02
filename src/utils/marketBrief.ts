import type {
  MarketBriefCadence,
  MarketBriefDayOfWeek,
  MarketBriefProximityPct,
  MarketBriefSettings,
} from '../types/trading.ts';
import {
  escapeTelegramHtml,
  formatTelegramPrice,
  formatTelegramSymbolLabel,
  formatTimeframeBadge,
  type CronAlertCondition,
  type CronAlertTimeframe,
  type CronAlertTriggerOn,
  type CronAlertType,
} from './cronAlerts.ts';

export const MARKET_BRIEF_TIMEZONE = 'Europe/Brussels';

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

export const DEFAULT_MARKET_BRIEF_SETTINGS: MarketBriefSettings = {
  cadence: 'off',
  dayOfWeek: 'saturday',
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

  const rawThreshold = Number(obj.approachingThresholdPct);
  const approachingThresholdPct: MarketBriefProximityPct = VALID_PROXIMITY.has(
    rawThreshold as MarketBriefProximityPct
  )
    ? (rawThreshold as MarketBriefProximityPct)
    : defaults.approachingThresholdPct;

  return {
    cadence,
    dayOfWeek,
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

export function getBrusselsDayOfWeek(date: Date = new Date()): MarketBriefDayOfWeek {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: MARKET_BRIEF_TIMEZONE,
    weekday: 'long',
  })
    .format(date)
    .toLowerCase();

  if (VALID_DAYS.has(formatted as MarketBriefDayOfWeek)) {
    return formatted as MarketBriefDayOfWeek;
  }
  return 'saturday';
}

export function formatBrusselsDateLabel(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: MARKET_BRIEF_TIMEZONE,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function shouldRunMarketBrief(
  settings: MarketBriefSettings,
  options: { force?: boolean; now?: Date } = {}
): { shouldRun: boolean; reason?: 'off' | 'not-scheduled-day'; brusselsDay: MarketBriefDayOfWeek } {
  const now = options.now ?? new Date();
  const brusselsDay = getBrusselsDayOfWeek(now);

  if (options.force) {
    return { shouldRun: true, brusselsDay };
  }

  if (settings.cadence === 'off') {
    return { shouldRun: false, reason: 'off', brusselsDay };
  }

  if (settings.cadence === 'weekly' && settings.dayOfWeek !== brusselsDay) {
    return { shouldRun: false, reason: 'not-scheduled-day', brusselsDay };
  }

  return { shouldRun: true, brusselsDay };
}

export interface BriefDailyBar {
  timestamp: number;
  close: number;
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
  valueUsd: number;
  costBasisUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  livePrice: number;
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
  fxRatesToUsd: ReadonlyMap<string, number>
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
      valueUsd,
      costBasisUsd,
      unrealizedPnlUsd,
      unrealizedPnlPct,
      livePrice,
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
  price: number;
  changePct: number;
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
    Number.isFinite(thresholdPct) && thresholdPct > 0 ? thresholdPct : DEFAULT_MARKET_BRIEF_SETTINGS.approachingThresholdPct;
  const results: BriefApproachingAlert[] = [];

  for (const alert of alerts) {
    if (!alert.active || alert.triggered === true || alert.triggeredAt != null) {
      continue;
    }

    const currentPrice = livePrices.get(alert.symbol);
    if (typeof currentPrice !== 'number' || !Number.isFinite(currentPrice) || currentPrice <= 0) {
      continue;
    }

    const isEma = alert.alertType === 'ema' && typeof alert.emaPeriod === 'number' && !!alert.emaTimeframe;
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
  dateLabel: string;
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

export function buildAiMarketRecapPrompt(data: MarketBriefPayload): string {
  const quotes = data.watchlistQuotesSnapshot ?? [];
  const advancers = quotes.filter((q) => q.changePct > 0).length;
  const decliners = quotes.filter((q) => q.changePct < 0).length;

  const groundedJson = {
    cadence: data.cadence,
    period: data.periodLabel,
    dateBrussels: data.dateLabel,
    breadth: {
      trackedCount: quotes.length,
      advancers,
      decliners,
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
        }
      : null,
    watchlistMovers: data.watchlistMovers
      ? {
          period: data.watchlistMovers.periodLabel,
          gainers: data.watchlistMovers.gainers.map((g) => ({
            symbol: g.label,
            price: g.price,
            changePct: Number(g.changePct.toFixed(2)),
          })),
          losers: data.watchlistMovers.losers.map((l) => ({
            symbol: l.label,
            price: l.price,
            changePct: Number(l.changePct.toFixed(2)),
          })),
        }
      : null,
    watchlistQuotes: quotes.slice(0, 30).map((q) => ({
      symbol: q.label,
      price: q.price,
      changePct: Number(q.changePct.toFixed(2)),
    })),
    approachingAlerts: (data.approachingAlerts ?? []).slice(0, 10).map((a) => ({
      symbol: a.label,
      type: a.alertType,
      condition: a.condition,
      currentPrice: a.currentPrice,
      targetOrEma: a.referencePrice,
      distancePct: Number(a.distancePct.toFixed(2)),
      ema: a.alertType === 'ema' ? `${a.emaTimeframe ?? ''} EMA ${a.emaPeriod ?? ''}`.trim() : null,
    })),
  };

  return [
    'You are a concise cross-asset trading desk analyst writing the closing AI Market Recap for a personal Telegram digest.',
    'The message ABOVE your recap already lists exact portfolio dollar totals, unrealized P&L figures, top gainers/losers with individual percentage moves, and approaching alerts.',
    'Write strictly 3 concise bullet points (each starting with "- ") that synthesize higher-level cross-asset themes:',
    '1) Cross-asset or sector divergence (e.g., equities, high-beta tech/quantum names, commodities/futures vs. crypto).',
    '2) Overall risk tone and market breadth across the tracked watchlist.',
    '3) Notable outliers, relative-strength clusters, or key technical/alert levels worth watching.',
    'Rules:',
    '- Do NOT repeat raw portfolio dollar totals, total P&L figures, or mechanically list individual ticker percentages already shown above.',
    '- When referencing any price level, threshold, or spread, use standard "$" and "%" symbols (e.g., "$95,000", "2%", not words like "dollars" or "percent" and no LaTeX).',
    '- Ground every observation strictly in the tickers and numbers in LIVE_MARKET_JSON below. Never invent news catalysts or external facts.',
    '- Keep each bullet under 26 words, plain text only (no markdown bold/italics/HTML/hashtags).',
    '- Output ONLY the 3 bullet lines and nothing else.',
    '',
    'LIVE_MARKET_JSON:',
    JSON.stringify(groundedJson),
  ].join('\n');
}

export function parseGeminiRecapBullets(rawText: string): string[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^[-•*]\s+/, '').replace(/^\d+\.\s+/, '').trim())
    .map((line) => line.replace(/\*\*(.*?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim())
    .filter((line) => line.length >= 6);

  return lines.slice(0, 3);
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
      const bullets = parseGeminiRecapBullets(text);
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

export function formatTelegramMarketBriefHtml(data: MarketBriefPayload): string {
  const titleCadence = data.cadence === 'daily' ? 'Daily' : 'Weekly';
  const lines: string[] = [
    `📊 <b>VinnieView ${titleCadence} Market Brief</b>`,
    `<i>${escapeTelegramHtml(data.dateLabel)} • Europe/Brussels</i>`,
  ];

  let hasSection = false;

  if (data.portfolio) {
    hasSection = true;
    lines.push('');
    lines.push(`💼 <b>Portfolio P&amp;L</b>`);
    if (data.portfolio.valuedHoldingsCount === 0) {
      lines.push(`No valued portfolio holdings found.`);
    } else {
      const pnlEmoji = data.portfolio.totalUnrealizedPnlUsd >= 0 ? '🟢' : '🔴';
      lines.push(`Value: <b>${escapeTelegramHtml(formatUsd(data.portfolio.totalValueUsd))}</b>`);
      lines.push(
        `Unrealized: ${pnlEmoji} <b>${escapeTelegramHtml(formatSignedUsd(data.portfolio.totalUnrealizedPnlUsd))}</b> (${escapeTelegramHtml(formatSignedPct(data.portfolio.totalUnrealizedPnlPct))})`
      );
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

  if (data.watchlistMovers) {
    hasSection = true;
    const periodTag = data.watchlistMovers.periodLabel === '7d' ? '7D' : '24H';
    lines.push('');
    lines.push(`📈 <b>Watchlist Movers (${periodTag})</b>`);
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
  }

  if (data.approachingAlerts !== null && data.approachingAlerts !== undefined) {
    hasSection = true;
    lines.push('');
    lines.push(`🎯 <b>Approaching Alerts (≤ ${data.approachingThresholdPct}%)</b>`);
    if (data.approachingAlerts.length === 0) {
      lines.push(`No active alerts within ${data.approachingThresholdPct}% of triggering.`);
    } else {
      for (const alert of data.approachingAlerts.slice(0, 8)) {
        const cond = formatApproachingConditionShort(alert);
        lines.push(
          `• <b>${escapeTelegramHtml(alert.label)}</b> ${cond} — now <code>$${formatTelegramPrice(alert.currentPrice)}</code> (${alert.absDistancePct.toFixed(2)}% away)`
        );
      }
    }
  }

  if (data.aiRecapBullets && data.aiRecapBullets.length > 0) {
    hasSection = true;
    lines.push('');
    lines.push(`✨ <b>AI Market Recap</b>`);
    for (const bullet of data.aiRecapBullets.slice(0, 3)) {
      lines.push(`• ${escapeTelegramHtml(bullet)}`);
    }
  }

  if (!hasSection) {
    lines.push('');
    lines.push(`No brief sections are currently enabled in Settings.`);
  }

  const fullText = lines.join('\n');
  if (fullText.length <= 4000) {
    return fullText;
  }
  return `${fullText.slice(0, 3980)}\n…`;
}
