import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RATIO_LEG_KLINES_LATEST_TTL_MS,
  RATIO_LEG_QUOTE_TTL_MS,
  createRatioService,
  type RatioMarketDataDeps,
} from './ratio.ts';
import type { DexQuoteRecord, OhlcBarRecord, TickerSnapshot } from './marketData.ts';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeStubMarketData(
  overrides: Partial<RatioMarketDataDeps> = {}
): RatioMarketDataDeps {
  return {
    dexQuoteCache: new Map<string, { quote: DexQuoteRecord; cachedAt: number }>(),
    fetchDexKlines: async () => ({
      bars: [],
      hasMore: false,
      pricePrecision: 4,
      volumePrecision: 2,
    }),
    fetchKrakenKlinesServer: async () => ({
      bars: [],
      hasMore: false,
      pricePrecision: 2,
      volumePrecision: 2,
    }),
    fetchKucoinKlinesServer: async () => ({
      bars: [],
      hasMore: false,
      pricePrecision: 2,
      volumePrecision: 2,
    }),
    fetchYahooStockKlines: async () => ({
      bars: [],
      currency: 'USD',
      hasMore: false,
      pricePrecision: 2,
      volumePrecision: 2,
    }),
    fetchYahooStockQuote: async () => null,
    getBinanceTradingDaySnapshots: async () => new Map<string, TickerSnapshot>(),
    getBinanceTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    getKrakenTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    getKucoinTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    getOkxTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    ...overrides,
  };
}

test('fetchCachedLegBars coalesces concurrent cold-start fetches and falls back to stale cache on refresh error', async () => {
  let clock = 5_000_000;
  let upstreamCalls = 0;
  let shouldThrow = false;

  const sampleBars: OhlcBarRecord[] = [
    { timestamp: 1_000_000, open: 100, high: 110, low: 95, close: 105, volume: 12 },
  ];

  const service = createRatioService({
    marketData: makeStubMarketData({
      fetchYahooStockKlines: async () => {
        upstreamCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (shouldThrow) {
          throw new Error('upstream timeout');
        }
        return {
          bars: sampleBars,
          currency: 'USD',
          hasMore: true,
          pricePrecision: 2,
          volumePrecision: 2,
        };
      },
    }),
    nowMs: () => clock,
  });

  // Two concurrent cold-start calls coalesce into 1 upstream call
  const [a, b] = await Promise.all([
    service.fetchCachedLegBars('AAPL', '1d'),
    service.fetchCachedLegBars('AAPL', '1d'),
  ]);
  assert.equal(upstreamCalls, 1);
  assert.equal(a.bars.length, 1);
  assert.equal(b.bars[0].close, 105);

  // Within TTL -> cache hit, zero extra calls
  clock += RATIO_LEG_KLINES_LATEST_TTL_MS - 1_000;
  const c = await service.fetchCachedLegBars('AAPL', '1d');
  assert.equal(upstreamCalls, 1);
  assert.equal(c.bars[0].close, 105);

  // Past TTL + upstream error -> gracefully returns stale cached entry
  clock += 2_000;
  shouldThrow = true;
  const stale = await service.fetchCachedLegBars('AAPL', '1d');
  assert.equal(upstreamCalls, 2);
  assert.equal(stale.bars[0].close, 105);
});

test('fetchCachedLegQuote coalesces in-flight calls, prefers marketData.dexQuoteCache, and cascades Binance fallbacks', async () => {
  let clock = 9_000_000;
  let binanceTickerPriceCalls = 0;
  let dexScreenerCalls = 0;

  const dexSymbol = 'DEX:solana:BONK:0x1111111111111111111111111111111111111111';
  const dexQuoteCache = new Map<string, { quote: DexQuoteRecord; cachedAt: number }>();
  dexQuoteCache.set(dexSymbol, {
    cachedAt: clock - 1_000,
    quote: {
      symbol: dexSymbol,
      price: 0.000025,
      changePct: 4.5,
      updatedAt: clock - 1_000,
    },
  });

  const service = createRatioService({
    marketData: makeStubMarketData({
      dexQuoteCache,
      getBinanceTradingDaySnapshots: async () => {
        throw new Error('td down');
      },
      getBinanceTickerSnapshots: async () => new Map(),
    }),
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('/ticker/price?symbol=BTCUSDT')) {
        binanceTickerPriceCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return makeJsonResponse(200, { symbol: 'BTCUSDT', price: '80000.5' });
      }
      if (url.includes('dexscreener')) {
        dexScreenerCalls += 1;
        return makeJsonResponse(200, { pair: { priceUsd: '0.000030', priceChange: { h24: 10 } } });
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => clock,
  });

  // Concurrent Binance quotes coalesce and fall back to /ticker/price
  const [q1, q2] = await Promise.all([
    service.fetchCachedLegQuote('BTCUSDT'),
    service.fetchCachedLegQuote('BTCUSDT'),
  ]);
  assert.equal(binanceTickerPriceCalls, 1);
  assert.equal(q1?.price, 80000.5);
  assert.equal(q2?.price, 80000.5);

  // DEX quote reads live marketData.dexQuoteCache without hitting DexScreener
  const dexQ = await service.fetchCachedLegQuote(dexSymbol);
  assert.equal(dexQ?.price, 0.000025);
  assert.equal(dexQ?.changePct, 4.5);
  assert.equal(dexScreenerCalls, 0);

  // Expire both ratioLegQuoteCache and dexQuoteCache -> falls through to DexScreener
  clock += RATIO_LEG_QUOTE_TTL_MS + 1_000;
  const dexFresh = await service.fetchCachedLegQuote(dexSymbol);
  assert.equal(dexScreenerCalls, 1);
  assert.equal(dexFresh?.price, 0.00003);
});

test('fetchRatioQuotesServer deduplicates shared legs across multiple ratio pairs', async () => {
  const clock = 12_000_000;
  let tradingDayCalls = 0;

  const snapshots = new Map<string, TickerSnapshot>([
    ['BTCUSDT', { price: 100000, change24h: 2, volume24h: 100 }],
    ['ETHUSDT', { price: 4000, change24h: 5, volume24h: 100 }],
    ['SOLUSDT', { price: 200, change24h: -1, volume24h: 100 }],
  ]);

  const service = createRatioService({
    marketData: makeStubMarketData({
      getBinanceTradingDaySnapshots: async (syms) => {
        tradingDayCalls += 1;
        const out = new Map<string, TickerSnapshot>();
        for (const s of syms) {
          const hit = snapshots.get(s);
          if (hit) out.set(s, hit);
        }
        return out;
      },
    }),
    nowMs: () => clock,
  });

  const quotes = await service.fetchRatioQuotesServer([
    'RATIO:ETHUSDT/BTCUSDT',
    'RATIO:SOLUSDT/BTCUSDT',
    'INVALID_RATIO',
  ]);

  // 3 unique legs (ETHUSDT, BTCUSDT, SOLUSDT) instead of 4
  assert.equal(tradingDayCalls, 3);
  assert.ok(quotes['RATIO:ETHUSDT/BTCUSDT']);
  assert.ok(quotes['RATIO:SOLUSDT/BTCUSDT']);
  assert.equal(quotes['RATIO:ETHUSDT/BTCUSDT'].price, 0.04);
  assert.equal(quotes['RATIO:SOLUSDT/BTCUSDT'].price, 0.002);
});
