import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEX_ANALYTICS_MIN_INTERVAL_MS,
  FALLBACK_FX_RATES_TO_USD,
  FX_RATE_CACHE_TTL_MS,
  PORTFOLIO_24H_CACHE_TTL_MS,
  computeHoldingQuantityAtTimestamp,
  computeHorizonChangePct,
  createPortfolioAnalyticsService,
  isValidAnalyticsSymbol,
  lookupPriceAtOrBefore,
  sanitizeAnalyticsHoldingsBody,
  type PortfolioAnalyticsMarketDataDeps,
} from './portfolioAnalytics.ts';
import type { OhlcBarRecord } from './marketData.ts';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeStubMarketData(
  overrides: Partial<PortfolioAnalyticsMarketDataDeps> = {}
): PortfolioAnalyticsMarketDataDeps {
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
    ...overrides,
  };
}

test('enqueueDexAnalyticsFetch serializes tasks, enforces 360ms spacing, and isolates rejections', async () => {
  let clock = 10_000;
  const sleeps: number[] = [];
  const executionOrder: string[] = [];

  const service = createPortfolioAnalyticsService({
    marketData: makeStubMarketData(),
    nowMs: () => clock,
    sleepMs: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });

  const p1 = service.enqueueDexAnalyticsFetch(async () => {
    executionOrder.push('t1');
    clock += 60;
    return 'ok-1';
  });
  const p2 = service.enqueueDexAnalyticsFetch(async () => {
    executionOrder.push('t2-fail');
    throw new Error('upstream 429');
  });
  const p3 = service.enqueueDexAnalyticsFetch(async () => {
    executionOrder.push('t3');
    return 'ok-3';
  });

  const [r1, r2, r3] = await Promise.allSettled([p1, p2, p3]);
  assert.equal(r1.status, 'fulfilled');
  assert.equal((r1 as PromiseFulfilledResult<string>).value, 'ok-1');
  assert.equal(r2.status, 'rejected');
  assert.equal(r3.status, 'fulfilled');
  assert.equal((r3 as PromiseFulfilledResult<string>).value, 'ok-3');

  assert.deepEqual(executionOrder, ['t1', 't2-fail', 't3']);
  assert.deepEqual(sleeps, [
    DEX_ANALYTICS_MIN_INTERVAL_MS - 60,
    DEX_ANALYTICS_MIN_INTERVAL_MS,
  ]);
});

test('getLiveFxRateToUsd caches live Yahoo FX rates and falls back deterministically on failure', async () => {
  let clock = 1_700_000_000_000;
  let yahooCalls = 0;

  const service = createPortfolioAnalyticsService({
    marketData: makeStubMarketData({
      fetchYahooJson: async (url) => {
        yahooCalls += 1;
        if (url.includes('EURUSD%3DX')) {
          return {
            status: 200,
            data: { chart: { result: [{ meta: { regularMarketPrice: 1.12 } }] } },
          };
        }
        return { status: 503, data: null };
      },
    }),
    nowMs: () => clock,
  });

  // Stablecoins & USD skip network
  assert.deepEqual(await service.getLiveFxRateToUsd('usd'), { rate: 1, live: true });
  assert.deepEqual(await service.getLiveFxRateToUsd('USDT'), { rate: 1, live: true });
  assert.equal(yahooCalls, 0);

  // Live EUR fetch + cache hit within TTL
  assert.deepEqual(await service.getLiveFxRateToUsd('eur'), { rate: 1.12, live: true });
  assert.deepEqual(await service.getLiveFxRateToUsd('EUR'), { rate: 1.12, live: true });
  assert.equal(yahooCalls, 1);

  // Expire TTL -> fetches again
  clock += FX_RATE_CACHE_TTL_MS + 1;
  assert.deepEqual(await service.getLiveFxRateToUsd('EUR'), { rate: 1.12, live: true });
  assert.equal(yahooCalls, 2);

  // GBP fails -> fallback table used with live: false
  assert.deepEqual(await service.getLiveFxRateToUsd('GBP'), {
    rate: FALLBACK_FX_RATES_TO_USD.GBP,
    live: false,
  });
});

