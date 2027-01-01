import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_LEVEL_MAX_SPOT_RATIO,
  AI_LEVEL_MIN_SPOT_RATIO,
  MAX_AI_TA_LEVELS,
  PINNED_AI_LEVEL_COLOR,
  PINNED_AI_LEVEL_DUPLICATE_TOLERANCE,
  PINNED_AI_LEVEL_LINE_WIDTH,
  aggregateDailyToWeeklyCandles,
  buildKeyFactsGroundContext,
  buildPinnedAiLevelDrawing,
  computeEma,
  computeMovingAveragesContext,
  computeSma,
  computeWeeklyCompletedVolumeRatio,
  formatMaDistanceFromSpot,
  formatPinnedAiLevelLabel,
  getKeyFactsCacheKey,
  getUtcWeekStartMs,
  hasMatchingHorizontalDrawing,
  looksLikeRawKeyFactsJson,
  parseKeyFactsTimeframe,
  parseStructuredKeyFactsFromRawText,
  sanitizeStructuredKeyFacts,
  synthesizeKeyFactsSummary,
  type KeyFactsCandle,
} from './keyFacts.ts';
import { sanitizeDrawing } from './storage.ts';
import {
  KEY_FACTS_STORAGE_KEY,
  hasCorruptedCachedKeyFacts,
  loadCachedKeyFacts,
  loadKeyFactsTimeframePreference,
  saveCachedKeyFacts,
  saveKeyFactsTimeframePreference,
} from './tickerDetails.ts';

const DAY_MS = 86_400_000;

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    raw: data,
  };
}

function buildDailySeries(
  days: number,
  startIso: string,
  priceFn: (dayIndex: number) => number,
  volumeFn: (dayIndex: number) => number
): KeyFactsCandle[] {
  const startMs = Date.parse(startIso);
  const out: KeyFactsCandle[] = [];
  for (let i = 0; i < days; i++) {
    const close = priceFn(i);
    const open = i === 0 ? close * 0.995 : priceFn(i - 1);
    const high = Math.max(open, close) * 1.015;
    const low = Math.min(open, close) * 0.985;
    out.push({
      timestamp: startMs + i * DAY_MS,
      open,
      high,
      low,
      close,
      volume: volumeFn(i),
    });
  }
  return out;
}

