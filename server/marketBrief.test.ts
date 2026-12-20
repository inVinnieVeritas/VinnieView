import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMarketBriefService,
  sanitizeBriefActiveAlerts,
  type MarketBriefMarketDataDeps,
} from './marketBrief.ts';
import type { DexQuoteRecord, OhlcBarRecord, TickerSnapshot } from './marketData.ts';
import { DEFAULT_MARKET_BRIEF_SETTINGS } from '../src/utils/marketBrief.ts';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeStubMarketData(
  overrides: Partial<MarketBriefMarketDataDeps> = {}
): MarketBriefMarketDataDeps {
  return {
    dexQuoteCache: new Map<string, { quote: DexQuoteRecord; cachedAt: number }>(),
    getBinanceTradingDaySnapshots: async () => new Map<string, TickerSnapshot>(),
    getBinanceTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    getKrakenTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    getKucoinTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    getKucoinUtcDayOpen: async () => null,
    getOkxTickerSnapshots: async () => new Map<string, TickerSnapshot>(),
    getDexUtcDayOpen: async () => null,
    fetchYahooStockQuote: async () => null,
    ...overrides,
  };
}

test('sanitizeBriefActiveAlerts validates static/EMA alerts and drops inactive or triggered rows', () => {
  const result = sanitizeBriefActiveAlerts([
    {
      id: 'a1',
      symbol: 'BTCUSDT',
      alertType: 'price',
      condition: 'above',
      targetPrice: 90000,
      active: true,
      triggeredAt: null,
    },
    {
      id: 'a2',
      symbol: 'ETHUSDT',
      alertType: 'ema',
      condition: 'crosses_above',
      emaPeriod: 50,
      emaTimeframe: '4h',
      emaTriggerOn: 'live_price',
      active: true,
      triggeredAt: null,
    },
    {
      id: 'a3-triggered',
      symbol: 'SOLUSDT',
      alertType: 'price',
      condition: 'above',
      targetPrice: 200,
      active: true,
      triggeredAt: 1700000000000,
    },
    {
      id: 'a4-bad-ema',
      symbol: 'BTCUSDT',
      alertType: 'ema',
      condition: 'crosses_above',
      emaPeriod: 1,
      active: true,
      triggeredAt: null,
    },
  ]);

  assert.equal(result.length, 2);
  assert.equal(result[0].id, 'a1');
  assert.equal(result[0].alertType, 'price');
  assert.equal(result[1].id, 'a2');
  assert.equal(result[1].emaTimeframe, '4h');
  assert.equal(result[1].emaTriggerOn, 'live_price');
});

test('fetchMarketBriefQuotes fans out across Binance fallback, DEX cache/DexScreener/GeckoTerminal, KuCoin UTC open, Ratio, and Yahoo', async () => {
  const now = 1_750_000_000_000;
  const dexCachedSym = 'DEX:solana:AAA:0x1111111111111111111111111111111111111111';
  const dexDsSym = 'DEX:solana:BBB:0x2222222222222222222222222222222222222222';
  const dexGtSym = 'DEX:solana:CCC:0x3333333333333333333333333333333333333333';

  const dexQuoteCache = new Map<string, { quote: DexQuoteRecord; cachedAt: number }>([
    [
      dexCachedSym,
      {
        cachedAt: now - 1000,
        quote: { symbol: dexCachedSym, price: 1.5, changePct: 12.5, updatedAt: now - 1000 },
      },
    ],
  ]);

  const service = createMarketBriefService({
    marketData: makeStubMarketData({
      dexQuoteCache,
      getBinanceTradingDaySnapshots: async () =>
        new Map([['BTCUSDT', { price: 100000, change24h: 3.2, volume24h: 1 }]]),
      getBinanceTickerSnapshots: async () =>
        new Map([['ETHUSDT', { price: 3500, change24h: 1.8, volume24h: 1 }]]),
      getKucoinTickerSnapshots: async () =>
        new Map([['TAO-USDT', { price: 550, change24h: 5, volume24h: 1 }]]),
      getKucoinUtcDayOpen: async () => 500, // => +10% UTC daily change
      fetchYahooStockQuote: async () => ({
        symbol: 'AAPL',
        price: 210,
        previousClose: 205.68,
        currency: 'USD',
        changePct: 2.1,
        updatedAt: now,
      }),
    }),
    fetchRatioQuotes: async () => ({
      'RATIO:ETHUSDT/BTCUSDT': {
        symbol: 'RATIO:ETHUSDT/BTCUSDT',
        price: 0.035,
        changePct: -1.2,
        updatedAt: now,
      },
    }),
    getLiveFxRateToUsd: async () => ({ rate: 1, live: true }),
    fetchAlertTimeframeBars: async () => [],
    sendTelegramMessage: async () => ({ ok: true, configured: true }),
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('dexscreener')) {
        return makeJsonResponse(200, {
          pairs: [
            {
              pairAddress: '0x2222222222222222222222222222222222222222',
              priceUsd: '2.5',
              priceChange: { h24: 8.5 },
            },
          ],
        });
      }
      if (url.includes('geckoterminal')) {
        return makeJsonResponse(200, {
          data: {
            attributes: {
              base_token_price_usd: '4.2',
              price_change_percentage: { h24: '-3.1' },
            },
          },
        });
      }
      return makeJsonResponse(404, {});
    },
    nowMs: () => now,
  });

  const quotes = await service.fetchMarketBriefQuotes([
    'BTCUSDT',
    'ETHUSDT',
    'KUCOIN:TAO-USDT',
    dexCachedSym,
    dexDsSym,
    dexGtSym,
    'AAPL',
    'RATIO:ETHUSDT/BTCUSDT',
  ]);

  assert.equal(quotes.get('BTCUSDT')?.price, 100000);
  assert.equal(quotes.get('ETHUSDT')?.price, 3500);
  assert.equal(quotes.get('KUCOIN:TAO-USDT')?.changePct24h, 10);
  assert.equal(quotes.get(dexCachedSym)?.price, 1.5);
  assert.equal(quotes.get(dexDsSym)?.price, 2.5);
  assert.equal(quotes.get(dexGtSym)?.price, 4.2);
  assert.equal(quotes.get('AAPL')?.price, 210);
  assert.equal(quotes.get('RATIO:ETHUSDT/BTCUSDT')?.price, 0.035);
});

