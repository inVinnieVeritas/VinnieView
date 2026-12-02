import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAiMarketRecapPrompt,
  computeApproachingAlerts,
  computePeriodChangePctFromDailyBars,
  computePortfolioBriefSummary,
  computeWatchlistMovers,
  DEFAULT_MARKET_BRIEF_SETTINGS,
  FALLBACK_BRIEF_GEMINI_MODEL,
  formatTelegramMarketBriefHtml,
  generateGeminiMarketRecap,
  getBrusselsDayOfWeek,
  PRIMARY_BRIEF_GEMINI_MODEL,
  sanitizeMarketBriefSettings,
  shouldRunMarketBrief,
  type BriefAlertInput,
  type MarketBriefPayload,
} from './marketBrief.ts';

test('sanitizeMarketBriefSettings applies defaults and validates fields', () => {
  assert.deepEqual(sanitizeMarketBriefSettings(null), DEFAULT_MARKET_BRIEF_SETTINGS);

  const sanitized = sanitizeMarketBriefSettings({
    cadence: 'weekly',
    dayOfWeek: 'SUNDAY',
    includePortfolioPnl: false,
    includeWatchlistMovers: true,
    includeApproachingAlerts: true,
    approachingThresholdPct: 5,
    includeAiRecap: false,
  });

  assert.deepEqual(sanitized, {
    cadence: 'weekly',
    dayOfWeek: 'sunday',
    includePortfolioPnl: false,
    includeWatchlistMovers: true,
    includeApproachingAlerts: true,
    approachingThresholdPct: 5,
    includeAiRecap: false,
  });

  const invalid = sanitizeMarketBriefSettings({
    cadence: 'monthly',
    dayOfWeek: 'funday',
    approachingThresholdPct: 12,
  });
  assert.equal(invalid.cadence, 'off');
  assert.equal(invalid.dayOfWeek, 'saturday');
  assert.equal(invalid.approachingThresholdPct, 3);
});

test('shouldRunMarketBrief honors off, daily, weekly Europe/Brussels day, and force override', () => {
  // 2026-04-04T06:00:00Z is Saturday 08:00 in Europe/Brussels
  const saturdayMorning = new Date('2026-04-04T06:00:00Z');
  assert.equal(getBrusselsDayOfWeek(saturdayMorning), 'saturday');

  // Late Friday UTC that is already Saturday in Brussels (CEST = UTC+2 in summer)
  const fridayLateUtcSaturdayBrussels = new Date('2026-04-03T22:30:00Z');
  assert.equal(getBrusselsDayOfWeek(fridayLateUtcSaturdayBrussels), 'saturday');

  const offRes = shouldRunMarketBrief(
    { ...DEFAULT_MARKET_BRIEF_SETTINGS, cadence: 'off' },
    { now: saturdayMorning }
  );
  assert.equal(offRes.shouldRun, false);
  assert.equal(offRes.reason, 'off');

  const forcedOff = shouldRunMarketBrief(
    { ...DEFAULT_MARKET_BRIEF_SETTINGS, cadence: 'off' },
    { now: saturdayMorning, force: true }
  );
  assert.equal(forcedOff.shouldRun, true);

  const weeklyMatch = shouldRunMarketBrief(
    { ...DEFAULT_MARKET_BRIEF_SETTINGS, cadence: 'weekly', dayOfWeek: 'saturday' },
    { now: fridayLateUtcSaturdayBrussels }
  );
  assert.equal(weeklyMatch.shouldRun, true);

  const weeklyMismatch = shouldRunMarketBrief(
    { ...DEFAULT_MARKET_BRIEF_SETTINGS, cadence: 'weekly', dayOfWeek: 'monday' },
    { now: saturdayMorning }
  );
  assert.equal(weeklyMismatch.shouldRun, false);
  assert.equal(weeklyMismatch.reason, 'not-scheduled-day');

  const dailyRes = shouldRunMarketBrief(
    { ...DEFAULT_MARKET_BRIEF_SETTINGS, cadence: 'daily' },
    { now: saturdayMorning }
  );
  assert.equal(dailyRes.shouldRun, true);
});

test('computePortfolioBriefSummary calculates USD total, unrealized P&L, FX conversion, and winner/loser', () => {
  const holdings = [
    { symbol: 'BTCUSDT', assetType: 'crypto' as const, quantity: 0.5, avgBuyPrice: 60000, currency: 'USD' },
    { symbol: 'ASML.AS', assetType: 'stock' as const, quantity: 10, avgBuyPrice: 900, currency: 'EUR' },
  ];
  const prices = new Map<string, number>([
    ['BTCUSDT', 90000],
    ['ASML.AS', 810],
  ]);
  const fx = new Map<string, number>([['EUR', 1.1]]);

  const summary = computePortfolioBriefSummary(holdings, prices, fx);
  assert.equal(summary.valuedHoldingsCount, 2);
  // BTC: 0.5 * 90000 = 45000 (cost 30000, +15000, +50%)
  // ASML: 10 * 810 * 1.1 = 8910 (cost 9900, -990, -10%)
  assert.equal(Math.round(summary.totalValueUsd), 53910);
  assert.equal(Math.round(summary.totalCostBasisUsd), 39900);
  assert.equal(Math.round(summary.totalUnrealizedPnlUsd), 14010);
  assert.equal(summary.topWinner?.symbol, 'BTCUSDT');
  assert.equal(summary.topLoser?.symbol, 'ASML.AS');
});