describe('Key Facts timeframe parsing & weekly aggregation', () => {
  it('validates 1D/1W timeframes cleanly and rejects unsupported intervals', () => {
    assert.deepEqual(parseKeyFactsTimeframe(undefined), { ok: true, timeframe: '1D' });
    assert.deepEqual(parseKeyFactsTimeframe(null), { ok: true, timeframe: '1D' });
    assert.deepEqual(parseKeyFactsTimeframe(''), { ok: true, timeframe: '1D' });
    assert.deepEqual(parseKeyFactsTimeframe('1d'), { ok: true, timeframe: '1D' });
    assert.deepEqual(parseKeyFactsTimeframe(' 1W '), { ok: true, timeframe: '1W' });

    assert.equal(parseKeyFactsTimeframe('4h').ok, false);
    assert.equal(parseKeyFactsTimeframe('15m').ok, false);
    assert.equal(parseKeyFactsTimeframe(7).ok, false);
    assert.equal(getKeyFactsCacheKey(' zecusdt ', '1W'), 'ZECUSDT:1W');
  });

  it('aggregates daily bars into UTC Monday-aligned weekly candles with accurate OHLCV', () => {
    // 2026-01-05 is a Monday UTC
    const mon1 = Date.UTC(2026, 0, 5);
    const daily: KeyFactsCandle[] = [
      { timestamp: mon1, open: 100, high: 110, low: 95, close: 105, volume: 1000 },
      { timestamp: mon1 + 2 * DAY_MS, open: 105, high: 122, low: 101, close: 118, volume: 2500 },
      { timestamp: mon1 + 6 * DAY_MS, open: 118, high: 120, low: 90, close: 112, volume: 1500 }, // Sunday
      // Next UTC week starting Monday 2026-01-12
      { timestamp: mon1 + 7 * DAY_MS, open: 112, high: 130, low: 111, close: 128, volume: 4000 },
    ];

    assert.equal(getUtcWeekStartMs(mon1 + 6 * DAY_MS), mon1);
    const weekly = aggregateDailyToWeeklyCandles(daily);
    assert.equal(weekly.length, 2);
    assert.deepEqual(weekly[0], {
      timestamp: mon1,
      open: 100,
      high: 122,
      low: 90,
      close: 112,
      volume: 5000,
    });
    assert.deepEqual(weekly[1], {
      timestamp: mon1 + 7 * DAY_MS,
      open: 112,
      high: 130,
      low: 111,
      close: 128,
      volume: 4000,
    });
  });

  it('computes 1W volume ratio from the latest COMPLETED UTC week so mid-week volume does not read artificially low', () => {
    const startMon = Date.UTC(2025, 9, 6); // Monday Oct 6, 2025
    const weeklyBars: KeyFactsCandle[] = [];
    // 12 prior completed weeks at 10,000 volume each
    for (let w = 0; w < 12; w++) {
      weeklyBars.push({
        timestamp: startMon + w * 7 * DAY_MS,
        open: 100,
        high: 110,
        low: 95,
        close: 105,
        volume: 10_000,
      });
    }
    // 13th week (latest COMPLETED week): 18,000 volume -> 1.80x
    const latestCompletedWeekStart = startMon + 12 * 7 * DAY_MS;
    weeklyBars.push({
      timestamp: latestCompletedWeekStart,
      open: 105,
      high: 120,
      low: 104,
      close: 118,
      volume: 18_000,
    });
    // 14th week (current IN-PROGRESS Monday morning): tiny 900 volume so far
    const currentWeekStart = startMon + 13 * 7 * DAY_MS;
    weeklyBars.push({
      timestamp: currentWeekStart,
      open: 118,
      high: 119,
      low: 117,
      close: 118.5,
      volume: 900,
    });

    // nowMs is Tuesday of the in-progress 14th week
    const nowMs = currentWeekStart + DAY_MS + 3600_000;
    const ratio = computeWeeklyCompletedVolumeRatio(weeklyBars, nowMs, 12);
    assert.equal(ratio, 1.8);
  });

  it('computes distinct real 1W vs 1D grounding contexts and never leaks daily fallback metrics into 1W', () => {
    // 260 daily bars (~37 weeks) with oscillating wave + steady weekly uptrend
    const dailyBars = buildDailySeries(
      260,
      '2025-04-07T00:00:00Z', // Monday UTC
      (d) => 400 + d * 0.9 + Math.sin(d / 6) * 28,
      (d) => 1_000_000 + (d % 7) * 50_000
    );
    const spot = dailyBars[dailyBars.length - 1].close;
    const lastTs = dailyBars[dailyBars.length - 1].timestamp;

    const ctx1D = buildKeyFactsGroundContext({
      dailyBars,
      timeframe: '1D',
      spotPrice: spot,
      nowMs: lastTs + 3600_000,
    });
    const ctx1W = buildKeyFactsGroundContext({
      dailyBars,
      timeframe: '1W',
      spotPrice: spot,
      nowMs: lastTs + 3600_000,
    });

    assert.equal(ctx1D.timeframe, '1D');
    assert.equal(ctx1W.timeframe, '1W');
    assert.equal(ctx1D.barCount, 260);
    assert.ok(ctx1W.barCount >= 35 && ctx1W.barCount <= 40);
    assert.equal(ctx1D.volumeLabel, 'Vol vs 30d');
    assert.equal(ctx1W.volumeLabel, 'Vol vs 12w');
    assert.ok(ctx1D.rsi14 !== null && ctx1W.rsi14 !== null);
    assert.notEqual(ctx1D.rsi14, ctx1W.rsi14);
    assert.ok(ctx1W.pivot !== null);
    assert.ok(ctx1W.technicalsRating !== null);

    // When dailyBars is empty, clientFallback daily metrics must NOT leak into 1W
    const empty1W = buildKeyFactsGroundContext({
      dailyBars: [],
      timeframe: '1W',
      spotPrice: 650,
      clientFallback: {
        rsi14: 61.2,
        volumeRatio: 1.45,
        technicalsRating: 'Buy',
        supportLevels: [600],
      },
    });
    assert.equal(empty1W.rsi14, null);
    assert.equal(empty1W.volumeRatio, null);
    assert.equal(empty1W.technicalsRating, null);
    assert.deepEqual(empty1W.supportLevels, []);
  });
});

