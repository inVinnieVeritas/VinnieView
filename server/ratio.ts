import {
  DEX_SYMBOL_REGEX,
  KRAKEN_SYMBOL_REGEX,
  KUCOIN_SYMBOL_REGEX,
  OKX_SYMBOL_REGEX,
  fetchJsonWithTimeout,
  normalizeBinanceSymbolServer,
} from './spotChecks.ts';
import {
  ALLOWED_INTERVALS,
  BINANCE_BASE_URL,
  DEXSCREENER_BASE_URL,
  DEX_NETWORK_CONFIG,
  DEX_QUOTE_CACHE_TTL_MS,
  OKX_BAR_MAP,
  OKX_BASE_URL,
  normalizeBinanceKlineRows,
  type DexNetwork,
  type DexScreenerPairRaw,
  type MarketDataService,
  type OhlcBarRecord,
} from './marketData.ts';
import type { TickerQuote, TimeframeInterval } from '../src/types/trading.ts';
import { resolveServerAlertSource } from '../src/utils/cronAlerts.ts';
import { computeRatioQuote, parseRatioSymbol } from '../src/utils/ratio.ts';

export const RATIO_LEG_KLINES_LATEST_TTL_MS = 45 * 1000;
export const RATIO_LEG_KLINES_HISTORY_TTL_MS = 5 * 60 * 1000;
export const RATIO_LEG_QUOTE_TTL_MS = 12 * 1000;

export interface CachedLegBarsEntry {
  bars: OhlcBarRecord[];
  hasMore: boolean;
  cachedAt: number;
  ttlMs: number;
}

export type RatioMarketDataDeps = Pick<
  MarketDataService,
  | 'dexQuoteCache'
  | 'fetchDexKlines'
  | 'fetchKrakenKlinesServer'
  | 'fetchKucoinKlinesServer'
  | 'fetchYahooStockKlines'
  | 'fetchYahooStockQuote'
  | 'getBinanceTradingDaySnapshots'
  | 'getBinanceTickerSnapshots'
  | 'getKrakenTickerSnapshots'
  | 'getKucoinTickerSnapshots'
  | 'getOkxTickerSnapshots'
>;

export interface RatioServiceOptions {
  marketData: RatioMarketDataDeps;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

export function createRatioService(options: RatioServiceOptions) {
  const { marketData } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? (() => Date.now());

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
      const res = await marketData.fetchDexKlines(network, poolAddress, interval, endTimeMs);
      return { bars: res.bars, hasMore: res.bars.length > 0 };
    }

    if (source === 'kraken') {
      const krakenMatch = KRAKEN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (!krakenMatch) return { bars: [], hasMore: false };
      const res = await marketData.fetchKrakenKlinesServer(krakenMatch[1], interval);
      const filteredBars =
        endTimeMs !== undefined ? res.bars.filter((b) => b.timestamp < endTimeMs) : res.bars;
      return { bars: filteredBars, hasMore: false };
    }

    if (source === 'kucoin') {
      const kucoinMatch = KUCOIN_SYMBOL_REGEX.exec(symbol.trim().toUpperCase());
      if (!kucoinMatch) return { bars: [], hasMore: false };
      const res = await marketData.fetchKucoinKlinesServer(kucoinMatch[1], interval, endTimeMs);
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
      const { status, data } = await fetchJsonWithTimeout(
        url.toString(),
        10000,
        'application/json',
        fetchImpl
      );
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
      const { status, data } = await fetchJsonWithTimeout(
        url.toString(),
        12000,
        'application/json',
        fetchImpl
      );
      if (status === 200 && Array.isArray(data)) {
        const bars = normalizeBinanceKlineRows(data);
        return { bars, hasMore: bars.length >= 500 };
      }
      return { bars: [], hasMore: false };
    }

    // Yahoo Finance (stocks, ETFs, indices, continuous futures 1! -> =F)
    const res = await marketData.fetchYahooStockKlines(symbol, interval, endTimeMs);
    return { bars: res.bars, hasMore: res.hasMore };
  }

  async function fetchCachedLegBars(
    symbol: string,
    interval: TimeframeInterval,
    endTimeMs?: number
  ): Promise<{ bars: OhlcBarRecord[]; hasMore: boolean }> {
    const endBucket = endTimeMs !== undefined ? String(Math.trunc(endTimeMs)) : 'latest';
    const cacheKey = `${symbol}::${interval}::${endBucket}`;
    const now = nowMs();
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
            cachedAt: nowMs(),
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
    const now = nowMs();
    const source = resolveServerAlertSource(symbol);

    if (source === 'binance') {
      const normalized = normalizeBinanceSymbolServer(symbol);
      if (!normalized) return null;
      try {
        const tdSnaps = await marketData.getBinanceTradingDaySnapshots([normalized]);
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
        const snaps = await marketData.getBinanceTickerSnapshots();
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
        6000,
        'application/json',
        fetchImpl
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
      const snaps = await marketData.getKrakenTickerSnapshots();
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
      const snaps = await marketData.getKucoinTickerSnapshots();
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
      const snaps = await marketData.getOkxTickerSnapshots();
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
      const cachedDex = marketData.dexQuoteCache.get(symbol);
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
      const { status, data } = await fetchJsonWithTimeout(url, 8000, 'application/json', fetchImpl);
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
    const yahooQuote = await marketData.fetchYahooStockQuote(symbol);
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
    const now = nowMs();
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
        ratioLegQuoteCache.set(symbol, { quote, cachedAt: nowMs() });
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
    const now = nowMs();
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

  return {
    ratioLegKlinesCache,
    ratioLegQuoteCache,
    fetchCachedLegBars,
    fetchCachedLegQuote,
    fetchRatioQuotesServer,
  };
}

export type RatioService = ReturnType<typeof createRatioService>;
