import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultIndicators } from './storage';
import {
  areOverlayLegendSnapshotsEqual,
  buildEmptyCanvasIndicatorTooltip,
  computeOhlcvHeaderClearancePx,
  createOverlayLegendStore,
  EMPTY_OVERLAY_LEGEND_SNAPSHOT,
  extractOverlayLegendSnapshot,
  formatOverlayLegendValue,
  resolveOverlayTargetBarIndex,
} from './chartOverlayLegend';

describe('chartOverlayLegend helpers', () => {
  it('resolves hovered bar index and falls back to latest bar on leave or out-of-range', () => {
    assert.equal(resolveOverlayTargetBarIndex(0, 0), null);
    assert.equal(resolveOverlayTargetBarIndex(-5, 0), null);
    assert.equal(resolveOverlayTargetBarIndex(100, 42), 42);
    assert.equal(resolveOverlayTargetBarIndex(100, 0), 0);
    assert.equal(resolveOverlayTargetBarIndex(100, 99), 99);
    assert.equal(resolveOverlayTargetBarIndex(100, null), 99);
    assert.equal(resolveOverlayTargetBarIndex(100, undefined), 99);
    assert.equal(resolveOverlayTargetBarIndex(100, -1), 99);
    assert.equal(resolveOverlayTargetBarIndex(100, 100), 99);
    assert.equal(resolveOverlayTargetBarIndex(100, 12.5), 99);
  });

  it('returns an empty canvas tooltip payload to suppress duplicate main-pane text', () => {
    assert.deepEqual(buildEmptyCanvasIndicatorTooltip(), {
      name: '',
      calcParamsText: '',
      legends: [],
      features: [],
    });
  });

  it('extracts aligned EMA, SMA, BOLL, and VWAP values respecting disabled lines and warmup bars', () => {
    const indicators = createDefaultIndicators();
    indicators.ema = {
      enabled: true,
      periods: [20, 50, 200],
      enabledLines: [true, false, true],
      colors: ['#f59e0b', '#2962ff', '#a855f7'],
    };
    indicators.sma = {
      enabled: true,
      periods: [10, 30, 100],
      enabledLines: [false, true, true],
      colors: ['#06b6d4', '#ec4899', '#22c55e'],
    };
    indicators.boll = { enabled: true, period: 20, stdDev: 2 };
    indicators.vwap = { enabled: true };

    const snapshot = extractOverlayLegendSnapshot({
      dataLength: 3,
      crosshairDataIndex: 1,
      indicators,
      hiddenIndicators: {},
      emaResult: [
        { ema1: 100, ema2: undefined },
        { ema1: 101.5, ema2: 98.25 },
        { ema1: 102.0, ema2: 99.0 },
      ],
      smaResult: [
        {},
        { sma0: 99.5, sma1: Number.NaN },
        { sma0: 100.2, sma1: 95.1 },
      ],
      bollResult: [
        {},
        { up: 105.4, mid: 100.1, dn: 94.8 },
        { up: 106.0, mid: 101.0, dn: 96.0 },
      ],
      vwapResult: [{ vwap: 99.9 }, { vwap: 100.75 }, { vwap: 101.2 }],
    });

    // Disabled middle EMA line gets null; 3rd EMA line maps to KLineCharts' ema2
    assert.deepEqual(snapshot.ema, [101.5, null, 98.25]);
    // Disabled first SMA line gets null; 2nd maps to sma0; 3rd warmup NaN becomes null
    assert.deepEqual(snapshot.sma, [null, 99.5, null]);
    assert.deepEqual(snapshot.boll, { up: 105.4, mid: 100.1, dn: 94.8 });
    assert.equal(snapshot.vwap, 100.75);

    // Falling back to latest bar when crosshair leaves chart (null)
    const latest = extractOverlayLegendSnapshot({
      dataLength: 3,
      crosshairDataIndex: null,
      indicators,
      hiddenIndicators: {},
      emaResult: [
        { ema1: 100, ema2: undefined },
        { ema1: 101.5, ema2: 98.25 },
        { ema1: 102.0, ema2: 99.0 },
      ],
      smaResult: [
        {},
        { sma0: 99.5, sma1: Number.NaN },
        { sma0: 100.2, sma1: 95.1 },
      ],
      bollResult: [
        {},
        { up: 105.4, mid: 100.1, dn: 94.8 },
        { up: 106.0, mid: 101.0, dn: 96.0 },
      ],
      vwapResult: [{ vwap: 99.9 }, { vwap: 100.75 }, { vwap: 101.2 }],
    });
    assert.deepEqual(latest.ema, [102.0, null, 99.0]);
    assert.deepEqual(latest.sma, [null, 100.2, 95.1]);
    assert.deepEqual(latest.boll, { up: 106.0, mid: 101.0, dn: 96.0 });
    assert.equal(latest.vwap, 101.2);
  });

  it('omits values for hidden or disabled overlay indicators and empty bar datasets', () => {
    const indicators = createDefaultIndicators();
    indicators.ema.enabled = true;
    indicators.sma.enabled = true;
    indicators.boll.enabled = true;
    indicators.vwap.enabled = true;

    const hiddenSnap = extractOverlayLegendSnapshot({
      dataLength: 2,
      crosshairDataIndex: 1,
      indicators,
      hiddenIndicators: { ema: true, boll: true, vwap: true },
      emaResult: [{ ema1: 1 }, { ema1: 2 }],
      smaResult: [{ sma0: 10 }, { sma0: 20 }],
      bollResult: [{ up: 3, mid: 2, dn: 1 }, { up: 4, mid: 3, dn: 2 }],
      vwapResult: [{ vwap: 1.5 }, { vwap: 2.5 }],
    });
    assert.deepEqual(hiddenSnap.ema, []);
    assert.equal(hiddenSnap.boll, null);
    assert.equal(hiddenSnap.vwap, null);
    assert.equal(hiddenSnap.sma[0], 20);

    const emptySnap = extractOverlayLegendSnapshot({
      dataLength: 0,
      crosshairDataIndex: 0,
      indicators,
      hiddenIndicators: {},
    });
    assert.equal(emptySnap, EMPTY_OVERLAY_LEGEND_SNAPSHOT);
  });

  it('publishes only on meaningful changes and clears immediately on reset', () => {
    const store = createOverlayLegendStore();
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    assert.equal(store.getSnapshot(), EMPTY_OVERLAY_LEGEND_SNAPSHOT);

    const snapA = { ema: [100, 95], sma: [], boll: { up: 110, mid: 100, dn: 90 }, vwap: 101 };
    store.publish(snapA);
    assert.equal(notifications, 1);

    // Structurally equal snapshot should NOT trigger listener notification
    store.publish({
      ema: [100, 95],
      sma: [],
      boll: { up: 110, mid: 100, dn: 90 },
      vwap: 101,
    });
    assert.equal(notifications, 1);
    assert.equal(areOverlayLegendSnapshotsEqual(store.getSnapshot(), snapA), true);

    // Changed value triggers listener
    store.publish({ ...snapA, vwap: 101.25 });
    assert.equal(notifications, 2);

    // Reset clears back to empty immediately; second reset is a no-op
    store.reset();
    assert.equal(notifications, 3);
    assert.equal(store.getSnapshot(), EMPTY_OVERLAY_LEGEND_SNAPSHOT);
    store.reset();
    assert.equal(notifications, 3);

    unsubscribe();
    store.publish(snapA);
    assert.equal(notifications, 3);
  });

  it('formats finite values with pricePrecision and falls back to em-dash on null/NaN', () => {
    assert.equal(formatOverlayLegendValue(null, 2), '—');
    assert.equal(formatOverlayLegendValue(undefined, 2), '—');
    assert.equal(formatOverlayLegendValue(Number.NaN, 2), '—');
    assert.equal(formatOverlayLegendValue(68412.5, 2), '68,412.50');
    assert.equal(formatOverlayLegendValue(0.01234, 5), '0.01234');
  });

  it('computes desktop and narrow-viewport OHLCV header clearances cleanly', () => {
    // Wide desktop: 1 title row + 1 OHLCV row -> 48px
    assert.equal(computeOhlcvHeaderClearancePx(900, 2), 48);
    // Mid/split viewport where 1-line OHLCV wraps onto 2 rows -> 65px
    assert.equal(computeOhlcvHeaderClearancePx(360, 2), 65);
    // High precision wraps earlier on medium widths -> 65px
    assert.equal(computeOhlcvHeaderClearancePx(460, 6), 65);
    // Ultra-narrow viewport -> >= 82px
    assert.ok(computeOhlcvHeaderClearancePx(200, 2) >= 82);
  });
});
