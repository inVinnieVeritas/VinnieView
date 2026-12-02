import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCandleCloseCountdown,
  computeQuickRangeBarSpace,
  computeResizeViewportPlan,
  formatLiveClock,
  formatMajorYAxisTickText,
  getCandleCloseTimestamp,
  isLightHexColor,
  QUICK_RANGE_OPTIONS,
  resolveHorizontalLineLabel,
} from './chartChrome';

test('getCandleCloseTimestamp handles fixed intervals and UTC month rollover', () => {
  const jan1 = Date.UTC(2026, 0, 1, 0, 0, 0);
  assert.equal(getCandleCloseTimestamp(jan1, '1m'), jan1 + 60_000);
  assert.equal(getCandleCloseTimestamp(jan1, '1h'), jan1 + 3_600_000);
  assert.equal(getCandleCloseTimestamp(jan1, '1w'), jan1 + 7 * 86_400_000);
  assert.equal(getCandleCloseTimestamp(jan1, '1M'), Date.UTC(2026, 1, 1, 0, 0, 0));

  // December rolls over to January of next year
  const dec1 = Date.UTC(2026, 11, 1, 0, 0, 0);
  assert.equal(getCandleCloseTimestamp(dec1, '1M'), Date.UTC(2027, 0, 1, 0, 0, 0));
});

test('computeCandleCloseCountdown formats days/hours/minutes/seconds and hides closed stock sessions', () => {
  const openTs = Date.UTC(2026, 4, 1, 12, 0, 0);

  // 1m candle with 42s left
  assert.equal(computeCandleCloseCountdown(openTs, '1m', openTs + 18_000, false), '00:42');

  // 1h candle with 14m 22s left
  assert.equal(
    computeCandleCloseCountdown(openTs, '1h', openTs + (45 * 60 + 38) * 1000, false),
    '14:22'
  );

  // 4h candle with 2h 05m 09s left
  assert.equal(
    computeCandleCloseCountdown(openTs, '4h', openTs + 4 * 3_600_000 - (2 * 3600 + 5 * 60 + 9) * 1000, false),
    '02:05:09'
  );

  // 1w candle with 6d 11h left
  assert.equal(
    computeCandleCloseCountdown(openTs, '1w', openTs + 13 * 3_600_000, false),
    '6d 11h'
  );

  // Expired bar for stock returns empty string (session closed)
  assert.equal(computeCandleCloseCountdown(openTs, '1d', openTs + 2 * 86_400_000, true), '');

  // Expired bar for 24/7 crypto rolls forward to active bucket
  assert.equal(
    computeCandleCloseCountdown(openTs, '1h', openTs + 3_600_000 + 10 * 60_000, false),
    '50:00'
  );
});

test('formatMajorYAxisTickText strips redundant .00 on >= $10,000 ticks only', () => {
  assert.equal(formatMajorYAxisTickText('96,000.00', 96000), '96,000');
  assert.equal(formatMajorYAxisTickText('10000.00', 10000), '10000');
  assert.equal(formatMajorYAxisTickText('96,500.50', 96500.5), '96,500.50');
  assert.equal(formatMajorYAxisTickText('9,999.00', 9999), '9,999.00');
  assert.equal(formatMajorYAxisTickText('125.00', 125), '125.00');
  assert.equal(formatMajorYAxisTickText('12,000.00%', 12000), '12,000.00%');
});

test('formatLiveClock formats HH:MM:SS with UTC offset', () => {
  const sample = formatLiveClock(new Date(Date.UTC(2026, 4, 1, 14, 5, 9)));
  assert.match(sample, /^\d{2}:\d{2}:\d{2} UTC([+-]\d+(:\d{2})?)?$/);
});