test('computePeriodChangePctFromDailyBars and computeWatchlistMovers compute 7d changes and sort movers', () => {
  const dayMs = 24 * 60 * 60 * 1000;
  const start = Date.UTC(2026, 3, 1);
  const bars = Array.from({ length: 10 }, (_, idx) => ({
    timestamp: start + idx * dayMs,
    close: 100 + idx * 5,
  }));

  // Latest bar is idx 9 (day 9). 7 days prior is idx 2 (close = 110). Live price = 165 => +50%
  const pct = computePeriodChangePctFromDailyBars(bars, 165, 7);
  assert.ok(pct !== null && Math.abs(pct - 50) < 0.001);

  const movers = computeWatchlistMovers(
    [
      { symbol: 'BTCUSDT', label: 'BTC/USDT', price: 95000, changePct: 8.2 },
      { symbol: 'ETHUSDT', label: 'ETH/USDT', price: 3200, changePct: 3.1 },
      { symbol: 'NVDA', label: 'NVDA', price: 140, changePct: -4.5 },
      { symbol: 'GC1!', label: 'GC1!', price: 2900, changePct: -1.2 },
    ],
    '7d',
    2
  );
  assert.equal(movers.gainers.length, 2);
  assert.equal(movers.gainers[0].symbol, 'BTCUSDT');
  assert.equal(movers.losers.length, 2);
  assert.equal(movers.losers[0].symbol, 'NVDA');
});

test('computeApproachingAlerts detects both static price and dynamic EMA alerts within threshold', () => {
  const alerts: BriefAlertInput[] = [
    {
      id: 'static-close',
      symbol: 'BTCUSDT',
      alertType: 'price',
      condition: 'above',
      targetPrice: 100000,
      active: true,
      triggeredAt: null,
    },
    {
      id: 'static-far',
      symbol: 'ETHUSDT',
      alertType: 'price',
      condition: 'below',
      targetPrice: 2000,
      active: true,
      triggeredAt: null,
    },
    {
      id: 'ema-close',
      symbol: 'SOLUSDT',
      alertType: 'ema',
      condition: 'crosses_below',
      targetPrice: 0,
      emaPeriod: 200,
      emaTimeframe: '1d',
      emaTriggerOn: 'candle_close',
      active: true,
      triggeredAt: null,
    },
    {
      id: 'already-triggered',
      symbol: 'BTCUSDT',
      alertType: 'price',
      condition: 'above',
      targetPrice: 98000,
      active: false,
      triggeredAt: 1700000000000,
    },
  ];

  const livePrices = new Map<string, number>([
    ['BTCUSDT', 98000], // 2.0% away from 100000
    ['ETHUSDT', 3200], // 60% away from 2000
    ['SOLUSDT', 151.5], // 1.0% away from EMA 150
  ]);
  const emaValues = new Map<string, number>([['ema-close', 150]]);

  const approaching3 = computeApproachingAlerts(alerts, livePrices, emaValues, 3);
  assert.equal(approaching3.length, 2);
  assert.equal(approaching3[0].id, 'ema-close');
  assert.equal(approaching3[1].id, 'static-close');

  const approaching1_5 = computeApproachingAlerts(alerts, livePrices, emaValues, 1.5);
  assert.equal(approaching1_5.length, 1);
  assert.equal(approaching1_5[0].id, 'ema-close');
});

