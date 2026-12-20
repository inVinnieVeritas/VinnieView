import {
  DEX_SYMBOL_REGEX,
  KRAKEN_SYMBOL_REGEX,
  KUCOIN_SYMBOL_REGEX,
  OKX_SYMBOL_REGEX,
  fetchJsonWithTimeout,
  normalizeBinanceSymbolServer,
  toYahooFinanceSymbol,
} from './spotChecks.ts';
import {
  BINANCE_BASE_URL,
  CURRENCY_CODE_REGEX,
  OKX_BASE_URL,
  YAHOO_CHART_BASE_URL,
  isYahooInstrumentSymbol,
  normalizeBinanceKlineRows,
  normalizeYahooChartBars,
  type DexNetwork,
  type MarketDataService,
  type OhlcBarRecord,
  type YahooChartResponseRaw,
} from './marketData.ts';
import { resolveServerAlertSource } from '../src/utils/cronAlerts.ts';
import { computeUtcDailyChange, extractTodayUtcDayOpen } from '../src/utils/market.ts';
import {
  DEFAULT_RISK_FREE_RATE_PCT,
  PORTFOLIO_BENCHMARK_KEYS,
  computePortfolioRiskMetrics,
} from '../src/utils/portfolioRiskMetrics.ts';
import type {
  PortfolioBenchmarkKey,
  PortfolioRiskMetrics,
} from '../src/types/trading.ts';

export const PORTFOLIO_BENCHMARK_SPECS: ReadonlyArray<{
  key: PortfolioBenchmarkKey;
  symbol: string;
  assetType: 'crypto' | 'stock';
}> = [
  { key: 'BTC', symbol: 'BTCUSDT', assetType: 'crypto' },
  { key: 'SPY', symbol: 'SPY', assetType: 'stock' },
  { key: 'QQQ', symbol: 'QQQ', assetType: 'stock' },
  { key: 'GLD', symbol: 'GLD', assetType: 'stock' },
];

export type PortfolioAnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'all';

export const ALLOWED_ANALYTICS_RANGES = new Set<PortfolioAnalyticsRange>([
  '24h',
  '7d',
  '30d',
  '90d',
  'all',
]);
export const PORTFOLIO_24H_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes
export const PORTFOLIO_LONG_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const FX_RATE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEX_ANALYTICS_MIN_INTERVAL_MS = 360;

