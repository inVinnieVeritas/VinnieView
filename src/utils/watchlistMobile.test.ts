import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatMobileWatchlistChange,
  formatSignedPriceChange,
  resolveFilteredReorderTarget,
  resolveTouchDragTargetIndex,
} from './watchlistMobile.ts';

describe('formatSignedPriceChange', () => {
  it('formats positive and negative standard prices with explicit signs', () => {
    assert.equal(formatSignedPriceChange(1.6, 2), '+1.60');
    assert.equal(formatSignedPriceChange(-1.11, 2), '-1.11');
    assert.equal(formatSignedPriceChange(1420.5, 2), '+1,420.50');
    assert.equal(formatSignedPriceChange(-2450.25, 2), '-2,450.25');
  });

  it('avoids negative zero and formats flat changes cleanly', () => {
    assert.equal(formatSignedPriceChange(0, 2), '0.00');
    assert.equal(formatSignedPriceChange(-0, 2), '0.00');
    assert.equal(formatSignedPriceChange(-0.0004, 2), '0.00');
  });

  it('keeps low-priced crypto deltas readable without excessive trailing zeros', () => {
    assert.equal(formatSignedPriceChange(0.0000012, 8, 0.00001234), '+0.0000012');
    assert.equal(formatSignedPriceChange(-0.00000045, 8, 0.00001234), '-0.00000045');
    assert.equal(formatSignedPriceChange(0.0042, 4, 0.1523), '+0.0042');
  });

  it('returns null for missing or non-finite values', () => {
    assert.equal(formatSignedPriceChange(undefined, 2), null);
    assert.equal(formatSignedPriceChange(Number.NaN, 2), null);
    assert.equal(formatSignedPriceChange(Number.POSITIVE_INFINITY, 2), null);
  });
});

describe('formatMobileWatchlistChange', () => {
  it('returns both absolute and percent change when priceChange is present', () => {
    const up = formatMobileWatchlistChange({
      changePct: 1.1,
      priceChange: 1.6,
      precision: 2,
      referencePrice: 146.8,
    });
    assert.deepEqual(up, {
      absText: '+1.60',
      pctText: '+1.10%',
      isUp: true,
      hasChange: true,
    });

    const down = formatMobileWatchlistChange({
      changePct: -1.9,
      priceChange: -1.11,
      precision: 2,
      referencePrice: 57.3,
    });
    assert.deepEqual(down, {
      absText: '-1.11',
      pctText: '-1.90%',
      isUp: false,
      hasChange: true,
    });
  });

  it('falls back cleanly to percent only when priceChange is unavailable', () => {
    const pctOnly = formatMobileWatchlistChange({
      changePct: -3.45,
      priceChange: undefined,
      precision: 4,
    });
    assert.deepEqual(pctOnly, {
      absText: null,
      pctText: '-3.45%',
      isUp: false,
      hasChange: true,
    });
  });

  it('handles missing quote changes gracefully', () => {
    const empty = formatMobileWatchlistChange({});
    assert.deepEqual(empty, {
      absText: null,
      pctText: '—',
      isUp: true,
      hasChange: false,
    });
  });
});

describe('resolveFilteredReorderTarget', () => {
  it('maps dragged and target items cleanly back to full watchlist indices when filtered', () => {
    // Full watchlist has flagged crypto items at indices 0, 3, and 7
    const visible = [0, 3, 7];
    assert.deepEqual(resolveFilteredReorderTarget(visible, 0, 7), {
      fromIndex: 0,
      toIndex: 7,
    });
    assert.deepEqual(resolveFilteredReorderTarget(visible, 7, 3), {
      fromIndex: 7,
      toIndex: 3,
    });
  });

  it('rejects no-ops, single-item filtered sections, or cross-section targets', () => {
    assert.equal(resolveFilteredReorderTarget([4], 4, 4), null);
    assert.equal(resolveFilteredReorderTarget([0, 3, 7], 3, 3), null);
    assert.equal(resolveFilteredReorderTarget([0, 3, 7], 0, 2), null);
    assert.equal(resolveFilteredReorderTarget([0, 3, 7], 5, 7), null);
  });
});

describe('resolveTouchDragTargetIndex', () => {
  const bands = [
    { watchlistIndex: 0, top: 100, bottom: 164 },
    { watchlistIndex: 3, top: 164, bottom: 228 },
    { watchlistIndex: 7, top: 228, bottom: 292 },
  ];

  it('resolves exact row hits and clamps above/below the section', () => {
    assert.equal(resolveTouchDragTargetIndex(bands, 80, 3), 0);
    assert.equal(resolveTouchDragTargetIndex(bands, 130, 7), 0);
    assert.equal(resolveTouchDragTargetIndex(bands, 195, 0), 3);
    assert.equal(resolveTouchDragTargetIndex(bands, 260, 0), 7);
    assert.equal(resolveTouchDragTargetIndex(bands, 400, 0), 7);
  });

  it('handles empty bands safely', () => {
    assert.equal(resolveTouchDragTargetIndex([], 150, 2), 2);
  });
});