describe('Structured Key Facts sanitization & range bounds', () => {
  it('enforces [0.25x, 3.0x] spot price bounds, deduplicates, caps at 4, sorts, and cleans stale trigger phrasing', () => {
    assert.equal(AI_LEVEL_MIN_SPOT_RATIO, 0.25);
    assert.equal(AI_LEVEL_MAX_SPOT_RATIO, 3.0);
    assert.equal(MAX_AI_TA_LEVELS, 4);

    const rawJson = `\`\`\`json
    {
      "bias": "BULLISH",
      "regime": "**Breakout Setup**",
      "metrics": { "rsi": 99.9, "volumeRatio": 9.9, "rating": "Fake" },
      "levels": [
        { "type": "support", "price": 100, "label": "Too Low", "note": "Below 0.25x" },
        { "type": "target", "price": 2500, "label": "Too High", "note": "Above 3.0x" },
        { "type": "support", "price": -5, "label": "Neg", "note": "Invalid" },
        { "type": "support", "price": 588.3, "label": "Weekly Base", "note": "Prior swing low" },
        { "type": "support", "price": 589.1, "label": "Dup Base", "note": "Within 0.35% duplicate" },
        { "type": "resistance", "price": 965, "label": "Range Ceiling", "note": "Multi-week supply" },
        { "type": "target", "price": 1388, "label": "Measured Move", "note": "Channel expansion" },
        { "type": "support", "price": 420, "label": "Deep Demand", "note": "200W support" },
        { "type": "resistance", "price": 1150, "label": "Fifth Ignored", "note": "Should exceed cap of 4" }
      ],
      "trigger": "ZECUSDT currently trades at $690.50, watch for a daily close above $965 to unlock $1,388. Second sentence ignored."
    }
    \`\`\``;

    const parsed = parseStructuredKeyFactsFromRawText(rawJson, {
      timeframe: '1W',
      spotPrice: 700,
      groundedMetrics: { rsi: 62.4, volumeRatio: 1.38, rating: 'Buy' },
    });

    assert.ok(parsed);
    assert.equal(parsed.timeframe, '1W');
    assert.equal(parsed.bias, 'bullish');
    assert.equal(parsed.regime, 'Breakout Setup');
    // Grounded metrics always override model-hallucinated metrics
    assert.deepEqual(parsed.metrics, { rsi: 62.4, volumeRatio: 1.38, rating: 'Buy' });
    // Exactly 4 valid levels sorted target -> resistance -> support (desc within type)
    assert.equal(parsed.levels.length, 4);
    assert.deepEqual(
      parsed.levels.map((l) => [l.type, l.price]),
      [
        ['target', 1388],
        ['resistance', 965],
        ['support', 588.3],
        ['support', 420],
      ]
    );
    // Stale "currently trades at $690.50," stripped and trimmed to 1 sentence
    assert.equal(parsed.trigger.toLowerCase().includes('trades at'), false);
    assert.equal(parsed.trigger, 'Watch for a daily close above $965 to unlock $1,388.');

    const synthesized = synthesizeKeyFactsSummary(parsed);
    assert.ok(synthesized.startsWith('[1W] Bullish · Breakout Setup.'));
  });

  it('returns null for non-object or malformed JSON inputs', () => {
    assert.equal(sanitizeStructuredKeyFacts(null, { timeframe: '1D' }), null);
    assert.equal(parseStructuredKeyFactsFromRawText('not json at all', { timeframe: '1D' }), null);
  });

  it('enforces directional consistency between bias/regime and bearish Strong Sell / Sell ratings', () => {
    const downtrend = sanitizeStructuredKeyFacts(
      {
        bias: 'bullish',
        regime: 'Pullback',
        levels: [{ type: 'support', price: 55, label: 'Floor', note: 'Prior swing support' }],
        trigger: 'Reclaim $70 to break the daily downtrend.',
      },
      {
        timeframe: '1D',
        spotPrice: 60,
        groundedMetrics: { rsi: 42.5, volumeRatio: 1.1, rating: 'Strong Sell' },
      }
    )!;
    assert.equal(downtrend.bias, 'bearish');
    assert.equal(downtrend.regime, 'Downtrend');

    const oversold = sanitizeStructuredKeyFacts(
      {
        bias: 'bullish',
        regime: 'Bullish Pullback',
        levels: [{ type: 'support', price: 52, label: 'Demand', note: 'Weekly base support' }],
        trigger: 'Hold $52 to attempt an oversold relief bounce.',
      },
      {
        timeframe: '1D',
        spotPrice: 60,
        groundedMetrics: { rsi: 28.4, volumeRatio: 1.4, rating: 'Sell' },
      }
    )!;
    assert.equal(oversold.bias, 'bearish');
    assert.equal(oversold.regime, 'Oversold Bounce');
  });
});

