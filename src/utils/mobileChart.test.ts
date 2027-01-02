import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TIMEFRAMES } from './market';
import {
  BRIGHT_BLUE_LEGEND_COLOR,
  computeMobileOhlcvClearancePx,
  computeMobileVolumePaneHeight,
  computeTradeMarkerLayouts,
  computeVolumePaneHeight,
  DESKTOP_VOLUME_PANE_HEIGHT_PX,
  estimateCandleIntervalMs,
  findEnclosingCandleIndex,
  isMobileHigherTimeframeDeclutter,
  isPointAnnotationDrawing,
  MOBILE_INTRADAY_INTERVALS,
  MOBILE_PRIMARY_INTERVALS,
  MOBILE_VOLUME_PANE_MAX_HEIGHT_PX,
  MOBILE_VOLUME_PANE_MIN_HEIGHT_PX,
  resolveChartCanvasTypography,
  resolveLegendTextColor,
  resolveMobileChartDeclutterState,
  resolveMobileIntradayTriggerState,
} from './mobileChart';

describe('Mobile chart layout, contrast, and trade marker helpers', () => {
  it('computes compact mobile Volume sub-pane height clamped to 64px–76px while leaving desktop at 88px', () => {
    assert.equal(computeMobileVolumePaneHeight(480), MOBILE_VOLUME_PANE_MIN_HEIGHT_PX);
    assert.equal(computeMobileVolumePaneHeight(620), 68);
    assert.equal(computeMobileVolumePaneHeight(660), 73);
    assert.equal(computeMobileVolumePaneHeight(900), MOBILE_VOLUME_PANE_MAX_HEIGHT_PX);
    assert.equal(computeMobileVolumePaneHeight(0), 68);
    assert.equal(computeMobileVolumePaneHeight(Number.NaN), 68);

    assert.equal(computeVolumePaneHeight(true, 620), 68);
    assert.equal(computeVolumePaneHeight(false, 620), DESKTOP_VOLUME_PANE_HEIGHT_PX);
    assert.equal(computeVolumePaneHeight(false, 480), 88);
  });

  it('lifts dim dark-blue indicator legend text colors to sky blue (#60a5fa) without altering bright or non-blue colors', () => {
    assert.equal(resolveLegendTextColor('#2962ff'), BRIGHT_BLUE_LEGEND_COLOR);
    assert.equal(resolveLegendTextColor('#2563eb'), BRIGHT_BLUE_LEGEND_COLOR);
    assert.equal(resolveLegendTextColor('#1d4ed8'), BRIGHT_BLUE_LEGEND_COLOR);
    assert.equal(resolveLegendTextColor('#3b82f6'), BRIGHT_BLUE_LEGEND_COLOR);

    // Already bright blues, cyans, purples, amber, greens, reds stay untouched
    assert.equal(resolveLegendTextColor('#60a5fa'), '#60a5fa');
    assert.equal(resolveLegendTextColor('#38bdf8'), '#38bdf8');
    assert.equal(resolveLegendTextColor('#06b6d4'), '#06b6d4');
    assert.equal(resolveLegendTextColor('#a855f7'), '#a855f7');
    assert.equal(resolveLegendTextColor('#f59e0b'), '#f59e0b');
    assert.equal(resolveLegendTextColor('#089981'), '#089981');
    assert.equal(resolveLegendTextColor('#f23645'), '#f23645');
    assert.equal(resolveLegendTextColor('#ec4899'), '#ec4899');
    assert.equal(resolveLegendTextColor(undefined), '#d1d4dc');
  });

  it('returns crisp mobile typography tokens on <768px and preserves exact desktop defaults on >=768px', () => {
    const desktop = resolveChartCanvasTypography(false);
    assert.equal(desktop.yAxisTickSize, 11);
    assert.equal(desktop.yAxisTickColor, '#d1d4dc');
    assert.equal(desktop.ohlcTitleShow, true);
    assert.equal(desktop.ohlcOffsetTop, 8);
    assert.equal(desktop.ohlcLegendSize, 11);
    assert.equal(desktop.ohlcLegendMarginRight, 8);
    assert.equal(desktop.overlayLabelSize, 11);

    const mobile = resolveChartCanvasTypography(true);
    assert.equal(mobile.yAxisTickSize, 12);
    assert.equal(mobile.yAxisTickColor, '#b2b5be');
    assert.equal(mobile.ohlcTitleShow, false);
    assert.equal(mobile.ohlcOffsetTop, 26);
    assert.equal(mobile.ohlcLegendSize, 10.5);
    assert.equal(mobile.ohlcLegendMarginRight, 5);
    assert.equal(mobile.overlayLabelSize, 11.5);
  });

  it('computes tight mobile OHLC clearance that stays single-line for compact prices and clears wrapped V on 5-digit symbols', () => {
    const compact412 = computeMobileOhlcvClearancePx(340, 2, 185.4);
    const fiveDigit412 = computeMobileOhlcvClearancePx(340, 2, 94250.8);
    const widePhoneFiveDigit = computeMobileOhlcvClearancePx(460, 2, 94250.8);
    const highPrecisionPhone = computeMobileOhlcvClearancePx(300, 6, 0.004512);

    assert.equal(compact412, 46);
    assert.equal(fiveDigit412, 64);
    assert.equal(widePhoneFiveDigit, 46);
    assert.ok(highPrecisionPhone >= fiveDigit412);
  });

  it('lays out trade markers with buy below fill, sell above fill, stagger on collision, and viewport clipping', () => {
    const layouts = computeTradeMarkerLayouts(
      [
        { id: 'b1', holdingId: 'h1', type: 'buy', anchorX: 120, anchorY: 200 },
        { id: 'b2', holdingId: 'h1', type: 'buy', anchorX: 122, anchorY: 202 },
        { id: 's1', holdingId: 'h1', type: 'sell', anchorX: 180, anchorY: 160 },
        { id: 'edge', holdingId: 'h1', type: 'sell', anchorX: 200, anchorY: 4 },
        { id: 'offscreen', holdingId: 'h1', type: 'buy', anchorX: 900, anchorY: 100 },
      ],
      360,
      420
    );

    assert.equal(layouts.length, 4);
    // Buy badge sits 14px below fill
    assert.equal(layouts[0].badgeY, 214);
    // Second colliding buy badge staggers downward by +19px
    assert.equal(layouts[1].badgeY, 235);
    // Sell badge sits 14px above fill
    assert.equal(layouts[2].badgeY, 146);
    // Top-edge sell badge clamps cleanly inside >= 12px
    assert.equal(layouts[3].badgeY, 12);
  });

  it('finds enclosing candle indices and estimates interval ms cleanly', () => {
    const bars = [
      { timestamp: 1_700_000_000_000 },
      { timestamp: 1_700_086_400_000 },
      { timestamp: 1_700_172_800_000 },
    ];
    const intervalMs = estimateCandleIntervalMs(bars, '1d');
    assert.equal(intervalMs, 86_400_000);
    assert.equal(findEnclosingCandleIndex(bars, 1_700_090_000_000, intervalMs), 1);
    assert.equal(findEnclosingCandleIndex(bars, 1_699_000_000_000, intervalMs), null);
  });

  it('splits mobile candle intervals cleanly into primary one-tap presets and upward intraday popover presets', () => {
    assert.deepEqual(
      MOBILE_PRIMARY_INTERVALS.map((tf) => ({ value: tf.value, label: tf.label })),
      [
        { value: '1h', label: '1h' },
        { value: '4h', label: '4h' },
        { value: '1d', label: '1D' },
        { value: '1w', label: '1W' },
        { value: '1M', label: '1M' },
      ]
    );

    assert.deepEqual(
      MOBILE_INTRADAY_INTERVALS.map((tf) => ({ value: tf.value, label: tf.label })),
      [
        { value: '1m', label: '1m' },
        { value: '5m', label: '5m' },
        { value: '15m', label: '15m' },
      ]
    );

    // Combined sets cover every supported timeframe with zero overlap
    const primaryValues = new Set(MOBILE_PRIMARY_INTERVALS.map((t) => t.value));
    const intradayValues = new Set(MOBILE_INTRADAY_INTERVALS.map((t) => t.value));
    for (const v of intradayValues) {
      assert.equal(primaryValues.has(v), false);
    }
    const combined = new Set([...primaryValues, ...intradayValues]);
    assert.equal(combined.size, TIMEFRAMES.length);
    for (const tf of TIMEFRAMES) {
      assert.equal(combined.has(tf.interval), true);
    }

    // Trigger label reflects active intraday selection and stays compact (null) for primary intervals
    assert.deepEqual(resolveMobileIntradayTriggerState('1d'), {
      isIntradayActive: false,
      label: null,
    });
    assert.deepEqual(resolveMobileIntradayTriggerState('4h'), {
      isIntradayActive: false,
      label: null,
    });
    assert.deepEqual(resolveMobileIntradayTriggerState('15m'), {
      isIntradayActive: true,
      label: '15m',
    });
    assert.deepEqual(resolveMobileIntradayTriggerState('5m'), {
      isIntradayActive: true,
      label: '5m',
    });
    assert.deepEqual(resolveMobileIntradayTriggerState('1m'), {
      isIntradayActive: true,
      label: '1m',
    });
  });

  it('classifies point-anchored emojis, stickers, and text notes separately from lines and AI levels', () => {
    assert.equal(isPointAnnotationDrawing('emojiMarker'), true);
    assert.equal(isPointAnnotationDrawing('gifMarker'), true);
    assert.equal(isPointAnnotationDrawing('simpleAnnotation'), true);

    assert.equal(isPointAnnotationDrawing('horizontalStraightLine'), false);
    assert.equal(isPointAnnotationDrawing('horizontalRayLine'), false);
    assert.equal(isPointAnnotationDrawing('straightLine'), false);
    assert.equal(isPointAnnotationDrawing('fibonacciLine'), false);
    assert.equal(isPointAnnotationDrawing('aiTaLevelLine'), false);
    assert.equal(isPointAnnotationDrawing('priceAlertLine'), false);
    assert.equal(isPointAnnotationDrawing(null), false);
    assert.equal(isPointAnnotationDrawing(undefined), false);
  });

  it('auto-declutters 1W and 1M on mobile (<768px) while keeping <=1D mobile and all desktop charts unchanged', () => {
    assert.equal(isMobileHigherTimeframeDeclutter(true, '1w'), true);
    assert.equal(isMobileHigherTimeframeDeclutter(true, '1M'), true);
    assert.equal(isMobileHigherTimeframeDeclutter(true, '1d'), false);
    assert.equal(isMobileHigherTimeframeDeclutter(true, '4h'), false);
    assert.equal(isMobileHigherTimeframeDeclutter(false, '1w'), false);
    assert.equal(isMobileHigherTimeframeDeclutter(false, '1M'), false);

    // Mobile 1W default: suppresses Avg Entry inline label, point annotations, and trade markers
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: true,
        interval: '1w',
        drawingsHidden: false,
        userShowTradeMarkers: true,
      }),
      {
        isHigherTimeframeDeclutter: true,
        hideAvgEntryInlineLabel: true,
        pointAnnotationsVisible: false,
        tradeMarkersVisible: false,
      }
    );

    // Mobile 1M default: identical higher-timeframe auto-declutter
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: true,
        interval: '1M',
        drawingsHidden: false,
        userShowTradeMarkers: true,
      }),
      {
        isHigherTimeframeDeclutter: true,
        hideAvgEntryInlineLabel: true,
        pointAnnotationsVisible: false,
        tradeMarkersVisible: false,
      }
    );

    // Mobile 1D and lower: full Avg Entry label, point annotations, and saved trade marker preference intact
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: true,
        interval: '1d',
        drawingsHidden: false,
        userShowTradeMarkers: true,
      }),
      {
        isHigherTimeframeDeclutter: false,
        hideAvgEntryInlineLabel: false,
        pointAnnotationsVisible: true,
        tradeMarkersVisible: true,
      }
    );
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: true,
        interval: '4h',
        drawingsHidden: false,
        userShowTradeMarkers: false,
      }),
      {
        isHigherTimeframeDeclutter: false,
        hideAvgEntryInlineLabel: false,
        pointAnnotationsVisible: true,
        tradeMarkersVisible: false,
      }
    );

    // Desktop (>=768px) 1W / 1M: completely unchanged even if mobile overrides exist
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: false,
        interval: '1w',
        drawingsHidden: false,
        userShowTradeMarkers: true,
        mobilePointAnnotationsOverride: false,
        mobileHigherTfTradeMarkersOverride: false,
      }),
      {
        isHigherTimeframeDeclutter: false,
        hideAvgEntryInlineLabel: false,
        pointAnnotationsVisible: true,
        tradeMarkersVisible: true,
      }
    );
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: false,
        interval: '1M',
        drawingsHidden: true,
        userShowTradeMarkers: false,
        mobilePointAnnotationsOverride: true,
        mobileHigherTfTradeMarkersOverride: true,
      }),
      {
        isHigherTimeframeDeclutter: false,
        hideAvgEntryInlineLabel: false,
        pointAnnotationsVisible: false,
        tradeMarkersVisible: false,
      }
    );
  });

  it('honors 1-tap manual overrides on mobile 1W/1M and 1D while respecting global drawingsHidden', () => {
    // 1-tap reveal of point annotations & trade markers on mobile 1W
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: true,
        interval: '1w',
        drawingsHidden: false,
        userShowTradeMarkers: true,
        mobilePointAnnotationsOverride: true,
        mobileHigherTfTradeMarkersOverride: true,
      }),
      {
        isHigherTimeframeDeclutter: true,
        hideAvgEntryInlineLabel: true,
        pointAnnotationsVisible: true,
        tradeMarkersVisible: true,
      }
    );

    // 1-tap hide of point annotations on mobile 1D while keeping Avg Entry inline label and trade markers
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: true,
        interval: '1d',
        drawingsHidden: false,
        userShowTradeMarkers: true,
        mobilePointAnnotationsOverride: false,
      }),
      {
        isHigherTimeframeDeclutter: false,
        hideAvgEntryInlineLabel: false,
        pointAnnotationsVisible: false,
        tradeMarkersVisible: true,
      }
    );

    // Global drawingsHidden still suppresses point annotations even if override was true
    assert.deepEqual(
      resolveMobileChartDeclutterState({
        isPhoneChart: true,
        interval: '1w',
        drawingsHidden: true,
        userShowTradeMarkers: true,
        mobilePointAnnotationsOverride: true,
      }),
      {
        isHigherTimeframeDeclutter: true,
        hideAvgEntryInlineLabel: true,
        pointAnnotationsVisible: false,
        tradeMarkersVisible: false,
      }
    );
  });
});
