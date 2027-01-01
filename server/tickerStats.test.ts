import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TICKER_DETAILS_CACHE_TTL_MS,
  buildKeyFactsPrompt,
  createTickerStatsService,
  extractCryptoBaseTicker,
  type TickerStatsMarketDataDeps,
} from './tickerStats.ts';
import type { TickerSnapshot } from './marketData.ts';
import {
  buildKeyFactsGroundContext,
  type KeyFactsCandle,
} from '../src/utils/keyFacts.ts';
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

test('generateTickerKeyFacts validates 1D/1W timeframe, grounds 1W on real weekly candles & completed-week volume, caches by symbol+timeframe, and filters out-of-range levels', async () => {
  const DAY_MS = 86_400_000;
  // 140 daily bars (20 UTC weeks) starting Monday 2025-08-04
  const startMon = Date.UTC(2025, 7, 4);
  const binanceRows: unknown[][] = [];
  for (let d = 0; d < 140; d++) {
    const ts = startMon + d * DAY_MS;
    const weekIdx = Math.floor(d / 7);
    const close = 500 + d * 1.4 + Math.sin(d / 5) * 20;
    const open = close * 0.995;
    const high = close * 1.02;
    const low = close * 0.98;
    // Week 18 (latest completed week) has 2x volume; Week 19 (in-progress partial week) has tiny volume
    let vol = 10_000;
    if (weekIdx === 18) vol = 20_000;
    if (weekIdx === 19) vol = 500;
    binanceRows.push([ts, String(open), String(high), String(low), String(close), String(vol)]);
  }
  // Keep only 2 days of Week 19 so Week 19 is clearly mid-week in-progress
  const trimmedRows = binanceRows.slice(0, 19 * 7 + 2);
  const nowMs = startMon + (19 * 7 + 1) * DAY_MS + 6 * 3600_000; // Tuesday mid-week

  const capturedPrompts: string[] = [];
  let binanceFetches = 0;

  const service = createTickerStatsService({
    marketData: makeStubMarketData(),
    enqueueDexFetch: async (task) => task(),
    getGeminiApiKey: () => 'test-key-structured',
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.includes('/api/v3/klines')) {
        binanceFetches += 1;
        return makeJsonResponse(200, trimmedRows);
      }
      if (url.includes(encodeURIComponent(PRIMARY_BRIEF_GEMINI_MODEL))) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const prompt = String(body?.contents?.[0]?.parts?.[0]?.text ?? '');
        capturedPrompts.push(prompt);
        const isWeekly = prompt.includes('"timeframe":"1W"');
        return makeJsonResponse(200, {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      bias: 'bullish',
                      regime: isWeekly ? 'Weekly Expansion' : 'Daily Consolidation',
                      metrics: { rsi: 99, volumeRatio: 0.05, rating: 'Hallucinated' },
                      levels: [
                        { type: 'target', price: 980, label: 'Macro Target', note: 'Upper channel target' },
                        { type: 'resistance', price: 780, label: 'Swing High', note: 'Prior supply zone' },
                        { type: 'support', price: 580, label: 'Demand Base', note: 'Weekly structural floor' },
                        // Out-of-bounds prices must be stripped server-side (< 0.25x and > 3.0x of spot 700)
                        { type: 'support', price: 120, label: 'Too Low', note: 'Invalid low' },
                        { type: 'target', price: 2500, label: 'Too High', note: 'Invalid high' },
                      ],
                      trigger: isWeekly
                        ? 'A weekly close above $780 confirms expansion toward $980.'
                        : 'A daily close above $780 opens a move toward $980.',
                    }),
                  },
                ],
              },
            },
          ],
        });
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => nowMs,
  });

  // Invalid timeframe -> HTTP 400
  const badTf = await service.generateTickerKeyFacts({
    symbol: 'ZECUSDT',
    price: 700,
    timeframe: '4h',
  });
  assert.equal(badTf.status, 400);
  assert.equal(badTf.body.ok, false);

  // Request 1W structured Key Facts
  const res1W = await service.generateTickerKeyFacts({
    symbol: 'ZECUSDT',
    assetName: 'Zcash',
    price: 700,
    timeframe: '1W',
    // Pass daily client hints to verify server does NOT reuse daily metrics on 1W
    rsi14: 41.0,
    volumeRatio: 0.35,
    technicalsRating: 'Sell',
  });

  assert.equal(res1W.status, 200);
  assert.equal(res1W.body.ok, true);
  assert.equal(res1W.body.timeframe, '1W');
  assert.equal(res1W.body.bias, 'bullish');
  assert.equal(res1W.body.regime, 'Weekly Expansion');
  assert.ok(Array.isArray(res1W.body.levels));
  // Out-of-range 120 and 2500 were stripped server-side, leaving 3 valid levels
  assert.deepEqual(
    (res1W.body.levels as Array<{ price: number }>).map((l) => l.price),
    [980, 780, 580]
  );
  // Weekly completed-week volume ratio must be 2.0 (week 18 = 20k vs prior 12 weeks = 10k), NOT 0.05 (mid-week) or 0.35 (daily hint)
  const metrics1W = res1W.body.metrics as { rsi: number | null; volumeRatio: number | null; rating: string | null };
  assert.equal(metrics1W.volumeRatio, 2);
  assert.notEqual(metrics1W.rsi, 41);
  assert.notEqual(metrics1W.rating, 'Hallucinated');

  // Prompt sent to Gemini explicitly grounded in 1W weekly candles, completed-week Vol vs 12w, concise notes, directional bias consistency, and moving average rules
  assert.ok(capturedPrompts[0].includes('structured 1W technical analysis'));
  assert.ok(capturedPrompts[0].includes('"volumeRatioBasis":"Vol vs 12w"'));
  assert.ok(capturedPrompts[0].includes('"volumeRatio":2'));
  assert.ok(capturedPrompts[0].includes('5 to 7 words max'));
  assert.ok(capturedPrompts[0].includes('directional consistency'));
  assert.ok(capturedPrompts[0].includes('Do NOT output fast moving averages'));
  // Only 20 weekly candles exist in this fixture -> 200W MAs must be omitted from context
  assert.equal(capturedPrompts[0].includes('- EMA 200:'), false);
  assert.equal(capturedPrompts[0].includes('- SMA 200:'), false);

  // Request 1D for the same symbol -> distinct cache key ZECUSDT:1D, daily history reused from daily cache without extra Binance fetch
  const res1D = await service.generateTickerKeyFacts({
    symbol: 'ZECUSDT',
    assetName: 'Zcash',
    price: 700,
    timeframe: '1D',
  });
  assert.equal(res1D.status, 200);
  assert.equal(res1D.body.timeframe, '1D');
  assert.equal(res1D.body.regime, 'Daily Consolidation');
  assert.equal(binanceFetches, 1);
  assert.ok(service.tickerKeyFactsGroundCache.has('ZECUSDT:1W'));
  assert.ok(service.tickerKeyFactsGroundCache.has('ZECUSDT:1D'));
});