test('runMarketBriefCycle orchestrates sections, reuses 1d bars, handles missing Gemini key, and paces Telegram chunks', async () => {
  const barFetches: string[] = [];
  const telegramPayloads: string[] = [];
  const sleeps: number[] = [];

  const dailyBars: OhlcBarRecord[] = Array.from({ length: 60 }, (_, i) => ({
    timestamp: Date.UTC(2026, 2, 1) + i * 86_400_000,
    open: 90 + i,
    high: 92 + i,
    low: 88 + i,
    close: 91 + i,
    volume: 1000,
  }));

  const service = createMarketBriefService({
    marketData: makeStubMarketData({
      getBinanceTradingDaySnapshots: async () =>
        new Map([
          ['BTCUSDT', { price: 150, change24h: 4.2, volume24h: 10 }],
          ['ETHUSDT', { price: 50, change24h: -2.1, volume24h: 10 }],
        ]),
    }),
    fetchRatioQuotes: async () => ({}),
    getLiveFxRateToUsd: async (cur) => ({ rate: cur === 'EUR' ? 1.1 : 1, live: true }),
    fetchAlertTimeframeBars: async (symbol, tf) => {
      barFetches.push(`${symbol}::${tf}`);
      return dailyBars;
    },
    sendTelegramMessage: async (text) => {
      telegramPayloads.push(text);
      return { ok: true, configured: true };
    },
    getGeminiApiKey: () => '',
    sleepMs: async (ms) => {
      sleeps.push(ms);
    },
  });

  const result = await service.runMarketBriefCycle({
    settings: {
      ...DEFAULT_MARKET_BRIEF_SETTINGS,
      cadence: 'daily',
      depth: 'detailed',
      includePortfolioPnl: true,
      includeWatchlistMovers: true,
      includeApproachingAlerts: true,
      includeAiRecap: true,
      approachingThresholdPct: 5,
    },
    watchlist: ['BTCUSDT', 'ETHUSDT'],
    portfolio: [
      { symbol: 'BTCUSDT', assetType: 'crypto', quantity: 2, avgBuyPrice: 100, currency: 'EUR' },
    ],
    activeAlerts: [
      {
        id: 'ema-1',
        symbol: 'BTCUSDT',
        alertType: 'ema',
        condition: 'crosses_above',
        targetPrice: 0,
        emaPeriod: 20,
        emaTimeframe: '1d',
        active: true,
        triggeredAt: null,
      },
      {
        id: 'price-1',
        symbol: 'BTCUSDT',
        alertType: 'price',
        condition: 'above',
        targetPrice: 155,
        active: true,
        triggeredAt: null,
      },
    ],
    brusselsDay: '2026-05-10',
    timestamp: Date.UTC(2026, 4, 10, 8, 0, 0),
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.delivered, true);
  assert.equal(result.body.aiError, 'missing-gemini-api-key');
  assert.equal(telegramPayloads.length, Number(result.body.messageCount));
  assert.equal(sleeps.length, Math.max(0, telegramPayloads.length - 1));
  // BTCUSDT::1d fetched once for detailed technicals and reused by EMA alert
  assert.equal(barFetches.filter((k) => k === 'BTCUSDT::1d').length, 1);

  // Unconfigured Telegram returns HTTP 400
  const unconfiguredService = createMarketBriefService({
    marketData: makeStubMarketData(),
    fetchRatioQuotes: async () => ({}),
    getLiveFxRateToUsd: async () => ({ rate: 1, live: true }),
    fetchAlertTimeframeBars: async () => [],
    sendTelegramMessage: async () => ({
      ok: false,
      configured: false,
      error: 'Telegram not configured',
    }),
    getGeminiApiKey: () => '',
    sleepMs: async () => undefined,
  });

  const failRes = await unconfiguredService.runMarketBriefCycle({
    settings: {
      ...DEFAULT_MARKET_BRIEF_SETTINGS,
      includePortfolioPnl: false,
      includeWatchlistMovers: false,
      includeApproachingAlerts: false,
      includeAiRecap: false,
    },
    watchlist: [],
    portfolio: [],
    activeAlerts: [],
    brusselsDay: '2026-05-10',
    timestamp: Date.UTC(2026, 4, 10, 8, 0, 0),
  });
  assert.equal(failRes.status, 400);
  assert.equal(failRes.body.ok, false);
  assert.equal(failRes.body.configured, false);
});
