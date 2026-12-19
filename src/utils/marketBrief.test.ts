import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAiMarketRecapPrompt,
  computeApproachingAlerts,
  computeBriefSymbolTechnicals,
  computePeriodChangePctFromDailyBars,
  computePortfolioBriefSummary,
  computeWatchlistMovers,
  computeWilderRsi,
  DEFAULT_MARKET_BRIEF_SETTINGS,
  FALLBACK_BRIEF_GEMINI_MODEL,
  formatBrusselsDateLabel,
  formatMarketBriefDateLabel,
  formatTelegramMarketBriefHtml,
  formatTelegramMarketBriefMessages,
  generateGeminiMarketRecap,
  getBrusselsDayOfWeek,
  getMarketBriefDayOfWeek,
  isValidIanaTimeZone,
  MARKET_BRIEF_TIMEZONE,
  PRIMARY_BRIEF_GEMINI_MODEL,
  sanitizeMarketBriefSettings,
  shouldRunMarketBrief,
  type BriefAlertInput,
  type BriefWatchlistQuote,
  type MarketBriefPayload,
} from './marketBrief.ts';

test('sanitizeMarketBriefSettings applies defaults (including depth=basic and timezone=Europe/Brussels) and validates fields', () => {
  assert.deepEqual(sanitizeMarketBriefSettings(null), DEFAULT_MARKET_BRIEF_SETTINGS);
  assert.equal(DEFAULT_MARKET_BRIEF_SETTINGS.depth, 'basic');
  assert.equal(DEFAULT_MARKET_BRIEF_SETTINGS.timezone, MARKET_BRIEF_TIMEZONE);

  // Legacy Firestore doc without timezone falls back safely to Europe/Brussels
  const sanitizedLegacy = sanitizeMarketBriefSettings({
    cadence: 'weekly',
    dayOfWeek: 'SUNDAY',
    depth: 'DETAILED',
    includePortfolioPnl: false,
    includeWatchlistMovers: true,
    includeApproachingAlerts: true,
    approachingThresholdPct: 5,
    includeAiRecap: false,
  });

  assert.deepEqual(sanitizedLegacy, {
    cadence: 'weekly',
    dayOfWeek: 'sunday',
    depth: 'detailed',
    timezone: 'Europe/Brussels',
    includePortfolioPnl: false,
    includeWatchlistMovers: true,
    includeApproachingAlerts: true,
    approachingThresholdPct: 5,
    includeAiRecap: false,
  });

  // Valid custom IANA timezone is preserved
  const customTz = sanitizeMarketBriefSettings({
    cadence: 'daily',
    timezone: '  Asia/Bangkok  ',
  });
  assert.equal(customTz.timezone, 'Asia/Bangkok');
  assert.equal(isValidIanaTimeZone('America/New_York'), true);
  assert.equal(isValidIanaTimeZone('Mars/Olympus_Mons'), false);
  assert.equal(isValidIanaTimeZone(''), false);

  // Invalid or empty timezone falls back to Europe/Brussels
  const invalid = sanitizeMarketBriefSettings({
    cadence: 'monthly',
    dayOfWeek: 'funday',
    depth: 'ultra',
    timezone: 'Not/A_Real_Zone',
    approachingThresholdPct: 12,
  });
  assert.equal(invalid.cadence, 'off');
  assert.equal(invalid.dayOfWeek, 'saturday');
  assert.equal(invalid.depth, 'basic');
  assert.equal(invalid.timezone, 'Europe/Brussels');
  assert.equal(invalid.approachingThresholdPct, 3);

  const emptyTz = sanitizeMarketBriefSettings({ timezone: '   ' });
  assert.equal(emptyTz.timezone, 'Europe/Brussels');
});