test('buildKeyFactsPrompt includes EMA 21/50/200 and SMA 20/50/200 context + both strict MA rules, and omits unavailable periods like 200W on short histories', () => {
  const DAY_MS = 86_400_000;
  const startMs = Date.UTC(2024, 6, 1); // Monday UTC

  // Build 260 daily bars (~37 weeks) in a clear downtrend below all MAs
  const daily260: KeyFactsCandle[] = [];
  for (let d = 0; d < 260; d++) {
    const close = 0.55 - d * 0.0014;
    daily260.push({
      timestamp: startMs + d * DAY_MS,
      open: close * 1.005,
      high: close * 1.02,
      low: close * 0.98,
      close,
      volume: 1_500_000,
    });
  }
  const spot = daily260[daily260.length - 1].close; // ~0.1874
  const now = daily260[daily260.length - 1].timestamp + 3600_000;

  // 1D context has 260 bars -> all 6 MAs present
  const ctx1D = buildKeyFactsGroundContext({
    dailyBars: daily260,
    timeframe: '1D',
    spotPrice: spot,
    nowMs: now,
  });
  const prompt1D = buildKeyFactsPrompt({
    symbol: 'ALTUSDT',
    assetName: 'Alt Token',
    timeframe: '1D',
    spotPrice: spot,
    groundContext: ctx1D,
  });

  assert.ok(prompt1D.includes('MOVING_AVERAGES_CONTEXT (1D — technical context only):'));
  for (const label of ['EMA 21', 'EMA 50', 'EMA 200', 'SMA 20', 'SMA 50', 'SMA 200']) {
    assert.ok(prompt1D.includes(`- ${label}: $`), `Expected ${label} line in 1D prompt`);
  }
  assert.ok(prompt1D.includes('% above spot)'));
  assert.ok(prompt1D.includes('- Stack: Bearish stack: price below all available MAs'));

  // Both strict moving average prompt rules must be present verbatim in intent
  assert.ok(prompt1D.includes('Moving averages context, confluence, and triggers:'));
  assert.ok(prompt1D.includes('Swing high + 50 SMA confluence'));
  assert.ok(
    prompt1D.includes('Do NOT output fast moving averages (20 SMA, 21 EMA, 50 SMA, 50 EMA) as standalone horizontal levels')
  );
  assert.ok(prompt1D.includes('Only emit 200 SMA or 200 EMA as a standalone horizontal level'));

  // 1W context on the same 260 daily bars (~38 weeks) -> only SMA 20 & EMA 21 exist; 50W & 200W omitted cleanly
  const ctx1W = buildKeyFactsGroundContext({
    dailyBars: daily260,
    timeframe: '1W',
    spotPrice: spot,
    nowMs: now,
  });
  const prompt1W = buildKeyFactsPrompt({
    symbol: 'ALTUSDT',
    assetName: 'Alt Token',
    timeframe: '1W',
    spotPrice: spot,
    groundContext: ctx1W,
  });

  assert.ok(prompt1W.includes('MOVING_AVERAGES_CONTEXT (1W — technical context only):'));
  assert.ok(prompt1W.includes('- EMA 21: $'));
  assert.ok(prompt1W.includes('- SMA 20: $'));
  assert.equal(prompt1W.includes('- EMA 50:'), false);
  assert.equal(prompt1W.includes('- SMA 50:'), false);
  assert.equal(prompt1W.includes('- EMA 200:'), false);
  assert.equal(prompt1W.includes('- SMA 200:'), false);
  // Ensure unavailable periods are NOT serialized as null in TICKER_JSON
  const jsonStart = prompt1W.indexOf('TICKER_JSON:\n');
  assert.ok(jsonStart >= 0);
  const tickerJson = JSON.parse(prompt1W.slice(jsonStart + 'TICKER_JSON:\n'.length));
  assert.deepEqual(Object.keys(tickerJson.movingAverages.entries), ['EMA 21', 'SMA 20']);
  assert.equal('sma200' in tickerJson, false);
  assert.equal('ema200' in tickerJson, false);
});