describe('Client Key Facts localStorage cache (SYMBOL:TIMEFRAME + legacy 1D fallback)', () => {
  it('stores 1D and 1W entries independently, reads legacy plain-text entries on 1D only, and persists timeframe preference', () => {
    const store = createMemoryStorage();

    // Seed legacy single-key plain-text entry
    store.setItem(
      KEY_FACTS_STORAGE_KEY,
      JSON.stringify({
        ZECUSDT: {
          symbol: 'ZECUSDT',
          summary: 'Legacy daily ZEC summary text.',
          generatedAt: 1_700_000_000_000,
        },
      })
    );

    // Legacy entry loads as 1D fallback, NOT on 1W
    const legacy1D = loadCachedKeyFacts('ZECUSDT', '1D', store);
    assert.ok(legacy1D);
    assert.equal(legacy1D.timeframe, '1D');
    assert.equal(legacy1D.summary, 'Legacy daily ZEC summary text.');
    assert.equal(legacy1D.structured, undefined);
    assert.equal(loadCachedKeyFacts('ZECUSDT', '1W', store), null);

    // Saving structured 1W entry stores under ZECUSDT:1W without clobbering 1D
    const structured1W = sanitizeStructuredKeyFacts(
      {
        bias: 'bullish',
        regime: 'Compression',
        metrics: { rsi: 54.2, volumeRatio: 1.25, rating: 'Buy' },
        levels: [{ type: 'resistance', price: 965, label: 'Weekly High', note: 'Key cap' }],
        trigger: 'Reclaim $965 on a weekly close for upside continuation.',
      },
      { timeframe: '1W', spotPrice: 700 }
    )!;

    saveCachedKeyFacts(
      'ZECUSDT',
      { timeframe: '1W', structured: structured1W },
      1_700_001_000_000,
      'gemini-test',
      store
    );

    const loaded1W = loadCachedKeyFacts('ZECUSDT', '1W', store);
    assert.ok(loaded1W?.structured);
    assert.equal(loaded1W.timeframe, '1W');
    assert.equal(loaded1W.structured.levels[0].price, 965);

    // Legacy 1D still resolves independently
    const stillLegacy1D = loadCachedKeyFacts('ZECUSDT', '1D', store);
    assert.equal(stillLegacy1D?.summary, 'Legacy daily ZEC summary text.');

    // Timeframe preference defaults to 1D and persists 1W
    assert.equal(loadKeyFactsTimeframePreference(store), '1D');
    saveKeyFactsTimeframePreference('1W', store);
    assert.equal(loadKeyFactsTimeframePreference(store), '1W');
  });

  it('detects and rejects corrupted truncated raw-JSON cache entries and self-heals on refresh', () => {
    const truncatedRawJson =
      '{"bias":"bullish","regime":"Macro Uptrend","levels":[{"type":"resistance","price":108500,"label":"ATH';
    const fencedTruncatedJson = '```json\n{\n  "bias": "bearish",\n  "levels": [';

    // Detector flags raw/truncated JSON fragments but permits legitimate legacy plain-text summaries
    assert.equal(looksLikeRawKeyFactsJson(truncatedRawJson), true);
    assert.equal(looksLikeRawKeyFactsJson(fencedTruncatedJson), true);
    assert.equal(looksLikeRawKeyFactsJson('{"levels":[{"price":95000'), true);
    assert.equal(
      looksLikeRawKeyFactsJson('BTCUSDT holds above $90,000 weekly support with constructive momentum.'),
      false
    );
    assert.equal(looksLikeRawKeyFactsJson(''), false);

    // Seed corrupted BTCUSDT:1W entry in localStorage
    const store = createMemoryStorage();
    store.setItem(
      KEY_FACTS_STORAGE_KEY,
      JSON.stringify({
        'BTCUSDT:1W': {
          symbol: 'BTCUSDT',
          timeframe: '1W',
          summary: truncatedRawJson,
          generatedAt: 1_700_000_000_000,
        },
        'BTCUSDT:1D': {
          symbol: 'BTCUSDT',
          timeframe: '1D',
          summary: 'Valid legacy daily Bitcoin summary.',
          generatedAt: 1_700_000_000_000,
        },
      })
    );

    // Corrupted 1W entry is rejected (returns null) and flagged for refresh recovery
    assert.equal(loadCachedKeyFacts('BTCUSDT', '1W', store), null);
    assert.equal(hasCorruptedCachedKeyFacts('BTCUSDT', '1W', store), true);

    // Unrelated valid 1D entry remains intact and unflagged
    const valid1D = loadCachedKeyFacts('BTCUSDT', '1D', store);
    assert.ok(valid1D);
    assert.equal(valid1D.summary, 'Valid legacy daily Bitcoin summary.');
    assert.equal(hasCorruptedCachedKeyFacts('BTCUSDT', '1D', store), false);

    // Refuses to overwrite valid 1D cache with an unstructured raw JSON fragment
    saveCachedKeyFacts(
      'BTCUSDT',
      { timeframe: '1D', summary: truncatedRawJson, structured: null },
      1_700_001_000_000,
      'gemini-test',
      store
    );
    assert.equal(
      loadCachedKeyFacts('BTCUSDT', '1D', store)?.summary,
      'Valid legacy daily Bitcoin summary.'
    );

    // Saving a valid structured 1W entry self-heals the corrupted BTCUSDT:1W cache entry
    const healed1W = sanitizeStructuredKeyFacts(
      {
        bias: 'bullish',
        regime: 'Macro Uptrend',
        levels: [{ type: 'resistance', price: 108500, label: 'Cycle High', note: 'Weekly cap' }],
        trigger: 'Weekly close above $108,500 confirms continuation.',
      },
      { timeframe: '1W', spotPrice: 96000 }
    )!;
    saveCachedKeyFacts(
      'BTCUSDT',
      { timeframe: '1W', structured: healed1W },
      1_700_002_000_000,
      'gemini-test',
      store
    );
    assert.equal(hasCorruptedCachedKeyFacts('BTCUSDT', '1W', store), false);
    const loadedHealed = loadCachedKeyFacts('BTCUSDT', '1W', store);
    assert.ok(loadedHealed?.structured);
    assert.equal(loadedHealed.structured.bias, 'bullish');
  });
});

