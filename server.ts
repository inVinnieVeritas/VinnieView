import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ALERT_ID_REGEX,
  MAX_ALERTS_PER_USER,
  fetchAlertMirrorFromFirestore,
  fetchBriefMirrorFromFirestore,
  fetchUserFirestoreAlertsViaRest,
  markFirestoreAlertTriggeredViaRest,
  patchAlertMirrorInFirestore,
  patchBriefMirrorInFirestore,
  verifyFirebaseIdToken,
  type MirrorAlertEntry,
  type ServerAlertRecord,
  type ServerBriefSnapshot,
  type ServerTriggeredRecord,
  type VerifiedFirebaseUser,
} from './server/firestoreRest.ts';
import {
  MAX_SYNCED_USERS,
  MIRROR_OWNER_BUCKET,
  buildClientAlertDedupKey,
  buildMirrorAlertListFromMemory,
  buildMirrorTriggeredListFromMemory,
  collectCronFetchRequirements,
  createTelegramDeliveryTracker,
  hydrateAlertsFromMirrorSnapshot,
  reconcileClientSyncedAlerts,
  runCronAlertsEvaluationCycle,
  sendTelegramMessage,
} from './server/alertsCron.ts';
import {
  DEX_SYMBOL_REGEX,
  KRAKEN_SYMBOL_REGEX,
  KUCOIN_SYMBOL_REGEX,
  OKX_SYMBOL_REGEX,
  createMemoizedSpotFetcher,
  createSpotRejectionCooldownTracker,
  fetchFreshSingleSymbolSpotPrice,
  fetchJsonWithTimeout,
  normalizeBinanceSymbolServer,
  resolvePlausibleEmaLivePrices,
  toYahooFinanceSymbol,
  verifyAlertTriggerSpotConfirmation,
  type FreshSingleSymbolSpotResult,
} from './server/spotChecks.ts';
import {
  ALLOWED_INTERVALS,
  BINANCE_BASE_URL,
  CURRENCY_CODE_REGEX,
  DEXSCREENER_BASE_URL,
  DEX_LATEST_KLINES_CACHE_TTL_MS,
  DEX_NETWORK_CONFIG,
  DEX_QUOTE_CACHE_TTL_MS,
  GECKOTERMINAL_BASE_URL,
  HISTORY_KLINES_CACHE_TTL_MS,
  KRAKEN_INTERVAL_MAP,
  KRAKEN_LATEST_KLINES_CACHE_TTL_MS,
  KRAKEN_PAIR_ID_REGEX,
  KUCOIN_INST_ID_REGEX,
  KUCOIN_INTERVAL_MAP,
  KUCOIN_LATEST_KLINES_CACHE_TTL_MS,
  LATEST_KLINES_CACHE_TTL_MS,
  OKX_BAR_MAP,
  OKX_BASE_URL,
  OKX_INST_ID_REGEX,
  OKX_LATEST_KLINES_CACHE_TTL_MS,
  STOCK_LATEST_KLINES_CACHE_TTL_MS,
  YAHOO_CHART_BASE_URL,
  createMarketDataService,
  getFuturesRootServer,
  isValidServerAlertSymbol,
  isYahooInstrumentSymbol,
  normalizeBinanceKlineRows,
  normalizeYahooChartBars,
  sanitizeBriefPortfolioServer,
  sanitizeBriefWatchlistServer,
  type DexNetwork,
  type DexQuoteRecord,
  type DexScreenerPairRaw,
  type GeckoPoolItemRaw,
  type OhlcBarRecord,
  type StockQuoteRecord,
  type TickerSnapshot,
  type YahooChartResponseRaw,
} from './server/marketData.ts';
import {
  evaluateEmaAlertOnBars,
  formatTelegramAlertMessage,
  formatTelegramSymbolLabel,
  formatTelegramTestMessage,
  getLatestEmaValue,
  isCronAlertTimeframe,
  isCronEmaCondition,
  isCronStaticCondition,
  resolveServerAlertSource,
  type CronAlertCondition,
  type CronAlertSource,
  type CronAlertTimeframe,
  type CronAlertTriggerOn,
  type CronAlertType,
} from './src/utils/cronAlerts.ts';
import type { MarketBriefSettings, TickerQuote, TimeframeInterval } from './src/types/trading.ts';
import {
  computeUtcDailyChange,
  extractTodayUtcDayOpen,
  getUtcDayKey,
} from './src/utils/market.ts';
import {
  alignAndBuildRatioBars,
  computeRatioQuote,
  inferRatioPrecisionFromBars,
  parseRatioSymbol,
} from './src/utils/ratio.ts';
import {
  classifyBriefAssetClass,
  computeApproachingAlerts,
  computeBriefSymbolTechnicals,
  computePeriodChangePctFromDailyBars,
  computePortfolioBriefSummary,
  computeWatchlistMovers,
  DEFAULT_MARKET_BRIEF_SETTINGS,
  FALLBACK_BRIEF_GEMINI_MODEL,
  formatMarketBriefDateLabel,
  formatTelegramMarketBriefMessages,
  generateGeminiMarketRecap,
  PRIMARY_BRIEF_GEMINI_MODEL,
  resolveMarketBriefTimeZone,
  sanitizeMarketBriefSettings,
  shouldRunMarketBrief,
  type BriefAlertInput,
  type BriefPortfolioHoldingInput,
  type BriefSymbolTechnicals,
  type BriefWatchlistQuote,
  type MarketBriefPayload,
} from './src/utils/marketBrief.ts';
import {
  checkOwnerAccess,
  evaluateCronSecret,
  getOwnerStartupWarning,
  InMemoryRateLimiter,
  normalizeClientIp,
  parseOwnerAllowlistConfig,
  type CronSecretEvaluation,
} from './src/utils/serverSecurity.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const marketData = createMarketDataService();
const {
  dexQuoteCache,
  setDexQuoteCacheEntry,
  getBinancePairs,
  getBinanceTickerSnapshots,
  getBinanceTradingDaySnapshots,
  getBinanceCatalogTradingDaySnapshots,
  getOkxPairs,
  getOkxTickerSnapshots,
  getKrakenPairs,
  getKrakenTickerSnapshots,
  fetchKrakenKlinesServer,
  getKucoinPairs,
  getKucoinTickerSnapshots,
  getKucoinUtcDayOpen,
  getDexUtcDayOpen,
  fetchKucoinKlinesServer,
  searchDexTokens,
  fetchDexKlines,
  fetchYahooJson,
  searchYahooStocks,
  fetchYahooStockKlines,
  fetchYahooStockQuote,
} = marketData;

// ============================================================================
// Portfolio Analytics Engine (POST /api/portfolio/analytics)
// ============================================================================

type PortfolioAnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'all';

const ALLOWED_ANALYTICS_RANGES = new Set<PortfolioAnalyticsRange>([
  '24h',
  '7d',
  '30d',
  '90d',
  'all',
]);
const PORTFOLIO_24H_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes
const PORTFOLIO_LONG_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const FX_RATE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

const FALLBACK_FX_RATES_TO_USD: Record<string, number> = {
  USD: 1,
  USDT: 1,
  USDC: 1,
  EUR: 1.085,
  GBP: 1.27,
  CHF: 1.13,
  CAD: 0.72,
  AUD: 0.65,
  JPY: 0.0066,
  HKD: 0.128,
  SEK: 0.094,
  NOK: 0.092,
  DKK: 0.145,
  SGD: 0.745,
  INR: 0.0119,
  KRW: 0.00072,
  BRL: 0.175,
};

interface PortfolioAnalyticsTransactionInput {
  type: 'buy' | 'sell';
  quantity: number;
  price: number;
  fee: number;
  date: number;
}

interface PortfolioAnalyticsHoldingInput {
  symbol: string;
  assetType: 'crypto' | 'stock';
  quantity: number;
  avgBuyPrice: number;
  currency: string;
  transactions?: PortfolioAnalyticsTransactionInput[];
}

const portfolioCandleCache = new Map<
  string,
  { bars: OhlcBarRecord[]; cachedAt: number; ttl: number }
>();
const fxRateCache = new Map<string, { rate: number; cachedAt: number }>();

// Serialized queue for GeckoTerminal DEX OHLCV fetches to avoid free-tier 429 bursts
let dexAnalyticsQueueTail: Promise<void> = Promise.resolve();
let lastDexAnalyticsFetchAt = 0;

function enqueueDexAnalyticsFetch<T>(task: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const waitMs = Math.max(0, 360 - (Date.now() - lastDexAnalyticsFetchAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastDexAnalyticsFetchAt = Date.now();
    return task();
  };
  const next = dexAnalyticsQueueTail.then(run, run);
  dexAnalyticsQueueTail = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function isValidAnalyticsSymbol(symbol: string): boolean {
  if (!symbol || symbol.length > 110) return false;
  return (
    normalizeBinanceSymbolServer(symbol) !== null ||
    KRAKEN_SYMBOL_REGEX.test(symbol) ||
    KUCOIN_SYMBOL_REGEX.test(symbol) ||
    OKX_SYMBOL_REGEX.test(symbol) ||
    DEX_SYMBOL_REGEX.test(symbol) ||
    isYahooInstrumentSymbol(symbol)
  );
}

async function getLiveFxRateToUsd(currencyRaw: string): Promise<{ rate: number; live: boolean }> {
  const cur = currencyRaw.trim().toUpperCase();
  if (!cur || cur === 'USD' || cur === 'USDT' || cur === 'USDC') {
    return { rate: 1, live: true };
  }
  if (!CURRENCY_CODE_REGEX.test(cur)) {
    return { rate: 1, live: false };
  }

  const now = Date.now();
  const cached = fxRateCache.get(cur);
  if (cached && now - cached.cachedAt < FX_RATE_CACHE_TTL_MS) {
    return { rate: cached.rate, live: true };
  }

  try {
    const pair = `${cur}USD=X`;
    const url = `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(pair)}?interval=1d&range=5d`;
    const { status, data } = await fetchYahooJson(url, 7000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as YahooChartResponseRaw;
      const result = payload.chart?.result?.[0];
      const meta = result?.meta;
      const closes = (result?.indicators?.quote?.[0]?.close ?? []).filter(
        (c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0
      );
      const rate =
        typeof meta?.regularMarketPrice === 'number' &&
        Number.isFinite(meta.regularMarketPrice) &&
        meta.regularMarketPrice > 0
          ? meta.regularMarketPrice
          : closes.length > 0
            ? closes[closes.length - 1]
            : NaN;
      if (Number.isFinite(rate) && rate > 0) {
        fxRateCache.set(cur, { rate, cachedAt: now });
        return { rate, live: true };
      }
    }
  } catch {
    // Fallback below
  }

  const fallback = FALLBACK_FX_RATES_TO_USD[cur] ?? 1;
  return { rate: fallback, live: false };
}

function setPortfolioCandleCache(key: string, bars: OhlcBarRecord[], ttl: number): void {
  if (portfolioCandleCache.size > 400) {
    const oldest = portfolioCandleCache.keys().next().value;
    if (oldest) portfolioCandleCache.delete(oldest);
  }
  portfolioCandleCache.set(key, { bars, cachedAt: Date.now(), ttl });
}

async function fetchPortfolioSymbolBars(
  symbol: string,
  assetType: 'crypto' | 'stock',
  granularity: 'hourly' | 'daily',
  ttlMs: number
): Promise<OhlcBarRecord[]> {
  const cacheKey = `${symbol}:${granularity}`;
  const now = Date.now();
  const cached = portfolioCandleCache.get(cacheKey);
  if (cached && now - cached.cachedAt < Math.min(cached.ttl, ttlMs)) {
    return cached.bars;
  }

  let bars: OhlcBarRecord[] = [];

  // 1. On-chain DEX pool (GeckoTerminal)
  const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
  if (dexMatch) {
    const network = dexMatch[1] as DexNetwork;
    const poolAddress = dexMatch[3];
    const interval = granularity === 'hourly' ? '1h' : '1d';
    const res = await enqueueDexAnalyticsFetch(() =>
      fetchDexKlines(network, poolAddress, interval)
    );
    bars = res.bars;
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 2a. Kraken Spot pair
  const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol);
  if (krakenMatch) {
    const intervalKey = granularity === 'hourly' ? '1h' : '1d';
    try {
      const res = await fetchKrakenKlinesServer(krakenMatch[1], intervalKey);
      bars = res.bars;
    } catch {
      bars = [];
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 2b. KuCoin Spot pair
  const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol);
  if (kucoinMatch) {
    const intervalKey = granularity === 'hourly' ? '1h' : '1d';
    try {
      const res = await fetchKucoinKlinesServer(kucoinMatch[1], intervalKey);
      bars = res.bars;
    } catch {
      bars = [];
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 2c. OKX Spot pair
  const okxMatch = OKX_SYMBOL_REGEX.exec(symbol);
  if (okxMatch) {
    const instId = okxMatch[1];
    const okxBar = granularity === 'hourly' ? '1H' : '1Dutc';
    const url = new URL(`${OKX_BASE_URL}/market/candles`);
    url.searchParams.set('instId', instId);
    url.searchParams.set('bar', okxBar);
    url.searchParams.set('limit', '300');
    const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as { code?: string; data?: unknown[] };
      if (payload.code === '0' && Array.isArray(payload.data)) {
        bars = normalizeBinanceKlineRows(payload.data);
      }
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 3. Binance Spot pair (also accepts slash-formatted pairs like HYPE/USDT)
  const normalizedBinance = assetType === 'crypto' ? normalizeBinanceSymbolServer(symbol) : null;
  if (normalizedBinance) {
    const interval = granularity === 'hourly' ? '1h' : '1d';
    const limit = granularity === 'hourly' ? '750' : '1000';
    const url = new URL(`${BINANCE_BASE_URL}/klines`);
    url.searchParams.set('symbol', normalizedBinance);
    url.searchParams.set('interval', interval);
    url.searchParams.set('limit', limit);
    const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
    if (status === 200 && Array.isArray(data)) {
      bars = normalizeBinanceKlineRows(data);
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  // 4. Yahoo Finance Stock / ETF / Futures
  if (isYahooInstrumentSymbol(symbol)) {
    const yahooSymbol = toYahooFinanceSymbol(symbol);
    const url = new URL(`${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSymbol)}`);
    if (granularity === 'hourly') {
      url.searchParams.set('interval', '1h');
      url.searchParams.set('range', '1mo');
    } else {
      url.searchParams.set('interval', '1d');
      url.searchParams.set('range', '2y');
    }
    url.searchParams.set('includePrePost', 'false');
    const { status, data } = await fetchYahooJson(url.toString(), 10000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as YahooChartResponseRaw;
      const result = payload.chart?.result?.[0];
      if (result) {
        bars = normalizeYahooChartBars(result.timestamp, result.indicators?.quote?.[0]);
      }
    }
    setPortfolioCandleCache(cacheKey, bars, ttlMs);
    return bars;
  }

  return [];
}

/**
 * Binary-search lookup returning the close price of the most recent bar at or
 * before `targetTs`. Naturally forward-fills stock/ETF prices across weekends
 * and after-hours timestamps so mixed crypto + equity portfolios never dip
 * artificially when stock markets are closed.
 */
function lookupPriceAtOrBefore(
  bars: OhlcBarRecord[],
  targetTs: number,
  fallbackFirstIfEarlier = true
): number | null {
  if (bars.length === 0) return null;
  if (targetTs < bars[0].timestamp) {
    return fallbackFirstIfEarlier ? bars[0].close : null;
  }
  let lo = 0;
  let hi = bars.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].timestamp <= targetTs) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const price = bars[best].close;
  return Number.isFinite(price) && price > 0 ? price : null;
}

function computeHorizonChangePct(
  latestPrice: number | null,
  bars: OhlcBarRecord[],
  nowMs: number,
  lookbackMs: number,
  maxStaleGapMs: number
): number | null {
  if (latestPrice === null || !Number.isFinite(latestPrice) || latestPrice <= 0 || bars.length < 2) {
    return null;
  }
  const targetTs = nowMs - lookbackMs;
  // Ensure history actually reaches back near targetTs (not a brand-new 2-day token for 30d)
  if (bars[0].timestamp > targetTs + maxStaleGapMs) {
    return null;
  }
  const refPrice = lookupPriceAtOrBefore(bars, targetTs, true);
  if (refPrice === null || !Number.isFinite(refPrice) || refPrice <= 0) {
    return null;
  }
  const pct = ((latestPrice - refPrice) / refPrice) * 100;
  return Number.isFinite(pct) ? pct : null;
}

function computeHoldingQuantityAtTimestamp(
  holding: PortfolioAnalyticsHoldingInput,
  timestamp: number,
  useDatedTransactions: boolean
): number {
  if (!useDatedTransactions) return holding.quantity;
  const txs = holding.transactions;
  if (!txs || txs.length === 0 || txs.every((tx) => tx.date <= 0)) {
    return holding.quantity;
  }
  let qty = 0;
  for (const tx of txs) {
    if (tx.date <= timestamp) {
      if (tx.type === 'buy') {
        qty += tx.quantity;
      } else {
        qty = Math.max(0, qty - tx.quantity);
      }
    }
  }
  return qty;
}

function sanitizeAnalyticsHoldingsBody(raw: unknown): PortfolioAnalyticsHoldingInput[] | null {
  if (!Array.isArray(raw) || raw.length > 200) return null;
  const cleaned: PortfolioAnalyticsHoldingInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim() : '';
    if (!isValidAnalyticsSymbol(symbol)) continue;
    const assetType: 'crypto' | 'stock' = obj.assetType === 'stock' ? 'stock' : 'crypto';
    const quantity = Number(obj.quantity);
    const avgBuyPrice = Number(obj.avgBuyPrice);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e12) continue;
    if (!Number.isFinite(avgBuyPrice) || avgBuyPrice < 0 || avgBuyPrice > 1e12) continue;
    const rawCurrency =
      typeof obj.currency === 'string' && CURRENCY_CODE_REGEX.test(obj.currency.trim().toUpperCase())
        ? obj.currency.trim().toUpperCase()
        : 'USD';

    let transactions: PortfolioAnalyticsTransactionInput[] | undefined;
    if (Array.isArray(obj.transactions)) {
      const validTxs: PortfolioAnalyticsTransactionInput[] = [];
      for (const rawTx of obj.transactions.slice(0, 100)) {
        if (!rawTx || typeof rawTx !== 'object') continue;
        const tx = rawTx as Record<string, unknown>;
        const type: 'buy' | 'sell' | null =
          tx.type === 'buy' || tx.type === 'sell' ? tx.type : null;
        const tQty = Number(tx.quantity);
        const tPrice = Number(tx.price);
        const tFee = Number(tx.fee ?? 0);
        const tDate = Number(tx.date ?? 0);
        if (
          !type ||
          !Number.isFinite(tQty) ||
          tQty <= 0 ||
          tQty > 1e12 ||
          !Number.isFinite(tPrice) ||
          tPrice < 0 ||
          tPrice > 1e12 ||
          !Number.isFinite(tFee) ||
          tFee < 0 ||
          !Number.isFinite(tDate) ||
          tDate < 0 ||
          tDate > 9_999_999_999_999
        ) {
          continue;
        }
        validTxs.push({
          type,
          quantity: tQty,
          price: tPrice,
          fee: tFee,
          date: Math.trunc(tDate),
        });
      }
      if (validTxs.length > 0) {
        validTxs.sort((a, b) => a.date - b.date);
        transactions = validTxs;
      }
    }

    cleaned.push({
      symbol,
      assetType,
      quantity,
      avgBuyPrice,
      currency: rawCurrency,
      ...(transactions ? { transactions } : {}),
    });
  }
  return cleaned;
}

// ============================================================================
// Background Price Alert Checker (Starter-Tier Zero-IAM) & Telegram Delivery
// ============================================================================

const serverActiveAlertsByUid = new Map<string, Map<string, ServerAlertRecord>>();
const serverTriggeredAlertsByUid = new Map<string, Map<string, ServerTriggeredRecord>>();
const serverTriggeredMirrorById = new Map<string, ServerTriggeredRecord>();
const serverLastObservedPriceBySymbol = new Map<string, number>();
const serverTelegramDeliveryTracker = createTelegramDeliveryTracker();
const serverAlertSpotRejectionCooldown = createSpotRejectionCooldownTracker();
let mirrorHydratedFromFirestore = false;

const lastCronQueryDeprecationWarnByRoute = new Map<string, number>();
const CRON_QUERY_WARN_THROTTLE_MS = 60_000;

function checkCronSecretRequest(req: express.Request, routeLabel: string): CronSecretEvaluation {
  const evaluation = evaluateCronSecret(
    {
      headerSecret: req.header('x-cron-secret'),
      authorizationHeader: req.header('authorization'),
      querySecret: typeof req.query.secret === 'string' ? req.query.secret : null,
    },
    process.env.CRON_SECRET
  );

  if (evaluation.authorized && evaluation.deprecatedQueryUsed) {
    const now = Date.now();
    const lastWarn = lastCronQueryDeprecationWarnByRoute.get(routeLabel) ?? 0;
    if (now - lastWarn >= CRON_QUERY_WARN_THROTTLE_MS) {
      lastCronQueryDeprecationWarnByRoute.set(routeLabel, now);
      console.warn(
        `[Security Deprecation] ${routeLabel} authenticated using ?secret= query parameter. Migrate your cron scheduler to send the secret via the x-cron-secret or Authorization: Bearer header so secrets do not appear in URLs or logs.`
      );
    }
  }

  return evaluation;
}

const aiTelegramRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 12,
});
const paidFanoutRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 45,
});
const cronRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
});
const authAttemptRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 90,
});
const marketPollingRateLimiter = new InMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 450,
});

const DEDICATED_RATE_LIMITED_PATHS = new Set<string>([
  '/ticker/key-facts',
  '/giphy/search',
  '/portfolio/analytics',
  '/alerts/ema-evaluate',
  '/alerts/sync',
  '/alerts/notify-telegram',
  '/alerts/test-telegram',
  '/brief/sync',
  '/cron/check-alerts',
  '/cron/market-brief',
]);

function getRequestClientIp(req: express.Request): string {
  return normalizeClientIp(req.ip || req.socket?.remoteAddress || null);
}