test('shouldRunMarketBrief honors off, daily, weekly day in configured timezone, and force override', () => {
  const saturdayMorning = new Date('2026-04-04T06:00:00Z');
  assert.equal(getBrusselsDayOfWeek(saturdayMorning), 'saturday');
  assert.equal(formatBrusselsDateLabel(saturdayMorning), formatMarketBriefDateLabel(saturdayMorning, 'Europe/Brussels'));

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

  // 2026-04-03T18:30:00Z is Friday in Europe/Brussels (20:30 CEST) & America/New_York (14:30 EDT),
  // but already Saturday in Asia/Bangkok (01:30 ICT).
  const bkkSaturdayInstant = new Date('2026-04-03T18:30:00Z');
  assert.equal(getMarketBriefDayOfWeek(bkkSaturdayInstant, 'Europe/Brussels'), 'friday');
  assert.equal(getMarketBriefDayOfWeek(bkkSaturdayInstant, 'Asia/Bangkok'), 'saturday');

  const bkkWeeklyMatch = shouldRunMarketBrief(
    {
      ...DEFAULT_MARKET_BRIEF_SETTINGS,
      cadence: 'weekly',
      dayOfWeek: 'saturday',
      timezone: 'Asia/Bangkok',
    },
    { now: bkkSaturdayInstant }
  );
  assert.equal(bkkWeeklyMatch.shouldRun, true);
  assert.equal(bkkWeeklyMatch.localDay, 'saturday');
  assert.equal(bkkWeeklyMatch.timeZone, 'Asia/Bangkok');

  const nyWeeklyMismatch = shouldRunMarketBrief(
    {
      ...DEFAULT_MARKET_BRIEF_SETTINGS,
      cadence: 'weekly',
      dayOfWeek: 'saturday',
      timezone: 'America/New_York',
    },
    { now: bkkSaturdayInstant }
  );
  assert.equal(nyWeeklyMismatch.shouldRun, false);
  assert.equal(nyWeeklyMismatch.reason, 'not-scheduled-day');
  assert.equal(nyWeeklyMismatch.localDay, 'friday');
  assert.equal(nyWeeklyMismatch.timeZone, 'America/New_York');
});

test('computeWilderRsi and computeBriefSymbolTechnicals calculate RSI(14), EMA 50/200, and trend badges', () => {
  const dayMs = 24 * 60 * 60 * 1000;
  const start = Date.UTC(2025, 0, 1);

  // Monotonic uptrend => RSI 100 and >EMA50/200
  const uptrendBars = Array.from({ length: 240 }, (_, idx) => ({
    timestamp: start + idx * dayMs,
    close: 100 + idx * 0.5,
  }));
  const upRsi = computeWilderRsi(
    uptrendBars.map((b) => b.close),
    14
  );
  assert.ok(upRsi !== null && upRsi > 99);

  const upTech = computeBriefSymbolTechnicals(uptrendBars, 230);
  assert.ok(upTech.rsi14 !== null && upTech.rsi14 > 99);
  assert.ok(upTech.ema50 !== null && upTech.ema200 !== null);
  assert.equal(upTech.emaTrendBadge, '>EMA50/200');

  // Pullback between EMA50 and EMA200 => Between 50/200
  const midPrice = (upTech.ema50! + upTech.ema200!) / 2;
  const midTech = computeBriefSymbolTechnicals(uptrendBars, midPrice);
  assert.equal(midTech.emaTrendBadge, 'Between 50/200');

  // Below both => <EMA50/200
  const lowTech = computeBriefSymbolTechnicals(uptrendBars, 50);
  assert.equal(lowTech.emaTrendBadge, '<EMA50/200');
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
    ['BTCUSDT', 98000],
    ['ETHUSDT', 3200],
    ['SOLUSDT', 151.5],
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
    depth: 'detailed',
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
                  text: [
                    '- Crypto led equities as BTC/USDT outpaced tech beta.',
                    '- Breadth tilted defensive outside digital assets.',
                    '- RSI readings stayed elevated near overbought resistance.',
                    '- Key EMA 50 support around $92,000 remains pivotal.',
                    '- Watch approaching breakout alerts within 2%.',
                  ].join('\n'),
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
  assert.equal(result.model, FALLBACK_BRIEF_GEMINI_MODEL);
  assert.equal(result.bullets?.length, 5);
  assert.ok(!result.bullets?.some((b) => b.includes('Internal reasoning')));

  const noKey = await generateGeminiMarketRecap(samplePayload, { apiKey: '' });
  assert.equal(noKey.bullets, null);
  assert.equal(noKey.error, 'missing-gemini-api-key');
});

