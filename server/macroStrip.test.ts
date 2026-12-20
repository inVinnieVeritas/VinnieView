import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MACRO_STRIP_CACHE_TTL_MS,
  createMacroStripService,
  extractPriorTradingDayClose,
  normalizeTreasuryYieldValue,
  type MacroStripMarketDataDeps,
} from './macroStrip.ts';
import type { StockQuoteRecord, TickerSnapshot } from './marketData.ts';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeYahooChart(
  closes: number[],
  opts?: {
    regularMarketPrice?: number;
    chartPreviousClose?: number;
    previousClose?: number;
    timestampsSec?: number[];
    gmtoffset?: number;
  }
) {
  const baseTs = 1_740_000_000;
  const timestamps =
    opts?.timestampsSec ?? closes.map((_, idx) => baseTs + idx * 3600);
  return {
    status: 200,
    data: {
      chart: {
        result: [
          {
            meta: {
              regularMarketPrice: opts?.regularMarketPrice ?? closes[closes.length - 1],
              chartPreviousClose: opts?.chartPreviousClose ?? closes[0] * 0.9,
              ...(opts?.previousClose !== undefined ? { previousClose: opts.previousClose } : {}),
              gmtoffset: opts?.gmtoffset ?? -18000,
            },
            timestamp: timestamps,
            indicators: {
              quote: [{ close: closes }],
            },
          },
        ],
      },
    },
  };
}

test('extractPriorTradingDayClose derives yesterday session close from exchange-local day bars', () => {
  // Day 1 (UTC 2026-05-06): 14:00, 15:00, 16:00 EST -> last close = 590.50
  // Day 2 (UTC 2026-05-07): 10:00, 11:00 EST -> closes = 595.00, 598.25
  const day1Base = Date.UTC(2026, 4, 6, 18, 0, 0) / 1000;
  const day2Base = Date.UTC(2026, 4, 7, 14, 0, 0) / 1000;
  const timestamps = [
    day1Base,
    day1Base + 3600,
    day1Base + 7200,
    day2Base,
    day2Base + 3600,
  ];
  const closes = [588.0, 589.2, 590.5, 595.0, 598.25];
  assert.equal(extractPriorTradingDayClose(timestamps, closes, -18000), 590.5);
  assert.equal(extractPriorTradingDayClose([day2Base], [595.0], -18000), null);

  // Treasury yield normalization handles both direct % (4.32) and legacy 10x scale (43.2)
  assert.equal(normalizeTreasuryYieldValue(4.32), 4.32);
  assert.equal(normalizeTreasuryYieldValue(43.2), 4.32);
});

test('createMacroStripService aggregates all 6 items with accurate 1-session change, 10Y bps, TTL caching, and in-flight dedup', async () => {
  let clock = 1_750_000_000_000;
  let binanceSnapshotCalls = 0;
  let binanceKlineCalls = 0;
  let yahooQuoteCalls = 0;
  let yahooChartCalls = 0;

  const yahooQuotes: Record<string, StockQuoteRecord> = {
    SPY: { symbol: 'SPY', price: 600, previousClose: 594, changePct: 1.01, currency: 'USD', updatedAt: clock },
    QQQ: { symbol: 'QQQ', price: 520, previousClose: 515, changePct: 0.97, currency: 'USD', updatedAt: clock },
    GLD: { symbol: 'GLD', price: 248, previousClose: 250, changePct: -0.8, currency: 'USD', updatedAt: clock },
    'DX-Y.NYB': { symbol: 'DX-Y.NYB', price: 106.5, previousClose: 107.0, changePct: -0.47, currency: 'USD', updatedAt: clock },
    '^TNX': { symbol: '^TNX', price: 4.35, previousClose: 4.308, changePct: 0.97, currency: 'USD', updatedAt: clock },
  };

  const marketData: MacroStripMarketDataDeps = {
    getBinanceTradingDaySnapshots: async () => {
      binanceSnapshotCalls += 1;
      const map = new Map<string, TickerSnapshot>();
      map.set('BTCUSDT', {
        price: 96_000,
        change24h: 2.5,
        utcDayOpen: 93_658.54,
      });
      return map;
    },
    fetchYahooStockQuote: async (sym) => {
      yahooQuoteCalls += 1;
      return yahooQuotes[sym] ?? null;
    },
    fetchYahooJson: async (url) => {
      yahooChartCalls += 1;
      // Intentionally pass a wildly different chartPreviousClose (5d ago) to prove we don't blindly use it
      if (url.includes('SPY')) return makeYahooChart([585, 594, 598, 600], { chartPreviousClose: 550 });
      if (url.includes('QQQ')) return makeYahooChart([505, 515, 518, 520], { chartPreviousClose: 470 });
      if (url.includes('GLD')) return makeYahooChart([252, 250, 249, 248], { chartPreviousClose: 230 });
      if (url.includes('DX-Y.NYB')) return makeYahooChart([107.2, 107.0, 106.8, 106.5], { chartPreviousClose: 103 });
      if (url.includes('%5ETNX')) return makeYahooChart([4.25, 4.308, 4.33, 4.35], { chartPreviousClose: 4.0 });
      return { status: 404, data: null };
    },
  };

  const service = createMacroStripService({
    marketData,
    fetchImpl: async () => {
      binanceKlineCalls += 1;
      const rows = [93_800, 94_500, 95_200, 96_000].map((c, idx) => [
        clock - (3 - idx) * 3_600_000,
        String(c),
        String(c),
        String(c),
        String(c),
        '10',
      ]);
      return makeJsonResponse(200, rows);
    },
    nowMs: () => clock,
  });

  // Concurrent calls share a single in-flight refresh
  const [r1, r2] = await Promise.all([service.getMacroStrip(), service.getMacroStrip()]);
  assert.equal(r1.items.length, 6);
  assert.equal(r1.partial, false);
  assert.equal(r1.cached, false);
  assert.equal(r2.items.length, 6);
  assert.equal(binanceSnapshotCalls, 1);
  assert.equal(binanceKlineCalls, 1);
  assert.equal(yahooQuoteCalls, 5);
  assert.equal(yahooChartCalls, 5);

  const byId = Object.fromEntries(r1.items.map((item) => [item.id, item]));
  assert.equal(byId.BTC.chartSymbol, 'BTCUSDT');
  assert.equal(byId.BTC.price, 96000);
  assert.equal(byId.BTC.changePct, 2.5);
  assert.equal(byId.BTC.sparkline.length, 4);

  // SPY 1-session change uses previousClose=594 (NOT chartPreviousClose=550!) -> +1.01%
  assert.equal(byId.SPY.chartSymbol, 'SPY');
  assert.equal(byId.SPY.previousClose, 594);
  assert.equal(byId.SPY.changePct, 1.01);

  // DXY & US10Y are non-chartable macro references
  assert.equal(byId.DXY.chartSymbol, null);
  assert.equal(byId.DXY.displayFormat, 'index');
  assert.equal(byId.US10Y.chartSymbol, null);
  assert.equal(byId.US10Y.displayFormat, 'yield');
  assert.equal(byId.US10Y.changeUnit, 'bps');
  assert.equal(byId.US10Y.price, 4.35);
  // (4.35 - 4.308) * 100 = +4.2 bps
  assert.equal(byId.US10Y.changeBps, 4.2);

  // Within TTL -> returns cached response with zero extra upstream calls
  clock += MACRO_STRIP_CACHE_TTL_MS - 1_000;
  const cachedRes = await service.getMacroStrip();
  assert.equal(cachedRes.cached, true);
  assert.equal(yahooQuoteCalls, 5);

  // After TTL expires -> refreshes upstream
  clock += 2_000;
  const refreshedRes = await service.getMacroStrip();
  assert.equal(refreshedRes.cached, false);
  assert.equal(yahooQuoteCalls, 10);
});