test('computeQuickRangeBarSpace scales barSpace to window width and clamps bounds', () => {
  const now = Date.UTC(2026, 4, 15, 0, 0, 0);
  const dailyBars = Array.from({ length: 400 }, (_, i) => ({
    timestamp: now - (399 - i) * 86_400_000,
  }));

  const sixMonth = QUICK_RANGE_OPTIONS.find((r) => r.id === '6M')!;
  const oneYear = QUICK_RANGE_OPTIONS.find((r) => r.id === '1Y')!;
  const allRange = QUICK_RANGE_OPTIONS.find((r) => r.id === 'All')!;

  const space6M = computeQuickRangeBarSpace(dailyBars, sixMonth, 1200, now);
  const space1Y = computeQuickRangeBarSpace(dailyBars, oneYear, 1200, now);
  const spaceAll = computeQuickRangeBarSpace(dailyBars, allRange, 1200, now);

  assert.ok(space6M > space1Y, '6M should have wider candles than 1Y');
  assert.ok(space1Y >= spaceAll, '1Y should have wider or equal candles than All');
  assert.ok(spaceAll >= 2 && space6M <= 44, 'barSpace should stay within [2, 44]');
});

test('horizontal line overlay helpers compute readable contrast and trimmed labels', () => {
  assert.equal(isLightHexColor('#ffffff'), true);
  assert.equal(isLightHexColor('#2962ff'), false);
  assert.equal(isLightHexColor('#089981'), false);
  assert.equal(isLightHexColor('#f23645'), false);

  assert.equal(resolveHorizontalLineLabel('  Target 1  '), 'Target 1');
  assert.equal(resolveHorizontalLineLabel('   '), '');
  assert.equal(resolveHorizontalLineLabel(undefined), '');
  assert.equal(resolveHorizontalLineLabel({ symbol: '🚀' }), '');
});

test('computeResizeViewportPlan preserves exact visible bar count and live offset from half-screen to 34-inch ultrawide and back', () => {
  const halfScreenSnapshot = {
    mainWidth: 1328,
    containerWidth: 1400,
    barSpace: 10,
    offsetRightDistance: 60,
    visibleRange: { from: 873, to: 1000, realFrom: 873, realTo: 1006 },
    totalBars: 1000,
  };

  // Expand to 34-inch ultrawide full-screen (3100px chart container)
  const expandPlan = computeResizeViewportPlan(halfScreenSnapshot, 3100);
  assert.ok(expandPlan);
  assert.equal(expandPlan.isGrowing, true);
  assert.equal(expandPlan.anchorMode, 'live');
  assert.equal(expandPlan.nextMainWidth, 3028);

  const beforeVisibleBars = halfScreenSnapshot.mainWidth / halfScreenSnapshot.barSpace;
  const afterVisibleBars = expandPlan.nextMainWidth / expandPlan.nextBarSpace;
  assert.ok(Math.abs(beforeVisibleBars - afterVisibleBars) < 0.05);

  // Round-trip back to half-screen (1400px chart container)
  const shrinkPlan = computeResizeViewportPlan(
    {
      mainWidth: expandPlan.nextMainWidth,
      containerWidth: 3100,
      barSpace: expandPlan.nextBarSpace,
      offsetRightDistance: expandPlan.offsetRightDistance,
      visibleRange: halfScreenSnapshot.visibleRange,
      totalBars: 1000,
    },
    1400
  );
  assert.ok(shrinkPlan);
  assert.equal(shrinkPlan.isGrowing, false);
  assert.ok(Math.abs(shrinkPlan.nextBarSpace - 10) < 0.01);
  assert.ok(Math.abs(shrinkPlan.offsetRightDistance - 60) < 0.1);
});

test('computeResizeViewportPlan preserves historical right-edge candle anchor and ignores height-only or zero-width resizes', () => {
  const historicalSnapshot = {
    mainWidth: 1200,
    containerWidth: 1272,
    barSpace: 8,
    offsetRightDistance: 0,
    visibleRange: { from: 350, to: 500, realFrom: 350, realTo: 500 },
    totalBars: 1000,
  };

  const plan = computeResizeViewportPlan(historicalSnapshot, 2472);
  assert.ok(plan);
  assert.equal(plan.anchorMode, 'historical');
  assert.equal(plan.rightEdgeBarIndex, 499);
  assert.equal(plan.offsetRightDistance, 0);
  assert.equal(plan.nextBarSpace, 16);

  // Height-only resize (same container width) returns null
  assert.equal(computeResizeViewportPlan(historicalSnapshot, 1272), null);
  // Hidden / collapsed container returns null
  assert.equal(computeResizeViewportPlan(historicalSnapshot, 0), null);
});