test('buildAiMarketRecapPrompt differentiates Basic (3 bullets) vs Detailed (4-5 bullets + technicals) and never leaks portfolio dollar totals', () => {
  const baseData: MarketBriefPayload = {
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
        assetClass: 'stocks',
        valueUsd: 50000,
        costBasisUsd: 35000,
        unrealizedPnlUsd: 15000,
        unrealizedPnlPct: 42.86,
        livePrice: 40,
      },
      topLoser: {
        symbol: 'BTCUSDT',
        label: 'BTC/USDT',
        assetClass: 'crypto',
        valueUsd: 73456.78,
        costBasisUsd: 65000,
        unrealizedPnlUsd: 8456.78,
        unrealizedPnlPct: 13.01,
        livePrice: 92000,
      },
      holdings: [
        {
          symbol: 'IONQ',
          label: 'IONQ',
          assetClass: 'stocks',
          valueUsd: 50000,
          costBasisUsd: 35000,
          unrealizedPnlUsd: 15000,
          unrealizedPnlPct: 42.86,
          livePrice: 40,
          technicals: {
            rsi14: 74.2,
            ema50: 34,
            ema200: 25,
            distEma50Pct: 17.65,
            distEma200Pct: 60.0,
            emaTrendBadge: '>EMA50/200',
          },
        },
      ],
    },
    watchlistQuotesSnapshot: [
      {
        symbol: 'IONQ',
        label: 'IONQ',
        assetClass: 'stocks',
        price: 40,
        changePct: 14.5,
        technicals: {
          rsi14: 74.2,
          ema50: 34,
          ema200: 25,
          distEma50Pct: 17.65,
          distEma200Pct: 60.0,
          emaTrendBadge: '>EMA50/200',
        },
      },
      {
        symbol: 'BTCUSDT',
        label: 'BTC/USDT',
        assetClass: 'crypto',
        price: 92000,
        changePct: -2.1,
        technicals: {
          rsi14: 48.1,
          ema50: 91000,
          ema200: 82000,
          distEma50Pct: 1.1,
          distEma200Pct: 12.2,
          emaTrendBadge: '>EMA50/200',
        },
      },
    ],
  };

  const basicPrompt = buildAiMarketRecapPrompt({ ...baseData, depth: 'basic' });
  assert.ok(basicPrompt.includes('strictly 3 concise bullet points'));
  assert.ok(basicPrompt.includes('NEVER repeat raw portfolio dollar totals'));
  assert.equal(basicPrompt.includes('123456.78'), false);
  assert.equal(basicPrompt.includes('23456.78'), false);

  const detailedPrompt = buildAiMarketRecapPrompt({ ...baseData, depth: 'detailed' });
  assert.ok(detailedPrompt.includes('strictly 4 to 5 concise bullet points'));
  assert.ok(detailedPrompt.includes('rsi14'));
  assert.ok(detailedPrompt.includes('distEma50Pct'));
  assert.equal(detailedPrompt.includes('123456.78'), false);
  assert.equal(detailedPrompt.includes('23456.78'), false);
});