test('createMacroStripService isolates partial upstream failures and falls back to stale cache or intraday prior-session close', async () => {
  let clock = 1_750_000_000_000;
  let failDxy = false;

  const day1Ts = Date.UTC(2026, 4, 6, 19, 0, 0) / 1000;
  const day2Ts = Date.UTC(2026, 4, 7, 15, 0, 0) / 1000;

  const marketData: MacroStripMarketDataDeps = {
    getBinanceTradingDaySnapshots: async () => new Map([['BTCUSDT', { price: 95_000, change24h: 1.2 }]]),
    // Return null for SPY quote to verify fallback derives prior-day close from 1h bars (NOT chartPreviousClose)
    fetchYahooStockQuote: async (sym) => {
      if (sym === 'SPY') return null;
      if (sym === 'DX-Y.NYB' && failDxy) throw new Error('Yahoo timeout');
      if (sym === 'QQQ') return null;
      return { symbol: sym, price: 100, previousClose: 99, changePct: 1.01, currency: 'USD', updatedAt: clock };
    },
    fetchYahooJson: async (url) => {
      if (url.includes('SPY')) {
        return makeYahooChart([590, 592, 600], {
          timestampsSec: [day1Ts - 3600, day1Ts, day2Ts],
          regularMarketPrice: 600,
          chartPreviousClose: 500, // 5d ago — must NOT be used!
          gmtoffset: -18000,
        });
      }
      if (url.includes('QQQ')) {
        return { status: 503, data: null };
      }
      if (url.includes('DX-Y.NYB') && failDxy) {
        return { status: 503, data: null };
      }
      return makeYahooChart([98, 99, 100]);
    },
  };

  const service = createMacroStripService({
    marketData,
    fetchImpl: async () => makeJsonResponse(200, []),
    nowMs: () => clock,
  });

  // First fetch: QQQ unavailable, SPY derived from prior-day 1h close (592 -> 600 = +1.35%), DXY ok
  const res1 = await service.getMacroStrip();
  assert.equal(res1.partial, true);
  const byId1 = Object.fromEntries(res1.items.map((item) => [item.id, item]));
  assert.equal(byId1.QQQ.status, 'unavailable');
  assert.equal(byId1.QQQ.price, null);
  assert.equal(byId1.SPY.status, 'ok');
  assert.equal(byId1.SPY.previousClose, 592);
  assert.equal(byId1.SPY.changePct, 1.35);
  assert.equal(byId1.DXY.status, 'ok');
  assert.equal(byId1.DXY.price, 100);

  // Second fetch after TTL with DXY failing -> DXY degrades to stale last known good item
  failDxy = true;
  clock += MACRO_STRIP_CACHE_TTL_MS + 1;
  const res2 = await service.getMacroStrip();
  const byId2 = Object.fromEntries(res2.items.map((item) => [item.id, item]));
  assert.equal(byId2.DXY.status, 'stale');
  assert.equal(byId2.DXY.price, 100);
});
