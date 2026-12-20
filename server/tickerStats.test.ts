import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TICKER_DETAILS_CACHE_TTL_MS,
  createTickerStatsService,
  extractCryptoBaseTicker,
  type TickerStatsMarketDataDeps,
} from './tickerStats.ts';
import type { TickerSnapshot } from './marketData.ts';
import {
  FALLBACK_BRIEF_GEMINI_MODEL,
  PRIMARY_BRIEF_GEMINI_MODEL,
} from '../src/utils/marketBrief.ts';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeStubMarketData(
  overrides: Partial<TickerStatsMarketDataDeps> = {}
): TickerStatsMarketDataDeps {
  return {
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
    fetchYahooJson: async () => ({ status: 500, data: null }),
    fetchYahooStockQuote: async () => null,
    getKrakenTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    getKucoinTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    ...overrides,
  };
}

test('extractCryptoBaseTicker handles CEX prefixes, Binance compact/slash pairs, and non-crypto tickers', () => {
  assert.equal(extractCryptoBaseTicker('BTCUSDT'), 'BTC');
  assert.equal(extractCryptoBaseTicker('HYPE/USDT'), 'HYPE');
  assert.equal(extractCryptoBaseTicker('KRAKEN:ETH-USD'), 'ETH');
  assert.equal(extractCryptoBaseTicker('KUCOIN:TAO-USDT'), 'TAO');
  assert.equal(extractCryptoBaseTicker('OKX:SOL-USDT'), 'SOL');
  assert.equal(extractCryptoBaseTicker('AAPL'), null);
});

test('fetchTickerDailyHistoryBars routes DEX through enqueueDexFetch, paginates/deduplicates OKX, and caches within TTL', async () => {
  let clock = 20_000_000;
  let dexQueueCalls = 0;
  let okxPagesFetched = 0;

  const page1Rows = Array.from({ length: 260 }, (_, i) => [
    String(300_000 + i * 86_400_000),
    '100',
    '110',
    '90',
    '105',
    '50',
  ]);
  const page2Rows = [
    // Duplicate of oldest timestamp in page1 + 2 older bars
    [String(300_000), '100', '110', '90', '105', '50'],
    [String(200_000), '90', '95', '85', '92', '40'],
    [String(100_000), '80', '85', '75', '82', '30'],
  ];

  const service = createTickerStatsService({
    marketData: makeStubMarketData({
      fetchDexKlines: async () => ({
        bars: [{ timestamp: 1_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 }],
        hasMore: false,
        pricePrecision: 4,
        volumePrecision: 2,
      }),
    }),
    enqueueDexFetch: async (task) => {
      dexQueueCalls += 1;
      return task();
    },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('/market/candles?')) {
        okxPagesFetched += 1;
        return makeJsonResponse(200, { code: '0', data: page1Rows });
      }
      if (url.includes('/market/history-candles?')) {
        okxPagesFetched += 1;
        return makeJsonResponse(200, { code: '0', data: page2Rows });
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => clock,
  });

  // DEX uses shared throttle queue
  const dexBars = await service.fetchTickerDailyHistoryBars(
    'DEX:solana:PEPE:0x1111111111111111111111111111111111111111'
  );
  assert.equal(dexQueueCalls, 1);
  assert.equal(dexBars.length, 1);

  // OKX paginates, deduplicates, and sorts ascending
  const okxBars = await service.fetchTickerDailyHistoryBars('OKX:SOL-USDT');
  assert.equal(okxPagesFetched, 2);
  assert.equal(okxBars.length, 262);
  assert.equal(okxBars[0].timestamp, 100_000);
  assert.equal(okxBars[1].timestamp, 200_000);

  // Cache hit within TTL
  const okxCached = await service.fetchTickerDailyHistoryBars('okx:sol-usdt');
  assert.equal(okxPagesFetched, 2);
  assert.equal(okxCached.length, 262);

  // Expire TTL -> refetches
  clock += TICKER_DETAILS_CACHE_TTL_MS + 1;
  await service.fetchTickerDailyHistoryBars('OKX:SOL-USDT');
  assert.equal(okxPagesFetched, 4);
});