test('generateTickerKeyFacts uses generous maxOutputTokens + JSON schema, retries once on MAX_TOKENS truncation, and returns 502 instead of raw JSON fallback', async () => {
  const truncatedJson =
    '{"bias":"bullish","regime":"Macro Uptrend","levels":[{"type":"resistance","price":108500,"label":"Cycle High","note":"Weekly supply zone';
  const validJson = JSON.stringify({
    bias: 'bullish',
    regime: 'Macro Uptrend',
    levels: [
      { type: 'resistance', price: 108500, label: 'Cycle High', note: 'Weekly supply cap' },
      { type: 'support', price: 88000, label: 'Demand Base', note: 'Prior breakout floor' },
    ],
    trigger: 'A weekly close above $108,500 confirms continuation.',
  });

  // Case 1: Primary hits MAX_TOKENS on attempt 1 -> retries once with concise instruction -> succeeds on attempt 2
  const capturedConfigs: Array<Record<string, unknown>> = [];
  const capturedPrompts: string[] = [];
  let primaryCalls = 0;

  const retryService = createTickerStatsService({
    marketData: makeStubMarketData(),
    enqueueDexFetch: async (task) => task(),
    getGeminiApiKey: () => 'test-key-retry',
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.includes(encodeURIComponent(PRIMARY_BRIEF_GEMINI_MODEL))) {
        primaryCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}'));
        capturedConfigs.push(body.generationConfig ?? {});
        capturedPrompts.push(String(body?.contents?.[0]?.parts?.[0]?.text ?? ''));
        if (primaryCalls === 1) {
          return makeJsonResponse(200, {
            candidates: [
              {
                finishReason: 'MAX_TOKENS',
                content: { parts: [{ text: truncatedJson }] },
              },
            ],
          });
        }
        return makeJsonResponse(200, {
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: validJson }] },
            },
          ],
        });
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => 50_000_000,
  });

  const retryRes = await retryService.generateTickerKeyFacts({
    symbol: 'BTCUSDT',
    assetName: 'Bitcoin',
    price: 96000,
    timeframe: '1W',
  });
  assert.equal(retryRes.status, 200);
  assert.equal(retryRes.body.ok, true);
  assert.equal(primaryCalls, 2);
  assert.equal(retryRes.body.bias, 'bullish');
  assert.ok(capturedPrompts[1].includes('CRITICAL RETRY INSTRUCTION'));
  assert.ok(Number(capturedConfigs[0].maxOutputTokens) >= 1536);
  assert.equal(capturedConfigs[0].responseMimeType, 'application/json');
  assert.ok(capturedConfigs[0].responseSchema);
  assert.deepEqual(capturedConfigs[0].thinkingConfig, { thinkingLevel: 'LOW' });

  // Case 2: Every attempt returns truncated/malformed JSON -> must return 502, NEVER 200 with raw JSON text
  const allTruncatedModels: string[] = [];
  const fallbackConfigs: Array<Record<string, unknown>> = [];
  const failService = createTickerStatsService({
    marketData: makeStubMarketData(),
    enqueueDexFetch: async (task) => task(),
    getGeminiApiKey: () => 'test-key-fail',
    fetchImpl: async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (url.includes(encodeURIComponent(PRIMARY_BRIEF_GEMINI_MODEL))) {
        allTruncatedModels.push(PRIMARY_BRIEF_GEMINI_MODEL);
        return makeJsonResponse(200, {
          candidates: [
            {
              finishReason: 'MAX_TOKENS',
              content: { parts: [{ text: truncatedJson }] },
            },
          ],
        });
      }
      if (url.includes(encodeURIComponent(FALLBACK_BRIEF_GEMINI_MODEL))) {
        allTruncatedModels.push(FALLBACK_BRIEF_GEMINI_MODEL);
        fallbackConfigs.push(body.generationConfig ?? {});
        return makeJsonResponse(200, {
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: '{"bias":"neutral","levels":[{"type":"support"' }] },
            },
          ],
        });
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => 50_000_000,
  });

  const failRes = await failService.generateTickerKeyFacts({
    symbol: 'BTCUSDT',
    assetName: 'Bitcoin',
    price: 96000,
    timeframe: '1W',
  });
  assert.equal(failRes.status, 502);
  assert.equal(failRes.body.ok, false);
  assert.equal(failRes.body.summary, undefined);
  assert.ok(typeof failRes.body.error === 'string' && failRes.body.error.length > 0);
  assert.deepEqual(allTruncatedModels, [
    PRIMARY_BRIEF_GEMINI_MODEL,
    PRIMARY_BRIEF_GEMINI_MODEL,
    FALLBACK_BRIEF_GEMINI_MODEL,
  ]);
  assert.ok(Number(fallbackConfigs[0].maxOutputTokens) >= 1536);
  assert.equal(fallbackConfigs[0].responseMimeType, 'application/json');
});