function enforceRateLimit(
  limiter: InMemoryRateLimiter,
  key: string,
  res: express.Response
): boolean {
  const result = limiter.consume(key);
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    res.status(429).json({
      ok: false,
      code: 'rate_limited',
      error: 'Too many requests. Please wait a moment and try again.',
      retryAfterSeconds: result.retryAfterSeconds,
    });
    return false;
  }
  return true;
}

async function requireAuthorizedUser(
  req: express.Request,
  res: express.Response,
  options: {
    requireOwnerConfigured: boolean;
    limiter: InMemoryRateLimiter;
    authErrorMessage?: string;
  }
): Promise<VerifiedFirebaseUser | null> {
  const clientIp = getRequestClientIp(req);
  if (!enforceRateLimit(authAttemptRateLimiter, `auth-ip:${clientIp}`, res)) {
    return null;
  }

  const authUser = await verifyFirebaseIdToken(req);
  const ownerConfig = parseOwnerAllowlistConfig();
  const access = checkOwnerAccess(authUser, ownerConfig, {
    requireConfigured: options.requireOwnerConfigured,
  });

  if (!access.allowed) {
    res.status(access.status).json({
      ok: false,
      code: access.code,
      error:
        access.status === 401 && options.authErrorMessage
          ? options.authErrorMessage
          : access.error,
    });
    return null;
  }

  if (!enforceRateLimit(options.limiter, `uid:${authUser!.uid}`, res)) {
    return null;
  }

  return authUser!;
}

const serverBriefSnapshotByUid = new Map<string, ServerBriefSnapshot>();
let serverBriefMirrorCache: ServerBriefSnapshot | null = null;

interface BriefFeedQuote {
  price: number;
  changePct24h: number | null;
}

async function fetchMarketBriefQuotes(uniqueSymbols: string[]): Promise<Map<string, BriefFeedQuote>> {
  const quotes = new Map<string, BriefFeedQuote>();
  if (uniqueSymbols.length === 0) return quotes;

  const binanceSymbols: string[] = [];
  const krakenSymbols: string[] = [];
  const kucoinSymbols: string[] = [];
  const okxSymbols: string[] = [];
  const dexSymbols: string[] = [];
  const yahooSymbols: string[] = [];
  const ratioSymbols: string[] = [];

  for (const sym of uniqueSymbols) {
    const source = resolveServerAlertSource(sym);
    if (source === 'ratio') ratioSymbols.push(sym);
    else if (source === 'binance') binanceSymbols.push(sym);
    else if (source === 'kraken') krakenSymbols.push(sym);
    else if (source === 'kucoin') kucoinSymbols.push(sym);
    else if (source === 'okx') okxSymbols.push(sym);
    else if (source === 'dex') dexSymbols.push(sym);
    else yahooSymbols.push(sym);
  }

  const tasks: Promise<void>[] = [];

  if (ratioSymbols.length > 0) {
    tasks.push(
      (async () => {
        const ratioQuotes = await fetchRatioQuotesServer(ratioSymbols);
        for (const [sym, q] of Object.entries(ratioQuotes)) {
          if (q && Number.isFinite(q.price) && q.price > 0) {
            quotes.set(sym, {
              price: q.price,
              changePct24h: Number.isFinite(q.changePct) ? q.changePct : null,
            });
          }
        }
      })()
    );
  }

  // 1. Binance (TradingView-style 00:00 UTC tradingDay snapshot + 24hr fallback)
  if (binanceSymbols.length > 0) {
    tasks.push(
      (async () => {
        const normalizedPairs = binanceSymbols
          .map((original) => ({ original, normalized: normalizeBinanceSymbolServer(original) }))
          .filter((item): item is { original: string; normalized: string } => item.normalized !== null);

        let tradingDaySnapshots = new Map<string, TickerSnapshot>();
        try {
          tradingDaySnapshots = await getBinanceTradingDaySnapshots(
            normalizedPairs.map((p) => p.normalized)
          );
        } catch {
          // Fall through to 24hr snapshot fallback
        }

        const missing: Array<{ original: string; normalized: string }> = [];
        for (const { original, normalized } of normalizedPairs) {
          const snap = tradingDaySnapshots.get(normalized);
          if (snap && Number.isFinite(snap.price) && snap.price > 0) {
            quotes.set(original, {
              price: snap.price,
              changePct24h: Number.isFinite(snap.change24h) ? snap.change24h : null,
            });
          } else {
            missing.push({ original, normalized });
          }
        }

        if (missing.length > 0) {
          let fallbackSnapshots = new Map<string, TickerSnapshot>();
          try {
            fallbackSnapshots = await getBinanceTickerSnapshots();
          } catch {
            // ignore
          }
          for (const { original, normalized } of missing) {
            const snap = fallbackSnapshots.get(normalized);
            if (snap && Number.isFinite(snap.price) && snap.price > 0) {
              quotes.set(original, {
                price: snap.price,
                changePct24h: Number.isFinite(snap.change24h) ? snap.change24h : null,
              });
            }
          }
        }
      })()
    );
  }

  // 2a. Kraken Spot (uses today's 00:00 UTC open `o` and last price `c[0]`)
  if (krakenSymbols.length > 0) {
    tasks.push(
      (async () => {
        try {
          const snapshots = await getKrakenTickerSnapshots();
          for (const sym of krakenSymbols) {
            const match = KRAKEN_SYMBOL_REGEX.exec(sym.trim().toUpperCase());
            if (!match) continue;
            const snap = snapshots.get(match[1]);
            if (snap && Number.isFinite(snap.price) && snap.price > 0) {
              quotes.set(sym, {
                price: snap.price,
                changePct24h: Number.isFinite(snap.change24h) ? snap.change24h : null,
              });
            }
          }
        } catch {
          // Ignore transient Kraken error
        }
      })()
    );
  }

  // 2b. KuCoin Spot (uses today's 1D UTC candle open when available, fallback to 24h changeRate)
  if (kucoinSymbols.length > 0) {
    tasks.push(
      (async () => {
        try {
          const nowMs = Date.now();
          const snapshots = await getKucoinTickerSnapshots();
          await Promise.allSettled(
            kucoinSymbols.map(async (sym) => {
              const match = KUCOIN_SYMBOL_REGEX.exec(sym.trim().toUpperCase());
              if (!match) return;
              const instId = match[1];
              const snap = snapshots.get(instId);
              if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return;
              const utcOpen = await getKucoinUtcDayOpen(instId, nowMs);
              const daily = utcOpen !== null ? computeUtcDailyChange(snap.price, utcOpen) : null;
              quotes.set(sym, {
                price: snap.price,
                changePct24h: daily
                  ? daily.changePct
                  : Number.isFinite(snap.change24h)
                    ? snap.change24h
                    : null,
              });
            })
          );
        } catch {
          // Ignore transient KuCoin error
        }
      })()
    );
  }

  // 2c. OKX (uses sodUtc0 00:00 UTC open when available, fallback to open24h)
  if (okxSymbols.length > 0) {
    tasks.push(
      (async () => {
        try {
          const snapshots = await getOkxTickerSnapshots();
          for (const sym of okxSymbols) {
            const match = OKX_SYMBOL_REGEX.exec(sym.trim().toUpperCase());
            if (!match) continue;
            const snap = snapshots.get(match[1]);
            if (snap && Number.isFinite(snap.price) && snap.price > 0) {
              quotes.set(sym, {
                price: snap.price,
                changePct24h: Number.isFinite(snap.change24h) ? snap.change24h : null,
              });
            }
          }
        } catch {
          // Ignore transient OKX error
        }
      })()
    );
  }

  // 3. DEX (DexScreener/GeckoTerminal live price + cached 1D UTC candle open when available)
  if (dexSymbols.length > 0) {
    tasks.push(
      (async () => {
        const now = Date.now();
        const missingItems: Array<{ symbol: string; network: DexNetwork; poolAddress: string }> = [];
        const missingByChain = new Map<
          string,
          Array<{ symbol: string; network: DexNetwork; poolAddress: string }>
        >();

        for (const sym of dexSymbols) {
          const cached = dexQuoteCache.get(sym);
          if (cached && now - cached.cachedAt < DEX_QUOTE_CACHE_TTL_MS && cached.quote.price > 0) {
            quotes.set(sym, {
              price: cached.quote.price,
              changePct24h: Number.isFinite(cached.quote.changePct) ? cached.quote.changePct : null,
            });
            continue;
          }
          const match = DEX_SYMBOL_REGEX.exec(sym);
          if (!match) continue;
          const network = match[1] as DexNetwork;
          const poolAddress = match[3];
          const item = { symbol: sym, network, poolAddress };
          missingItems.push(item);
          const dsChain = DEX_NETWORK_CONFIG[network].dsChain;
          const bucket = missingByChain.get(dsChain) ?? [];
          bucket.push(item);
          missingByChain.set(dsChain, bucket);
        }

        await Promise.allSettled(
          Array.from(missingByChain.entries()).map(async ([dsChain, items]) => {
            const addresses = items.map((i) => i.poolAddress).join(',');
            const url = `${DEXSCREENER_BASE_URL}/pairs/${dsChain}/${addresses}`;
            const { status, data } = await fetchJsonWithTimeout(url, 8000);
            if (status !== 200 || !data || typeof data !== 'object') return;
            const payload = data as { pairs?: DexScreenerPairRaw[]; pair?: DexScreenerPairRaw };
            const pairsList: DexScreenerPairRaw[] = Array.isArray(payload.pairs)
              ? payload.pairs
              : payload.pair
                ? [payload.pair]
                : [];
            const byPoolLower = new Map<string, DexScreenerPairRaw>();
            for (const p of pairsList) {
              if (typeof p?.pairAddress === 'string') {
                byPoolLower.set(p.pairAddress.toLowerCase(), p);
              }
            }
            await Promise.allSettled(
              items.map(async (item) => {
                const matched = byPoolLower.get(item.poolAddress.toLowerCase());
                const price = Number(matched?.priceUsd);
                const ch24 = Number(matched?.priceChange?.h24);
                if (!Number.isFinite(price) || price <= 0) return;
                const utcOpen = await getDexUtcDayOpen(item.symbol, item.network, item.poolAddress, now);
                const daily = utcOpen !== null ? computeUtcDailyChange(price, utcOpen) : null;
                quotes.set(item.symbol, {
                  price,
                  changePct24h: daily
                    ? daily.changePct
                    : Number.isFinite(ch24)
                      ? ch24
                      : null,
                });
              })
            );
          })
        );

        const stillMissing = missingItems.filter((item) => !quotes.has(item.symbol));
        if (stillMissing.length > 0) {
          await Promise.allSettled(
            stillMissing.slice(0, 8).map(async (item) => {
              const gtSlug = DEX_NETWORK_CONFIG[item.network].gtSlug;
              const url = `${GECKOTERMINAL_BASE_URL}/networks/${gtSlug}/pools/${encodeURIComponent(
                item.poolAddress
              )}`;
              const { status, data } = await fetchJsonWithTimeout(
                url,
                8000,
                'application/json;version=20230302'
              );
              if (status !== 200 || !data || typeof data !== 'object') return;
              const pool = (data as { data?: GeckoPoolItemRaw }).data;
              const price = Number(pool?.attributes?.base_token_price_usd);
              const ch24 = Number(pool?.attributes?.price_change_percentage?.h24);
              if (!Number.isFinite(price) || price <= 0) return;
              const utcOpen = await getDexUtcDayOpen(item.symbol, item.network, item.poolAddress, now);
              const daily = utcOpen !== null ? computeUtcDailyChange(price, utcOpen) : null;
              quotes.set(item.symbol, {
                price,
                changePct24h: daily
                  ? daily.changePct
                  : Number.isFinite(ch24)
                    ? ch24
                    : null,
              });
            })
          );
        }
      })()
    );
  }

  // 4. Yahoo Finance (stocks, ETFs, and 1! -> =F continuous futures)
  if (yahooSymbols.length > 0) {
    tasks.push(
      (async () => {
        const byYahooUpstream = new Map<string, string[]>();
        for (const sym of yahooSymbols) {
          const upstream = toYahooFinanceSymbol(sym);
          const group = byYahooUpstream.get(upstream) ?? [];
          group.push(sym);
          byYahooUpstream.set(upstream, group);
        }
        const entries = Array.from(byYahooUpstream.entries());
        for (let i = 0; i < entries.length; i += 6) {
          const chunk = entries.slice(i, i + 6);
          await Promise.allSettled(
            chunk.map(async ([upstream, origSymbols]) => {
              try {
                const quote = await fetchYahooStockQuote(upstream);
                if (quote && Number.isFinite(quote.price) && quote.price > 0) {
                  for (const orig of origSymbols) {
                    quotes.set(orig, {
                      price: quote.price,
                      changePct24h: Number.isFinite(quote.changePct) ? quote.changePct : null,
                    });
                  }
                }
              } catch {
                // Ignore transient Yahoo error for individual symbol
              }
            })
          );
        }
      })()
    );
  }

  await Promise.allSettled(tasks);
  return quotes;
}

async function fetchLatestAlertPrices(uniqueSymbols: string[]): Promise<Map<string, number>> {
  return marketData.fetchLatestAlertPrices(uniqueSymbols, {
    fetchRatioQuotes: fetchRatioQuotesServer,
  });
}

async function fetchServerFreshSingleSymbolSpotPrice(
  symbol: string
): Promise<FreshSingleSymbolSpotResult | null> {
  return fetchFreshSingleSymbolSpotPrice(symbol, 0, {
    resolveKrakenPairMeta: async (pairId) => {
      const krakenCatalog = await marketData.getKrakenPairs();
      const meta = krakenCatalog.byPairId.get(pairId);
      return meta ? { upstreamKey: meta.upstreamKey, symbol: meta.pair.symbol } : null;
    },
  });
}

async function fetchAlertTimeframeBars(
  symbol: string,
  timeframe: CronAlertTimeframe
): Promise<OhlcBarRecord[]> {
  return marketData.fetchAlertTimeframeBars(symbol, timeframe, {
    fetchRatioLegBars: fetchCachedLegBars,
    enqueueDexFetch: enqueueDexAnalyticsFetch,
  });
}

const RATIO_LEG_KLINES_LATEST_TTL_MS = 45 * 1000;
const RATIO_LEG_KLINES_HISTORY_TTL_MS = 5 * 60 * 1000;
const RATIO_LEG_QUOTE_TTL_MS = 12 * 1000;

interface CachedLegBarsEntry {
  bars: OhlcBarRecord[];
  hasMore: boolean;
  cachedAt: number;
  ttlMs: number;
}

const ratioLegKlinesCache = new Map<string, CachedLegBarsEntry>();
const ratioLegKlinesInFlight = new Map<
  string,
  Promise<{ bars: OhlcBarRecord[]; hasMore: boolean }>
>();
const ratioLegQuoteCache = new Map<string, { quote: TickerQuote | null; cachedAt: number }>();
const ratioLegQuoteInFlight = new Map<string, Promise<TickerQuote | null>>();

async function fetchUncachedLegBars(
  symbol: string,
  interval: TimeframeInterval,
  endTimeMs?: number
): Promise<{ bars: OhlcBarRecord[]; hasMore: boolean }> {
  const source = resolveServerAlertSource(symbol);

  if (source === 'dex') {
    const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
    if (!dexMatch) return { bars: [], hasMore: false };
    const network = dexMatch[1] as DexNetwork;
    const poolAddress = dexMatch[3];
    const res = await fetchDexKlines(network, poolAddress, interval, endTimeMs);
    return { bars: res.bars, hasMore: res.bars.length > 0 };
  }

  if (source === 'kraken') {
    const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!krakenMatch) return { bars: [], hasMore: false };
    const res = await fetchKrakenKlinesServer(krakenMatch[1], interval);
    const filteredBars =
      endTimeMs !== undefined ? res.bars.filter((b) => b.timestamp < endTimeMs) : res.bars;
    return { bars: filteredBars, hasMore: false };
  }

  if (source === 'kucoin') {
    const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!kucoinMatch) return { bars: [], hasMore: false };
    const res = await fetchKucoinKlinesServer(kucoinMatch[1], interval, endTimeMs);
    return { bars: res.bars, hasMore: res.hasMore };
  }

  if (source === 'okx') {
    const okxMatch = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    const mappedBar = OKX_BAR_MAP[interval];
    if (!okxMatch || !mappedBar) return { bars: [], hasMore: false };
    const instId = okxMatch[1];
    const endpoint = endTimeMs !== undefined ? 'history-candles' : 'candles';
    const url = new URL(`${OKX_BASE_URL}/market/${endpoint}`);
    url.searchParams.set('instId', instId);
    url.searchParams.set('bar', mappedBar);
    url.searchParams.set('limit', '300');
    if (endTimeMs !== undefined) {
      url.searchParams.set('after', String(Math.trunc(endTimeMs)));
    }
    const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as { code?: string; data?: unknown[] };
      if (payload.code === '0' && Array.isArray(payload.data)) {
        const bars = normalizeBinanceKlineRows(payload.data);
        return { bars, hasMore: bars.length >= 200 };
      }
    }
    return { bars: [], hasMore: false };
  }

  if (source === 'binance') {
    const normalized = normalizeBinanceSymbolServer(symbol);
    if (!normalized || !ALLOWED_INTERVALS.has(interval)) return { bars: [], hasMore: false };
    const url = new URL(`${BINANCE_BASE_URL}/klines`);
    url.searchParams.set('symbol', normalized);
    url.searchParams.set('interval', interval);
    url.searchParams.set('limit', '1000');
    if (endTimeMs !== undefined) {
      url.searchParams.set('endTime', String(Math.trunc(endTimeMs)));
    }
    const { status, data } = await fetchJsonWithTimeout(url.toString(), 12000);
    if (status === 200 && Array.isArray(data)) {
      const bars = normalizeBinanceKlineRows(data);
      return { bars, hasMore: bars.length >= 500 };
    }
    return { bars: [], hasMore: false };
  }

  // Yahoo Finance (stocks, ETFs, indices, continuous futures 1! -> =F)
  const res = await fetchYahooStockKlines(symbol, interval, endTimeMs);
  return { bars: res.bars, hasMore: res.hasMore };
}

async function fetchCachedLegBars(
  symbol: string,
  interval: TimeframeInterval,
  endTimeMs?: number
): Promise<{ bars: OhlcBarRecord[]; hasMore: boolean }> {
  const endBucket = endTimeMs !== undefined ? String(Math.trunc(endTimeMs)) : 'latest';
  const cacheKey = `${symbol}::${interval}::${endBucket}`;
  const now = Date.now();
  const cached = ratioLegKlinesCache.get(cacheKey);
  if (cached && now - cached.cachedAt < cached.ttlMs) {
    return { bars: cached.bars, hasMore: cached.hasMore };
  }

  const inFlight = ratioLegKlinesInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const ttlMs =
    endTimeMs !== undefined ? RATIO_LEG_KLINES_HISTORY_TTL_MS : RATIO_LEG_KLINES_LATEST_TTL_MS;

  const promise = (async () => {
    try {
      const result = await fetchUncachedLegBars(symbol, interval, endTimeMs);
      if (result.bars.length > 0) {
        if (ratioLegKlinesCache.size > 300) {
          const oldest = ratioLegKlinesCache.keys().next().value;
          if (oldest) ratioLegKlinesCache.delete(oldest);
        }
        ratioLegKlinesCache.set(cacheKey, {
          bars: result.bars,
          hasMore: result.hasMore,
          cachedAt: Date.now(),
          ttlMs,
        });
      }
      return result;
    } catch (err) {
      if (cached) {
        return { bars: cached.bars, hasMore: cached.hasMore };
      }
      throw err;
    } finally {
      ratioLegKlinesInFlight.delete(cacheKey);
    }
  })();

  ratioLegKlinesInFlight.set(cacheKey, promise);
  return promise;
}