describe('Pinning AI TA levels into permanent horizontal drawings', () => {
  it('formats compact horizontal-line labels and omits redundant generic type words', () => {
    assert.equal(
      formatPinnedAiLevelLabel('1W', { type: 'resistance', label: 'Key Resistance' }),
      'AI 1W Res · Key Resistance'
    );
    assert.equal(
      formatPinnedAiLevelLabel('1D', { type: 'support', label: 'Pivot Support' }),
      'AI 1D Sup · Pivot Support'
    );
    assert.equal(
      formatPinnedAiLevelLabel('1W', { type: 'target', label: 'Measured Move' }),
      'AI 1W Target · Measured Move'
    );
    assert.equal(
      formatPinnedAiLevelLabel('1D', { type: 'resistance', label: 'Resistance' }),
      'AI 1D Res'
    );
    assert.equal(
      formatPinnedAiLevelLabel('1W', { type: 'support', label: 'Sup' }),
      'AI 1W Sup'
    );
    assert.equal(
      formatPinnedAiLevelLabel('1D', { type: 'target', label: '' }),
      'AI 1D Target'
    );
    assert.equal(
      formatPinnedAiLevelLabel('1W', { type: 'resistance', label: 'AI 1W Res · Weekly Cap' }),
      'AI 1W Res · Weekly Cap'
    );
  });

  it('builds a valid permanent solid violet horizontalStraightLine drawing that passes storage sanitization', () => {
    assert.equal(PINNED_AI_LEVEL_COLOR, '#c084fc');
    assert.equal(PINNED_AI_LEVEL_LINE_WIDTH, 1);

    const drawing = buildPinnedAiLevelDrawing({
      timeframe: '1W',
      level: { type: 'resistance', price: 965.5, label: 'Key Resistance' },
      id: 'drw_pin_test_1',
      anchorTimestamp: 1_760_000_000_000,
    });
    assert.ok(drawing);
    assert.equal(drawing.id, 'drw_pin_test_1');
    assert.equal(drawing.name, 'horizontalStraightLine');
    assert.deepEqual(drawing.points, [{ timestamp: 1_760_000_000_000, value: 965.5 }]);
    assert.deepEqual(drawing.styles, {
      color: '#c084fc',
      lineStyle: 'solid',
      lineWidth: 1,
    });
    assert.equal(drawing.lock, false);
    assert.equal(drawing.extendData, 'AI 1W Res · Key Resistance');

    // Must survive the standard persistence/Firestore sanitizer intact
    const sanitized = sanitizeDrawing(drawing);
    assert.deepEqual(sanitized, drawing);

    // Invalid prices return null
    assert.equal(
      buildPinnedAiLevelDrawing({
        timeframe: '1D',
        level: { type: 'support', price: 0, label: 'Zero' },
      }),
      null
    );
    assert.equal(
      buildPinnedAiLevelDrawing({
        timeframe: '1D',
        level: { type: 'support', price: Number.NaN, label: 'NaN' },
      }),
      null
    );
  });

  it('detects existing horizontal drawings within 0.05% tolerance and ignores non-horizontal shapes', () => {
    assert.equal(PINNED_AI_LEVEL_DUPLICATE_TOLERANCE, 0.0005);

    const drawings = [
      {
        name: 'segment' as const,
        points: [
          { value: 1000 },
          { value: 1050 },
        ],
      },
      {
        name: 'horizontalStraightLine' as const,
        points: [{ value: 1000.4 }], // +0.04% from 1000 -> matches
      },
      {
        name: 'horizontalRayLine' as const,
        points: [{ value: 500.2 }], // +0.04% from 500 -> matches
      },
    ];

    // Exact and within 0.05% matches across straight line & ray
    assert.equal(hasMatchingHorizontalDrawing(drawings, 1000), true);
    assert.equal(hasMatchingHorizontalDrawing(drawings, 500), true);

    // Non-horizontal drawing at 1050 must NOT trigger duplicate detection
    assert.equal(hasMatchingHorizontalDrawing(drawings, 1050), false);

    // Outside 0.05% tolerance (e.g., dragged away to 1002 vs 1000 = 0.2%) re-enables pinning
    assert.equal(hasMatchingHorizontalDrawing(drawings, 1002), false);
    assert.equal(hasMatchingHorizontalDrawing([], 1000), false);
  });
});