export const FALLBACK_FX_RATES_TO_USD: Record<string, number> = {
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

export interface PortfolioAnalyticsTransactionInput {
  type: 'buy' | 'sell';
  quantity: number;
  price: number;
  fee: number;
  date: number;
}

export interface PortfolioAnalyticsHoldingInput {
  symbol: string;
  assetType: 'crypto' | 'stock';
  quantity: number;
  avgBuyPrice: number;
  currency: string;
  transactions?: PortfolioAnalyticsTransactionInput[];
}

export interface PortfolioAnalyticsPoint {
  timestamp: number;
  portfolioValueUsd: number;
  portfolioReturnPct: number;
  btcReturnPct: number;
  benchmarkReturns?: Partial<Record<PortfolioBenchmarkKey, number>>;
}

export interface PortfolioAnalyticsAssetMetrics {
  symbol: string;
  latestPrice: number | null;
  latestPriceUsd: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
}

export interface PortfolioAnalyticsResponse {
  range: PortfolioAnalyticsRange;
  valuationMode: 'dated' | 'backtest';
  points: PortfolioAnalyticsPoint[];
  assetMetrics: Record<string, PortfolioAnalyticsAssetMetrics>;
  fxRatesToUsd: Record<string, number>;
  portfolioChange24hUsd: number;
  portfolioChange24hPct: number;
  riskMetrics?: PortfolioRiskMetrics;
  warnings: string[];
  generatedAt: number;
}

export type PortfolioAnalyticsMarketDataDeps = Pick<
  MarketDataService,
  'fetchDexKlines' | 'fetchKrakenKlinesServer' | 'fetchKucoinKlinesServer' | 'fetchYahooJson'
>;

export interface PortfolioAnalyticsServiceOptions {
  marketData: PortfolioAnalyticsMarketDataDeps;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  sleepMs?: (ms: number) => Promise<void>;
}

const defaultSleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export function isValidAnalyticsSymbol(symbol: string): boolean {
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

/**
 * Binary-search lookup returning the close price of the most recent bar at or
 * before `targetTs`. Naturally forward-fills stock/ETF prices across weekends
 * and after-hours timestamps so mixed crypto + equity portfolios never dip
 * artificially when stock markets are closed.
 */
export function lookupPriceAtOrBefore(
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

export function computeHorizonChangePct(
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

export function computeHoldingQuantityAtTimestamp(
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

export function sanitizeAnalyticsHoldingsBody(raw: unknown): PortfolioAnalyticsHoldingInput[] | null {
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

export function createPortfolioAnalyticsService(options: PortfolioAnalyticsServiceOptions) {
  const { marketData } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? (() => Date.now());
  const sleepMs = options.sleepMs ?? defaultSleepMs;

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
      const waitMs = Math.max(0, DEX_ANALYTICS_MIN_INTERVAL_MS - (nowMs() - lastDexAnalyticsFetchAt));
      if (waitMs > 0) {
        await sleepMs(waitMs);
      }
      lastDexAnalyticsFetchAt = nowMs();
      return task();
    };
    const next = dexAnalyticsQueueTail.then(run, run);
    dexAnalyticsQueueTail = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async function getLiveFxRateToUsd(currencyRaw: string): Promise<{ rate: number; live: boolean }> {
    const cur = currencyRaw.trim().toUpperCase();
    if (!cur || cur === 'USD' || cur === 'USDT' || cur === 'USDC') {
      return { rate: 1, live: true };
    }
    if (!CURRENCY_CODE_REGEX.test(cur)) {
      return { rate: 1, live: false };
    }

    const now = nowMs();
    const cached = fxRateCache.get(cur);
    if (cached && now - cached.cachedAt < FX_RATE_CACHE_TTL_MS) {
      return { rate: cached.rate, live: true };
    }

    try {
      const pair = `${cur}USD=X`;
      const url = `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(pair)}?interval=1d&range=5d`;
      const { status, data } = await marketData.fetchYahooJson(url, 7000);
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
    portfolioCandleCache.set(key, { bars, cachedAt: nowMs(), ttl });
  }

  async function fetchPortfolioSymbolBars(
    symbol: string,
    assetType: 'crypto' | 'stock',
    granularity: 'hourly' | 'daily',
    ttlMs: number
  ): Promise<OhlcBarRecord[]> {
    const cacheKey = `${symbol}:${granularity}`;
    const now = nowMs();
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
        marketData.fetchDexKlines(network, poolAddress, interval)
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
        const res = await marketData.fetchKrakenKlinesServer(krakenMatch[1], intervalKey);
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
        const res = await marketData.fetchKucoinKlinesServer(kucoinMatch[1], intervalKey);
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
      const { status, data } = await fetchJsonWithTimeout(
        url.toString(),
        10000,
        'application/json',
        fetchImpl
      );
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
      const { status, data } = await fetchJsonWithTimeout(
        url.toString(),
        10000,
        'application/json',
        fetchImpl
      );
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
      const { status, data } = await marketData.fetchYahooJson(url.toString(), 10000);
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

  async function computePortfolioAnalytics(params: {
    range: PortfolioAnalyticsRange;
    holdings: PortfolioAnalyticsHoldingInput[];
  }): Promise<PortfolioAnalyticsResponse> {
    const { range, holdings } = params;
    const now = nowMs();

    if (holdings.length === 0) {
      return {
        range,
        valuationMode: 'backtest',
        points: [],
        assetMetrics: {},
        fxRatesToUsd: { USD: 1 },
        portfolioChange24hUsd: 0,
        portfolioChange24hPct: 0,
        warnings: [],
        generatedAt: now,
      };
    }

    const HOUR_MS = 60 * 60 * 1000;
    const DAY_MS = 24 * HOUR_MS;
    const warnings: string[] = [];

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

    // 2. Collect unique symbols to fetch (+ BTC, SPY, QQQ, GLD benchmarks)
    const symbolAssetTypes = new Map<string, 'crypto' | 'stock'>();
    for (const bench of PORTFOLIO_BENCHMARK_SPECS) {
      symbolAssetTypes.set(bench.symbol, bench.assetType);
    }
    const holdingSymbols = new Set<string>();
    for (const h of holdings) {
      holdingSymbols.add(h.symbol);
      if (!symbolAssetTypes.has(h.symbol)) {
        symbolAssetTypes.set(h.symbol, h.assetType);
      }
    }

    const hourlyBarsBySymbol = new Map<string, OhlcBarRecord[]>();
    const dailyBarsBySymbol = new Map<string, OhlcBarRecord[]>();
    const needDailyForChart = range === '90d' || range === 'all';
    const benchmarkOnlySymbols = new Set<string>(
      PORTFOLIO_BENCHMARK_SPECS.map((b) => b.symbol).filter((sym) => !holdingSymbols.has(sym))
    );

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
            console.warn(
              '[portfolio/analytics] hourly fetch failed:',
              sym,
              err instanceof Error ? err.message : err
            );
            hourlyBarsBySymbol.set(sym, []);
          }

          // Fetch daily bars when chart needs 90d/all, when hourly doesn't span 30d,
          // or for portfolio holdings so YTD return can be evaluated cleanly (cached 15m).
          const hourlyBars = hourlyBarsBySymbol.get(sym) ?? [];
          const hourlySpans30d =
            hourlyBars.length > 0 && hourlyBars[0].timestamp <= now - 28 * DAY_MS;
          const needDailyForYtd = !benchmarkOnlySymbols.has(sym);

          if (needDailyForChart || !hourlySpans30d || needDailyForYtd) {
            try {
              const daily = await fetchPortfolioSymbolBars(
                sym,
                assetType,
                'daily',
                PORTFOLIO_LONG_CACHE_TTL_MS
              );
              dailyBarsBySymbol.set(sym, daily);
            } catch (err) {
              console.warn(
                '[portfolio/analytics] daily fetch failed:',
                sym,
                err instanceof Error ? err.message : err
              );
              dailyBarsBySymbol.set(sym, []);
            }
          }
        })
      );
    }

    // 3. Determine range window & valuation mode (dated vs backtest)
    let rangeStartMs = now - 30 * DAY_MS;
    if (range === '24h') rangeStartMs = now - DAY_MS;
    else if (range === '7d') rangeStartMs = now - 7 * DAY_MS;
    else if (range === '30d') rangeStartMs = now - 30 * DAY_MS;
    else if (range === '90d') rangeStartMs = now - 90 * DAY_MS;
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
      const minAll = now - 730 * DAY_MS;
      rangeStartMs =
        Number.isFinite(earliestTx) && earliestTx < now - 7 * DAY_MS
          ? Math.max(minAll, earliestTx - DAY_MS)
          : now - 365 * DAY_MS;
    }

    const rangeSpanMs = Math.max(HOUR_MS, now - rangeStartMs);
    let hasHistoricalDatedTx = false;
    for (const h of holdings) {
      for (const tx of h.transactions ?? []) {
        if (tx.date > 0 && tx.date <= now - rangeSpanMs * 0.15) {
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

    // 5. Evaluate portfolio USD value & aligned benchmarks (BTC, SPY, QQQ, GLD) at every timestamp
    const benchmarkBarsByKey = new Map<PortfolioBenchmarkKey, { primary: OhlcBarRecord[]; alt: OhlcBarRecord[] }>();
    for (const bench of PORTFOLIO_BENCHMARK_SPECS) {
      const hourly = hourlyBarsBySymbol.get(bench.symbol) ?? [];
      const daily = dailyBarsBySymbol.get(bench.symbol) ?? [];
      const primary = needDailyForChart
        ? (daily.length > 0 ? daily : hourly)
        : (hourly.length > 0 ? hourly : daily);
      const alt = needDailyForChart ? hourly : daily;
      benchmarkBarsByKey.set(bench.key, { primary, alt });
    }

    const rawPoints: Array<{
      timestamp: number;
      portfolioValueUsd: number;
      btcPrice: number | null;
      benchmarkPrices: Record<PortfolioBenchmarkKey, number | null>;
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

      const benchmarkPrices: Record<PortfolioBenchmarkKey, number | null> = {
        BTC: null,
        SPY: null,
        QQQ: null,
        GLD: null,
      };
      for (const key of PORTFOLIO_BENCHMARK_KEYS) {
        const series = benchmarkBarsByKey.get(key);
        if (!series) continue;
        let price = lookupPriceAtOrBefore(series.primary, ts, false);
        if (price === null && series.alt.length > 0) {
          price = lookupPriceAtOrBefore(series.alt, ts, false);
        }
        if (price === null) {
          price =
            lookupPriceAtOrBefore(series.primary, ts, true) ??
            lookupPriceAtOrBefore(series.alt, ts, true);
        }
        benchmarkPrices[key] = price;
      }

      rawPoints.push({
        timestamp: ts,
        portfolioValueUsd: Number.isFinite(totalUsd) ? totalUsd : 0,
        btcPrice: benchmarkPrices.BTC,
        benchmarkPrices,
      });
    }

    const baseIndex = rawPoints.findIndex(
      (p) => p.portfolioValueUsd > 0 && p.btcPrice !== null && p.btcPrice > 0
    );
    const effectiveBaseIndex =
      baseIndex >= 0 ? baseIndex : rawPoints.findIndex((p) => p.portfolioValueUsd > 0);
    const baseVal = effectiveBaseIndex >= 0 ? rawPoints[effectiveBaseIndex].portfolioValueUsd : 0;
    const baseBtc =
      effectiveBaseIndex >= 0 ? (rawPoints[effectiveBaseIndex].btcPrice ?? 0) : 0;

    const baseBenchmarkPrice: Record<PortfolioBenchmarkKey, number | null> = {
      BTC: null,
      SPY: null,
      QQQ: null,
      GLD: null,
    };
    const availableBenchmarks: Partial<Record<PortfolioBenchmarkKey, boolean>> = {};
    for (const key of PORTFOLIO_BENCHMARK_KEYS) {
      let basePrice: number | null = null;
      if (effectiveBaseIndex >= 0) {
        const atBase = rawPoints[effectiveBaseIndex].benchmarkPrices[key];
        if (atBase !== null && atBase > 0) {
          basePrice = atBase;
        }
      }
      baseBenchmarkPrice[key] = basePrice;
      availableBenchmarks[key] = basePrice !== null && basePrice > 0;
    }

    const points: PortfolioAnalyticsPoint[] = rawPoints.map((p, idx) => {
      if (effectiveBaseIndex < 0 || idx < effectiveBaseIndex || baseVal <= 0) {
        const zeroReturns: Partial<Record<PortfolioBenchmarkKey, number>> = {};
        for (const key of PORTFOLIO_BENCHMARK_KEYS) {
          if (availableBenchmarks[key]) {
            zeroReturns[key] = 0;
          }
        }
        return {
          timestamp: p.timestamp,
          portfolioValueUsd: Number(p.portfolioValueUsd.toFixed(2)),
          portfolioReturnPct: 0,
          btcReturnPct: 0,
          ...(Object.keys(zeroReturns).length > 0 ? { benchmarkReturns: zeroReturns } : {}),
        };
      }
      const portfolioReturnPct = ((p.portfolioValueUsd - baseVal) / baseVal) * 100;
      const btcReturnPct =
        baseBtc > 0 && p.btcPrice !== null ? ((p.btcPrice - baseBtc) / baseBtc) * 100 : 0;

      const benchmarkReturns: Partial<Record<PortfolioBenchmarkKey, number>> = {};
      for (const key of PORTFOLIO_BENCHMARK_KEYS) {
        const bBase = baseBenchmarkPrice[key];
        const bCurr = p.benchmarkPrices[key];
        if (bBase !== null && bBase > 0 && bCurr !== null && bCurr > 0) {
          benchmarkReturns[key] = Number((((bCurr - bBase) / bBase) * 100).toFixed(2));
        }
      }

      return {
        timestamp: p.timestamp,
        portfolioValueUsd: Number(p.portfolioValueUsd.toFixed(2)),
        portfolioReturnPct: Number(portfolioReturnPct.toFixed(2)),
        btcReturnPct: Number(btcReturnPct.toFixed(2)),
        ...(Object.keys(benchmarkReturns).length > 0 ? { benchmarkReturns } : {}),
      };
    });

    // 6. Compute per-asset 1h%, 24h%, 7d%, 30d% metrics + aggregate 24h portfolio delta
    const assetMetrics: Record<string, PortfolioAnalyticsAssetMetrics> = {};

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
      const todayUtcOpen = isCryptoHolding ? extractTodayUtcDayOpen(daily, now) : null;
      const utcDaily =
        todayUtcOpen !== null && latestPrice !== null
          ? computeUtcDailyChange(latestPrice, todayUtcOpen)
          : null;
      const change24h =
        utcDaily !== null
          ? utcDaily.changePct
          : (computeHorizonChangePct(latestPrice, hourly, now, DAY_MS, 18 * HOUR_MS) ??
            computeHorizonChangePct(latestPrice, daily, now, DAY_MS, 4 * DAY_MS));

      const change7d =
        computeHorizonChangePct(latestPrice, hourly, now, 7 * DAY_MS, 2 * DAY_MS) ??
        computeHorizonChangePct(latestPrice, daily, now, 7 * DAY_MS, 4 * DAY_MS);

      const change30d =
        computeHorizonChangePct(latestPrice, daily, now, 30 * DAY_MS, 6 * DAY_MS) ??
        computeHorizonChangePct(latestPrice, hourly, now, 30 * DAY_MS, 4 * DAY_MS);

      if (latestPrice === null) {
        warnings.push(`Historical candles unavailable for ${h.symbol}.`);
      }

      assetMetrics[h.symbol] = {
        symbol: h.symbol,
        latestPrice,
        latestPriceUsd,
        change1h: change1h !== null && Number.isFinite(change1h) ? Number(change1h.toFixed(2)) : null,
        change24h:
          change24h !== null && Number.isFinite(change24h) ? Number(change24h.toFixed(2)) : null,
        change7d: change7d !== null && Number.isFinite(change7d) ? Number(change7d.toFixed(2)) : null,
        change30d:
          change30d !== null && Number.isFinite(change30d) ? Number(change30d.toFixed(2)) : null,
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

    // 7. Compute YTD portfolio return from daily bars (gracefully null when history is insufficient)
    let ytdReturnPct: number | null = null;
    try {
      const ytdStartMs = Date.UTC(new Date(now).getUTCFullYear(), 0, 1, 0, 0, 0);
      let earliestTxInYear = Infinity;
      if (valuationMode === 'dated') {
        for (const h of holdings) {
          for (const tx of h.transactions ?? []) {
            if (tx.date > 0 && tx.date < earliestTxInYear) {
              earliestTxInYear = tx.date;
            }
          }
        }
      }
      const ytdAnchorMs =
        valuationMode === 'dated' &&
        Number.isFinite(earliestTxInYear) &&
        earliestTxInYear > ytdStartMs &&
        earliestTxInYear < now - DAY_MS
          ? earliestTxInYear
          : ytdStartMs;

      if (now - ytdAnchorMs >= HOUR_MS && totalNowUsd > 0) {
        let ytdStartUsd = 0;
        let hasCompleteYtdCoverage = true;
        let activeAnchorHoldings = 0;

        for (const h of holdings) {
          const qtyAtAnchor = computeHoldingQuantityAtTimestamp(
            h,
            ytdAnchorMs,
            valuationMode === 'dated'
          );
          if (qtyAtAnchor <= 0) continue;
          activeAnchorHoldings += 1;

          const daily = dailyBarsBySymbol.get(h.symbol) ?? [];
          const hourly = hourlyBarsBySymbol.get(h.symbol) ?? [];
          const refBars = daily.length > 0 ? daily : hourly;
          if (refBars.length === 0 || refBars[0].timestamp > ytdAnchorMs + 7 * DAY_MS) {
            hasCompleteYtdCoverage = false;
            break;
          }

          const anchorPrice = lookupPriceAtOrBefore(refBars, ytdAnchorMs, true);
          if (anchorPrice === null || !Number.isFinite(anchorPrice) || anchorPrice <= 0) {
            hasCompleteYtdCoverage = false;
            break;
          }

          const fx = fxRatesToUsd[h.currency] ?? 1;
          ytdStartUsd += qtyAtAnchor * anchorPrice * fx;
        }

        if (hasCompleteYtdCoverage && activeAnchorHoldings > 0 && ytdStartUsd > 0) {
          ytdReturnPct = ((totalNowUsd - ytdStartUsd) / ytdStartUsd) * 100;
        }
      }
    } catch {
      ytdReturnPct = null;
    }

    const riskMetrics = computePortfolioRiskMetrics({
      points,
      ytdReturnPct,
      riskFreeRatePct: DEFAULT_RISK_FREE_RATE_PCT,
      availableBenchmarks,
    });

    return {
      range,
      valuationMode,
      points,
      assetMetrics,
      fxRatesToUsd,
      portfolioChange24hUsd: Number(portfolioChange24hUsd.toFixed(2)),
      portfolioChange24hPct: Number(portfolioChange24hPct.toFixed(2)),
      riskMetrics,
      warnings: warnings.slice(0, 8),
      generatedAt: now,
    };
  }

  return {
    portfolioCandleCache,
    fxRateCache,
    enqueueDexAnalyticsFetch,
    getLiveFxRateToUsd,
    setPortfolioCandleCache,
    fetchPortfolioSymbolBars,
    computePortfolioAnalytics,
  };
}

export type PortfolioAnalyticsService = ReturnType<typeof createPortfolioAnalyticsService>;