async function fetchUncachedLegQuote(symbol: string): Promise<TickerQuote | null> {
  const now = Date.now();
  const source = resolveServerAlertSource(symbol);

  if (source === 'binance') {
    const normalized = normalizeBinanceSymbolServer(symbol);
    if (!normalized) return null;
    try {
      const tdSnaps = await getBinanceTradingDaySnapshots([normalized]);
      const td = tdSnaps.get(normalized);
      if (td && Number.isFinite(td.price) && td.price > 0) {
        return {
          symbol,
          price: td.price,
          changePct: Number.isFinite(td.change24h) ? td.change24h : 0,
          utcDayOpen: td.utcDayOpen,
          utcDayKey: td.utcDayKey,
          updatedAt: now,
        };
      }
    } catch {
      // Fall through to 24hr snapshot
    }
    try {
      const snaps = await getBinanceTickerSnapshots();
      const snap = snaps.get(normalized);
      if (snap && Number.isFinite(snap.price) && snap.price > 0) {
        return {
          symbol,
          price: snap.price,
          changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
          updatedAt: now,
        };
      }
    } catch {
      // Fall through to ticker/price
    }
    const { status, data } = await fetchJsonWithTimeout(
      `${BINANCE_BASE_URL}/ticker/price?symbol=${encodeURIComponent(normalized)}`,
      6000
    );
    if (status === 200 && data && typeof data === 'object') {
      const p = Number((data as { price?: string }).price);
      if (Number.isFinite(p) && p > 0) {
        return { symbol, price: p, changePct: 0, updatedAt: now };
      }
    }
    return null;
  }

  if (source === 'kraken') {
    const match = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!match) return null;
    const snaps = await getKrakenTickerSnapshots();
    const snap = snaps.get(match[1]);
    if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return null;
    return {
      symbol,
      price: snap.price,
      changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
      utcDayOpen: snap.utcDayOpen,
      utcDayKey: snap.utcDayKey,
      updatedAt: now,
    };
  }

  if (source === 'kucoin') {
    const match = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!match) return null;
    const snaps = await getKucoinTickerSnapshots();
    const snap = snaps.get(match[1]);
    if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return null;
    return {
      symbol,
      price: snap.price,
      changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
      utcDayOpen: snap.utcDayOpen,
      utcDayKey: snap.utcDayKey,
      updatedAt: now,
    };
  }

  if (source === 'okx') {
    const match = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
    if (!match) return null;
    const snaps = await getOkxTickerSnapshots();
    const snap = snaps.get(match[1]);
    if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return null;
    return {
      symbol,
      price: snap.price,
      changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
      utcDayOpen: snap.utcDayOpen,
      utcDayKey: snap.utcDayKey,
      updatedAt: now,
    };
  }

  if (source === 'dex') {
    const cachedDex = dexQuoteCache.get(symbol);
    if (cachedDex && now - cachedDex.cachedAt < DEX_QUOTE_CACHE_TTL_MS && cachedDex.quote.price > 0) {
      return {
        symbol,
        price: cachedDex.quote.price,
        changePct: cachedDex.quote.changePct,
        utcDayOpen: cachedDex.quote.utcDayOpen,
        utcDayKey: cachedDex.quote.utcDayKey,
        updatedAt: cachedDex.quote.updatedAt,
      };
    }
    const match = DEX_SYMBOL_REGEX.exec(symbol);
    if (!match) return null;
    const network = match[1] as DexNetwork;
    const poolAddress = match[3];
    const dsChain = DEX_NETWORK_CONFIG[network].dsChain;
    const url = `${DEXSCREENER_BASE_URL}/pairs/${dsChain}/${encodeURIComponent(poolAddress)}`;
    const { status, data } = await fetchJsonWithTimeout(url, 8000);
    if (status === 200 && data && typeof data === 'object') {
      const payload = data as { pairs?: DexScreenerPairRaw[]; pair?: DexScreenerPairRaw };
      const pair = Array.isArray(payload.pairs) ? payload.pairs[0] : payload.pair;
      const price = Number(pair?.priceUsd);
      if (Number.isFinite(price) && price > 0) {
        const changePct = Number(pair?.priceChange?.h24 ?? 0);
        return {
          symbol,
          price,
          changePct: Number.isFinite(changePct) ? changePct : 0,
          updatedAt: now,
        };
      }
    }
    return null;
  }

  // Yahoo Finance (stocks, ETFs, futures)
  const yahooQuote = await fetchYahooStockQuote(symbol);
  if (!yahooQuote || !Number.isFinite(yahooQuote.price) || yahooQuote.price <= 0) return null;
  const derivedPriceChange =
    typeof yahooQuote.previousClose === 'number' &&
    Number.isFinite(yahooQuote.previousClose) &&
    yahooQuote.previousClose > 0
      ? yahooQuote.price - yahooQuote.previousClose
      : undefined;
  return {
    symbol,
    price: yahooQuote.price,
    changePct: Number.isFinite(yahooQuote.changePct) ? yahooQuote.changePct : 0,
    ...(derivedPriceChange !== undefined ? { priceChange: derivedPriceChange } : {}),
    previousClose: yahooQuote.previousClose,
    currency: yahooQuote.currency,
    name: yahooQuote.name,
    exchange: yahooQuote.exchange,
    updatedAt: yahooQuote.updatedAt || now,
  };
}

async function fetchCachedLegQuote(symbol: string): Promise<TickerQuote | null> {
  const now = Date.now();
  const cached = ratioLegQuoteCache.get(symbol);
  if (cached && now - cached.cachedAt < RATIO_LEG_QUOTE_TTL_MS) {
    return cached.quote;
  }

  const inFlight = ratioLegQuoteInFlight.get(symbol);
  if (inFlight) return inFlight;

  const promise = (async () => {
    try {
      const quote = await fetchUncachedLegQuote(symbol);
      if (ratioLegQuoteCache.size > 300) {
        const oldest = ratioLegQuoteCache.keys().next().value;
        if (oldest) ratioLegQuoteCache.delete(oldest);
      }
      ratioLegQuoteCache.set(symbol, { quote, cachedAt: Date.now() });
      return quote;
    } catch {
      return cached?.quote ?? null;
    } finally {
      ratioLegQuoteInFlight.delete(symbol);
    }
  })();

  ratioLegQuoteInFlight.set(symbol, promise);
  return promise;
}

