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
  createMarketDataService,
  isValidServerAlertSymbol,
  isYahooInstrumentSymbol,
  normalizeBinanceKlineRows,
  sanitizeBriefPortfolioServer,
  sanitizeBriefWatchlistServer,
  type DexNetwork,
  type DexQuoteRecord,
  type DexScreenerPairRaw,
  type GeckoPoolItemRaw,
  type OhlcBarRecord,
  type StockQuoteRecord,
  type TickerSnapshot,
} from './server/marketData.ts';
import {
  ALLOWED_ANALYTICS_RANGES,
  createPortfolioAnalyticsService,
  sanitizeAnalyticsHoldingsBody,
  type PortfolioAnalyticsRange,
} from './server/portfolioAnalytics.ts';
import { createRatioService } from './server/ratio.ts';
import {
  createMarketBriefService,
  sanitizeBriefActiveAlerts,
} from './server/marketBrief.ts';
import { createTickerStatsService } from './server/tickerStats.ts';
import { createMacroStripService } from './server/macroStrip.ts';
import {
  evaluateEmaAlertOnBars,
  formatTelegramAlertMessage,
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
import { computeUtcDailyChange, getUtcDayKey } from './src/utils/market.ts';
import {
  alignAndBuildRatioBars,
  inferRatioPrecisionFromBars,
  parseRatioSymbol,
} from './src/utils/ratio.ts';
import {
  DEFAULT_MARKET_BRIEF_SETTINGS,
  sanitizeMarketBriefSettings,
  shouldRunMarketBrief,
  type BriefAlertInput,
  type BriefPortfolioHoldingInput,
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
  searchYahooStocks,
  fetchYahooStockKlines,
  fetchYahooStockQuote,
} = marketData;

const portfolioAnalyticsService = createPortfolioAnalyticsService({
  marketData,
});
const {
  enqueueDexAnalyticsFetch,
  getLiveFxRateToUsd,
  computePortfolioAnalytics,
} = portfolioAnalyticsService;

const ratioService = createRatioService({
  marketData,
});
const { fetchCachedLegBars, fetchRatioQuotesServer } = ratioService;

const tickerStatsService = createTickerStatsService({
  marketData,
  enqueueDexFetch: enqueueDexAnalyticsFetch,
});
const {
  fetchTickerDailyHistoryBars,
  fetchTickerKeyStats,
  generateTickerKeyFacts,
} = tickerStatsService;

const macroStripService = createMacroStripService({
  marketData,
});
const { getMacroStrip } = macroStripService;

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

const marketBriefService = createMarketBriefService({
  marketData,
  fetchRatioQuotes: fetchRatioQuotesServer,
  getLiveFxRateToUsd,
  fetchAlertTimeframeBars,
  sendTelegramMessage,
});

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

    try {
      const analytics = await computePortfolioAnalytics({ range, holdings });
      res.json(analytics);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Portfolio analytics failed';
      console.error('[POST /api/portfolio/analytics]', message);
      res.status(502).json({ error: 'Unable to compute portfolio analytics right now.' });
    }
  });

  app.get('/api/macro/strip', async (_req, res) => {
    try {
      const strip = await getMacroStrip();
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json(strip);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch macro strip';
      console.error('[GET /api/macro/strip]', message);
      res.status(502).json({ error: 'Unable to load macro market context right now.' });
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

    const watchlist = snapshot?.watchlist ?? [];
    const portfolio = snapshot?.portfolio ?? [];

    // 2. Collect active alerts if Approaching Alerts section is enabled
    let activeAlerts: BriefAlertInput[] = [];
    if (settings.includeApproachingAlerts) {
      if (!cronAuthorized && firebaseUser && Array.isArray(body.alerts)) {
        activeAlerts = sanitizeBriefActiveAlerts(body.alerts);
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

    const briefResult = await marketBriefService.runMarketBriefCycle({
      settings,
      watchlist,
      portfolio,
      activeAlerts,
      brusselsDay: schedule.brusselsDay,
      timestamp,
    });

    res.status(briefResult.status).json(briefResult.body);
  };

  app.get('/api/cron/market-brief', handleCronMarketBrief);
  app.post('/api/cron/market-brief', handleCronMarketBrief);

  // =========================================================================
  // TICKER DETAILS DRAWER ENDPOINTS (Daily History, Key Stats, Opt-In AI Brief)
  // =========================================================================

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
    const result = await generateTickerKeyFacts(body);
    res.status(result.status).json(result.body);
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