describe('Key Facts EMA 21/50/200 & SMA 20/50/200 technical context', () => {
  it('computes exact SMA(N) arithmetic mean and SMA-seeded EMA(N) with k = 2 / (N + 1) on 1D and 1W candles', () => {
    // Verify exact textbook math on a small series first
    const small = [10, 11, 12, 13, 14];
    assert.equal(computeSma(small, 3), 13); // (12 + 13 + 14) / 3
    // EMA(3): seed SMA(3) of [10,11,12] = 11; k = 2/4 = 0.5 -> step 13 => 12 -> step 14 => 13
    assert.equal(computeEma(small, 3), 13);
    assert.equal(computeSma(small, 6), null);
    assert.equal(computeEma(small, 6), null);

    // 220 daily bars in a steady uptrend -> all 6 MAs available on 1D with bullish stack
    const daily220 = buildDailySeries(
      220,
      '2025-01-06T00:00:00Z',
      (d) => 100 + d * 0.5,
      () => 500_000
    );
    const closes = daily220.map((b) => b.close);
    const spot1D = closes[closes.length - 1]; // 100 + 219 * 0.5 = 209.5

    // Independent reference calculation for SMA(20), SMA(50), SMA(200), EMA(21), EMA(50), EMA(200)
    const refSma = (vals: number[], n: number) =>
      vals.slice(-n).reduce((s, v) => s + v, 0) / n;
    const refEma = (vals: number[], n: number) => {
      const k = 2 / (n + 1);
      let ema = vals.slice(0, n).reduce((s, v) => s + v, 0) / n;
      for (let i = n; i < vals.length; i++) ema = (vals[i] - ema) * k + ema;
      return ema;
    };

    const ctx1D = buildKeyFactsGroundContext({
      dailyBars: daily220,
      timeframe: '1D',
      spotPrice: spot1D,
      nowMs: daily220[daily220.length - 1].timestamp + 3600_000,
    });
    const ma1D = ctx1D.movingAverages;

    assert.equal(ma1D.available.length, 6);
    assert.equal(ma1D.sma20, Number(refSma(closes, 20).toFixed(2)));
    assert.equal(ma1D.sma50, Number(refSma(closes, 50).toFixed(2)));
    assert.equal(ma1D.sma200, Number(refSma(closes, 200).toFixed(2)));
    assert.equal(ma1D.ema21, Number(refEma(closes, 21).toFixed(2)));
    assert.equal(ma1D.ema50, Number(refEma(closes, 50).toFixed(2)));
    assert.equal(ma1D.ema200, Number(refEma(closes, 200).toFixed(2)));
    assert.ok(ma1D.stackSummary?.includes('Bullish stack'));
    assert.ok(ma1D.stackSummary?.includes('EMA 21 > EMA 50 > EMA 200'));

    // 220 weekly bars (1540 daily bars) in a downtrend -> all 6 MAs available on 1W with bearish stack
    const dailyFor220Weeks = buildDailySeries(
      220 * 7,
      '2021-10-04T00:00:00Z', // Monday UTC
      (d) => 1200 - d * 0.5,
      () => 1_000_000
    );
    const spot1W = dailyFor220Weeks[dailyFor220Weeks.length - 1].close;
    const ctx1W = buildKeyFactsGroundContext({
      dailyBars: dailyFor220Weeks,
      timeframe: '1W',
      spotPrice: spot1W,
      nowMs: dailyFor220Weeks[dailyFor220Weeks.length - 1].timestamp + 3600_000,
    });
    assert.equal(ctx1W.barCount, 220);
    assert.equal(ctx1W.movingAverages.available.length, 6);
    assert.ok(ctx1W.movingAverages.ema200 !== null && ctx1W.movingAverages.sma200 !== null);
    assert.ok(ctx1W.movingAverages.stackSummary?.includes('Bearish stack'));
    assert.ok(ctx1W.movingAverages.stackSummary?.includes('EMA 21 < EMA 50 < EMA 200'));
  });

  it('returns null and omits long MA periods when fewer than N bars exist (e.g., <200 weeks on newer assets)', () => {
    // Only 15 bars -> no MA period available
    const bars15 = buildDailySeries(15, '2026-01-05T00:00:00Z', (d) => 50 + d, () => 10_000);
    const ma15 = computeMovingAveragesContext(bars15, 64);
    assert.equal(ma15.sma20, null);
    assert.equal(ma15.ema21, null);
    assert.equal(ma15.sma50, null);
    assert.equal(ma15.ema50, null);
    assert.equal(ma15.sma200, null);
    assert.equal(ma15.ema200, null);
    assert.deepEqual(ma15.available, []);
    assert.equal(ma15.stackSummary, null);

    // 75 weekly candles (525 daily bars) -> 20/21/50 available, 200W strictly null
    const dailyFor75Weeks = buildDailySeries(
      75 * 7,
      '2024-07-01T00:00:00Z',
      (d) => 0.45 - d * 0.0005,
      () => 1_000_000
    );
    const spot = dailyFor75Weeks[dailyFor75Weeks.length - 1].close;
    const ctx1W = buildKeyFactsGroundContext({
      dailyBars: dailyFor75Weeks,
      timeframe: '1W',
      spotPrice: spot,
      nowMs: dailyFor75Weeks[dailyFor75Weeks.length - 1].timestamp + 3600_000,
    });
    assert.equal(ctx1W.barCount, 75);
    assert.ok(ctx1W.movingAverages.sma20 !== null);
    assert.ok(ctx1W.movingAverages.ema21 !== null);
    assert.ok(ctx1W.movingAverages.sma50 !== null);
    assert.ok(ctx1W.movingAverages.ema50 !== null);
    assert.equal(ctx1W.movingAverages.sma200, null);
    assert.equal(ctx1W.movingAverages.ema200, null);
    assert.deepEqual(
      ctx1W.movingAverages.available.map((m) => m.label),
      ['EMA 21', 'EMA 50', 'SMA 20', 'SMA 50']
    );
  });

  it('formats MA price values and percentage distance from spot accurately across price scales', () => {
    // Low-price crypto examples matching prompt spec
    const spot = 0.1889;
    const ema50 = formatMaDistanceFromSpot('EMA 50', 0.2134, spot);
    assert.equal(ema50.distancePct, 13.0);
    assert.equal(ema50.formatted, 'EMA 50: $0.2134 (+13.0% above spot)');

    const sma200 = formatMaDistanceFromSpot('SMA 200', 0.4547, spot);
    assert.equal(sma200.distancePct, 140.7);
    assert.equal(sma200.formatted, 'SMA 200: $0.4547 (+140.7% above spot)');

    // Below-spot MA on large-cap asset
    const btcEma21 = formatMaDistanceFromSpot('EMA 21', 90_000, 100_000);
    assert.equal(btcEma21.distancePct, -10.0);
    assert.equal(btcEma21.formatted, 'EMA 21: $90,000.00 (-10.0% below spot)');

    // At-spot MA
    const atSpot = formatMaDistanceFromSpot('SMA 20', 50, 50);
    assert.equal(atSpot.distancePct, 0);
    assert.equal(atSpot.formatted, 'SMA 20: $50.00 (0.0% at spot)');
  });
});