async function fetchRatioQuotesServer(
  ratioSymbols: readonly string[]
): Promise<Record<string, TickerQuote>> {
  const parsedList = ratioSymbols
    .map((s) => parseRatioSymbol(s))
    .filter((p): p is NonNullable<typeof p> => p !== null);

  if (parsedList.length === 0) return {};

  const uniqueLegs = Array.from(
    new Set(parsedList.flatMap((p) => [p.numerator, p.denominator]))
  );

  const legQuoteMap = new Map<string, TickerQuote | null>();
  const BATCH_SIZE = 6;
  for (let i = 0; i < uniqueLegs.length; i += BATCH_SIZE) {
    const batch = uniqueLegs.slice(i, i + BATCH_SIZE);
    const settled = await Promise.allSettled(batch.map((leg) => fetchCachedLegQuote(leg)));
    for (let j = 0; j < batch.length; j++) {
      const outcome = settled[j];
      legQuoteMap.set(batch[j], outcome.status === 'fulfilled' ? outcome.value : null);
    }
  }

  const quotes: Record<string, TickerQuote> = {};
  const now = Date.now();
  for (const parsed of parsedList) {
    const computed = computeRatioQuote(
      parsed.canonical,
      legQuoteMap.get(parsed.numerator),
      legQuoteMap.get(parsed.denominator),
      now
    );
    if (computed) {
      quotes[parsed.canonical] = computed;
    }
  }
  return quotes;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  const ownerStartupWarning = getOwnerStartupWarning(parseOwnerAllowlistConfig());
  if (ownerStartupWarning) {
    console.warn(ownerStartupWarning);
  }

  // Generous per-IP rate limit for normal market quotes, klines, and search polling
  app.use('/api', (req, res, next) => {
    if (DEDICATED_RATE_LIMITED_PATHS.has(req.path)) {
      next();
      return;
    }
    const clientIp = getRequestClientIp(req);
    if (!enforceRateLimit(marketPollingRateLimiter, `market:${clientIp}`, res)) {
      return;
    }
    next();
  });

  app.post('/api/portfolio/analytics', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: false,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Sign in required to load historical portfolio analytics.',
    });
    if (!authUser) return;

    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }

    const rawRange = typeof body.range === 'string' ? body.range.trim().toLowerCase() : '30d';
    if (!ALLOWED_ANALYTICS_RANGES.has(rawRange as PortfolioAnalyticsRange)) {
      res.status(400).json({
        error: 'Invalid range. Allowed values: 24h, 7d, 30d, 90d, all.',
      });
      return;
    }
    const range = rawRange as PortfolioAnalyticsRange;

    const holdings = sanitizeAnalyticsHoldingsBody(body.holdings);
    if (holdings === null) {
      res.status(400).json({ error: 'holdings must be an array of at most 200 positions.' });
      return;
    }

    if (holdings.length === 0) {
      res.json({
        range,
        valuationMode: 'backtest',
        points: [],
        assetMetrics: {},
        fxRatesToUsd: { USD: 1 },
        portfolioChange24hUsd: 0,
        portfolioChange24hPct: 0,
        warnings: [],
        generatedAt: Date.now(),
      });
      return;
    }

    const nowMs = Date.now();
    const HOUR_MS = 60 * 60 * 1000;
    const DAY_MS = 24 * HOUR_MS;
    const cacheTtl = range === '24h' ? PORTFOLIO_24H_CACHE_TTL_MS : PORTFOLIO_LONG_CACHE_TTL_MS;
    const warnings: string[] = [];

    try {
      // 1. Collect unique currencies and fetch live FX rates to USD
      const uniqueCurrencies = new Set<string>(['USD']);
      for (const h of holdings) {
        uniqueCurrencies.add(h.currency);
      }
      const fxRatesToUsd: Record<string, number> = { USD: 1 };
      await Promise.all(
        Array.from(uniqueCurrencies).map(async (cur) => {
          const { rate, live } = await getLiveFxRateToUsd(cur);
          fxRatesToUsd[cur] = rate;
          if (!live && cur !== 'USD' && cur !== 'USDT' && cur !== 'USDC') {
            warnings.push(`Using fallback USD FX rate for ${cur}.`);
          }
        })
      );

      // 2. Collect unique symbols to fetch (+ BTCUSDT benchmark)
      const symbolAssetTypes = new Map<string, 'crypto' | 'stock'>();
      symbolAssetTypes.set('BTCUSDT', 'crypto');
      for (const h of holdings) {
        if (!symbolAssetTypes.has(h.symbol)) {
          symbolAssetTypes.set(h.symbol, h.assetType);
        }
      }

      const hourlyBarsBySymbol = new Map<string, OhlcBarRecord[]>();
      const dailyBarsBySymbol = new Map<string, OhlcBarRecord[]>();
      const needDailyForChart = range === '90d' || range === 'all';

      const uniqueSymbols = Array.from(symbolAssetTypes.entries());
      // Fetch in modest batches to avoid overwhelming upstream APIs
      const BATCH_SIZE = 6;
      for (let i = 0; i < uniqueSymbols.length; i += BATCH_SIZE) {
        const batch = uniqueSymbols.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async ([sym, assetType]) => {
            try {
              const hourly = await fetchPortfolioSymbolBars(
                sym,
                assetType,
                'hourly',
                PORTFOLIO_24H_CACHE_TTL_MS
              );
              hourlyBarsBySymbol.set(sym, hourly);
            } catch (err) {
              console.warn('[portfolio/analytics] hourly fetch failed:', sym, err instanceof Error ? err.message : err);
              hourlyBarsBySymbol.set(sym, []);
            }

            // Always fetch daily bars if chart needs 90d/all OR if hourly doesn't span 30d (e.g. OKX 300h = 12.5d)
            const hourlyBars = hourlyBarsBySymbol.get(sym) ?? [];
            const hourlySpans30d =
              hourlyBars.length > 0 && hourlyBars[0].timestamp <= nowMs - 28 * DAY_MS;

            if (needDailyForChart || !hourlySpans30d) {
              try {
                const daily = await fetchPortfolioSymbolBars(
                  sym,
                  assetType,
                  'daily',
                  cacheTtl
                );
                dailyBarsBySymbol.set(sym, daily);
              } catch (err) {
                console.warn('[portfolio/analytics] daily fetch failed:', sym, err instanceof Error ? err.message : err);
                dailyBarsBySymbol.set(sym, []);
              }
            }
          })
        );
      }

      // 3. Determine range window & valuation mode (dated vs backtest)
      let rangeStartMs = nowMs - 30 * DAY_MS;
      if (range === '24h') rangeStartMs = nowMs - DAY_MS;
      else if (range === '7d') rangeStartMs = nowMs - 7 * DAY_MS;
      else if (range === '30d') rangeStartMs = nowMs - 30 * DAY_MS;
      else if (range === '90d') rangeStartMs = nowMs - 90 * DAY_MS;
      else if (range === 'all') {
        let earliestTx = Infinity;
        for (const h of holdings) {
          for (const tx of h.transactions ?? []) {
            if (tx.date > 0 && tx.date < earliestTx) {
              earliestTx = tx.date;
            }
          }
        }
        // Default "All" lookback to 1 year (or earliest transaction date, bounded to 2 years)
        const minAll = nowMs - 730 * DAY_MS;
        rangeStartMs =
          Number.isFinite(earliestTx) && earliestTx < nowMs - 7 * DAY_MS
            ? Math.max(minAll, earliestTx - DAY_MS)
            : nowMs - 365 * DAY_MS;
      }

      const rangeSpanMs = Math.max(HOUR_MS, nowMs - rangeStartMs);
      let hasHistoricalDatedTx = false;
      for (const h of holdings) {
        for (const tx of h.transactions ?? []) {
          if (tx.date > 0 && tx.date <= nowMs - rangeSpanMs * 0.15) {
            hasHistoricalDatedTx = true;
            break;
          }
        }
        if (hasHistoricalDatedTx) break;
      }
      const valuationMode: 'dated' | 'backtest' = hasHistoricalDatedTx ? 'dated' : 'backtest';

      // 4. Build aligned timestamp grid from BTCUSDT bars
      const btcChartBars = needDailyForChart
        ? dailyBarsBySymbol.get('BTCUSDT') ?? hourlyBarsBySymbol.get('BTCUSDT') ?? []
        : hourlyBarsBySymbol.get('BTCUSDT') ?? dailyBarsBySymbol.get('BTCUSDT') ?? [];

      const rawGridBars = btcChartBars.filter((b) => b.timestamp >= rangeStartMs);
      const timestamps: number[] = [];

      if (rawGridBars.length >= 2) {
        const targetCount =
          range === '24h'
            ? 25
            : range === '7d'
              ? 84
              : range === '30d'
                ? 120
                : range === '90d'
                  ? 90
                  : 160;
        const step = Math.max(1, Math.floor(rawGridBars.length / targetCount));
        for (let i = 0; i < rawGridBars.length; i += step) {
          timestamps.push(rawGridBars[i].timestamp);
        }
        const lastTs = rawGridBars[rawGridBars.length - 1].timestamp;
        if (timestamps[timestamps.length - 1] !== lastTs) {
          timestamps.push(lastTs);
        }
      } else {
        // Fallback uniform synthetic grid if BTC feed temporarily unavailable
        const steps = range === '24h' ? 24 : range === '7d' ? 42 : 60;
        const delta = rangeSpanMs / steps;
        for (let i = 0; i <= steps; i++) {
          timestamps.push(Math.round(rangeStartMs + i * delta));
        }
      }

      // 5. Evaluate portfolio USD value & BTC benchmark at every aligned timestamp
      const rawPoints: Array<{
        timestamp: number;
        portfolioValueUsd: number;
        btcPrice: number | null;
      }> = [];

      for (const ts of timestamps) {
        let totalUsd = 0;
        for (const h of holdings) {
          const qty = computeHoldingQuantityAtTimestamp(h, ts, valuationMode === 'dated');
          if (qty <= 0) continue;

          const primaryBars = needDailyForChart
            ? dailyBarsBySymbol.get(h.symbol) ?? hourlyBarsBySymbol.get(h.symbol) ?? []
            : hourlyBarsBySymbol.get(h.symbol)?.length
              ? hourlyBarsBySymbol.get(h.symbol)!
              : dailyBarsBySymbol.get(h.symbol) ?? [];

          // If hourly bars don't reach far enough back for 30d (e.g. OKX), fall back to daily bars for earlier timestamps
          let priceNative = lookupPriceAtOrBefore(primaryBars, ts, false);
          if (priceNative === null) {
            const altBars = dailyBarsBySymbol.get(h.symbol) ?? hourlyBarsBySymbol.get(h.symbol) ?? [];
            priceNative = lookupPriceAtOrBefore(altBars, ts, true);
          }
          if (priceNative === null) {
            priceNative = h.avgBuyPrice;
          }

          const fx = fxRatesToUsd[h.currency] ?? 1;
          totalUsd += qty * priceNative * fx;
        }

        const btcPrice = lookupPriceAtOrBefore(btcChartBars, ts, true);
        rawPoints.push({
          timestamp: ts,
          portfolioValueUsd: Number.isFinite(totalUsd) ? totalUsd : 0,
          btcPrice,
        });
      }

      const baseIndex = rawPoints.findIndex(
        (p) => p.portfolioValueUsd > 0 && p.btcPrice !== null && p.btcPrice > 0
      );
      const baseVal = baseIndex >= 0 ? rawPoints[baseIndex].portfolioValueUsd : 0;
      const baseBtc = baseIndex >= 0 ? (rawPoints[baseIndex].btcPrice ?? 0) : 0;

      const points = rawPoints.map((p, idx) => {
        if (baseIndex < 0 || idx < baseIndex || baseVal <= 0) {
          return {
            timestamp: p.timestamp,
            portfolioValueUsd: Number(p.portfolioValueUsd.toFixed(2)),
            portfolioReturnPct: 0,
            btcReturnPct: 0,
          };
        }
        const portfolioReturnPct = ((p.portfolioValueUsd - baseVal) / baseVal) * 100;
        const btcReturnPct =
          baseBtc > 0 && p.btcPrice !== null ? ((p.btcPrice - baseBtc) / baseBtc) * 100 : 0;
        return {
          timestamp: p.timestamp,
          portfolioValueUsd: Number(p.portfolioValueUsd.toFixed(2)),
          portfolioReturnPct: Number(portfolioReturnPct.toFixed(2)),
          btcReturnPct: Number(btcReturnPct.toFixed(2)),
        };
      });

      // 6. Compute per-asset 1h%, 24h%, 7d%, 30d% metrics + aggregate 24h portfolio delta
      const assetMetrics: Record<
        string,
        {
          symbol: string;
          latestPrice: number | null;
          latestPriceUsd: number | null;
          change1h: number | null;
          change24h: number | null;
          change7d: number | null;
          change30d: number | null;
        }
      > = {};

      const processedSymbols = new Set<string>();
      for (const h of holdings) {
        if (processedSymbols.has(h.symbol)) continue;
        processedSymbols.add(h.symbol);

        const hourly = hourlyBarsBySymbol.get(h.symbol) ?? [];
        const daily = dailyBarsBySymbol.get(h.symbol) ?? [];
        const fx = fxRatesToUsd[h.currency] ?? 1;

        const latestPrice =
          hourly.length > 0
            ? hourly[hourly.length - 1].close
            : daily.length > 0
              ? daily[daily.length - 1].close
              : null;

        const latestPriceUsd =
          latestPrice !== null && Number.isFinite(latestPrice) ? latestPrice * fx : null;

        // 1h% from hourly bars (compare latest vs previous bar if within 4h)
        let change1h: number | null = null;
        if (hourly.length >= 2) {
          const lastBar = hourly[hourly.length - 1];
          const prevBar = hourly[hourly.length - 2];
          if (
            lastBar.timestamp - prevBar.timestamp <= 4 * HOUR_MS &&
            prevBar.close > 0 &&
            latestPrice !== null
          ) {
            change1h = ((latestPrice - prevBar.close) / prevBar.close) * 100;
          }
        }

        // For crypto assets, align daily change to today's 00:00 UTC candle open (TradingView-style 1D)
        const isCryptoHolding =
          h.assetType === 'crypto' && resolveServerAlertSource(h.symbol) !== 'yahoo';
        const todayUtcOpen = isCryptoHolding ? extractTodayUtcDayOpen(daily, nowMs) : null;
        const utcDaily =
          todayUtcOpen !== null && latestPrice !== null
            ? computeUtcDailyChange(latestPrice, todayUtcOpen)
            : null;
        const change24h =
          utcDaily !== null
            ? utcDaily.changePct
            : (computeHorizonChangePct(latestPrice, hourly, nowMs, DAY_MS, 18 * HOUR_MS) ??
              computeHorizonChangePct(latestPrice, daily, nowMs, DAY_MS, 4 * DAY_MS));

        const change7d =
          computeHorizonChangePct(latestPrice, hourly, nowMs, 7 * DAY_MS, 2 * DAY_MS) ??
          computeHorizonChangePct(latestPrice, daily, nowMs, 7 * DAY_MS, 4 * DAY_MS);

        const change30d =
          computeHorizonChangePct(latestPrice, daily, nowMs, 30 * DAY_MS, 6 * DAY_MS) ??
          computeHorizonChangePct(latestPrice, hourly, nowMs, 30 * DAY_MS, 4 * DAY_MS);

        if (latestPrice === null) {
          warnings.push(`Historical candles unavailable for ${h.symbol}.`);
        }

        assetMetrics[h.symbol] = {
          symbol: h.symbol,
          latestPrice,
          latestPriceUsd,
          change1h: change1h !== null && Number.isFinite(change1h) ? Number(change1h.toFixed(2)) : null,
          change24h: change24h !== null && Number.isFinite(change24h) ? Number(change24h.toFixed(2)) : null,
          change7d: change7d !== null && Number.isFinite(change7d) ? Number(change7d.toFixed(2)) : null,
          change30d: change30d !== null && Number.isFinite(change30d) ? Number(change30d.toFixed(2)) : null,
        };
      }

      // Compute aggregate 24h portfolio dollar and % change from per-holding 24h delta
      let totalNowUsd = 0;
      let totalPrev24hUsd = 0;
      for (const h of holdings) {
        const m = assetMetrics[h.symbol];
        const fx = fxRatesToUsd[h.currency] ?? 1;
        const currentUsd = h.quantity * (m?.latestPrice ?? h.avgBuyPrice) * fx;
        totalNowUsd += currentUsd;
        if (m && m.change24h !== null && m.change24h > -99.9) {
          totalPrev24hUsd += currentUsd / (1 + m.change24h / 100);
        } else {
          totalPrev24hUsd += currentUsd;
        }
      }
      const portfolioChange24hUsd = totalNowUsd - totalPrev24hUsd;
      const portfolioChange24hPct =
        totalPrev24hUsd > 0 ? (portfolioChange24hUsd / totalPrev24hUsd) * 100 : 0;

      res.json({
        range,
        valuationMode,
        points,
        assetMetrics,
        fxRatesToUsd,
        portfolioChange24hUsd: Number(portfolioChange24hUsd.toFixed(2)),
        portfolioChange24hPct: Number(portfolioChange24hPct.toFixed(2)),
        warnings: warnings.slice(0, 8),
        generatedAt: nowMs,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Portfolio analytics failed';
      console.error('[POST /api/portfolio/analytics]', message);
      res.status(502).json({ error: 'Unable to compute portfolio analytics right now.' });
    }
  });

  app.get('/api/pairs', async (_req, res) => {
    try {
      const [data, tickers] = await Promise.all([
        getBinancePairs(),
        getBinanceTickerSnapshots(),
      ]);
      const tradingDayMap = await getBinanceCatalogTradingDaySnapshots(data.pairs);
      const enriched = data.pairs.map((p) => {
        const td = tradingDayMap.get(p.symbol);
        const snap = td ?? tickers.get(p.symbol);
        if (!snap) return p;
        return {
          ...p,
          priceUsd: snap.price,
          change24h: snap.change24h,
          ...(snap.utcDayOpen !== undefined ? { utcDayOpen: snap.utcDayOpen } : {}),
          ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
          high24h: snap.high24h ?? tickers.get(p.symbol)?.high24h,
          low24h: snap.low24h ?? tickers.get(p.symbol)?.low24h,
          volume24hUsd: snap.volume24h ?? tickers.get(p.symbol)?.volume24h,
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        pairs: enriched,
        cachedAt: data.cachedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Binance pairs';
      console.error('[GET /api/pairs]', message);
      res.status(502).json({ error: 'Unable to load Binance spot pairs right now.' });
    }
  });

  app.get('/api/binance/tickers', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = rawList
      .split(',')
      .map((s) => normalizeBinanceSymbolServer(s))
      .filter((s): s is string => s !== null)
      .slice(0, 100);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const snapshots = await getBinanceTradingDaySnapshots(requested);
      const now = Date.now();
      const quotes: Record<
        string,
        {
          symbol: string;
          price: number;
          changePct: number;
          priceChange?: number;
          utcDayOpen?: number;
          utcDayKey?: string;
          high24h?: number;
          low24h?: number;
          volume24h?: number;
          exchange: string;
          updatedAt: number;
        }
      > = {};

      for (const sym of requested) {
        const snap = snapshots.get(sym);
        if (!snap) continue;
        quotes[sym] = {
          symbol: sym,
          price: snap.price,
          changePct: snap.change24h,
          ...(snap.priceChange !== undefined ? { priceChange: snap.priceChange } : {}),
          ...(snap.utcDayOpen !== undefined ? { utcDayOpen: snap.utcDayOpen } : {}),
          ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
          high24h: snap.high24h,
          low24h: snap.low24h,
          volume24h: snap.volume24h,
          exchange: 'Binance Spot',
          updatedAt: now,
        };
      }

      res.setHeader('Cache-Control', 'public, max-age=5');
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Binance tradingDay tickers';
      console.error('[GET /api/binance/tickers]', message);
      res.status(502).json({ error: 'Unable to fetch Binance quotes right now.' });
    }
  });

  app.get('/api/okx/pairs', async (_req, res) => {
    try {
      const [data, tickers] = await Promise.all([
        getOkxPairs(),
        getOkxTickerSnapshots(),
      ]);
      const enriched = data.pairs.map((p) => {
        const snap = p.instId ? tickers.get(p.instId) : undefined;
        if (!snap) return p;
        return {
          ...p,
          priceUsd: snap.price,
          change24h: snap.change24h,
          ...(snap.utcDayOpen !== undefined ? { utcDayOpen: snap.utcDayOpen } : {}),
          ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
          high24h: snap.high24h,
          low24h: snap.low24h,
          volume24hUsd: snap.volume24h,
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        pairs: enriched,
        cachedAt: data.cachedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch OKX pairs';
      console.error('[GET /api/okx/pairs]', message);
      res.status(502).json({ error: 'Unable to load OKX spot pairs right now.' });
    }
  });

  app.get('/api/okx/klines', async (req, res) => {
    const rawInstParam =
      typeof req.query.instId === 'string'
        ? req.query.instId.trim().toUpperCase()
        : typeof req.query.symbol === 'string'
          ? req.query.symbol.trim().toUpperCase().replace(/^OKX:/, '')
          : '';
    const rawBar =
      typeof req.query.bar === 'string'
        ? req.query.bar.trim()
        : typeof req.query.interval === 'string'
          ? req.query.interval.trim()
          : '1H';
    const rawAfter = req.query.after !== undefined ? Number(req.query.after) : undefined;

    if (!OKX_INST_ID_REGEX.test(rawInstParam)) {
      res.status(400).json({ error: 'Invalid OKX instId parameter.' });
      return;
    }

    const mappedBar = OKX_BAR_MAP[rawBar];
    if (!mappedBar) {
      res.status(400).json({
        error: 'Invalid OKX bar parameter. Allowed: 1m, 5m, 15m, 1H, 4H, 1Dutc, 1Wutc, 1Mutc.',
      });
      return;
    }

    if (
      rawAfter !== undefined &&
      (!Number.isFinite(rawAfter) || rawAfter <= 0 || rawAfter > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid after parameter.' });
      return;
    }

    const afterInt = rawAfter !== undefined ? Math.trunc(rawAfter) : undefined;
    const canonicalSymbol = `OKX:${rawInstParam}`;

    try {
      const pairsData = await getOkxPairs();
      const matched = pairsData.byInstId.get(rawInstParam);
      if (!matched) {
        res.status(404).json({ error: `Unsupported OKX spot pair: ${rawInstParam}` });
        return;
      }

      const cacheKey = `${canonicalSymbol}:${mappedBar}:${afterInt ?? 'latest'}`;
      const now = Date.now();
      const cached = marketData.getCachedKlines(cacheKey, now);
      if (cached) {
        res.json({
          symbol: canonicalSymbol,
          instId: rawInstParam,
          bar: mappedBar,
          pricePrecision: cached.pricePrecision,
          volumePrecision: cached.volumePrecision,
          hasMore: Boolean(cached.hasMore),
          bars: cached.bars,
        });
        return;
      }

      const endpoint = afterInt !== undefined ? 'market/history-candles' : 'market/candles';
      const url = new URL(`${OKX_BASE_URL}/${endpoint}`);
      url.searchParams.set('instId', rawInstParam);
      url.searchParams.set('bar', mappedBar);
      url.searchParams.set('limit', afterInt !== undefined ? '100' : '300');
      if (afterInt !== undefined) {
        url.searchParams.set('after', String(afterInt));
      }

      const { status, data } = await fetchJsonWithTimeout(url.toString(), 12000);
      if (status !== 200 || !data || typeof data !== 'object') {
        throw new Error(`OKX candles HTTP ${status}`);
      }
      const payload = data as { code?: string; msg?: string; data?: unknown[] };
      if (payload.code !== '0' || !Array.isArray(payload.data)) {
        throw new Error(payload.msg || 'OKX candles returned invalid payload');
      }

      const bars = normalizeBinanceKlineRows(payload.data);
      const expectedPage = afterInt !== undefined ? 100 : 300;
      const hasMore = payload.data.length >= Math.min(expectedPage, 100) && bars.length > 0;
      const ttl =
        afterInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : OKX_LATEST_KLINES_CACHE_TTL_MS;

      marketData.setCachedKlines(cacheKey, {
        bars,
        pricePrecision: matched.pricePrecision,
        volumePrecision: matched.volumePrecision,
        hasMore,
        cachedAt: now,
        ttl,
      });

      res.json({
        symbol: canonicalSymbol,
        instId: rawInstParam,
        bar: mappedBar,
        pricePrecision: matched.pricePrecision,
        volumePrecision: matched.volumePrecision,
        hasMore,
        bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch OKX candles';
      console.error('[GET /api/okx/klines]', rawInstParam, mappedBar, message);
      res.status(502).json({ error: `Unable to fetch historical candle data for ${rawInstParam}.` });
    }
  });

  app.get('/api/kraken/pairs', async (_req, res) => {
    try {
      const [data, tickers] = await Promise.all([
        getKrakenPairs(),
        getKrakenTickerSnapshots(),
      ]);
      const enriched = data.pairs.map((p) => {
        const snap = p.instId ? tickers.get(p.instId) : undefined;
        if (!snap) return p;
        return {
          ...p,
          priceUsd: snap.price,
          change24h: snap.change24h,
          ...(snap.utcDayOpen !== undefined ? { utcDayOpen: snap.utcDayOpen } : {}),
          ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
          high24h: snap.high24h,
          low24h: snap.low24h,
          volume24hUsd: snap.quoteVolume24h ?? snap.volume24h,
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        pairs: enriched,
        cachedAt: data.cachedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Kraken pairs';
      console.error('[GET /api/kraken/pairs]', message);
      res.status(502).json({ error: 'Unable to load Kraken spot pairs right now.' });
    }
  });

  app.get('/api/kraken/tickers', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = rawList
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => KRAKEN_SYMBOL_REGEX.test(s))
      .slice(0, 60);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const snapshots = await getKrakenTickerSnapshots();
      const now = Date.now();
      const quotes: Record<
        string,
        {
          symbol: string;
          price: number;
          changePct: number;
          priceChange?: number;
          utcDayOpen?: number;
          utcDayKey?: string;
          high24h?: number;
          low24h?: number;
          volume24h?: number;
          exchange: string;
          updatedAt: number;
        }
      > = {};

      for (const sym of requested) {
        try {
          const match = KRAKEN_SYMBOL_REGEX.exec(sym);
          if (!match) continue;
          const snap = snapshots.get(match[1]);
          if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) continue;
          quotes[sym] = {
            symbol: sym,
            price: snap.price,
            changePct: Number.isFinite(snap.change24h) ? snap.change24h : 0,
            ...(snap.priceChange !== undefined && Number.isFinite(snap.priceChange)
              ? { priceChange: snap.priceChange }
              : {}),
            ...(snap.utcDayOpen !== undefined && Number.isFinite(snap.utcDayOpen)
              ? { utcDayOpen: snap.utcDayOpen }
              : {}),
            ...(snap.utcDayKey ? { utcDayKey: snap.utcDayKey } : {}),
            high24h: snap.high24h,
            low24h: snap.low24h,
            volume24h: snap.volume24h,
            exchange: 'Kraken Spot',
            updatedAt: now,
          };
        } catch {
          // Isolate individual Kraken symbol errors without failing sibling quotes
        }
      }

      res.setHeader('Cache-Control', 'public, max-age=5');
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Kraken tickers';
      console.error('[GET /api/kraken/tickers]', message);
      res.status(502).json({ error: 'Unable to fetch Kraken quotes right now.' });
    }
  });

  app.get('/api/kraken/klines', async (req, res) => {
    const rawPairParam =
      typeof req.query.pair === 'string'
        ? req.query.pair.trim().toUpperCase().replace(/^KRAKEN:/, '')
        : typeof req.query.symbol === 'string'
          ? req.query.symbol.trim().toUpperCase().replace(/^KRAKEN:/, '')
          : '';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1h';

    if (!KRAKEN_PAIR_ID_REGEX.test(rawPairParam)) {
      res.status(400).json({ error: 'Invalid Kraken pair parameter.' });
      return;
    }

    if (!KRAKEN_INTERVAL_MAP[rawInterval]) {
      res.status(400).json({
        error: 'Invalid Kraken interval parameter. Allowed: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    const canonicalSymbol = `KRAKEN:${rawPairParam}`;
    const cacheKey = `${canonicalSymbol}:${rawInterval}:latest`;
    const now = Date.now();
    const cached = marketData.getCachedKlines(cacheKey, now);
    if (cached) {
      res.json({
        symbol: canonicalSymbol,
        pair: rawPairParam,
        interval: rawInterval,
        pricePrecision: cached.pricePrecision,
        volumePrecision: cached.volumePrecision,
        hasMore: false,
        bars: cached.bars,
      });
      return;
    }

    try {
      const result = await fetchKrakenKlinesServer(rawPairParam, rawInterval);
      marketData.setCachedKlines(cacheKey, {
        bars: result.bars,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: false,
        cachedAt: now,
        ttl: KRAKEN_LATEST_KLINES_CACHE_TTL_MS,
      });

      res.json({
        symbol: canonicalSymbol,
        pair: rawPairParam,
        interval: rawInterval,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: false,
        bars: result.bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch Kraken candles';
      console.error('[GET /api/kraken/klines]', rawPairParam, rawInterval, message);
      res.status(502).json({ error: `Unable to fetch Kraken candle data for ${rawPairParam}.` });
    }
  });

  app.get('/api/kucoin/pairs', async (_req, res) => {
    try {
      const [data, tickers] = await Promise.all([
        getKucoinPairs(),
        getKucoinTickerSnapshots(),
      ]);
      const enriched = data.pairs.map((p) => {
        const snap = p.instId ? tickers.get(p.instId) : undefined;
        if (!snap) return p;
        return {
          ...p,
          priceUsd: snap.price,
          change24h: snap.change24h,
          high24h: snap.high24h,
          low24h: snap.low24h,
          volume24hUsd: snap.quoteVolume24h ?? snap.volume24h,
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        pairs: enriched,
        cachedAt: data.cachedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch KuCoin pairs';
      console.error('[GET /api/kucoin/pairs]', message);
      res.status(502).json({ error: 'Unable to load KuCoin spot pairs right now.' });
    }
  });

  app.get('/api/kucoin/tickers', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = rawList
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => KUCOIN_SYMBOL_REGEX.test(s))
      .slice(0, 60);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const snapshots = await getKucoinTickerSnapshots();
      const now = Date.now();
      const todayKey = getUtcDayKey(now);
      const quotes: Record<
        string,
        {
          symbol: string;
          price: number;
          changePct: number;
          priceChange?: number;
          utcDayOpen?: number;
          utcDayKey?: string;
          high24h?: number;
          low24h?: number;
          volume24h?: number;
          exchange: string;
          updatedAt: number;
        }
      > = {};

      await Promise.allSettled(
        requested.map(async (sym) => {
          try {
            const match = KUCOIN_SYMBOL_REGEX.exec(sym);
            if (!match) return;
            const instId = match[1];
            const snap = snapshots.get(instId);
            if (!snap || !Number.isFinite(snap.price) || snap.price <= 0) return;
            const utcOpen = await getKucoinUtcDayOpen(instId, now);
            const daily = utcOpen !== null ? computeUtcDailyChange(snap.price, utcOpen) : null;
            quotes[sym] = {
              symbol: sym,
              price: snap.price,
              changePct: daily
                ? daily.changePct
                : Number.isFinite(snap.change24h)
                  ? snap.change24h
                  : 0,
              ...(daily ? { priceChange: daily.priceChange } : {}),
              ...(utcOpen !== null ? { utcDayOpen: utcOpen, utcDayKey: todayKey } : {}),
              high24h: snap.high24h,
              low24h: snap.low24h,
              volume24h: snap.volume24h,
              exchange: 'KuCoin Spot',
              updatedAt: now,
            };
          } catch {
            // Isolate individual KuCoin symbol errors without failing sibling quotes
          }
        })
      );

      res.setHeader('Cache-Control', 'public, max-age=5');
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch KuCoin tickers';
      console.error('[GET /api/kucoin/tickers]', message);
      res.status(502).json({ error: 'Unable to fetch KuCoin quotes right now.' });
    }
  });

  app.get('/api/kucoin/klines', async (req, res) => {
    const rawInstParam =
      typeof req.query.instId === 'string'
        ? req.query.instId.trim().toUpperCase().replace(/^KUCOIN:/, '')
        : typeof req.query.symbol === 'string'
          ? req.query.symbol.trim().toUpperCase().replace(/^KUCOIN:/, '')
          : '';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1h';
    const rawEndTime = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;

    if (!KUCOIN_INST_ID_REGEX.test(rawInstParam)) {
      res.status(400).json({ error: 'Invalid KuCoin symbol parameter.' });
      return;
    }

    if (!KUCOIN_INTERVAL_MAP[rawInterval]) {
      res.status(400).json({
        error: 'Invalid KuCoin interval parameter. Allowed: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    if (
      rawEndTime !== undefined &&
      (!Number.isFinite(rawEndTime) || rawEndTime <= 0 || rawEndTime > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid endTime parameter.' });
      return;
    }

    const endTimeInt = rawEndTime !== undefined ? Math.trunc(rawEndTime) : undefined;
    const canonicalSymbol = `KUCOIN:${rawInstParam}`;
    const cacheKey = `${canonicalSymbol}:${rawInterval}:${endTimeInt ?? 'latest'}`;
    const now = Date.now();
    const cached = marketData.getCachedKlines(cacheKey, now);
    if (cached) {
      res.json({
        symbol: canonicalSymbol,
        instId: rawInstParam,
        interval: rawInterval,
        pricePrecision: cached.pricePrecision,
        volumePrecision: cached.volumePrecision,
        hasMore: Boolean(cached.hasMore),
        bars: cached.bars,
      });
      return;
    }

    try {
      const result = await fetchKucoinKlinesServer(rawInstParam, rawInterval, endTimeInt);
      const ttl =
        endTimeInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : KUCOIN_LATEST_KLINES_CACHE_TTL_MS;
      marketData.setCachedKlines(cacheKey, {
        bars: result.bars,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: result.hasMore,
        cachedAt: now,
        ttl,
      });

      res.json({
        symbol: canonicalSymbol,
        instId: rawInstParam,
        interval: rawInterval,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: result.hasMore,
        bars: result.bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch KuCoin candles';
      console.error('[GET /api/kucoin/klines]', rawInstParam, rawInterval, message);
      res.status(502).json({ error: `Unable to fetch KuCoin candle data for ${rawInstParam}.` });
    }
  });

  app.get('/api/dex/search', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const sanitizedQ = rawQ.replace(/[\x00-\x1f\x7f]/g, '');
    if (sanitizedQ.length < 2 || sanitizedQ.length > 100) {
      res.status(400).json({ error: 'Query must be between 2 and 100 characters.' });
      return;
    }

    const rawNetwork =
      typeof req.query.network === 'string' ? req.query.network.trim().toLowerCase() : '';
    let requestedNetwork: DexNetwork | undefined;
    if (rawNetwork && rawNetwork !== 'all') {
      if (!Object.prototype.hasOwnProperty.call(DEX_NETWORK_CONFIG, rawNetwork)) {
        res.status(400).json({ error: 'Unsupported DEX network parameter.' });
        return;
      }
      requestedNetwork = rawNetwork as DexNetwork;
    }

    try {
      const pairs = await searchDexTokens(sanitizedQ, requestedNetwork);
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({ pairs });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'DEX search failed';
      console.error('[GET /api/dex/search]', sanitizedQ, message);
      res.status(502).json({ error: 'Unable to search on-chain DEX pairs right now.' });
    }
  });

  app.get('/api/dex/quotes', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = rawList
      .split(',')
      .map((s) => s.trim())
      .filter((s) => DEX_SYMBOL_REGEX.test(s))
      .slice(0, 20);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    const now = Date.now();
    const quotes: Record<string, DexQuoteRecord> = {};
    const missingItems: Array<{ symbol: string; network: DexNetwork; poolAddress: string }> = [];
    const missingByChain = new Map<
      string,
      Array<{ symbol: string; network: DexNetwork; poolAddress: string }>
    >();

    for (const sym of requested) {
      const cached = dexQuoteCache.get(sym);
      if (cached && now - cached.cachedAt < DEX_QUOTE_CACHE_TTL_MS) {
        quotes[sym] = cached.quote;
        continue;
      }
      const match = DEX_SYMBOL_REGEX.exec(sym);
      if (!match) continue;
      const network = match[1] as DexNetwork;
      const poolAddress = match[3];
      const netConfig = DEX_NETWORK_CONFIG[network];
      if (!netConfig) continue;
      const item = { symbol: sym, network, poolAddress };
      missingItems.push(item);
      const dsChain = netConfig.dsChain;
      const bucket = missingByChain.get(dsChain) ?? [];
      bucket.push(item);
      missingByChain.set(dsChain, bucket);
    }

    try {
      await Promise.allSettled(
        Array.from(missingByChain.entries()).map(async ([dsChain, items]) => {
          try {
            const addresses = items.map((i) => i.poolAddress).join(',');
            const url = `${DEXSCREENER_BASE_URL}/pairs/${dsChain}/${addresses}`;
            const { status, data } = await fetchJsonWithTimeout(url, 8000);
            if (status !== 200 || !data || typeof data !== 'object') return;
            const payload = data as { pairs?: DexScreenerPairRaw[]; pair?: DexScreenerPairRaw };
            const pairsList: DexScreenerPairRaw[] = Array.isArray(payload.pairs)
              ? payload.pairs
              : payload.pair
                ? [payload.pair]
                : [];

            const byPoolLower = new Map<string, DexScreenerPairRaw>();
            for (const p of pairsList) {
              if (typeof p?.pairAddress === 'string') {
                byPoolLower.set(p.pairAddress.toLowerCase(), p);
              }
            }

            const todayKey = getUtcDayKey(now);
            await Promise.allSettled(
              items.map(async (item) => {
                try {
                  const matched = byPoolLower.get(item.poolAddress.toLowerCase());
                  if (!matched) return;
                  const price = Number(matched.priceUsd);
                  if (!Number.isFinite(price) || price <= 0) return;
                  const fallbackChangePct = Number(matched.priceChange?.h24 ?? 0);
                  const volume24h = Number(matched.volume?.h24);
                  const utcOpen = await getDexUtcDayOpen(
                    item.symbol,
                    item.network,
                    item.poolAddress,
                    now
                  );
                  const daily = utcOpen !== null ? computeUtcDailyChange(price, utcOpen) : null;
                  const record: DexQuoteRecord = {
                    symbol: item.symbol,
                    price,
                    changePct: daily
                      ? daily.changePct
                      : Number.isFinite(fallbackChangePct)
                        ? fallbackChangePct
                        : 0,
                    ...(daily ? { priceChange: daily.priceChange } : {}),
                    ...(utcOpen !== null ? { utcDayOpen: utcOpen, utcDayKey: todayKey } : {}),
                    volume24h: Number.isFinite(volume24h) ? volume24h : undefined,
                    updatedAt: now,
                  };
                  quotes[item.symbol] = record;
                  setDexQuoteCacheEntry(item.symbol, record, now);
                } catch {
                  // Isolate individual DEX pool quote errors cleanly
                }
              })
            );
          } catch {
            // Isolate individual chain batch errors without failing other chains
          }
        })
      );

      // Fallback to GeckoTerminal direct pool lookup for any pool not returned by DexScreener
      const stillMissing = missingItems.filter((item) => !quotes[item.symbol]);
      if (stillMissing.length > 0) {
        const todayKey = getUtcDayKey(now);
        await Promise.allSettled(
          stillMissing.slice(0, 8).map(async (item) => {
            try {
              const gtSlug = DEX_NETWORK_CONFIG[item.network]?.gtSlug;
              if (!gtSlug) return;
              const url = `${GECKOTERMINAL_BASE_URL}/networks/${gtSlug}/pools/${encodeURIComponent(item.poolAddress)}`;
              const { status, data } = await fetchJsonWithTimeout(
                url,
                8000,
                'application/json;version=20230302'
              );
              if (status !== 200 || !data || typeof data !== 'object') return;
              const pool = (data as { data?: GeckoPoolItemRaw }).data;
              const attrs = pool?.attributes;
              const price = Number(attrs?.base_token_price_usd);
              if (!Number.isFinite(price) || price <= 0) return;
              const fallbackChangePct = Number(attrs?.price_change_percentage?.h24 ?? 0);
              const volume24h = Number(attrs?.volume_usd?.h24);
              const utcOpen = await getDexUtcDayOpen(
                item.symbol,
                item.network,
                item.poolAddress,
                now
              );
              const daily = utcOpen !== null ? computeUtcDailyChange(price, utcOpen) : null;
              const record: DexQuoteRecord = {
                symbol: item.symbol,
                price,
                changePct: daily
                  ? daily.changePct
                  : Number.isFinite(fallbackChangePct)
                    ? fallbackChangePct
                    : 0,
                ...(daily ? { priceChange: daily.priceChange } : {}),
                ...(utcOpen !== null ? { utcDayOpen: utcOpen, utcDayKey: todayKey } : {}),
                volume24h: Number.isFinite(volume24h) ? volume24h : undefined,
                updatedAt: now,
              };
              quotes[item.symbol] = record;
              setDexQuoteCacheEntry(item.symbol, record, now);
            } catch {
              // Isolate individual GeckoTerminal pool errors cleanly
            }
          })
        );
      }

      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'DEX quotes failed';
      console.error('[GET /api/dex/quotes]', message);
      res.status(502).json({ error: 'Unable to fetch on-chain DEX quotes right now.' });
    }
  });

  app.get('/api/stocks/search', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const sanitizedQ = rawQ.replace(/[\x00-\x1f\x7f]/g, '');
    if (sanitizedQ.length < 1 || sanitizedQ.length > 80) {
      res.status(400).json({ error: 'Query must be between 1 and 80 characters.' });
      return;
    }

    try {
      const results = await searchYahooStocks(sanitizedQ);
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json({ results });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stock search failed';
      console.error('[GET /api/stocks/search]', sanitizedQ, message);
      res.status(502).json({ error: 'Unable to search stocks and ETFs right now.' });
    }
  });

  app.get('/api/stocks/klines', async (req, res) => {
    const rawSymbol =
      typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : 'AAPL';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1d';
    const rawEndTime = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;

    if (!isYahooInstrumentSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Invalid stock, ETF, or futures symbol parameter.' });
      return;
    }

    if (!ALLOWED_INTERVALS.has(rawInterval)) {
      res.status(400).json({
        error: 'Invalid interval. Allowed values: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    if (
      rawEndTime !== undefined &&
      (!Number.isFinite(rawEndTime) || rawEndTime <= 0 || rawEndTime > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid endTime parameter.' });
      return;
    }

    const endTimeInt = rawEndTime !== undefined ? Math.trunc(rawEndTime) : undefined;
    const cacheKey = `STOCK:${rawSymbol}:${rawInterval}:${endTimeInt ?? 'latest'}`;
    const now = Date.now();
    const cached = marketData.getCachedKlines(cacheKey, now);
    if (cached) {
      res.json({
        symbol: rawSymbol,
        interval: rawInterval,
        currency: cached.currency ?? 'USD',
        pricePrecision: cached.pricePrecision,
        volumePrecision: cached.volumePrecision,
        hasMore: Boolean(cached.hasMore),
        bars: cached.bars,
      });
      return;
    }

    try {
      const result = await fetchYahooStockKlines(rawSymbol, rawInterval, endTimeInt);
      const ttl =
        endTimeInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : STOCK_LATEST_KLINES_CACHE_TTL_MS;

      marketData.setCachedKlines(cacheKey, {
        bars: result.bars,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        currency: result.currency,
        hasMore: result.hasMore,
        cachedAt: now,
        ttl,
      });

      res.json({
        symbol: rawSymbol,
        interval: rawInterval,
        currency: result.currency,
        pricePrecision: result.pricePrecision,
        volumePrecision: result.volumePrecision,
        hasMore: result.hasMore,
        bars: result.bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stock klines failed';
      console.error('[GET /api/stocks/klines]', rawSymbol, rawInterval, message);
      res.status(502).json({ error: `Unable to load chart data for ${rawSymbol}.` });
    }
  });

  app.get('/api/stocks/quotes', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = Array.from(
      new Set(
        rawList
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => isYahooInstrumentSymbol(s))
      )
    ).slice(0, 50);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const quotes: Record<string, StockQuoteRecord> = {};
      const BATCH_SIZE = 5;
      for (let i = 0; i < requested.length; i += BATCH_SIZE) {
        const batch = requested.slice(i, i + BATCH_SIZE);
        const settled = await Promise.allSettled(
          batch.map((sym) => fetchYahooStockQuote(sym))
        );
        for (let j = 0; j < settled.length; j++) {
          const outcome = settled[j];
          if (outcome.status === 'fulfilled' && outcome.value) {
            quotes[batch[j]] = outcome.value;
          }
        }
      }
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stock quotes failed';
      console.error('[GET /api/stocks/quotes]', message);
      res.status(502).json({ error: 'Unable to fetch stock quotes right now.' });
    }
  });

  app.get('/api/ratio/klines', async (req, res) => {
    const rawSymbolParam =
      typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1d';
    const rawEndTime = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;

    const parsed = parseRatioSymbol(rawSymbolParam);
    if (!parsed) {
      res.status(400).json({
        error: 'Invalid ratio symbol. Expected format RATIO:SYMBOL_A/SYMBOL_B.',
      });
      return;
    }

    if (!ALLOWED_INTERVALS.has(rawInterval)) {
      res.status(400).json({
        error: 'Invalid interval. Allowed values: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    if (
      rawEndTime !== undefined &&
      (!Number.isFinite(rawEndTime) || rawEndTime <= 0 || rawEndTime > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid endTime parameter.' });
      return;
    }

    const endTimeInt = rawEndTime !== undefined ? Math.trunc(rawEndTime) : undefined;
    const interval = rawInterval as TimeframeInterval;

    try {
      const [resA, resB] = await Promise.all([
        fetchCachedLegBars(parsed.numerator, interval, endTimeInt),
        fetchCachedLegBars(parsed.denominator, interval, endTimeInt),
      ]);

      const bars = alignAndBuildRatioBars(resA.bars, resB.bars, interval);
      const pricePrecision = inferRatioPrecisionFromBars(bars);

      res.json({
        symbol: parsed.canonical,
        numerator: parsed.numerator,
        denominator: parsed.denominator,
        interval,
        pricePrecision,
        volumePrecision: 2,
        hasMore: Boolean(resA.hasMore && resB.hasMore && bars.length > 0),
        bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Ratio klines failed';
      console.error('[GET /api/ratio/klines]', parsed.canonical, interval, message);
      res.status(502).json({ error: `Unable to load ratio chart for ${parsed.displayLabel}.` });
    }
  });

  app.get('/api/ratio/quotes', async (req, res) => {
    const rawList = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const requested = Array.from(
      new Set(
        rawList
          .split(',')
          .map((s) => s.trim())
          .filter((s) => parseRatioSymbol(s) !== null)
      )
    ).slice(0, 30);

    if (requested.length === 0) {
      res.json({ quotes: {} });
      return;
    }

    try {
      const quotes = await fetchRatioQuotesServer(requested);
      res.json({ quotes });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Ratio quotes failed';
      console.error('[GET /api/ratio/quotes]', message);
      res.status(502).json({ error: 'Unable to fetch ratio quotes right now.' });
    }
  });

  app.get('/api/klines', async (req, res) => {
    const rawSymbolParam =
      typeof req.query.symbol === 'string' ? req.query.symbol.trim() : 'BTCUSDT';
    const rawInterval =
      typeof req.query.interval === 'string' ? req.query.interval.trim() : '1h';
    const rawEndTime = req.query.endTime !== undefined ? Number(req.query.endTime) : undefined;

    if (!ALLOWED_INTERVALS.has(rawInterval)) {
      res.status(400).json({
        error: 'Invalid interval. Allowed values: 1m, 5m, 15m, 1h, 4h, 1d, 1w, 1M.',
      });
      return;
    }

    if (
      rawEndTime !== undefined &&
      (!Number.isFinite(rawEndTime) || rawEndTime <= 0 || rawEndTime > 9_999_999_999_999)
    ) {
      res.status(400).json({ error: 'Invalid endTime parameter.' });
      return;
    }

    const endTimeInt = rawEndTime !== undefined ? Math.trunc(rawEndTime) : undefined;

    // Route 1: Canonical On-Chain DEX Pool Symbol (e.g. DEX:solana:GRASS:<poolAddress>)
    const dexMatch = DEX_SYMBOL_REGEX.exec(rawSymbolParam);
    if (dexMatch) {
      const network = dexMatch[1] as DexNetwork;
      const poolAddress = dexMatch[3];
      const cacheKey = `${rawSymbolParam}:${rawInterval}:${endTimeInt ?? 'latest'}`;
      const now = Date.now();
      const cached = marketData.getCachedKlines(cacheKey, now);
      if (cached) {
        res.json({
          symbol: rawSymbolParam,
          interval: rawInterval,
          pricePrecision: cached.pricePrecision,
          volumePrecision: cached.volumePrecision,
          bars: cached.bars,
        });
        return;
      }

      try {
        const result = await fetchDexKlines(network, poolAddress, rawInterval, endTimeInt);
        const ttl =
          endTimeInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : DEX_LATEST_KLINES_CACHE_TTL_MS;

        marketData.setCachedKlines(cacheKey, {
          bars: result.bars,
          pricePrecision: result.pricePrecision,
          volumePrecision: result.volumePrecision,
          cachedAt: now,
          ttl,
        });

        res.json({
          symbol: rawSymbolParam,
          interval: rawInterval,
          pricePrecision: result.pricePrecision,
          volumePrecision: result.volumePrecision,
          bars: result.bars,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to fetch DEX OHLCV';
        console.error('[GET /api/klines DEX]', rawSymbolParam, rawInterval, message);
        res.status(502).json({ error: 'Unable to fetch on-chain historical candle data right now.' });
      }
      return;
    }

    // Route 2: Binance Spot Symbol (normalizes slash pairs like HYPE/USDT -> HYPEUSDT)
    const rawSymbol = normalizeBinanceSymbolServer(rawSymbolParam);
    if (!rawSymbol) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }

    try {
      const pairsData = await getBinancePairs();
      const matched = pairsData.bySymbol.get(rawSymbol);
      if (!matched) {
        res.status(404).json({ error: `Unsupported trading pair: ${rawSymbol}` });
        return;
      }

      const cacheKey = `${matched.symbol}:${rawInterval}:${endTimeInt ?? 'latest'}`;
      const now = Date.now();
      const cached = marketData.getCachedKlines(cacheKey, now);
      if (cached) {
        res.json({
          symbol: matched.symbol,
          interval: rawInterval,
          pricePrecision: cached.pricePrecision,
          volumePrecision: cached.volumePrecision,
          bars: cached.bars,
        });
        return;
      }

      const url = new URL(`${BINANCE_BASE_URL}/klines`);
      url.searchParams.set('symbol', matched.symbol);
      url.searchParams.set('interval', rawInterval);
      url.searchParams.set('limit', '1000');
      if (endTimeInt !== undefined) {
        url.searchParams.set('endTime', String(endTimeInt));
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      let rows: unknown[];
      try {
        const response = await fetch(url.toString(), {
          signal: controller.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
        });
        if (!response.ok) {
          throw new Error(`Binance klines HTTP ${response.status}`);
        }
        const json = (await response.json()) as unknown;
        if (!Array.isArray(json)) {
          throw new Error('Binance klines returned non-array payload');
        }
        rows = json;
      } finally {
        clearTimeout(timeout);
      }

      const bars = normalizeBinanceKlineRows(rows);
      const ttl = endTimeInt !== undefined ? HISTORY_KLINES_CACHE_TTL_MS : LATEST_KLINES_CACHE_TTL_MS;

      marketData.setCachedKlines(cacheKey, {
        bars,
        pricePrecision: matched.pricePrecision,
        volumePrecision: matched.volumePrecision,
        cachedAt: now,
        ttl,
      });

      res.json({
        symbol: matched.symbol,
        interval: rawInterval,
        pricePrecision: matched.pricePrecision,
        volumePrecision: matched.volumePrecision,
        bars,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch klines';
      console.error('[GET /api/klines]', rawSymbol, rawInterval, message);
      res.status(502).json({ error: 'Unable to fetch historical candle data from Binance.' });
    }
  });

  // Cached token/asset logo fallback for newer crypto tokens missing from Elbstream (24h memory cache)
  const ICON_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const ICON_MISS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const ICON_CACHE_MAX_ENTRIES = 1000;
  const ICON_SYMBOL_REGEX = /^[A-Z0-9.\-^]{1,20}$/;
  const iconCache = new Map<string, { url: string | null; cachedAt: number; ttl: number }>();

  const isSafeHttpsIconUrl = (candidate: unknown): candidate is string => {
    if (typeof candidate !== 'string') return false;
    const trimmed = candidate.trim();
    if (!trimmed || trimmed.length > 512) return false;
    if (/missing[._-]/i.test(trimmed)) return false;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.startsWith('169.254.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  app.get('/api/icon/:symbol', async (req, res) => {
    const rawSym = String(req.params.symbol ?? '').trim().toUpperCase();
    if (!ICON_SYMBOL_REGEX.test(rawSym)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }

    const now = Date.now();
    const cached = iconCache.get(rawSym);
    if (cached && now - cached.cachedAt < cached.ttl) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({ symbol: rawSym, url: cached.url });
      return;
    }

    let resolvedUrl: string | null = null;

    // 1. Try GeckoTerminal token search first (strong coverage of modern DEX / meme tokens)
    try {
      const gtUrl = new URL(`${GECKOTERMINAL_BASE_URL}/search/pools`);
      gtUrl.searchParams.set('query', rawSym);
      gtUrl.searchParams.set('include', 'base_token');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(gtUrl.toString(), {
          signal: controller.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
        });
        if (response.ok) {
          const json = (await response.json()) as {
            included?: Array<{
              type?: string;
              attributes?: { symbol?: string; image_url?: string | null };
            }>;
          };
          if (Array.isArray(json.included)) {
            const exact = json.included.find(
              (item) =>
                item.type === 'token' &&
                item.attributes?.symbol?.trim().toUpperCase() === rawSym &&
                isSafeHttpsIconUrl(item.attributes?.image_url)
            );
            if (exact && isSafeHttpsIconUrl(exact.attributes?.image_url)) {
              resolvedUrl = exact.attributes.image_url.trim();
            }
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Fall through to CoinGecko search
    }

    // 2. Fallback to CoinGecko public search API
    if (!resolvedUrl) {
      try {
        const cgUrl = new URL('https://api.coingecko.com/api/v3/search');
        cgUrl.searchParams.set('query', rawSym);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetch(cgUrl.toString(), {
            signal: controller.signal,
            headers: { Accept: 'application/json', 'User-Agent': 'VinnieView/2.0' },
          });
          if (response.ok) {
            const json = (await response.json()) as {
              coins?: Array<{ symbol?: string; large?: string; thumb?: string }>;
            };
            if (Array.isArray(json.coins)) {
              const exact = json.coins.find(
                (coin) =>
                  coin.symbol?.trim().toUpperCase() === rawSym &&
                  (isSafeHttpsIconUrl(coin.large) || isSafeHttpsIconUrl(coin.thumb))
              );
              if (exact) {
                const candidate = isSafeHttpsIconUrl(exact.large) ? exact.large : exact.thumb;
                if (isSafeHttpsIconUrl(candidate)) {
                  resolvedUrl = candidate.trim();
                }
              }
            }
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        // Ignore transient upstream errors and return null fallback cleanly
      }
    }

    if (iconCache.size >= ICON_CACHE_MAX_ENTRIES) {
      const oldestKey = iconCache.keys().next().value;
      if (oldestKey) iconCache.delete(oldestKey);
    }
    iconCache.set(rawSym, {
      url: resolvedUrl,
      cachedAt: now,
      ttl: resolvedUrl ? ICON_CACHE_TTL_MS : ICON_MISS_CACHE_TTL_MS,
    });

    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({ symbol: rawSym, url: resolvedUrl });
  });

  // Sync signed-in user's active alerts to the lightweight in-memory Starter-Tier checker
  // AND to the minimal non-sensitive Firestore cold-start mirror, returning any alerts
  // triggered while the user was away so the client reconciles Firestore.
  app.post('/api/alerts/sync', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: true,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Authentication required.',
    });
    if (!authUser) return;

    const body = req.body as { alerts?: unknown } | null;
    if (!body || !Array.isArray(body.alerts) || body.alerts.length > MAX_ALERTS_PER_USER) {
      res.status(400).json({ error: 'Invalid alerts payload.' });
      return;
    }

    // On first sync after a cold start, pull any pending cron-triggered IDs from the mirror
    if (!mirrorHydratedFromFirestore) {
      mirrorHydratedFromFirestore = true;
      const mirrorSnapshot = await fetchAlertMirrorFromFirestore({
        isValidSymbol: isValidServerAlertSymbol,
      });
      if (mirrorSnapshot) {
        for (const t of mirrorSnapshot.triggered) {
          serverTriggeredMirrorById.set(t.id, t);
        }
      }
    }

    const uid = authUser.uid;
    if (!serverActiveAlertsByUid.has(uid) && serverActiveAlertsByUid.size >= MAX_SYNCED_USERS) {
      const oldestUid = serverActiveAlertsByUid.keys().next().value;
      if (oldestUid && oldestUid !== MIRROR_OWNER_BUCKET) {
        serverActiveAlertsByUid.delete(oldestUid);
        serverTriggeredAlertsByUid.delete(oldestUid);
      }
    }

    // Clear the generic mirror bucket once a real authenticated session syncs its authoritative list
    serverActiveAlertsByUid.delete(MIRROR_OWNER_BUCKET);

    const pendingTriggeredMap = serverTriggeredAlertsByUid.get(uid);
    const { nextActiveMap, pendingTriggered, seenClientIds } = reconcileClientSyncedAlerts({
      uid,
      rawAlerts: body.alerts,
      isValidSymbol: isValidServerAlertSymbol,
      pendingTriggeredMap,
      triggeredMirrorById: serverTriggeredMirrorById,
    });

    // Prune pendingTriggered entries for alerts deleted by the user
    if (pendingTriggeredMap) {
      for (const id of Array.from(pendingTriggeredMap.keys())) {
        if (!seenClientIds.has(id)) {
          pendingTriggeredMap.delete(id);
        }
      }
      if (pendingTriggeredMap.size === 0) {
        serverTriggeredAlertsByUid.delete(uid);
      }
    }
    for (const id of Array.from(serverTriggeredMirrorById.keys())) {
      if (!seenClientIds.has(id)) {
        serverTriggeredMirrorById.delete(id);
      }
    }

    if (nextActiveMap.size > 0) {
      serverActiveAlertsByUid.set(uid, nextActiveMap);
    } else {
      serverActiveAlertsByUid.delete(uid);
    }

    // Mirror active thresholds to Firestore REST for Starter-Tier cold-start cron fallback (best-effort)
    void patchAlertMirrorInFirestore(
      buildMirrorAlertListFromMemory(serverActiveAlertsByUid),
      buildMirrorTriggeredListFromMemory(serverTriggeredMirrorById, serverTriggeredAlertsByUid)
    );

    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, synced: nextActiveMap.size, pendingTriggered });
  });

  // Compute live dynamic EMA values & evaluation states for client-side chart badges and multi-timeframe EMA alerts
  app.post('/api/alerts/ema-evaluate', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: false,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Sign in required to evaluate live EMA alerts.',
    });
    if (!authUser) return;

    const body = req.body as { items?: unknown } | null;
    if (!body || !Array.isArray(body.items) || body.items.length > 50) {
      res.status(400).json({ error: 'items must be an array of at most 50 EMA alert queries.' });
      return;
    }

    interface EmaEvalQueryItem {
      key: string;
      symbol: string;
      emaPeriod: number;
      emaTimeframe: CronAlertTimeframe;
      condition?: CronAlertCondition;
      emaTriggerOn: CronAlertTriggerOn;
      withinPct?: number;
      createdAt?: number;
      livePrice?: number;
      previousObservedPrice?: number;
      active: boolean;
      triggeredAt: number | null;
    }

    const parsedItems: EmaEvalQueryItem[] = [];
    const uniqueFetchPairs = new Map<string, { symbol: string; timeframe: CronAlertTimeframe }>();

    for (const raw of body.items) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const key = typeof obj.key === 'string' && obj.key.trim() ? obj.key.trim().slice(0, 160) : '';
      const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim() : '';
      const emaPeriod = Math.trunc(Number(obj.emaPeriod));
      const tfRaw = typeof obj.emaTimeframe === 'string' ? obj.emaTimeframe.trim() : '1d';
      if (!key || !isValidServerAlertSymbol(symbol)) continue;
      if (!Number.isFinite(emaPeriod) || emaPeriod < 2 || emaPeriod > 500) continue;
      if (!isCronAlertTimeframe(tfRaw)) continue;

      const condition = isCronEmaCondition(obj.condition) ? obj.condition : undefined;
      const emaTriggerOn: CronAlertTriggerOn =
        obj.emaTriggerOn === 'live_price' ? 'live_price' : 'candle_close';
      const withinRaw = Number(obj.withinPct);
      const withinPct =
        Number.isFinite(withinRaw) && withinRaw >= 0.05 && withinRaw <= 25
          ? Number(withinRaw.toFixed(2))
          : undefined;
      const createdAtRaw = Number(obj.createdAt);
      const createdAt =
        Number.isFinite(createdAtRaw) && createdAtRaw > 0 ? Math.trunc(createdAtRaw) : undefined;
      const liveRaw = Number(obj.livePrice);
      const livePrice = Number.isFinite(liveRaw) && liveRaw > 0 ? liveRaw : undefined;
      const prevRaw = Number(obj.previousObservedPrice);
      const previousObservedPrice = Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : undefined;
      const active = obj.active !== false;
      const trigAtRaw = obj.triggeredAt;
      const triggeredAt =
        typeof trigAtRaw === 'number' && Number.isFinite(trigAtRaw) ? Math.trunc(trigAtRaw) : null;

      parsedItems.push({
        key,
        symbol,
        emaPeriod,
        emaTimeframe: tfRaw,
        condition,
        emaTriggerOn,
        withinPct,
        createdAt,
        livePrice,
        previousObservedPrice,
        active,
        triggeredAt,
      });

      const pairKey = `${symbol}::${tfRaw}`;
      if (!uniqueFetchPairs.has(pairKey)) {
        uniqueFetchPairs.set(pairKey, { symbol, timeframe: tfRaw });
      }
    }

    const barsByPair = new Map<string, OhlcBarRecord[]>();
    const pairs = Array.from(uniqueFetchPairs.entries());
    const BATCH = 6;
    for (let i = 0; i < pairs.length; i += BATCH) {
      const slice = pairs.slice(i, i + BATCH);
      await Promise.allSettled(
        slice.map(async ([pairKey, { symbol, timeframe }]) => {
          const bars = await fetchAlertTimeframeBars(symbol, timeframe);
          barsByPair.set(pairKey, bars);
        })
      );
    }

    const nowMs = Date.now();
    const snapshots: Record<
      string,
      {
        emaValue: number | null;
        evaluatedPrice: number | null;
        distancePct: number | null;
        triggered: boolean;
        evaluatedBarTime: number | null;
      }
    > = {};

    const getMemoizedSpotPrice = createMemoizedSpotFetcher(fetchServerFreshSingleSymbolSpotPrice);

    for (const item of parsedItems) {
      const bars = barsByPair.get(`${item.symbol}::${item.emaTimeframe}`) ?? [];
      const plausibility = await resolvePlausibleEmaLivePrices({
        symbol: item.symbol,
        bars,
        livePrice: item.livePrice,
        previousObservedPrice: item.previousObservedPrice,
        getSpotPrice: getMemoizedSpotPrice,
      });
      const effectiveLivePrice = plausibility.effectiveLivePrice;
      const effectivePrevPrice = plausibility.effectivePrevPrice;

      if (plausibility.droppedLivePrice) {
        console.warn('[alerts/ema-evaluate] Dropped implausible client livePrice:', {
          symbol: item.symbol,
          timeframe: item.emaTimeframe,
          rawLivePrice: plausibility.rawLivePrice,
          lastBarClose: plausibility.lastBarClose,
          confirmedSpotPrice: plausibility.confirmedSpotPrice,
        });
      }

      if (item.condition && isCronEmaCondition(item.condition)) {
        const evalRes = evaluateEmaAlertOnBars(
          {
            active: item.active,
            triggeredAt: item.triggeredAt,
            condition: item.condition,
            emaPeriod: item.emaPeriod,
            emaTimeframe: item.emaTimeframe,
            emaTriggerOn: item.emaTriggerOn,
            withinPct: item.withinPct,
            createdAt: item.createdAt,
          },
          bars,
          {
            nowMs,
            livePrice: effectiveLivePrice,
            previousObservedPrice: effectivePrevPrice,
          }
        );
        snapshots[item.key] = evalRes;
      } else {
        const emaVal = getLatestEmaValue(bars, item.emaPeriod, effectiveLivePrice);
        const latestPrice =
          effectiveLivePrice ?? (bars.length > 0 ? bars[bars.length - 1].close : null);
        const distancePct =
          emaVal !== null && emaVal > 0 && latestPrice !== null
            ? ((latestPrice - emaVal) / emaVal) * 100
            : null;
        snapshots[item.key] = {
          emaValue: emaVal,
          evaluatedPrice: latestPrice,
          distancePct,
          triggered: false,
          evaluatedBarTime: bars.length > 0 ? bars[bars.length - 1].timestamp : null,
        };
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ snapshots, timestamp: nowMs });
  });

  // Deliver a Telegram notification when a live in-browser alert triggers
  app.post('/api/alerts/notify-telegram', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: true,
      limiter: aiTelegramRateLimiter,
      authErrorMessage: 'Authentication required.',
    });
    if (!authUser) return;

    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }

    const alertId = typeof body.alertId === 'string' ? body.alertId.trim() : '';
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim() : '';
    const alertType: CronAlertType = body.alertType === 'ema' ? 'ema' : 'price';
    const condition = body.condition;
    const targetPrice = Number(body.targetPrice);
    const triggeredPrice = Number(body.triggeredPrice);
    const emaPeriod =
      body.emaPeriod !== undefined ? Math.trunc(Number(body.emaPeriod)) : undefined;
    const emaTimeframe = isCronAlertTimeframe(body.emaTimeframe) ? body.emaTimeframe : undefined;
    const emaTriggerOn: CronAlertTriggerOn | undefined =
      body.emaTriggerOn === 'live_price'
        ? 'live_price'
        : body.emaTriggerOn === 'candle_close'
          ? 'candle_close'
          : undefined;
    const withinPct =
      typeof body.withinPct === 'number' && Number.isFinite(body.withinPct) && body.withinPct > 0
        ? body.withinPct
        : undefined;
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 200)
        : undefined;

    if (!ALERT_ID_REGEX.test(alertId) || !isValidServerAlertSymbol(symbol)) {
      res.status(400).json({ error: 'Invalid alert identifier or symbol.' });
      return;
    }
    if (alertType === 'ema') {
      if (!isCronEmaCondition(condition)) {
        res.status(400).json({ error: 'Invalid EMA alert condition.' });
        return;
      }
      if (!emaPeriod || emaPeriod < 2 || emaPeriod > 500 || !emaTimeframe) {
        res.status(400).json({ error: 'Invalid EMA period or timeframe.' });
        return;
      }
    } else if (!isCronStaticCondition(condition)) {
      res.status(400).json({ error: 'Invalid alert condition.' });
      return;
    }
    if (
      !Number.isFinite(targetPrice) ||
      targetPrice <= 0 ||
      !Number.isFinite(triggeredPrice) ||
      triggeredPrice <= 0
    ) {
      res.status(400).json({ error: 'Invalid price values.' });
      return;
    }

    if (serverAlertSpotRejectionCooldown.isInCooldown(alertId)) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: false,
        delivered: false,
        rejected: true,
        reason: 'spot_check_cooldown',
        confirmedSpotPrice: null,
        configured: true,
      });
      return;
    }

    // Basic condition sanity check for static price triggers
    if (
      alertType === 'price' &&
      ((condition === 'above' && triggeredPrice < targetPrice) ||
        (condition === 'below' && triggeredPrice > targetPrice))
    ) {
      serverAlertSpotRejectionCooldown.markRejected(alertId);
      console.warn('[alerts/notify-telegram] Rejected trigger failing static condition:', {
        alertId,
        symbol,
        condition,
        rawPrice: triggeredPrice,
        targetPrice,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: false,
        delivered: false,
        rejected: true,
        reason: 'condition_not_met',
        confirmedSpotPrice: null,
        configured: true,
      });
      return;
    }

    const lastValidPrice = serverLastObservedPriceBySymbol.get(symbol) ?? null;
    const spotCheck = await verifyAlertTriggerSpotConfirmation({
      symbol,
      alertType,
      condition,
      targetPrice,
      candidatePrice: triggeredPrice,
      lastValidPrice,
      requireWhenHistoryMissing: true,
      withinPct,
      emaTriggerOn,
      fetchSpotPrice: fetchServerFreshSingleSymbolSpotPrice,
    });

    if (spotCheck.required && !spotCheck.confirmed) {
      serverAlertSpotRejectionCooldown.markRejected(alertId);
      console.warn('[alerts/notify-telegram] Rejected anomalous trigger:', {
        alertId,
        symbol,
        alertType,
        condition,
        rawPrice: triggeredPrice,
        confirmedSpotPrice: spotCheck.freshSpot?.price ?? null,
        confirmedUpstreamSymbol: spotCheck.freshSpot?.upstreamSymbol ?? null,
        venueFallback: spotCheck.freshSpot?.venueFallback ?? null,
        targetPrice,
        lastValidPrice,
        checkReason: spotCheck.spotDecision.reason,
        rejectionReason: spotCheck.validation?.reason ?? 'spot_check_failed',
        disagreementPct: spotCheck.validation?.disagreementPct ?? null,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: false,
        delivered: false,
        rejected: true,
        reason: spotCheck.validation?.reason ?? 'spot_check_failed',
        confirmedSpotPrice: spotCheck.freshSpot?.price ?? null,
        configured: true,
      });
      return;
    }

    const effectiveTriggeredPrice = spotCheck.effectivePrice;
    if (spotCheck.required) {
      if (spotCheck.freshSpot && Number.isFinite(spotCheck.freshSpot.price) && spotCheck.freshSpot.price > 0) {
        serverLastObservedPriceBySymbol.set(symbol, spotCheck.freshSpot.price);
      }
    } else {
      serverLastObservedPriceBySymbol.set(symbol, triggeredPrice);
    }

    // Mark inactive in server registry & Firestore mirror only AFTER spot verification succeeds
    serverActiveAlertsByUid.get(authUser.uid)?.delete(alertId);
    serverActiveAlertsByUid.get(MIRROR_OWNER_BUCKET)?.delete(alertId);
    void patchAlertMirrorInFirestore(
      buildMirrorAlertListFromMemory(serverActiveAlertsByUid),
      buildMirrorTriggeredListFromMemory(serverTriggeredMirrorById, serverTriggeredAlertsByUid)
    );

    const dedupKey = buildClientAlertDedupKey(
      authUser.uid,
      alertId,
      alertType,
      targetPrice,
      emaTimeframe,
      emaPeriod
    );
    if (!serverTelegramDeliveryTracker.claimSlot(dedupKey)) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, delivered: false, configured: true });
      return;
    }

    const message = formatTelegramAlertMessage({
      symbol,
      alertType,
      condition,
      targetPrice,
      triggeredPrice: effectiveTriggeredPrice,
      emaPeriod,
      emaTimeframe,
      emaTriggerOn,
      withinPct,
      note,
    });
    const result = await sendTelegramMessage(message);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: result.ok || !result.configured,
      delivered: result.ok,
      rejected: false,
      effectivePrice: effectiveTriggeredPrice,
      configured: result.configured,
    });
  });

  // Send a test Telegram alert from the Alerts panel
  app.post('/api/alerts/test-telegram', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: true,
      limiter: aiTelegramRateLimiter,
      authErrorMessage: 'Sign in to send a test Telegram alert.',
    });
    if (!authUser) return;

    const result = await sendTelegramMessage(formatTelegramTestMessage(authUser.email));
    res.setHeader('Cache-Control', 'no-store');
    if (!result.configured) {
      res.status(503).json({ ok: false, error: result.error });
      return;
    }
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error || 'Telegram delivery failed.' });
      return;
    }
    res.json({ ok: true, sentAt: Date.now() });
  });

  // Lightweight, zero-cost background alert checker (GET or POST /api/cron/check-alerts)
  // Secured via x-cron-secret header or ?secret= query param compared against CRON_SECRET.
  // Supports both static price alerts AND dynamic timeframe-aware EMA alerts across all 4 market feeds.
  // Checks in-memory cache first; if empty after a container cold restart, falls back to
  // fetching the minimal active-alerts mirror via Firestore REST (GET) and updates it (PATCH).
  const handleCronCheckAlerts = async (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');

    const clientIp = getRequestClientIp(req);
    if (!enforceRateLimit(cronRateLimiter, `cron-alerts:${clientIp}`, res)) {
      return;
    }

    const cronAuth = checkCronSecretRequest(req, '/api/cron/check-alerts');
    if (!cronAuth.authorized) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const activeAlertsToCheck: ServerAlertRecord[] = [];
    const dedupIds = new Set<string>();

    // Optional: if caller supplies a valid Firebase ID token, query that user's Firestore alerts via REST
    const optionalBearerUser = await verifyFirebaseIdToken(req);
    if (optionalBearerUser) {
      const restAlerts = await fetchUserFirestoreAlertsViaRest(
        optionalBearerUser.uid,
        optionalBearerUser.idToken,
        { isValidSymbol: isValidServerAlertSymbol }
      );
      for (const alert of restAlerts) {
        if (!dedupIds.has(alert.id)) {
          dedupIds.add(alert.id);
          activeAlertsToCheck.push(alert);
        }
      }
    }

    // 1. Check in-memory cache first (fast, zero Firestore reads while container is warm)
    for (const userAlerts of serverActiveAlertsByUid.values()) {
      for (const alert of userAlerts.values()) {
        if (!alert.active || alert.triggeredAt !== null) continue;
        if (!dedupIds.has(alert.id)) {
          dedupIds.add(alert.id);
          activeAlertsToCheck.push(alert);
        }
      }
    }

    // 2. Cold-start fallback: if memory is empty, fetch the non-sensitive active-alerts mirror via Firestore REST (GET)
    if (activeAlertsToCheck.length === 0) {
      const mirrorSnapshot = await fetchAlertMirrorFromFirestore({
        isValidSymbol: isValidServerAlertSymbol,
      });
      mirrorHydratedFromFirestore = true;
      if (mirrorSnapshot) {
        hydrateAlertsFromMirrorSnapshot(
          mirrorSnapshot,
          serverTriggeredMirrorById,
          serverActiveAlertsByUid,
          dedupIds,
          activeAlertsToCheck
        );
      }
    }

    const timestamp = Date.now();
    if (activeAlertsToCheck.length === 0) {
      res.json({ checked: 0, triggered: 0, timestamp });
      return;
    }

    // Fetch live spot prices once per unique symbol (for static price alerts + live_price EMA alerts)
    // and historical candles once per unique (symbol, timeframe) for active dynamic EMA alerts
    const { priceNeededSymbols, emaCandlePairs } = collectCronFetchRequirements(activeAlertsToCheck);
    const latestPrices = await fetchLatestAlertPrices(priceNeededSymbols);

    const barsByPair = new Map<string, OhlcBarRecord[]>();
    if (emaCandlePairs.size > 0) {
      const entries = Array.from(emaCandlePairs.entries());
      const BATCH = 6;
      for (let i = 0; i < entries.length; i += BATCH) {
        const slice = entries.slice(i, i + BATCH);
        await Promise.allSettled(
          slice.map(async ([pairKey, { symbol, timeframe }]) => {
            const bars = await fetchAlertTimeframeBars(symbol, timeframe);
            barsByPair.set(pairKey, bars);
          })
        );
      }
    }

    const cronResult = await runCronAlertsEvaluationCycle({
      activeAlertsToCheck,
      latestPrices,
      barsByPair,
      stores: {
        activeAlertsByUid: serverActiveAlertsByUid,
        triggeredAlertsByUid: serverTriggeredAlertsByUid,
        triggeredMirrorById: serverTriggeredMirrorById,
        lastObservedPriceBySymbol: serverLastObservedPriceBySymbol,
        spotRejectionCooldown: serverAlertSpotRejectionCooldown,
        telegramDeliveryTracker: serverTelegramDeliveryTracker,
      },
      fetchSpotPrice: fetchServerFreshSingleSymbolSpotPrice,
      markFirestoreAlertTriggered: markFirestoreAlertTriggeredViaRest,
      patchAlertMirror: patchAlertMirrorInFirestore,
      nowMs: timestamp,
    });

    res.json({
      checked: cronResult.checked,
      triggered: cronResult.triggered,
      timestamp: cronResult.timestamp,
    });
  };

  app.get('/api/cron/check-alerts', handleCronCheckAlerts);
  app.post('/api/cron/check-alerts', handleCronCheckAlerts);

  // Sync Scheduled Market Brief settings, watchlist, and minimal portfolio to server memory + cold-start Firestore mirror
  app.post('/api/brief/sync', async (req, res) => {
    const firebaseUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: true,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Unauthorized',
    });
    if (!firebaseUser) return;

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const snapshot: ServerBriefSnapshot = {
      settings: sanitizeMarketBriefSettings(body.settings),
      watchlist: sanitizeBriefWatchlistServer(body.watchlist),
      portfolio: sanitizeBriefPortfolioServer(body.portfolio),
      updatedAt: Date.now(),
    };

    serverBriefSnapshotByUid.set(firebaseUser.uid, snapshot);
    serverBriefMirrorCache = snapshot;

    // Best-effort PATCH to Starter-Tier Firestore cold-start mirror
    const mirrorSynced = await patchBriefMirrorInFirestore(snapshot);

    res.json({
      ok: true,
      mirrorSynced,
      cadence: snapshot.settings.cadence,
      watchlistCount: snapshot.watchlist.length,
      portfolioCount: snapshot.portfolio.length,
    });
  });

  // Modular Scheduled Market Brief endpoint (GET/POST /api/cron/market-brief)
  // Protected by CRON_SECRET (x-cron-secret, Authorization: Bearer, or ?secret=).
  // Also allows authenticated signed-in users to trigger an immediate preview via POST ?force=true.
  const handleCronMarketBrief = async (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');

    const clientIp = getRequestClientIp(req);
    if (!enforceRateLimit(cronRateLimiter, `cron-brief:${clientIp}`, res)) {
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const force =
      req.query.force === 'true' ||
      req.query.force === '1' ||
      body.force === true;

    const cronAuth = checkCronSecretRequest(req, '/api/cron/market-brief');
    const cronAuthorized = cronAuth.authorized;
    let firebaseUser: VerifiedFirebaseUser | null = null;

    if (!cronAuthorized) {
      if (req.method === 'POST' && force) {
        firebaseUser = await requireAuthorizedUser(req, res, {
          requireOwnerConfigured: true,
          limiter: aiTelegramRateLimiter,
          authErrorMessage: 'Sign in required to send a manual market brief.',
        });
        if (!firebaseUser) {
          return;
        }
      } else {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
    }

    const timestamp = Date.now();
    const nowDate = new Date(timestamp);

    // 1. Resolve Brief snapshot (request override for authenticated preview -> memory -> Firestore cold-start mirror)
    let snapshot: ServerBriefSnapshot | null = null;
    if (!cronAuthorized && firebaseUser && (body.settings || body.watchlist || body.portfolio)) {
      const existing = serverBriefSnapshotByUid.get(firebaseUser.uid) ?? serverBriefMirrorCache;
      snapshot = {
        settings: body.settings
          ? sanitizeMarketBriefSettings(body.settings)
          : (existing?.settings ?? { ...DEFAULT_MARKET_BRIEF_SETTINGS }),
        watchlist: Array.isArray(body.watchlist)
          ? sanitizeBriefWatchlistServer(body.watchlist)
          : (existing?.watchlist ?? []),
        portfolio: Array.isArray(body.portfolio)
          ? sanitizeBriefPortfolioServer(body.portfolio)
          : (existing?.portfolio ?? []),
        updatedAt: timestamp,
      };
      serverBriefSnapshotByUid.set(firebaseUser.uid, snapshot);
      serverBriefMirrorCache = snapshot;
      void patchBriefMirrorInFirestore(snapshot);
    } else {
      snapshot = serverBriefMirrorCache;
      if (!snapshot && serverBriefSnapshotByUid.size > 0) {
        for (const candidate of serverBriefSnapshotByUid.values()) {
          if (!snapshot || candidate.updatedAt > snapshot.updatedAt) {
            snapshot = candidate;
          }
        }
      }
      if (!snapshot) {
        const mirrored = await fetchBriefMirrorFromFirestore({
          sanitizeWatchlist: sanitizeBriefWatchlistServer,
          sanitizePortfolio: sanitizeBriefPortfolioServer,
        });
        if (mirrored) {
          snapshot = mirrored;
          serverBriefMirrorCache = mirrored;
        }
      }
    }

    const settings = snapshot?.settings ?? { ...DEFAULT_MARKET_BRIEF_SETTINGS };
    const schedule = shouldRunMarketBrief(settings, { force, now: nowDate });
    if (!schedule.shouldRun) {
      res.json({
        ok: true,
        skipped: true,
        reason: schedule.reason,
        cadence: settings.cadence,
        dayOfWeek: settings.dayOfWeek,
        brusselsDay: schedule.brusselsDay,
        timestamp,
      });
      return;
    }

    const effectiveCadence: 'daily' | 'weekly' =
      settings.cadence === 'daily' ? 'daily' : 'weekly';
    const periodLabel: '24h' | '7d' = effectiveCadence === 'daily' ? '24h' : '7d';
    const watchlist = snapshot?.watchlist ?? [];
    const portfolio = snapshot?.portfolio ?? [];

    // 2. Collect active alerts if Approaching Alerts section is enabled
    let activeAlerts: BriefAlertInput[] = [];
    if (settings.includeApproachingAlerts) {
      if (!cronAuthorized && firebaseUser && Array.isArray(body.alerts)) {
        for (const raw of body.alerts.slice(0, MAX_ALERTS_PER_USER)) {
          if (!raw || typeof raw !== 'object') continue;
          const a = raw as Record<string, unknown>;
          const id = typeof a.id === 'string' ? a.id.trim() : '';
          const symbol = typeof a.symbol === 'string' ? a.symbol.trim() : '';
          const condition = typeof a.condition === 'string' ? a.condition.trim() : '';
          const active = a.active === true;
          const triggeredAt = typeof a.triggeredAt === 'number' ? a.triggeredAt : null;
          if (!id || !isValidServerAlertSymbol(symbol) || !active || triggeredAt !== null) continue;
          const isEma = a.alertType === 'ema' || isCronEmaCondition(condition);
          if (isEma) {
            if (!isCronEmaCondition(condition)) continue;
            const emaPeriod = Math.trunc(Number(a.emaPeriod));
            if (!Number.isFinite(emaPeriod) || emaPeriod < 2 || emaPeriod > 500) continue;
            const emaTimeframe: CronAlertTimeframe = isCronAlertTimeframe(a.emaTimeframe)
              ? a.emaTimeframe
              : '1d';
            activeAlerts.push({
              id,
              symbol,
              alertType: 'ema',
              condition,
              targetPrice: Number(a.targetPrice) || 0,
              emaPeriod,
              emaTimeframe,
              emaTriggerOn: a.emaTriggerOn === 'live_price' ? 'live_price' : 'candle_close',
              withinPct: typeof a.withinPct === 'number' ? a.withinPct : undefined,
              active: true,
              triggeredAt: null,
            });
          } else if (isCronStaticCondition(condition)) {
            const targetPrice = Number(a.targetPrice);
            if (!Number.isFinite(targetPrice) || targetPrice <= 0) continue;
            activeAlerts.push({
              id,
              symbol,
              alertType: 'price',
              condition,
              targetPrice,
              active: true,
              triggeredAt: null,
            });
          }
        }
      } else {
        const seenAlertIds = new Set<string>();
        for (const userMap of serverActiveAlertsByUid.values()) {
          for (const a of userMap.values()) {
            if (!a.active || a.triggeredAt !== null || seenAlertIds.has(a.id)) continue;
            seenAlertIds.add(a.id);
            activeAlerts.push({
              id: a.id,
              symbol: a.symbol,
              alertType: a.alertType,
              condition: a.condition,
              targetPrice: a.targetPrice,
              emaPeriod: a.emaPeriod,
              emaTimeframe: a.emaTimeframe,
              emaTriggerOn: a.emaTriggerOn,
              withinPct: a.withinPct,
              active: true,
              triggeredAt: null,
            });
          }
        }
        if (activeAlerts.length === 0) {
          const alertMirror = await fetchAlertMirrorFromFirestore({
            isValidSymbol: isValidServerAlertSymbol,
          });
          if (alertMirror && alertMirror.alerts.length > 0) {
            activeAlerts = alertMirror.alerts.map((a) => ({
              id: a.id,
              symbol: a.symbol,
              alertType: a.alertType,
              condition: a.condition,
              targetPrice: a.targetPrice,
              emaPeriod: a.emaPeriod,
              emaTimeframe: a.emaTimeframe,
              emaTriggerOn: a.emaTriggerOn,
              withinPct: a.withinPct,
              active: true,
              triggeredAt: null,
            }));
          }
        }
      }
    }

    // 3. Gather all unique symbols needed for enabled sections and fetch live quotes across all 4 feeds
    const symbolsSet = new Set<string>();
    if (settings.includePortfolioPnl) {
      for (const h of portfolio) symbolsSet.add(h.symbol);
    }
    if (settings.includeWatchlistMovers || settings.includeAiRecap) {
      for (const sym of watchlist) symbolsSet.add(sym);
    }
    if (settings.includeApproachingAlerts) {
      for (const a of activeAlerts) symbolsSet.add(a.symbol);
    }

    const quoteMap = await fetchMarketBriefQuotes(Array.from(symbolsSet));
    const livePriceMap = new Map<string, number>();
    for (const [sym, q] of quoteMap.entries()) {
      if (Number.isFinite(q.price) && q.price > 0) {
        livePriceMap.set(sym, q.price);
      }
    }

    const depth = settings.depth;
    const isDetailed = depth === 'detailed';

    // 3b. Fetch 1D historical bars once per symbol when needed for Detailed RSI(14)/EMA 50/200 or 7d period changes
    const dailyBarsBySymbol = new Map<string, OhlcBarRecord[]>();
    const technicalsBySymbol = new Map<string, BriefSymbolTechnicals>();
    const dailyBarSymbolsSet = new Set<string>();

    if (isDetailed) {
      if (settings.includePortfolioPnl || settings.includeAiRecap) {
        for (const h of portfolio) {
          if (livePriceMap.has(h.symbol)) dailyBarSymbolsSet.add(h.symbol);
        }
      }
      if (settings.includeWatchlistMovers || settings.includeAiRecap) {
        for (const sym of watchlist) {
          if (livePriceMap.has(sym)) dailyBarSymbolsSet.add(sym);
        }
      }
    } else if (periodLabel === '7d' && (settings.includeWatchlistMovers || settings.includeAiRecap)) {
      for (const sym of watchlist) {
        if (livePriceMap.has(sym)) dailyBarSymbolsSet.add(sym);
      }
    }

    if (dailyBarSymbolsSet.size > 0) {
      const dailySymbols = Array.from(dailyBarSymbolsSet);
      for (let i = 0; i < dailySymbols.length; i += 6) {
        const batch = dailySymbols.slice(i, i + 6);
        await Promise.allSettled(
          batch.map(async (sym) => {
            try {
              const bars = await fetchAlertTimeframeBars(sym, '1d');
              if (bars.length > 0) {
                dailyBarsBySymbol.set(sym, bars);
                if (isDetailed) {
                  technicalsBySymbol.set(
                    sym,
                    computeBriefSymbolTechnicals(bars, livePriceMap.get(sym) ?? null)
                  );
                }
              }
            } catch {
              // Ignore per-symbol candle failure cleanly
            }
          })
        );
      }
    }

    // 4. Portfolio P&L section (only when enabled)
    let portfolioSummary = null;
    if (settings.includePortfolioPnl) {
      const fxRates = new Map<string, number>([
        ['USD', 1],
        ['USDT', 1],
        ['USDC', 1],
      ]);
      const uniqueCurrencies = Array.from(
        new Set(portfolio.map((h) => (h.currency || 'USD').trim().toUpperCase()))
      ).filter((c) => !fxRates.has(c));

      if (uniqueCurrencies.length > 0) {
        await Promise.allSettled(
          uniqueCurrencies.map(async (cur) => {
            const { rate } = await getLiveFxRateToUsd(cur);
            fxRates.set(cur, rate);
          })
        );
      }
      portfolioSummary = computePortfolioBriefSummary(
        portfolio,
        livePriceMap,
        fxRates,
        isDetailed ? technicalsBySymbol : undefined
      );
    }

    // 5. Watchlist Movers / Technical Roundup section (24h for Daily, 7d/1W for Weekly)
    const watchlistQuotesSnapshot: BriefWatchlistQuote[] = [];
    if (settings.includeWatchlistMovers || settings.includeAiRecap) {
      for (const sym of watchlist) {
        const q = quoteMap.get(sym);
        if (!q || !Number.isFinite(q.price) || q.price <= 0) continue;

        let resolvedPct: number | null = q.changePct24h;
        if (periodLabel === '7d') {
          const dailyBars = dailyBarsBySymbol.get(sym);
          const periodPct = dailyBars
            ? computePeriodChangePctFromDailyBars(dailyBars, q.price, 7)
            : null;
          resolvedPct = periodPct ?? q.changePct24h;
        }

        if (resolvedPct !== null && Number.isFinite(resolvedPct)) {
          watchlistQuotesSnapshot.push({
            symbol: sym,
            label: formatTelegramSymbolLabel(sym),
            assetClass: classifyBriefAssetClass(sym),
            price: q.price,
            changePct: resolvedPct,
            ...(isDetailed ? { technicals: technicalsBySymbol.get(sym) ?? null } : {}),
          });
        }
      }
    }

    const watchlistMovers = settings.includeWatchlistMovers
      ? computeWatchlistMovers(watchlistQuotesSnapshot, periodLabel, 3)
      : null;

    // 6. Approaching Alerts section (static price + dynamic EMA)
    let approachingAlerts = null;
    if (settings.includeApproachingAlerts) {
      const emaValuesByAlertId = new Map<string, number>();
      const emaAlerts = activeAlerts.filter(
        (a) => a.alertType === 'ema' && typeof a.emaPeriod === 'number' && a.emaTimeframe
      );

      if (emaAlerts.length > 0) {
        const pairMap = new Map<string, { symbol: string; timeframe: CronAlertTimeframe }>();
        for (const a of emaAlerts) {
          const tf = a.emaTimeframe ?? '1d';
          const key = `${a.symbol}::${tf}`;
          if (!pairMap.has(key)) {
            pairMap.set(key, { symbol: a.symbol, timeframe: tf });
          }
        }

        const barsByPair = new Map<string, OhlcBarRecord[]>();
        const pairEntries = Array.from(pairMap.entries());
        for (let i = 0; i < pairEntries.length; i += 6) {
          const chunk = pairEntries.slice(i, i + 6);
          await Promise.allSettled(
            chunk.map(async ([pairKey, { symbol, timeframe }]) => {
              if (timeframe === '1d' && dailyBarsBySymbol.has(symbol)) {
                barsByPair.set(pairKey, dailyBarsBySymbol.get(symbol)!);
                return;
              }
              const bars = await fetchAlertTimeframeBars(symbol, timeframe);
              barsByPair.set(pairKey, bars);
            })
          );
        }

        for (const a of emaAlerts) {
          const tf = a.emaTimeframe ?? '1d';
          const bars = barsByPair.get(`${a.symbol}::${tf}`) ?? [];
          const livePrice = livePriceMap.get(a.symbol) ?? null;
          const emaVal = getLatestEmaValue(bars, a.emaPeriod!, livePrice);
          if (emaVal !== null && Number.isFinite(emaVal) && emaVal > 0) {
            emaValuesByAlertId.set(a.id, emaVal);
          }
        }
      }

      approachingAlerts = computeApproachingAlerts(
        activeAlerts,
        livePriceMap,
        emaValuesByAlertId,
        settings.approachingThresholdPct
      );
    }

    const briefTimeZone = resolveMarketBriefTimeZone(settings.timezone);
    const briefPayload: MarketBriefPayload = {
      cadence: effectiveCadence,
      depth,
      dateLabel: formatMarketBriefDateLabel(nowDate, briefTimeZone),
      timezone: briefTimeZone,
      periodLabel,
      portfolio: portfolioSummary,
      watchlistMovers,
      watchlistQuotesSnapshot,
      approachingAlerts,
      approachingThresholdPct: settings.approachingThresholdPct,
      aiRecapBullets: null,
      aiModelUsed: null,
    };

    // 7. Optional AI Market Recap via Gemini REST API (graceful fallback, never blocks Telegram)
    let aiModel: string | null = null;
    let aiError: string | undefined;
    if (settings.includeAiRecap) {
      const geminiApiKey =
        process.env.VINNIEVIEW_GEMINI_API_KEY?.trim() ||
        process.env.GEMINI_API_KEY?.trim() ||
        '';
      if (geminiApiKey) {
        const recapRes = await generateGeminiMarketRecap(briefPayload, {
          apiKey: geminiApiKey,
        });
        if (recapRes.bullets && recapRes.bullets.length > 0) {
          briefPayload.aiRecapBullets = recapRes.bullets;
          briefPayload.aiModelUsed = recapRes.model;
          aiModel = recapRes.model;
        } else if (recapRes.error) {
          aiError = recapRes.error;
          console.warn('[brief] AI recap skipped after error:', recapRes.error);
        }
      } else {
        aiError = 'missing-gemini-api-key';
      }
    }

    // 8. Format and send sequentially via Telegram (auto-splitting cleanly at 3,800 chars)
    const telegramMessages = formatTelegramMarketBriefMessages(briefPayload, 3800);
    let telegramResult: { ok: boolean; configured: boolean; error?: string } = {
      ok: true,
      configured: true,
    };

    for (let idx = 0; idx < telegramMessages.length; idx++) {
      if (idx > 0) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const resMsg = await sendTelegramMessage(telegramMessages[idx]);
      telegramResult = resMsg;
      if (!resMsg.ok) {
        break;
      }
    }

    res.status(telegramResult.ok ? 200 : telegramResult.configured ? 502 : 400).json({
      ok: telegramResult.ok,
      skipped: false,
      delivered: telegramResult.ok,
      configured: telegramResult.configured,
      ...(telegramResult.error ? { error: telegramResult.error } : {}),
      cadence: effectiveCadence,
      depth,
      period: periodLabel,
      messageCount: telegramMessages.length,
      brusselsDay: schedule.brusselsDay,
      sections: {
        portfolioPnl: Boolean(portfolioSummary),
        watchlistMovers: Boolean(watchlistMovers),
        approachingAlerts: approachingAlerts !== null ? approachingAlerts.length : null,
        aiRecap: Boolean(briefPayload.aiRecapBullets && briefPayload.aiRecapBullets.length > 0),
      },
      ...(aiModel ? { aiModel } : {}),
      ...(aiError ? { aiError } : {}),
      timestamp,
    });
  };

  app.get('/api/cron/market-brief', handleCronMarketBrief);
  app.post('/api/cron/market-brief', handleCronMarketBrief);

  // =========================================================================
  // TICKER DETAILS DRAWER ENDPOINTS (Daily History, Key Stats, Opt-In AI Brief)
  // =========================================================================

  const TICKER_DETAILS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
  const tickerDailyHistoryCache = new Map<
    string,
    { bars: OhlcBarRecord[]; cachedAt: number }
  >();

  interface TickerKeyStatsPayload {
    symbol: string;
    name?: string;
    exchange?: string;
    currency: string;
    volume24h: number | null;
    dollarVolume24h: number | null;
    volumeIsShares: boolean;
    marketCap: number | null;
    fdv: number | null;
    volumeToMarketCap: number | null;
    updatedAt: number;
  }

  const tickerStatsCache = new Map<
    string,
    { stats: TickerKeyStatsPayload; cachedAt: number }
  >();

  const COINGECKO_KNOWN_IDS: Record<string, string> = {
    BTC: 'bitcoin',
    ETH: 'ethereum',
    SOL: 'solana',
    BNB: 'binancecoin',
    XRP: 'ripple',
    ADA: 'cardano',
    DOGE: 'dogecoin',
    AVAX: 'avalanche-2',
    LINK: 'chainlink',
    DOT: 'polkadot',
    SUI: 'sui',
    TAO: 'bittensor',
    NEAR: 'near',
    RENDER: 'render-token',
    FET: 'fetch-ai',
    ARB: 'arbitrum',
    OP: 'optimism',
    INJ: 'injective-protocol',
    APT: 'aptos',
    HYPE: 'hyperliquid',
    PEPE: 'pepe',
    UNI: 'uniswap',
    AAVE: 'aave',
    LTC: 'litecoin',
    BCH: 'bitcoin-cash',
    TRX: 'tron',
    TON: 'the-open-network',
    SHIB: 'shiba-inu',
    XLM: 'stellar',
    ICP: 'internet-computer',
    ONDO: 'ondo-finance',
    KAS: 'kaspa',
    SEI: 'sei-network',
    TIA: 'celestia',
    WIF: 'dogwifcoin',
    BONK: 'bonk',
    JUP: 'jupiter-exchange-solana',
    ATOM: 'cosmos',
    ALGO: 'algorand',
    VET: 'vechain',
    FIL: 'filecoin',
    HBAR: 'hedera-hashgraph',
    MKR: 'maker',
    STX: 'blockstack',
    IMX: 'immutable-x',
    GRT: 'the-graph',
    RUNE: 'thorchain',
    ENA: 'ethena',
    PENGU: 'pudgy-penguins',
    VIRTUAL: 'virtual-protocol',
    WLFI: 'world-liberty-financial',
    POL: 'polygon-ecosystem-token',
    MATIC: 'polygon-ecosystem-token',
    CRO: 'crypto-com-chain',
    XMR: 'monero',
    ZEC: 'zcash',
    ETC: 'ethereum-classic',
    PENDLE: 'pendle',
    WLD: 'worldcoin-wld',
    LDO: 'lido-dao',
    CRV: 'curve-dao-token',
    PYTH: 'pyth-network',
  };

  const DEX_TO_DEXSCREENER_CHAIN: Record<string, string> = {
    solana: 'solana',
    eth: 'ethereum',
    base: 'base',
    bsc: 'bsc',
    arbitrum: 'arbitrum',
    polygon_pos: 'polygon',
    avax: 'avalanche',
    optimism: 'optimism',
    'sui-network': 'sui',
    ton: 'ton',
  };

  function extractCryptoBaseTicker(symbol: string): string | null {
    const trimmed = symbol.trim().toUpperCase();
    const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(trimmed);
    if (krakenMatch) {
      const base = krakenMatch[1].split('-')[0];
      return base || null;
    }
    const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(trimmed);
    if (kucoinMatch) {
      const base = kucoinMatch[1].split('-')[0];
      return base || null;
    }
    const okxMatch = OKX_SYMBOL_REGEX.exec(trimmed);
    if (okxMatch) {
      const base = okxMatch[1].split('-')[0];
      return base || null;
    }
    const normalized = normalizeBinanceSymbolServer(trimmed);
    if (!normalized) return null;
    for (const quote of ['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'EUR', 'USD', 'BTC', 'ETH', 'BNB']) {
      if (normalized.endsWith(quote) && normalized.length > quote.length) {
        return normalized.slice(0, -quote.length);
      }
    }
    return null;
  }

  async function fetchTickerDailyHistoryBars(symbol: string): Promise<OhlcBarRecord[]> {
    const cacheKey = symbol.trim().toUpperCase();
    const now = Date.now();
    const cached = tickerDailyHistoryCache.get(cacheKey);
    if (cached && now - cached.cachedAt < TICKER_DETAILS_CACHE_TTL_MS) {
      return cached.bars;
    }

    const source = resolveServerAlertSource(symbol);
    let bars: OhlcBarRecord[] = [];

    if (source === 'dex') {
      const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
      if (dexMatch) {
        const network = dexMatch[1] as DexNetwork;
        const poolAddress = dexMatch[3];
        const res = await enqueueDexAnalyticsFetch(() =>
          fetchDexKlines(network, poolAddress, '1d')
        );
        bars = res.bars;
      }
    } else if (source === 'kraken') {
      const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (krakenMatch) {
        try {
          const res = await fetchKrakenKlinesServer(krakenMatch[1], '1d');
          bars = res.bars;
        } catch {
          bars = [];
        }
      }
    } else if (source === 'kucoin') {
      const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (kucoinMatch) {
        try {
          const res = await fetchKucoinKlinesServer(kucoinMatch[1], '1d');
          bars = res.bars;
        } catch {
          bars = [];
        }
      }
    } else if (source === 'okx') {
      const okxMatch = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (okxMatch) {
        const instId = okxMatch[1];
        const collected: OhlcBarRecord[] = [];
        let afterParam: string | undefined;
        // Fetch up to 3 pages of 300 daily candles (~900 days / ~2.5-3 calendar years)
        for (let page = 0; page < 3; page++) {
          const endpoint = page === 0 ? '/market/candles' : '/market/history-candles';
          const url = new URL(`${OKX_BASE_URL}${endpoint}`);
          url.searchParams.set('instId', instId);
          url.searchParams.set('bar', '1D');
          url.searchParams.set('limit', '300');
          if (afterParam) url.searchParams.set('after', afterParam);
          const { status, data } = await fetchJsonWithTimeout(url.toString(), 9000);
          if (status !== 200 || !data || typeof data !== 'object') break;
          const payload = data as { code?: string; data?: unknown[] };
          if (payload.code !== '0' || !Array.isArray(payload.data) || payload.data.length === 0) {
            break;
          }
          const pageBars = normalizeBinanceKlineRows(payload.data);
          if (pageBars.length === 0) break;
          collected.push(...pageBars);
          const oldestTs = pageBars[0].timestamp;
          if (afterParam && String(oldestTs) === afterParam) break;
          afterParam = String(oldestTs);
          if (pageBars.length < 250) break;
        }
        // Deduplicate & sort ascending
        const byTs = new Map<number, OhlcBarRecord>();
        for (const b of collected) byTs.set(b.timestamp, b);
        bars = Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
      }
    } else if (source === 'binance') {
      const normalized = normalizeBinanceSymbolServer(symbol);
      if (normalized) {
        const url = new URL(`${BINANCE_BASE_URL}/klines`);
        url.searchParams.set('symbol', normalized);
        url.searchParams.set('interval', '1d');
        url.searchParams.set('limit', '1000');
        const { status, data } = await fetchJsonWithTimeout(url.toString(), 10000);
        if (status === 200 && Array.isArray(data)) {
          bars = normalizeBinanceKlineRows(data);
        }
      }
    } else {
      // Yahoo Finance (stocks, ETFs, continuous futures 1! -> =F) — fetch 5y daily for 3+ calendar years
      const yahooSymbol = toYahooFinanceSymbol(symbol);
      const url = new URL(`${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSymbol)}`);
      url.searchParams.set('interval', '1d');
      url.searchParams.set('range', '5y');
      url.searchParams.set('includePrePost', 'false');
      const { status, data } = await fetchYahooJson(url.toString(), 12000);
      if (status === 200 && data && typeof data === 'object') {
        const payload = data as YahooChartResponseRaw;
        const result = payload.chart?.result?.[0];
        if (result) {
          bars = normalizeYahooChartBars(result.timestamp, result.indicators?.quote?.[0]);
        }
      }
    }

    if (bars.length > 0) {
      if (tickerDailyHistoryCache.size > 160) {
        const oldest = tickerDailyHistoryCache.keys().next().value;
        if (oldest) tickerDailyHistoryCache.delete(oldest);
      }
      tickerDailyHistoryCache.set(cacheKey, { bars, cachedAt: now });
    }
    return bars;
  }

  app.get('/api/ticker/daily-history', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    if (!rawSymbol || !isValidServerAlertSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Invalid or missing symbol parameter' });
      return;
    }

    try {
      const bars = await fetchTickerDailyHistoryBars(rawSymbol);
      res.json({
        symbol: rawSymbol,
        bars,
        count: bars.length,
        fetchedAt: Date.now(),
      });
    } catch (err) {
      console.warn(
        '[ticker/daily-history] Failed:',
        rawSymbol,
        err instanceof Error ? err.message : err
      );
      res.status(502).json({ error: 'Unable to load daily history' });
    }
  });

  async function fetchTickerKeyStats(symbol: string): Promise<TickerKeyStatsPayload> {
    const cacheKey = symbol.trim().toUpperCase();
    const now = Date.now();
    const cached = tickerStatsCache.get(cacheKey);
    if (cached && now - cached.cachedAt < TICKER_DETAILS_CACHE_TTL_MS) {
      return cached.stats;
    }

    const source = resolveServerAlertSource(symbol);
    let stats: TickerKeyStatsPayload = {
      symbol,
      currency: 'USD',
      volume24h: null,
      dollarVolume24h: null,
      volumeIsShares: false,
      marketCap: null,
      fdv: null,
      volumeToMarketCap: null,
      updatedAt: now,
    };

    if (
      source === 'binance' ||
      source === 'kraken' ||
      source === 'kucoin' ||
      source === 'okx'
    ) {
      const baseTicker = extractCryptoBaseTicker(symbol);
      let marketCap: number | null = null;
      let fdv: number | null = null;
      let cgVolume: number | null = null;
      let name: string | undefined;

      if (baseTicker) {
        try {
          const knownId = COINGECKO_KNOWN_IDS[baseTicker];
          const cgUrl = new URL('https://api.coingecko.com/api/v3/coins/markets');
          cgUrl.searchParams.set('vs_currency', 'usd');
          if (knownId) {
            cgUrl.searchParams.set('ids', knownId);
          } else {
            cgUrl.searchParams.set('symbols', baseTicker.toLowerCase());
            cgUrl.searchParams.set('order', 'market_cap_desc');
            cgUrl.searchParams.set('per_page', '5');
            cgUrl.searchParams.set('page', '1');
          }
          const { status, data } = await fetchJsonWithTimeout(cgUrl.toString(), 6500);
          if (status === 200 && Array.isArray(data) && data.length > 0) {
            const rows = data as Array<{
              symbol?: string;
              name?: string;
              market_cap?: number | null;
              fully_diluted_valuation?: number | null;
              total_volume?: number | null;
            }>;
            const exact = rows
              .filter(
                (r) =>
                  typeof r.symbol === 'string' &&
                  r.symbol.toUpperCase() === baseTicker
              )
              .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
            const chosen = exact[0] ?? rows[0];
            if (chosen) {
              if (typeof chosen.name === 'string' && chosen.name.trim()) {
                name = chosen.name.trim();
              }
              if (typeof chosen.market_cap === 'number' && Number.isFinite(chosen.market_cap) && chosen.market_cap > 0) {
                marketCap = chosen.market_cap;
              }
              if (
                typeof chosen.fully_diluted_valuation === 'number' &&
                Number.isFinite(chosen.fully_diluted_valuation) &&
                chosen.fully_diluted_valuation > 0
              ) {
                fdv = chosen.fully_diluted_valuation;
              }
              if (
                typeof chosen.total_volume === 'number' &&
                Number.isFinite(chosen.total_volume) &&
                chosen.total_volume > 0
              ) {
                cgVolume = chosen.total_volume;
              }
            }
          }
        } catch {
          // CoinGecko free API rate-limit or timeout — fall back to exchange volume gracefully
        }
      }

      // Exchange 24h quote volume fallback if CoinGecko lacked volume
      let exchangeVol: number | null = null;
      if (source === 'binance') {
        const normalized = normalizeBinanceSymbolServer(symbol);
        if (normalized) {
          try {
            const { status, data } = await fetchJsonWithTimeout(
              `${BINANCE_BASE_URL}/ticker/24hr?symbol=${encodeURIComponent(normalized)}`,
              6000
            );
            if (status === 200 && data && typeof data === 'object') {
              const qv = Number((data as { quoteVolume?: string }).quoteVolume);
              if (Number.isFinite(qv) && qv > 0) exchangeVol = qv;
            }
          } catch {
            // ignore
          }
        }
      } else if (source === 'kraken') {
        const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        if (krakenMatch) {
          try {
            const snapshots = await getKrakenTickerSnapshots();
            const snap = snapshots.get(krakenMatch[1]);
            const qv = snap?.quoteVolume24h ?? null;
            if (qv !== null && Number.isFinite(qv) && qv > 0) exchangeVol = qv;
          } catch {
            // ignore
          }
        }
      } else if (source === 'kucoin') {
        const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        if (kucoinMatch) {
          try {
            const snapshots = await getKucoinTickerSnapshots();
            const snap = snapshots.get(kucoinMatch[1]);
            const qv = snap?.quoteVolume24h ?? null;
            if (qv !== null && Number.isFinite(qv) && qv > 0) exchangeVol = qv;
          } catch {
            // ignore
          }
        }
      } else if (source === 'okx') {
        const okxMatch = OKX_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
        if (okxMatch) {
          try {
            const { status, data } = await fetchJsonWithTimeout(
              `${OKX_BASE_URL}/market/ticker?instId=${encodeURIComponent(okxMatch[1])}`,
              6000
            );
            if (status === 200 && data && typeof data === 'object') {
              const row = (data as { data?: Array<{ volCcy24h?: string }> }).data?.[0];
              const qv = Number(row?.volCcy24h);
              if (Number.isFinite(qv) && qv > 0) exchangeVol = qv;
            }
          } catch {
            // ignore
          }
        }
      }

      const volume24h = cgVolume ?? exchangeVol;
      const volumeToMarketCap =
        volume24h !== null && marketCap !== null && marketCap > 0
          ? volume24h / marketCap
          : null;

      const exchangeName =
        source === 'kraken'
          ? 'Kraken Spot'
          : source === 'kucoin'
            ? 'KuCoin Spot'
            : source === 'okx'
              ? 'OKX'
              : 'Binance';

      stats = {
        symbol,
        name,
        exchange: exchangeName,
        currency: 'USD',
        volume24h,
        dollarVolume24h: volume24h,
        volumeIsShares: false,
        marketCap,
        fdv,
        volumeToMarketCap,
        updatedAt: now,
      };
    } else if (source === 'dex') {
      const dexMatch = DEX_SYMBOL_REGEX.exec(symbol);
      if (dexMatch) {
        const network = dexMatch[1];
        const poolAddress = dexMatch[3];
        const dsChain = DEX_TO_DEXSCREENER_CHAIN[network] ?? network;
        let marketCap: number | null = null;
        let fdv: number | null = null;
        let volume24h: number | null = null;
        let name: string | undefined;
        let exchange: string | undefined = `DEX · ${network.toUpperCase()}`;

        try {
          const { status, data } = await fetchJsonWithTimeout(
            `${DEXSCREENER_BASE_URL}/pairs/${encodeURIComponent(dsChain)}/${encodeURIComponent(poolAddress)}`,
            6500
          );
          if (status === 200 && data && typeof data === 'object') {
            const pair =
              (data as { pair?: Record<string, unknown>; pairs?: Array<Record<string, unknown>> })
                .pair ??
              (data as { pairs?: Array<Record<string, unknown>> }).pairs?.[0];
            if (pair) {
              const baseToken = pair.baseToken as { name?: string } | undefined;
              if (typeof baseToken?.name === 'string' && baseToken.name.trim()) {
                name = baseToken.name.trim();
              }
              if (typeof pair.dexId === 'string' && pair.dexId.trim()) {
                exchange = `${pair.dexId.toUpperCase()} · ${network.toUpperCase()}`;
              }
              const mc = Number(pair.marketCap);
              if (Number.isFinite(mc) && mc > 0) marketCap = mc;
              const f = Number(pair.fdv);
              if (Number.isFinite(f) && f > 0) fdv = f;
              const vol = Number((pair.volume as { h24?: number } | undefined)?.h24);
              if (Number.isFinite(vol) && vol > 0) volume24h = vol;
            }
          }
        } catch {
          // fall back to GeckoTerminal
        }

        if (marketCap === null && fdv === null && volume24h === null) {
          try {
            const { status, data } = await fetchJsonWithTimeout(
              `${GECKOTERMINAL_BASE_URL}/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(poolAddress)}`,
              6500
            );
            if (status === 200 && data && typeof data === 'object') {
              const attrs = (data as { data?: { attributes?: Record<string, unknown> } }).data
                ?.attributes;
              if (attrs) {
                const mc = Number(attrs.market_cap_usd);
                if (Number.isFinite(mc) && mc > 0) marketCap = mc;
                const f = Number(attrs.fdv_usd);
                if (Number.isFinite(f) && f > 0) fdv = f;
                const vol = Number((attrs.volume_usd as { h24?: string } | undefined)?.h24);
                if (Number.isFinite(vol) && vol > 0) volume24h = vol;
              }
            }
          } catch {
            // ignore
          }
        }

        const capForRatio = marketCap ?? fdv;
        stats = {
          symbol,
          name,
          exchange,
          currency: 'USD',
          volume24h,
          dollarVolume24h: volume24h,
          volumeIsShares: false,
          marketCap,
          fdv,
          volumeToMarketCap:
            volume24h !== null && capForRatio !== null && capForRatio > 0
              ? volume24h / capForRatio
              : null,
          updatedAt: now,
        };
      }
    } else {
      // Stocks / ETFs / Futures via Yahoo Finance
      const quote = await fetchYahooStockQuote(symbol).catch(() => null);
      const yahooSymbol = toYahooFinanceSymbol(symbol);
      let marketCap: number | null = null;
      let shareVol: number | null =
        quote?.volume24h !== undefined && Number.isFinite(quote.volume24h) && quote.volume24h > 0
          ? quote.volume24h
          : null;

      // Attempt Yahoo v10 quoteSummary / v7 quote for marketCap (gracefully skipped if Yahoo gates it)
      if (getFuturesRootServer(symbol) === null) {
        try {
          const qsUrl = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(yahooSymbol)}?modules=price`;
          const { status, data } = await fetchYahooJson(qsUrl, 4500);
          if (status === 200 && data && typeof data === 'object') {
            const priceMod = (
              data as {
                quoteSummary?: {
                  result?: Array<{
                    price?: {
                      marketCap?: { raw?: number };
                      regularMarketVolume?: { raw?: number };
                    };
                  }>;
                };
              }
            ).quoteSummary?.result?.[0]?.price;
            const mc = priceMod?.marketCap?.raw;
            if (typeof mc === 'number' && Number.isFinite(mc) && mc > 0) {
              marketCap = mc;
            }
            const rv = priceMod?.regularMarketVolume?.raw;
            if (shareVol === null && typeof rv === 'number' && Number.isFinite(rv) && rv > 0) {
              shareVol = rv;
            }
          }
        } catch {
          // ignore
        }

        if (marketCap === null) {
          try {
            const v7Url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(yahooSymbol)}`;
            const { status, data } = await fetchYahooJson(v7Url, 4500);
            if (status === 200 && data && typeof data === 'object') {
              const row = (
                data as {
                  quoteResponse?: {
                    result?: Array<{ marketCap?: number; regularMarketVolume?: number }>;
                  };
                }
              ).quoteResponse?.result?.[0];
              if (
                typeof row?.marketCap === 'number' &&
                Number.isFinite(row.marketCap) &&
                row.marketCap > 0
              ) {
                marketCap = row.marketCap;
              }
              if (
                shareVol === null &&
                typeof row?.regularMarketVolume === 'number' &&
                Number.isFinite(row.regularMarketVolume) &&
                row.regularMarketVolume > 0
              ) {
                shareVol = row.regularMarketVolume;
              }
            }
          } catch {
            // ignore
          }
        }
      }

      const dollarVol =
        shareVol !== null && quote?.price && Number.isFinite(quote.price) && quote.price > 0
          ? shareVol * quote.price
          : null;

      stats = {
        symbol,
        name: quote?.name,
        exchange: quote?.exchange ?? 'Yahoo Finance',
        currency: quote?.currency ?? 'USD',
        volume24h: shareVol,
        dollarVolume24h: dollarVol,
        volumeIsShares: true,
        marketCap,
        fdv: null, // Equities/futures do not have FDV — hidden gracefully in UI
        volumeToMarketCap:
          dollarVol !== null && marketCap !== null && marketCap > 0
            ? dollarVol / marketCap
            : null,
        updatedAt: now,
      };
    }

    if (tickerStatsCache.size > 200) {
      const oldest = tickerStatsCache.keys().next().value;
      if (oldest) tickerStatsCache.delete(oldest);
    }
    tickerStatsCache.set(cacheKey, { stats, cachedAt: now });
    return stats;
  }

  app.get('/api/ticker/stats', async (req, res) => {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    if (!rawSymbol || !isValidServerAlertSymbol(rawSymbol)) {
      res.status(400).json({ error: 'Invalid or missing symbol parameter' });
      return;
    }

    try {
      const stats = await fetchTickerKeyStats(rawSymbol);
      res.json(stats);
    } catch (err) {
      console.warn('[ticker/stats] Failed:', rawSymbol, err instanceof Error ? err.message : err);
      res.status(502).json({ error: 'Unable to load ticker stats' });
    }
  });

  app.post('/api/ticker/key-facts', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: false,
      limiter: aiTelegramRateLimiter,
      authErrorMessage: 'Sign in required to generate Key Facts.',
    });
    if (!authUser) return;

    const body = req.body as Record<string, unknown> | undefined;
    const rawSymbol = typeof body?.symbol === 'string' ? body.symbol.trim() : '';
    if (!rawSymbol || !isValidServerAlertSymbol(rawSymbol)) {
      res.status(400).json({ ok: false, error: 'Invalid or missing symbol' });
      return;
    }

    const price = Number(body?.price);
    const changePct = Number(body?.changePct);
    if (!Number.isFinite(price) || price <= 0) {
      res.status(400).json({ ok: false, error: 'Valid current price is required' });
      return;
    }

    const geminiApiKey =
      process.env.VINNIEVIEW_GEMINI_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      '';
    if (!geminiApiKey) {
      res.status(503).json({
        ok: false,
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const sanitizeNums = (input: unknown): number[] =>
      Array.isArray(input)
        ? input
            .map((n) => Number(n))
            .filter((n) => Number.isFinite(n) && n > 0)
            .slice(0, 4)
        : [];

    const assetName =
      typeof body?.assetName === 'string' ? body.assetName.trim().slice(0, 80) : rawSymbol;
    const supportLevels = sanitizeNums(body?.supportLevels);
    const resistanceLevels = sanitizeNums(body?.resistanceLevels);
    const high52w = Number.isFinite(Number(body?.high52w)) ? Number(body?.high52w) : null;
    const low52w = Number.isFinite(Number(body?.low52w)) ? Number(body?.low52w) : null;
    const technicalsRating =
      typeof body?.technicalsRating === 'string'
        ? body.technicalsRating.trim().slice(0, 24)
        : null;
    const rsi14 = Number.isFinite(Number(body?.rsi14)) ? Number(body?.rsi14) : null;
    const volumeRatio = Number.isFinite(Number(body?.volumeRatio))
      ? Number(body?.volumeRatio)
      : null;

    const groundedPayload = {
      symbol: rawSymbol,
      name: assetName,
      currentPrice: price,
      change24hPct: Number.isFinite(changePct) ? Number(changePct.toFixed(2)) : null,
      supportLevels,
      resistanceLevels,
      high52w,
      low52w,
      technicalsRating,
      rsi14: rsi14 !== null ? Number(rsi14.toFixed(1)) : null,
      volumeVs30dAvg: volumeRatio !== null ? Number(volumeRatio.toFixed(2)) : null,
    };

    const prompt = [
      'You are an institutional market strategist writing a concise Key Facts card for a single ticker inside a dark trading terminal.',
      'Write strictly 3 crisp, information-dense sentences in a single plain paragraph (no bullet points, no markdown bold/italics, no headings):',
      'Sentence 1: Highlight the key nearby support and resistance zones relative to current price.',
      'Sentence 2: Summarize current momentum, technical trend posture, RSI, or volume context.',
      'Sentence 3: Identify the key near-term technical inflection, breakout catalyst, or downside risk to monitor.',
      'Rules:',
      '- Ground every number strictly in TICKER_JSON below; never fabricate news, earnings dates, or external headlines.',
      '- Use standard "$" and "%" symbols for prices and percentages (no LaTeX).',
      '- Keep the entire 3-sentence brief under 70 words.',
      '',
      'TICKER_JSON:',
      JSON.stringify(groundedPayload),
    ].join('\n');

    const attempts: Array<{ model: string; generationConfig: Record<string, unknown> }> = [
      {
        model: PRIMARY_BRIEF_GEMINI_MODEL,
        generationConfig: {
          thinkingConfig: { thinkingLevel: 'HIGH' },
          maxOutputTokens: 1024,
        },
      },
      {
        model: FALLBACK_BRIEF_GEMINI_MODEL,
        generationConfig: {
          maxOutputTokens: 512,
        },
      },
    ];

    let lastErr = 'Unable to generate Key Facts right now.';
    for (const attempt of attempts) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 22_000);
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(attempt.model)}:generateContent`;
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey,
            'User-Agent': 'aistudio-build',
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: attempt.generationConfig,
          }),
          signal: controller.signal,
        });
        const json = (await response.json().catch(() => null)) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
          error?: { message?: string };
        } | null;

        if (!response.ok) {
          lastErr = json?.error?.message ?? `Gemini HTTP ${response.status}`;
          continue;
        }
        const parts = json?.candidates?.[0]?.content?.parts;
        const text = Array.isArray(parts)
          ? parts
              .filter((p) => p && p.thought !== true && typeof p.text === 'string')
              .map((p) => p.text as string)
              .join(' ')
              .replace(/\*\*(.*?)\*\*/g, '$1')
              .replace(/\s+/g, ' ')
              .trim()
          : '';
        if (text.length >= 20) {
          res.json({
            ok: true,
            symbol: rawSymbol,
            summary: text,
            generatedAt: Date.now(),
            model: attempt.model,
          });
          return;
        }
        lastErr = 'Empty response from Gemini';
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Gemini request failed';
      } finally {
        clearTimeout(timer);
      }
    }

    res.status(502).json({ ok: false, error: lastErr });
  });

  // ── GIPHY Stickers & GIFs Proxy (VINNIEVIEW_GIPHY_API_KEY stays strictly server-side) ──
  interface GiphyNormalizedItem {
    id: string;
    title: string;
    url: string;
    previewUrl: string;
    width: number;
    height: number;
    aspectRatio: number;
    mediaType: 'sticker' | 'gif';
  }

  interface GiphyCacheEntry {
    expiresAt: number;
    payload: {
      configured: true;
      items: GiphyNormalizedItem[];
      total: number;
      offset: number;
      hasMore: boolean;
    };
  }

  const giphySearchCache = new Map<string, GiphyCacheEntry>();
  const GIPHY_CACHE_TTL_MS = 5 * 60_000;
  const GIPHY_CACHE_MAX_ENTRIES = 120;

  function isSafeGiphyCdnUrl(raw: unknown): raw is string {
    if (typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 512) return false;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return host === 'giphy.com' || host.endsWith('.giphy.com');
    } catch {
      return false;
    }
  }

  app.get('/api/giphy/search', async (req, res) => {
    const authUser = await requireAuthorizedUser(req, res, {
      requireOwnerConfigured: false,
      limiter: paidFanoutRateLimiter,
      authErrorMessage: 'Sign in required to search GIPHY stickers and GIFs.',
    });
    if (!authUser) return;

    const apiKey = (process.env.VINNIEVIEW_GIPHY_API_KEY || '').trim();
    const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const endpointType: 'stickers' | 'gifs' = rawType === 'gifs' || rawType === 'gif' ? 'gifs' : 'stickers';
    const mediaType: 'sticker' | 'gif' = endpointType === 'gifs' ? 'gif' : 'sticker';

    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const parsedLimit = Number(req.query.limit);
    const limit = Number.isFinite(parsedLimit)
      ? Math.max(1, Math.min(30, Math.round(parsedLimit)))
      : 24;
    const parsedOffset = Number(req.query.offset);
    const offset = Number.isFinite(parsedOffset)
      ? Math.max(0, Math.min(200, Math.round(parsedOffset)))
      : 0;

    if (!apiKey) {
      res.json({
        configured: false,
        items: [],
        total: 0,
        offset,
        hasMore: false,
        message: 'Set VINNIEVIEW_GIPHY_API_KEY in Settings -> Secrets to enable GIPHY search.',
      });
      return;
    }

    const cacheKey = `${endpointType}:${rawQuery.toLowerCase()}:${limit}:${offset}`;
    const now = Date.now();
    const cached = giphySearchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.json(cached.payload);
      return;
    }

    const endpointPath = rawQuery.length > 0 ? 'search' : 'trending';
    const upstreamUrl = new URL(`https://api.giphy.com/v1/${endpointType}/${endpointPath}`);
    upstreamUrl.searchParams.set('api_key', apiKey);
    upstreamUrl.searchParams.set('limit', String(limit));
    upstreamUrl.searchParams.set('offset', String(offset));
    upstreamUrl.searchParams.set('rating', 'pg-13');
    if (rawQuery.length > 0) {
      upstreamUrl.searchParams.set('q', rawQuery);
      upstreamUrl.searchParams.set('lang', 'en');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const upstream = await fetch(upstreamUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      const json = (await upstream.json().catch(() => null)) as {
        data?: Array<{
          id?: string;
          title?: string;
          images?: Record<
            string,
            { url?: string; width?: string; height?: string; webp?: string } | undefined
          >;
        }>;
        pagination?: { total_count?: number; count?: number; offset?: number };
        meta?: { status?: number; msg?: string };
      } | null;

      if (!upstream.ok) {
        const msg = json?.meta?.msg || `GIPHY HTTP ${upstream.status}`;
        res.status(upstream.status === 401 || upstream.status === 403 ? 401 : 502).json({
          configured: true,
          error:
            upstream.status === 401 || upstream.status === 403
              ? 'GIPHY rejected VINNIEVIEW_GIPHY_API_KEY. Verify your API key in Settings -> Secrets.'
              : `GIPHY search failed (${msg}).`,
          items: [],
          total: 0,
          offset,
          hasMore: false,
        });
        return;
      }

      const rawList = Array.isArray(json?.data) ? json.data : [];
      const items: GiphyNormalizedItem[] = [];

      for (const entry of rawList) {
        const id = typeof entry?.id === 'string' ? entry.id.trim().slice(0, 64) : '';
        if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) continue;
        const images = entry?.images ?? {};
        const primary =
          images.fixed_height ??
          images.downsized ??
          images.downsized_medium ??
          images.fixed_width ??
          images.original;
        const preview =
          images.fixed_height_small ??
          images.fixed_width_small ??
          images.fixed_height ??
          primary;

        const primaryUrl = primary?.url ?? primary?.webp;
        if (!isSafeGiphyCdnUrl(primaryUrl)) continue;
        const previewCandidate = preview?.url ?? preview?.webp;
        const previewUrl = isSafeGiphyCdnUrl(previewCandidate) ? previewCandidate : primaryUrl;

        const rawW = Number(primary?.width);
        const rawH = Number(primary?.height);
        const width = Number.isFinite(rawW) && rawW > 0 ? Math.round(rawW) : 200;
        const height = Number.isFinite(rawH) && rawH > 0 ? Math.round(rawH) : 200;
        const aspectRatio = Number(Math.max(0.2, Math.min(5, width / height)).toFixed(4));
        const title =
          typeof entry?.title === 'string' && entry.title.trim().length > 0
            ? entry.title.trim().slice(0, 120)
            : 'GIPHY Marker';

        items.push({
          id,
          title,
          url: primaryUrl,
          previewUrl,
          width,
          height,
          aspectRatio,
          mediaType,
        });
      }

      const totalCount = Number(json?.pagination?.total_count);
      const total = Number.isFinite(totalCount) ? totalCount : offset + items.length;
      const hasMore = offset + items.length < total && items.length >= limit;

      const payload = {
        configured: true as const,
        items,
        total,
        offset,
        hasMore,
      };

      if (giphySearchCache.size >= GIPHY_CACHE_MAX_ENTRIES) {
        const oldestKey = giphySearchCache.keys().next().value;
        if (oldestKey) giphySearchCache.delete(oldestKey);
      }
      giphySearchCache.set(cacheKey, {
        expiresAt: now + GIPHY_CACHE_TTL_MS,
        payload,
      });

      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GIPHY request failed';
      res.status(502).json({
        configured: true,
        error: msg,
        items: [],
        total: 0,
        offset,
        hasMore: false,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VinnieView server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