test('generateGeminiMarketRecap uses gemini-4-hydrogen with HIGH thinking and no sampling params, and falls back to gemini-3.5-flash-lite', async () => {
  const samplePayload: MarketBriefPayload = {
    cadence: 'weekly',
    dateLabel: 'Sat, 04 Apr 2026',
    periodLabel: '7d',
    approachingThresholdPct: 3,
    watchlistMovers: {
      periodLabel: '7d',
      totalQuoted: 2,
      gainers: [{ symbol: 'BTCUSDT', label: 'BTC/USDT', price: 95000, changePct: 6.4 }],
      losers: [{ symbol: 'NVDA', label: 'NVDA', price: 132, changePct: -3.2 }],
    },
  };

  const calls: Array<{ url: string; body: Record<string, unknown>; apiKeyHeader: string | null }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const headers = new Headers(init?.headers);
    calls.push({ url, body, apiKeyHeader: headers.get('x-goog-api-key') });

    if (url.includes(PRIMARY_BRIEF_GEMINI_MODEL)) {
      return new Response('model overloaded', { status: 503 });
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: 'Internal reasoning should not leak.' },
                {
                  text: '- BTC/USDT led weekly strength with a +6.40% move to $95,000.\n- NVDA lagged at -3.20%, keeping equity beta cautious.\n- Watch near-term breakout levels across crypto leaders.',
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const result = await generateGeminiMarketRecap(samplePayload, {
    apiKey: 'test-gemini-key',
    fetchImpl: mockFetch,
  });

  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.includes(PRIMARY_BRIEF_GEMINI_MODEL));
  assert.equal(calls[0].apiKeyHeader, 'test-gemini-key');
  const primaryGenConfig = calls[0].body.generationConfig as Record<string, unknown>;
  assert.deepEqual(primaryGenConfig, {
    thinkingConfig: { thinkingLevel: 'HIGH' },
    maxOutputTokens: 2048,
  });
  assert.equal('temperature' in primaryGenConfig, false);
  assert.equal('topP' in primaryGenConfig, false);
  assert.equal('top_p' in primaryGenConfig, false);
  assert.equal('topK' in primaryGenConfig, false);
  assert.equal('top_k' in primaryGenConfig, false);

  assert.ok(calls[1].url.includes(FALLBACK_BRIEF_GEMINI_MODEL));
  const fallbackGenConfig = calls[1].body.generationConfig as Record<string, unknown>;
  assert.equal('temperature' in fallbackGenConfig, false);
  assert.equal(result.model, FALLBACK_BRIEF_GEMINI_MODEL);
  assert.equal(result.bullets?.length, 3);
  assert.ok(!result.bullets?.some((b) => b.includes('Internal reasoning')));

  // Missing API key fails gracefully
  const noKey = await generateGeminiMarketRecap(samplePayload, { apiKey: '' });
  assert.equal(noKey.bullets, null);
  assert.equal(noKey.error, 'missing-gemini-api-key');
});

test('formatTelegramMarketBriefHtml renders only enabled sections and escapes HTML', () => {
  const html = formatTelegramMarketBriefHtml({
    cadence: 'daily',
    dateLabel: 'Sat, 04 Apr 2026',
    periodLabel: '24h',
    approachingThresholdPct: 3,
    portfolio: null,
    watchlistMovers: {
      periodLabel: '24h',
      totalQuoted: 1,
      gainers: [{ symbol: 'BTCUSDT', label: 'BTC/USDT', price: 95000, changePct: 4.25 }],
      losers: [],
    },
    approachingAlerts: [
      {
        id: 'a1',
        symbol: 'BTCUSDT',
        label: 'BTC/USDT',
        alertType: 'ema',
        condition: 'crosses_above',
        currentPrice: 95000,
        referencePrice: 96000,
        distancePct: -1.04,
        absDistancePct: 1.04,
        emaPeriod: 50,
        emaTimeframe: '1d',
      },
    ],
    aiRecapBullets: ['BTC/USDT gained +4.25% & stayed < $96k resistance.'],
  });

  assert.ok(html.includes('VinnieView Daily Market Brief'));
  assert.ok(!html.includes('Portfolio P&amp;L'));
  assert.ok(html.includes('Watchlist Movers (24H)'));
  assert.ok(html.includes('Approaching Alerts (≤ 3%)'));
  assert.ok(html.includes('1D EMA 50'));
  assert.ok(html.includes('&amp; stayed &lt; $96k resistance.'));
});

test('buildAiMarketRecapPrompt synthesizes 3 cross-asset bullets without exposing raw portfolio dollar totals', () => {
  const prompt = buildAiMarketRecapPrompt({
    cadence: 'weekly',
    dateLabel: 'Sat, 04 Apr 2026',
    periodLabel: '7d',
    approachingThresholdPct: 3,
    portfolio: {
      totalValueUsd: 123456.78,
      totalCostBasisUsd: 100000,
      totalUnrealizedPnlUsd: 23456.78,
      totalUnrealizedPnlPct: 23.46,
      valuedHoldingsCount: 2,
      totalHoldingsCount: 2,
      topWinner: {
        symbol: 'IONQ',
        label: 'IONQ',
        valueUsd: 50000,
        costBasisUsd: 35000,
        unrealizedPnlUsd: 15000,
        unrealizedPnlPct: 42.86,
        livePrice: 40,
      },
      topLoser: {
        symbol: 'BTCUSDT',
        label: 'BTC/USDT',
        valueUsd: 73456.78,
        costBasisUsd: 65000,
        unrealizedPnlUsd: 8456.78,
        unrealizedPnlPct: 13.01,
        livePrice: 92000,
      },
      holdings: [],
    },
    watchlistQuotesSnapshot: [
      { symbol: 'IONQ', label: 'IONQ', price: 40, changePct: 14.5 },
      { symbol: 'BTCUSDT', label: 'BTC/USDT', price: 92000, changePct: -2.1 },
    ],
  });

  assert.ok(prompt.includes('strictly 3 concise bullet points'));
  assert.ok(prompt.includes('Do NOT repeat raw portfolio dollar totals'));
  assert.ok(prompt.includes('standard "$" and "%" symbols'));
  assert.equal(prompt.includes('123456.78'), false);
  assert.equal(prompt.includes('23456.78'), false);
});