test('pure portfolio helpers validate symbols, sanitize holdings, forward-fill prices, and compute horizons', () => {
  assert.equal(isValidAnalyticsSymbol('BTCUSDT'), true);
  assert.equal(isValidAnalyticsSymbol('AAPL'), true);
  assert.equal(isValidAnalyticsSymbol('OKX:BTC-USDT'), true);
  assert.equal(isValidAnalyticsSymbol(''), false);
  assert.equal(isValidAnalyticsSymbol('BAD SYMBOL WITH SPACES!'), false);

  assert.equal(sanitizeAnalyticsHoldingsBody('not-an-array'), null);
  const sanitized = sanitizeAnalyticsHoldingsBody([
    {
      symbol: 'BTCUSDT',
      assetType: 'crypto',
      quantity: 2,
      avgBuyPrice: 50000,
      currency: 'eur',
      transactions: [
        { type: 'sell', quantity: 0.5, price: 60000, fee: 10, date: 2000 },
        { type: 'buy', quantity: 2.5, price: 48000, fee: 15, date: 1000 },
        { type: 'buy', quantity: -1, price: 100, fee: 0, date: 1500 },
      ],
    },
    { symbol: 'BTCUSDT', assetType: 'crypto', quantity: 0, avgBuyPrice: 100, currency: 'USD' },
  ]);
  assert.ok(sanitized);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].currency, 'EUR');
  assert.equal(sanitized[0].transactions?.length, 2);
  assert.equal(sanitized[0].transactions?.[0].date, 1000);
  assert.equal(computeHoldingQuantityAtTimestamp(sanitized[0], 1500, true), 2.5);
  assert.equal(computeHoldingQuantityAtTimestamp(sanitized[0], 2500, true), 2);
  assert.equal(computeHoldingQuantityAtTimestamp(sanitized[0], 500, false), 2);

  const bars: OhlcBarRecord[] = [
    { timestamp: 1000, open: 100, high: 105, low: 95, close: 100, volume: 10 },
    { timestamp: 2000, open: 100, high: 125, low: 99, close: 120, volume: 10 },
  ];
  assert.equal(lookupPriceAtOrBefore(bars, 1500), 100);
  assert.equal(lookupPriceAtOrBefore(bars, 500, false), null);
  assert.equal(lookupPriceAtOrBefore(bars, 500, true), 100);
  assert.equal(computeHorizonChangePct(120, bars, 2000, 1000, 500), 20);
  assert.equal(computeHorizonChangePct(120, bars, 10000, 9500, 100), null);
});