test('formatTelegramMarketBriefMessages renders Detailed roundup grouped by asset class and splits cleanly at 3800 chars', () => {
  const manyQuotes: BriefWatchlistQuote[] = [];
  for (let i = 1; i <= 35; i++) {
    manyQuotes.push({
      symbol: `COIN${i}USDT`,
      label: `COIN${i}/USDT`,
      assetClass: 'crypto',
      price: 100 + i,
      changePct: i % 2 === 0 ? 4.5 : -2.3,
      technicals: {
        rsi14: 55 + (i % 20),
        ema50: 95 + i,
        ema200: 80 + i,
        distEma50Pct: 3.2,
        distEma200Pct: 15.1,
        emaTrendBadge: '>EMA50/200',
      },
    });
  }
  for (let i = 1; i <= 35; i++) {
    manyQuotes.push({
      symbol: `STK${i}`,
      label: `STK${i}`,
      assetClass: 'stocks',
      price: 50 + i,
      changePct: i % 3 === 0 ? -3.1 : 2.2,
      technicals: {
        rsi14: 42 + (i % 25),
        ema50: 55 + i,
        ema200: 45 + i,
        distEma50Pct: -4.1,
        distEma200Pct: 8.5,
        emaTrendBadge: 'Between 50/200',
      },
    });
  }

  const messages = formatTelegramMarketBriefMessages(
    {
      cadence: 'weekly',
      depth: 'detailed',
      dateLabel: 'Sat, 04 Apr 2026',
      periodLabel: '7d',
      approachingThresholdPct: 3,
      portfolio: {
        totalValueUsd: 50000,
        totalCostBasisUsd: 40000,
        totalUnrealizedPnlUsd: 10000,
        totalUnrealizedPnlPct: 25,
        valuedHoldingsCount: 1,
        totalHoldingsCount: 1,
        topWinner: null,
        topLoser: null,
        holdings: [
          {
            symbol: 'BTCUSDT',
            label: 'BTC/USDT',
            assetClass: 'crypto',
            valueUsd: 50000,
            costBasisUsd: 40000,
            unrealizedPnlUsd: 10000,
            unrealizedPnlPct: 25,
            livePrice: 95000,
          },
        ],
      },
      watchlistMovers: computeWatchlistMovers(manyQuotes, '7d', 3),
      watchlistQuotesSnapshot: manyQuotes,
      approachingAlerts: [],
      aiRecapBullets: [
        'Crypto breadth outperformed equities across the 7d window.',
        'Several crypto leaders approach overbought RSI near 70.',
        'Equities cluster between EMA 50 and EMA 200 support.',
        'Watch $95,000 pivot on BTC/USDT for follow-through.',
      ],
    },
    3800
  );

  assert.ok(messages.length >= 2, `Expected split into >=2 messages, got ${messages.length}`);
  for (const msg of messages) {
    assert.ok(msg.length <= 4096, `Message exceeded Telegram 4096 limit: ${msg.length}`);
  }
  const combined = messages.join('\n');
  assert.ok(combined.includes('Watchlist Technical Roundup (7D) — Crypto'));
  assert.ok(combined.includes('Stocks / Indices / Futures (7D)'));
  assert.ok(combined.includes('RSI '));
  assert.ok(combined.includes('&gt;EMA50/200'));
  assert.ok(combined.includes('Between 50/200'));
  assert.ok(combined.includes('Part 2/'));
});

test('formatTelegramMarketBriefHtml renders Basic mode with only enabled sections and escapes HTML', () => {
  const html = formatTelegramMarketBriefHtml({
    cadence: 'daily',
    depth: 'basic',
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
  assert.ok(html.includes('Europe/Brussels'));
  assert.ok(!html.includes('Portfolio P&amp;L'));
  assert.ok(html.includes('Watchlist Movers (24H)'));
  assert.ok(html.includes('Approaching Alerts (≤ 3%)'));
  assert.ok(html.includes('1D EMA 50'));
  assert.ok(html.includes('&amp; stayed &lt; $96k resistance.'));

  const customTzHtml = formatTelegramMarketBriefHtml({
    cadence: 'daily',
    depth: 'basic',
    dateLabel: 'Fri, 03 Apr 2026',
    timezone: 'America/New_York',
    periodLabel: '24h',
    approachingThresholdPct: 3,
  });
  assert.ok(customTzHtml.includes('Fri, 03 Apr 2026 • America/New_York'));
  assert.equal(customTzHtml.includes('Europe/Brussels'), false);
});
