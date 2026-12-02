import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeDrawing } from './storage';
import { cloneDrawingWithOffset } from './drawingHistory';

if (typeof globalThis.window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    value: { navigator: { userAgent: 'node' } },
    configurable: true,
  });
}

const {
  computeFibonacciLevels,
  computeMeasureMetrics,
  EMOJI_CATEGORIES,
  formatChartAlertBadgeText,
  formatMeasureElapsed,
} = await import('./customOverlays');

describe('Custom overlay utilities (emojiMarker, measureTool, fibonacciLine)', () => {
  it('includes all curated emoji categories with expected symbols', () => {
    assert.equal(EMOJI_CATEGORIES.length, 3);
    assert.equal(EMOJI_CATEGORIES[0].label, 'Symbols & Flags');
    assert.ok(EMOJI_CATEGORIES[0].items.includes('🚀'));
    assert.ok(EMOJI_CATEGORIES[0].items.includes('🏁'));
    assert.equal(EMOJI_CATEGORIES[1].label, 'Gestures & Smileys');
    assert.ok(EMOJI_CATEGORIES[1].items.includes('👍'));
    assert.equal(EMOJI_CATEGORIES[2].label, 'Currency & Finance');
    assert.ok(EMOJI_CATEGORIES[2].items.includes('💰'));
    assert.ok(EMOJI_CATEGORIES[2].items.includes('🐂'));
  });

  it('sanitizes valid emojiMarker drawings and rejects measureTool from persistence', () => {
    const validEmoji = sanitizeDrawing({
      id: 'drw_emoji_1',
      name: 'emojiMarker',
      points: [{ timestamp: 1700000000000, value: 60000 }],
      styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
      lock: false,
      extendData: { symbol: '🚀', fontSize: 32, color: '#ffffff' },
    });
    assert.ok(validEmoji);
    assert.equal(validEmoji.name, 'emojiMarker');
    assert.deepEqual(validEmoji.extendData, { symbol: '🚀', fontSize: 32, color: '#ffffff' });

    // Cloned emoji preserves independent extendData map
    const cloned = cloneDrawingWithOffset(validEmoji, 50);
    assert.ok(cloned);
    assert.deepEqual(cloned.extendData, { symbol: '🚀', fontSize: 32, color: '#ffffff' });
    assert.notEqual(cloned.extendData, validEmoji.extendData);

    // Invalid emoji without extendData rejected
    const badEmoji = sanitizeDrawing({
      id: 'drw_bad',
      name: 'emojiMarker',
      points: [{ timestamp: 1700000000000, value: 60000 }],
      styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
      lock: false,
    });
    assert.equal(badEmoji, null);

    // Temporary measureTool must never be accepted into serialized drawings
    const measure = sanitizeDrawing({
      id: 'drw_measure',
      name: 'measureTool',
      points: [
        { timestamp: 1700000000000, value: 60000 },
        { timestamp: 1700003600000, value: 61000 },
      ],
      styles: { color: '#089981', lineStyle: 'solid', lineWidth: 2 },
      lock: false,
    });
    assert.equal(measure, null);
  });

  it('computes bullish and bearish measuring tape metrics and elapsed durations', () => {
    assert.equal(formatMeasureElapsed(45 * 60_000), '45m');
    assert.equal(formatMeasureElapsed(14 * 3600_000), '14h');
    assert.equal(formatMeasureElapsed(126 * 24 * 3600_000), '126d');
    assert.equal(formatMeasureElapsed((3 * 24 + 4) * 3600_000), '3d 4h');

    const up = computeMeasureMetrics({
      startValue: 50000,
      endValue: 62450,
      startTimestamp: 1700000000000,
      endTimestamp: 1700000000000 + 126 * 24 * 3600_000,
      startDataIndex: 10,
      endDataIndex: 28,
      pricePrecision: 2,
    });
    assert.equal(up.isUp, true);
    assert.equal(up.barCount, 18);
    assert.equal(up.priceLineText, '+12,450.00 (+24.90%)');
    assert.equal(up.timeLineText, '18 bars, 126d');

    const down = computeMeasureMetrics({
      startValue: 60000,
      endValue: 57000,
      startTimestamp: 1700000000000,
      endTimestamp: 1700000000000 + 14 * 3600_000,
      startDataIndex: 50,
      endDataIndex: 64,
      pricePrecision: 2,
    });
    assert.equal(down.isUp, false);
    assert.equal(down.barCount, 14);
    assert.equal(down.priceLineText, '-3,000.00 (-5.00%)');
    assert.equal(down.timeLineText, '14 bars, 14h');
  });

  it('computes all 7 TradingView Fibonacci retracement levels accurately', () => {
    const levels = computeFibonacciLevels(50000, 60000);
    assert.deepEqual(
      levels.map((l) => l.ratio),
      [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
    );
    assert.equal(levels[0].price, 60000);
    assert.equal(levels[3].price, 55000);
    assert.equal(levels[4].price, 53820);
    assert.equal(levels[6].price, 50000);
  });

  it('formats compact TradingView-style chart alert badges for active and triggered states', () => {
    assert.equal(
      formatChartAlertBadgeText({ condition: 'above', active: true, triggered: false }, 96000, 2),
      'Alert > 96,000.00'
    );
    assert.equal(
      formatChartAlertBadgeText(
        { condition: 'below', active: true, triggered: false, note: 'Support retest' },
        91250.5,
        2
      ),
      'Alert < 91,250.50 · Support retest'
    );
    assert.equal(
      formatChartAlertBadgeText({ condition: 'cross', active: false, triggered: true }, 100.25, 2),
      'Triggered × 100.25'
    );
  });

  it('formats dynamic EMA chart alert badges with timeframe, period, mode, and timeframe mismatch', () => {
    assert.equal(
      formatChartAlertBadgeText(
        {
          alertType: 'ema',
          condition: 'crosses_above',
          active: true,
          triggered: false,
          emaPeriod: 200,
          emaTimeframe: '1d',
          emaTriggerOn: 'candle_close',
          chartInterval: '1d',
        },
        94120.5,
        2
      ),
      '1D EMA 200 ≥ 94,120.50 (Close)'
    );

    assert.equal(
      formatChartAlertBadgeText(
        {
          alertType: 'ema',
          condition: 'within_pct',
          withinPct: 1.5,
          active: true,
          triggered: false,
          emaPeriod: 50,
          emaTimeframe: '1w',
          emaTriggerOn: 'live_price',
          chartInterval: '4h',
        },
        88400,
        2
      ),
      '1W EMA 50 ±1.5% 88,400.00 (Live) · Chart 4h'
    );
  });
});