test('computePortfolioAnalytics computes equity curve, BTC benchmark, FX warnings, and bounded cache eviction', async () => {
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;
  const now = Date.UTC(2026, 4, 10, 12, 0, 0);

  // Build 40 hourly Binance bars for BTCUSDT
  const btcHourlyRaw = Array.from({ length: 40 }, (_, i) => {
    const ts = now - (39 - i) * HOUR_MS;
    const price = 100 + i; // 100 -> 139
    return [ts, String(price), String(price), String(price), String(price), '10'];
  });
  // Build 35 daily Binance bars for BTCUSDT including today's UTC 00:00 candle open=130
  const todayUtc0 = Date.UTC(2026, 4, 10, 0, 0, 0);
  const btcDailyRaw = Array.from({ length: 35 }, (_, i) => {
    const ts = todayUtc0 - (34 - i) * DAY_MS;
    const open = i === 34 ? 130 : 80 + i;
    const close = i === 34 ? 139 : 80 + i;
    return [ts, String(open), String(close), String(open), String(close), '100'];
  });

  const service = createPortfolioAnalyticsService({
    marketData: makeStubMarketData({
      fetchYahooJson: async (url) => {
        if (url.includes('AAPL')) {
          return {
            status: 200,
            data: {
              chart: {
                result: [
                  {
                    timestamp: [Math.floor((now - 2 * DAY_MS) / 1000), Math.floor(now / 1000)],
                    indicators: {
                      quote: [{ open: [200, 210], high: [205, 215], low: [195, 205], close: [200, 220], volume: [100, 100] }],
                    },
                  },
                ],
              },
            },
          };
        }
        // Fail EUR FX lookup to verify fallback warning
        return { status: 503, data: null };
      },
    }),
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('symbol=BTCUSDT') && url.includes('interval=1h')) {
        return makeJsonResponse(200, btcHourlyRaw);
      }
      if (url.includes('symbol=BTCUSDT') && url.includes('interval=1d')) {
        return makeJsonResponse(200, btcDailyRaw);
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => now,
    sleepMs: async () => undefined,
  });

  // Empty holdings shortcut
  const emptyRes = await service.computePortfolioAnalytics({ range: '24h', holdings: [] });
  assert.equal(emptyRes.points.length, 0);
  assert.equal(emptyRes.valuationMode, 'backtest');
  assert.equal(emptyRes.generatedAt, now);

  // Mixed crypto + EUR stock holding
  const res = await service.computePortfolioAnalytics({
    range: '24h',
    holdings: [
      { symbol: 'BTCUSDT', assetType: 'crypto', quantity: 1, avgBuyPrice: 90, currency: 'USD' },
      { symbol: 'AAPL', assetType: 'stock', quantity: 2, avgBuyPrice: 190, currency: 'EUR' },
    ],
  });

  assert.equal(res.range, '24h');
  assert.equal(res.valuationMode, 'backtest');
  assert.ok(res.points.length >= 2);
  assert.equal(res.fxRatesToUsd.EUR, FALLBACK_FX_RATES_TO_USD.EUR);
  assert.ok(res.warnings.some((w) => w.includes('fallback USD FX rate for EUR')));
  assert.equal(res.assetMetrics.BTCUSDT.latestPrice, 139);
  // UTC daily open was 130, latest is 139 => (139-130)/130 * 100 = 6.92%
  assert.equal(res.assetMetrics.BTCUSDT.change24h, 6.92);
  assert.equal(res.assetMetrics.AAPL.latestPrice, 220);

  // Bounded candle cache eviction (> 400 entries stays bounded)
  for (let i = 0; i < 405; i++) {
    service.setPortfolioCandleCache(`SYM${i}:daily`, [], PORTFOLIO_24H_CACHE_TTL_MS);
  }
  assert.ok(service.portfolioCandleCache.size <= 401);
});