test('fetchTickerKeyStats handles CoinGecko+CEX fallback, DEX GeckoTerminal fallback, and Yahoo v10->v7 fallback', async () => {
  const clock = 30_000_000;
  let yahooV10Calls = 0;
  let yahooV7Calls = 0;

  const service = createTickerStatsService({
    marketData: makeStubMarketData({
      fetchYahooStockQuote: async (symbol) => ({
        symbol,
        name: symbol === 'ES1!' ? 'E-Mini S&P 500' : 'Apple Inc.',
        exchange: 'NASDAQ',
        currency: 'USD',
        price: 200,
        previousClose: 197,
        changePct: 1.5,
        volume24h: 1_000_000,
        updatedAt: clock,
      }),
      fetchYahooJson: async (url) => {
        if (url.includes('/v10/finance/quoteSummary/')) {
          yahooV10Calls += 1;
          return { status: 401, data: null };
        }
        if (url.includes('/v7/finance/quote')) {
          yahooV7Calls += 1;
          return {
            status: 200,
            data: { quoteResponse: { result: [{ marketCap: 3_000_000_000_000 }] } },
          };
        }
        return { status: 404, data: null };
      },
    }),
    enqueueDexFetch: async (task) => task(),
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('api.coingecko.com')) {
        return makeJsonResponse(200, [
          {
            symbol: 'btc',
            name: 'Bitcoin',
            market_cap: 2_000_000_000_000,
            fully_diluted_valuation: 2_100_000_000_000,
            total_volume: null, // force Binance fallback
          },
        ]);
      }
      if (url.includes('/ticker/24hr?symbol=BTCUSDT')) {
        return makeJsonResponse(200, { quoteVolume: '50000000000' });
      }
      if (url.includes('dexscreener')) {
        return makeJsonResponse(503, {});
      }
      if (url.includes('geckoterminal')) {
        return makeJsonResponse(200, {
          data: {
            attributes: {
              market_cap_usd: '10000000',
              fdv_usd: '20000000',
              volume_usd: { h24: '2500000' },
            },
          },
        });
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => clock,
  });

  // Crypto: CoinGecko market cap + Binance quoteVolume fallback
  const btcStats = await service.fetchTickerKeyStats('BTCUSDT');
  assert.equal(btcStats.name, 'Bitcoin');
  assert.equal(btcStats.marketCap, 2_000_000_000_000);
  assert.equal(btcStats.volume24h, 50_000_000_000);
  assert.equal(btcStats.volumeToMarketCap, 0.025);

  // DEX: DexScreener 503 -> GeckoTerminal fallback
  const dexStats = await service.fetchTickerKeyStats(
    'DEX:solana:BONK:0x1111111111111111111111111111111111111111'
  );
  assert.equal(dexStats.marketCap, 10_000_000);
  assert.equal(dexStats.fdv, 20_000_000);
  assert.equal(dexStats.volume24h, 2_500_000);
  assert.equal(dexStats.volumeToMarketCap, 0.25);

  // Equity: v10 gated (401) -> v7 marketCap fallback
  const aaplStats = await service.fetchTickerKeyStats('AAPL');
  assert.equal(yahooV10Calls, 1);
  assert.equal(yahooV7Calls, 1);
  assert.equal(aaplStats.marketCap, 3_000_000_000_000);
  assert.equal(aaplStats.dollarVolume24h, 200_000_000);
  assert.equal(aaplStats.volumeIsShares, true);

  // Futures: skips v10/v7 marketCap requests entirely
  const futStats = await service.fetchTickerKeyStats('ES1!');
  assert.equal(yahooV10Calls, 1);
  assert.equal(yahooV7Calls, 1);
  assert.equal(futStats.marketCap, null);
});

test('generateTickerKeyFacts validates inputs, returns 503 when key missing, strips thought/markdown, and fails over models', async () => {
  const clock = 40_000_000;
  let apiKey = '';
  const requestedModels: string[] = [];

  const service = createTickerStatsService({
    marketData: makeStubMarketData(),
    enqueueDexFetch: async (task) => task(),
    getGeminiApiKey: () => apiKey,
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes(encodeURIComponent(PRIMARY_BRIEF_GEMINI_MODEL))) {
        requestedModels.push(PRIMARY_BRIEF_GEMINI_MODEL);
        return makeJsonResponse(503, { error: { message: 'Primary overloaded' } });
      }
      if (url.includes(encodeURIComponent(FALLBACK_BRIEF_GEMINI_MODEL))) {
        requestedModels.push(FALLBACK_BRIEF_GEMINI_MODEL);
        return makeJsonResponse(200, {
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: 'Internal reasoning text.' },
                  {
                    text: '**BTCUSDT** sits above $90,000 support with $105,000 resistance ahead. Momentum remains constructive near RSI 58. Watch a breakout above $105,000.',
                  },
                ],
              },
            },
          ],
        });
      }
      return makeJsonResponse(500, {});
    },
    nowMs: () => clock,
  });

  // Validation errors -> 400
  assert.equal((await service.generateTickerKeyFacts({ symbol: '', price: 100 })).status, 400);
  assert.equal((await service.generateTickerKeyFacts({ symbol: 'BTCUSDT', price: -5 })).status, 400);

  // Missing Gemini key -> 503
  const missingKey = await service.generateTickerKeyFacts({ symbol: 'BTCUSDT', price: 95000 });
  assert.equal(missingKey.status, 503);
  assert.equal(missingKey.body.ok, false);

  // Configured key -> primary fails over to fallback, strips thought & markdown bold
  apiKey = 'test-key-123';
  const okRes = await service.generateTickerKeyFacts({
    symbol: 'BTCUSDT',
    assetName: 'Bitcoin',
    price: 95000,
    changePct: 2.34,
    supportLevels: [90000, -10],
    resistanceLevels: [105000],
    rsi14: 58.12,
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.ok, true);
  assert.equal(okRes.body.model, FALLBACK_BRIEF_GEMINI_MODEL);
  assert.equal(okRes.body.generatedAt, clock);
  assert.equal(
    String(okRes.body.summary).includes('**') || String(okRes.body.summary).includes('Internal reasoning'),
    false
  );
  assert.deepEqual(requestedModels, [PRIMARY_BRIEF_GEMINI_MODEL, FALLBACK_BRIEF_GEMINI_MODEL]);
});