test('computePortfolioAnalytics aligns BTC/SPY/QQQ/GLD benchmarks, computes YTD and riskMetrics, and soft-fails missing benchmarks', async () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  // May 10, 2026 -> Jan 1, 2026 is 129 days prior
  const now = Date.UTC(2026, 4, 10, 12, 0, 0);
  const startOfYear = Date.UTC(2026, 0, 1, 0, 0, 0);
  const totalDays = 130;

  // 130 daily bars for BTCUSDT from Jan 1 (price 100) to May 10 (price 150 -> +50% YTD)
  const btcDailyRaw = Array.from({ length: totalDays }, (_, i) => {
    const ts = startOfYear + i * DAY_MS;
    const wave = Math.sin(i * 0.45) * 3;
    const price = i === 0 ? 100 : i === totalDays - 1 ? 150 : 100 + (50 * i) / (totalDays - 1) + wave;
    return [ts, String(price), String(price), String(price), String(price), '100'];
  });

  // Yahoo daily bars for SPY (+20% YTD) and QQQ (+30% YTD); GLD intentionally fails (503)
  const yahooTimestamps = Array.from({ length: totalDays }, (_, i) =>
    Math.floor((startOfYear + i * DAY_MS) / 1000)
  );
  const spyCloses = Array.from({ length: totalDays }, (_, i) =>
    i === 0 ? 500 : i === totalDays - 1 ? 600 : 500 + (100 * i) / (totalDays - 1) + Math.sin(i * 0.4) * 4
  );
  const qqqCloses = Array.from({ length: totalDays }, (_, i) =>
    i === 0 ? 400 : i === totalDays - 1 ? 520 : 400 + (120 * i) / (totalDays - 1) + Math.cos(i * 0.35) * 5
  );

  const service = createPortfolioAnalyticsService({
    marketData: makeStubMarketData({
      fetchYahooJson: async (url) => {
        if (url.includes('/SPY')) {
          return {
            status: 200,
            data: {
              chart: {
                result: [
                  {
                    timestamp: yahooTimestamps,
                    indicators: {
                      quote: [{ open: spyCloses, high: spyCloses, low: spyCloses, close: spyCloses, volume: spyCloses }],
                    },
                  },
                ],
              },
            },
          };
        }
        if (url.includes('/QQQ')) {
          return {
            status: 200,
            data: {
              chart: {
                result: [
                  {
                    timestamp: yahooTimestamps,
                    indicators: {
                      quote: [{ open: qqqCloses, high: qqqCloses, low: qqqCloses, close: qqqCloses, volume: qqqCloses }],
                    },
                  },
                ],
              },
            },
          };
        }
        // GLD fails soft
        return { status: 503, data: null };
      },
    }),
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('symbol=BTCUSDT') && url.includes('interval=1d')) {
        return makeJsonResponse(200, btcDailyRaw);
      }
      if (url.includes('symbol=BTCUSDT') && url.includes('interval=1h')) {
        return makeJsonResponse(200, btcDailyRaw.slice(-30));
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => now,
    sleepMs: async () => undefined,
  });

  const res = await service.computePortfolioAnalytics({
    range: '90d',
    holdings: [
      { symbol: 'BTCUSDT', assetType: 'crypto', quantity: 2, avgBuyPrice: 95, currency: 'USD' },
    ],
  });

  assert.ok(res.points.length >= 10);
  const firstPt = res.points[0];
  const lastPt = res.points[res.points.length - 1];

  // Backward-compatible btcReturnPct matches benchmarkReturns.BTC
  assert.equal(firstPt.btcReturnPct, 0);
  assert.equal(firstPt.benchmarkReturns?.BTC, 0);
  assert.equal(firstPt.benchmarkReturns?.SPY, 0);
  assert.equal(firstPt.benchmarkReturns?.QQQ, 0);
  assert.equal(firstPt.benchmarkReturns?.GLD, undefined);
  assert.equal(lastPt.btcReturnPct, lastPt.benchmarkReturns?.BTC);

  assert.ok(res.riskMetrics);
  assert.equal(res.riskMetrics.riskFreeRatePct, 4.25);
  // 100% BTC holding: Jan 1 = 100, May 10 = 150 -> YTD = +50%
  assert.equal(res.riskMetrics.ytdReturnPct, 50);
  assert.equal(res.riskMetrics.byBenchmark.BTC.alphaPct, 0);
  assert.equal(res.riskMetrics.byBenchmark.BTC.beta, 1);
  assert.ok(res.riskMetrics.byBenchmark.SPY.benchmarkReturnPct !== null);
  assert.ok(res.riskMetrics.byBenchmark.QQQ.benchmarkReturnPct !== null);
  // Failed GLD benchmark degrades cleanly to nulls without warnings
  assert.equal(res.riskMetrics.byBenchmark.GLD.benchmarkReturnPct, null);
  assert.equal(res.riskMetrics.byBenchmark.GLD.alphaPct, null);
  assert.equal(res.riskMetrics.byBenchmark.GLD.beta, null);
});
