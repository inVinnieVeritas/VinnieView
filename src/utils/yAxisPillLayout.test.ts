import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_Y_AXIS_PILL_GAP,
  DEFAULT_Y_AXIS_PILL_HEIGHT,
  Y_AXIS_PILL_OVERLAY_NAMES,
  computeLivePriceExclusionBox,
  computeYAxisPillHeight,
  periodToTimeframeInterval,
  resolveChartYAxisPillY,
  resolveYAxisPillPositions,
  type PriceMarkStyleLike,
} from './yAxisPillLayout';

const DEFAULT_PRICE_MARK_STYLE: PriceMarkStyleLike = {
  show: true,
  last: {
    show: true,
    text: {
      show: true,
      size: 11,
      paddingTop: 3,
      paddingBottom: 3,
    },
    extendTexts: [
      {
        show: true,
        position: 'below_price',
        size: 10,
        paddingTop: 1,
        paddingBottom: 3,
      },
    ],
  },
};

function assertNoPairOverlap(
  positions: Map<string, number>,
  ids: string[],
  pillHeight = DEFAULT_Y_AXIS_PILL_HEIGHT,
  minGap = DEFAULT_Y_AXIS_PILL_GAP
) {
  const half = pillHeight / 2;
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const yA = positions.get(ids[i]);
      const yB = positions.get(ids[j]);
      assert.ok(typeof yA === 'number' && typeof yB === 'number');
      const dist = Math.abs(yA - yB);
      assert.ok(
        dist >= pillHeight + minGap - 1e-6,
        `Expected ${ids[i]} (${yA}) and ${ids[j]} (${yB}) to be separated by >= ${pillHeight + minGap}px, got ${dist}px`
      );
      assert.ok(yA - half !== yB - half);
    }
  }
}

describe('Right-axis Y-axis price pill collision avoidance', () => {
  it('derives exact outer pill heights including font size, vertical padding, and border', () => {
    assert.equal(computeYAxisPillHeight(11, 3, 3, 1), 19);
    assert.equal(DEFAULT_Y_AXIS_PILL_HEIGHT, 19);
    assert.equal(computeYAxisPillHeight(10, 1, 3, 0), 14);
    assert.deepEqual(
      Array.from(Y_AXIS_PILL_OVERLAY_NAMES).sort(),
      ['aiTaLevelLine', 'avgEntryLine', 'horizontalRayLine', 'horizontalStraightLine', 'priceAlertLine']
    );
  });

  it('computes exact CandleLastPriceLabelView exclusion box with and without active countdown', () => {
    const withCountdown = computeLivePriceExclusionBox({
      priceY: 250,
      lastPrice: 669.0,
      priceMarkStyle: DEFAULT_PRICE_MARK_STYLE,
      hasCountdownText: true,
    });
    assert.deepEqual(withCountdown, {
      top: 241.5, // 250 - 5.5 - 3
      bottom: 272.5, // 250 + 5.5 + 3 + (1 + 10 + 3)
      anchorPrice: 669.0,
    });

    const withoutCountdown = computeLivePriceExclusionBox({
      priceY: 250,
      lastPrice: 669.0,
      priceMarkStyle: DEFAULT_PRICE_MARK_STYLE,
      hasCountdownText: false,
    });
    assert.deepEqual(withoutCountdown, {
      top: 241.5,
      bottom: 258.5,
      anchorPrice: 669.0,
    });

    assert.equal(
      computeLivePriceExclusionBox({
        priceY: 250,
        lastPrice: 669.0,
        priceMarkStyle: { show: true, last: { show: false } },
        hasCountdownText: true,
      }),
      null
    );
  });

  it('keeps ZECUSDT 660.2, 672.5, and 684.8 pills completely clear of live 669.0 + countdown and each other', () => {
    const exclusionBox = computeLivePriceExclusionBox({
      priceY: 250,
      lastPrice: 669.0,
      priceMarkStyle: DEFAULT_PRICE_MARK_STYLE,
      hasCountdownText: true,
    })!;

    // Simulated tight price scale (~1.6px per $1):
    // 669.0 -> y=250 (box 241.5..272.5)
    // 660.2 (-1.3%) -> rawY=264 (collides directly with countdown!)
    // 672.5 (+0.5%) -> rawY=244 (collides directly with live price!)
    // 684.8 (+2.4%) -> rawY=225 (adjacent upper level that must stack cleanly above nudged 672.5!)
    const resolved = resolveYAxisPillPositions(
      [
        { id: 'lvl_660_2', price: 660.2, rawY: 264 },
        { id: 'lvl_672_5', price: 672.5, rawY: 244 },
        { id: 'lvl_684_8', price: 684.8, rawY: 225 },
      ],
      { paneHeight: 500, exclusionBox }
    );

    const half = DEFAULT_Y_AXIS_PILL_HEIGHT / 2; // 9.5
    const y660 = resolved.get('lvl_660_2')!;
    const y672 = resolved.get('lvl_672_5')!;
    const y684 = resolved.get('lvl_684_8')!;

    // 660.2 pushed strictly below live price + countdown + 2px gap
    assert.ok(y660 - half >= exclusionBox.bottom + DEFAULT_Y_AXIS_PILL_GAP);
    assert.equal(y660, 272.5 + 2 + 9.5); // 284

    // 672.5 pushed strictly above live price - 2px gap
    assert.ok(y672 + half <= exclusionBox.top - DEFAULT_Y_AXIS_PILL_GAP);
    assert.equal(y672, 241.5 - 2 - 9.5); // 230

    // 684.8 pushed upward cleanly so it does NOT collide with nudged 672.5
    assert.ok(y684 + half <= y672 - half - DEFAULT_Y_AXIS_PILL_GAP);
    assert.equal(y684, 230 - 19 - 2); // 209

    assertNoPairOverlap(resolved, ['lvl_660_2', 'lvl_672_5', 'lvl_684_8']);
  });

  it('pushes a level equal to spot price downward and handles dense clusters deterministically', () => {
    const exclusionBox = { top: 200, bottom: 231, anchorPrice: 100 };
    const resolved = resolveYAxisPillPositions(
      [
        { id: 'eq_spot', price: 100, rawY: 208.5 },
        { id: 'below_a', price: 99.5, rawY: 215 },
        { id: 'below_b', price: 99.5, rawY: 215 },
        { id: 'above_a', price: 100.5, rawY: 204 },
        { id: 'above_b', price: 101.0, rawY: 198 },
      ],
      { paneHeight: 500, exclusionBox }
    );

    const half = DEFAULT_Y_AXIS_PILL_HEIGHT / 2;
    assert.ok(resolved.get('eq_spot')! - half >= exclusionBox.bottom + DEFAULT_Y_AXIS_PILL_GAP);
    assert.ok(resolved.get('above_a')! + half <= exclusionBox.top - DEFAULT_Y_AXIS_PILL_GAP);
    assertNoPairOverlap(resolved, ['eq_spot', 'below_a', 'below_b', 'above_a', 'above_b']);
  });

  it('packs viewport-edge clusters inward cleanly without collapsing pixels or re-entering live-price box', () => {
    // Live price sits near upper middle; 3 levels sit crammed near the very bottom of a 300px pane
    const exclusionBox = { top: 100, bottom: 131, anchorPrice: 500 };
    const resolved = resolveYAxisPillPositions(
      [
        { id: 'bot_1', price: 420, rawY: 270 },
        { id: 'bot_2', price: 415, rawY: 282 },
        { id: 'bot_3', price: 410, rawY: 294 },
      ],
      { paneHeight: 300, exclusionBox }
    );

    const half = DEFAULT_Y_AXIS_PILL_HEIGHT / 2;
    const y1 = resolved.get('bot_1')!;
    const y2 = resolved.get('bot_2')!;
    const y3 = resolved.get('bot_3')!;

    // Lowest pill stays inside bottom edge (300 - 2 = 298)
    assert.ok(y3 + half <= 298 + 1e-6);
    // All 3 remain distinct and non-overlapping (reverse inward pack worked!)
    assertNoPairOverlap(resolved, ['bot_1', 'bot_2', 'bot_3']);
    // Highest of the bottom cluster stays strictly below the live-price exclusion box
    assert.ok(y1 - half >= exclusionBox.bottom + DEFAULT_Y_AXIS_PILL_GAP);

    // Cramped space above live price near top edge: never enters exclusion box or collapses to 1px
    const crampedTopBox = { top: 45, bottom: 76, anchorPrice: 500 };
    const cramped = resolveYAxisPillPositions(
      [
        { id: 'top_1', price: 505, rawY: 40 },
        { id: 'top_2', price: 510, rawY: 28 },
        { id: 'top_3', price: 515, rawY: 16 },
      ],
      { paneHeight: 300, exclusionBox: crampedTopBox }
    );
    for (const id of ['top_1', 'top_2', 'top_3']) {
      assert.ok(
        cramped.get(id)! + half <= crampedTopBox.top - DEFAULT_Y_AXIS_PILL_GAP + 1e-6,
        `Pill ${id} must stay strictly above live-price box`
      );
    }
    // Distinct monotonic positions (no single-pixel collapse)
    assert.ok(cramped.get('top_3')! < cramped.get('top_2')!);
    assert.ok(cramped.get('top_2')! < cramped.get('top_1')!);
  });

  it('resolves pill-to-pill collisions even when live-price mark is hidden', () => {
    const resolved = resolveYAxisPillPositions(
      [
        { id: 'a', price: 105, rawY: 150 },
        { id: 'b', price: 104, rawY: 154 },
        { id: 'c', price: 103, rawY: 158 },
      ],
      { paneHeight: 400, exclusionBox: null }
    );
    assertNoPairOverlap(resolved, ['a', 'b', 'c']);
  });

  it('excludes hidden/toggled-off overlays, tracks live drags fresh, and works on percentage/Compare scales', () => {
    assert.equal(periodToTimeframeInterval({ span: 4, type: 'hour' }), '4h');
    assert.equal(periodToTimeframeInterval({ span: 1, type: 'day' }), '1d');

    const nowMs = Date.UTC(2026, 0, 10, 12, 30, 0);
    const barOpenMs = Date.UTC(2026, 0, 10, 12, 0, 0);
    // Linear mock scale: price 669 -> y=250, 1.6px per $1
    const priceToPixel = (price: number) => 250 + (669.0 - price) * 1.6;

    const overlays: Array<{
      id: string;
      name: string;
      visible?: boolean;
      points?: Array<{ value?: number }>;
    }> = [
      { id: 'hl_660', name: 'horizontalStraightLine', visible: true, points: [{ value: 660.2 }] },
      // Toggled-off Avg Entry sitting right between spot and 660.2 must NOT act as phantom spacer
      { id: 'portfolio_avg_entry_line', name: 'avgEntryLine', visible: false, points: [{ value: 665.0 }] },
      // Unrelated trendLine overlay does not participate
      { id: 'trend_1', name: 'segment', visible: true, points: [{ value: 664.0 }] },
    ];

    const chart = {
      getDataList: () => [{ close: 669.0, timestamp: barOpenMs }],
      getOverlays: () => overlays,
      getStyles: () => ({ candle: { priceMark: DEFAULT_PRICE_MARK_STYLE } }),
      getSymbol: () => ({ ticker: 'ZECUSDT' }),
      getPeriod: () => ({ span: 1, type: 'hour' }),
    };

    const y660 = resolveChartYAxisPillY({
      chart,
      yAxis: { convertToNicePixel: priceToPixel },
      overlay: overlays[0],
      rawY: priceToPixel(660.2),
      paneHeight: 500,
      nowMs,
    });
    // Because hidden avgEntryLine is ignored, hl_660 takes the first slot right below countdown (284)
    assert.equal(y660, 284);

    // Turning Avg Entry visible pushes hl_660 cleanly into the second slot below Avg Entry (284 + 21 = 305)
    overlays[1].visible = true;
    const y660WithAvgVisible = resolveChartYAxisPillY({
      chart,
      yAxis: { convertToNicePixel: priceToPixel },
      overlay: overlays[0],
      rawY: priceToPixel(660.2),
      paneHeight: 500,
      nowMs,
    });
    assert.equal(y660WithAvgVisible, 305);

    // Dragging hl_660 above spot price immediately recomputes fresh (no stale cross-frame cache)
    overlays[0].points = [{ value: 671.0 }];
    const yDraggedAbove = resolveChartYAxisPillY({
      chart,
      yAxis: { convertToNicePixel: priceToPixel },
      overlay: overlays[0],
      rawY: priceToPixel(671.0),
      paneHeight: 500,
      nowMs,
    });
    assert.equal(yDraggedAbove, 230); // 241.5 - 2 - 9.5 (strictly above live price pill)

    // % Compare Mode scale: convertToNicePixel handles percentage axis mapping seamlessly
    const percentScalePixel = (price: number) => {
      const pct = ((price - 600) / 600) * 100;
      return 300 - pct * 5;
    };
    const yPercent = resolveChartYAxisPillY({
      chart,
      yAxis: { convertToNicePixel: percentScalePixel },
      overlay: { id: 'in_progress_ray', name: 'horizontalRayLine', points: [{ value: 668.0 }] },
      rawY: percentScalePixel(668.0),
      paneHeight: 500,
      nowMs,
    });
    const livePctY = percentScalePixel(669.0);
    assert.ok(yPercent - DEFAULT_Y_AXIS_PILL_HEIGHT / 2 >= livePctY + 22.5 + DEFAULT_Y_AXIS_PILL_GAP - 1e-6);
  });

  it('prevents bottom-edge overlap when convertToPixel exceeds convertToNicePixel 98% clamp and ignores off-screen levels', () => {
    const paneHeight = 600;
    const nowMs = Date.UTC(2026, 0, 10, 12, 30, 0);
    const barOpenMs = Date.UTC(2026, 0, 10, 12, 0, 0);

    // Realistic KLineCharts yAxis: convertToPixel is unclamped while convertToNicePixel clamps to [5%, 98%] = [30, 588]
    const convertToPixel = (price: number) => 590 + (35500 - price) * 0.02;
    const convertToNicePixel = (price: number) =>
      Math.round(Math.max(paneHeight * 0.05, Math.min(convertToPixel(price), paneHeight * 0.98)));

    // Two levels sitting past the 98% clamp (y=590 and y=596.33 -> 35,183.38) plus one completely off-screen (y=650)
    const overlays = [
      { id: 'red_level', name: 'horizontalStraightLine', visible: true, points: [{ value: 35500 }] },
      { id: 'dark_alert', name: 'priceAlertLine', visible: true, points: [{ value: 35183.38 }] },
      { id: 'offscreen_low', name: 'horizontalStraightLine', visible: true, points: [{ value: 32500 }] },
    ];

    const chart = {
      getDataList: () => [{ close: 47272.15, timestamp: barOpenMs }],
      getOverlays: () => overlays,
      getStyles: () => ({ candle: { priceMark: DEFAULT_PRICE_MARK_STYLE } }),
      getSymbol: () => ({ ticker: 'BTCUSDT' }),
      getPeriod: () => ({ span: 1, type: 'week' }),
    };

    const yAxis = { convertToPixel, convertToNicePixel };
    const yRed = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[0],
      rawY: convertToPixel(35500),
      paneHeight,
      nowMs,
    });
    const yDark = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[1],
      rawY: convertToPixel(35183.38),
      paneHeight,
      nowMs,
    });
    const yOffscreen = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[2],
      rawY: convertToPixel(32500),
      paneHeight,
      nowMs,
    });

    const half = DEFAULT_Y_AXIS_PILL_HEIGHT / 2;
    // Red (higher price) must sit cleanly above Dark (35,183.38) with full pill + gap separation
    assert.ok(yRed < yDark, `Expected yRed (${yRed}) < yDark (${yDark})`);
    assert.ok(
      yDark - yRed >= DEFAULT_Y_AXIS_PILL_HEIGHT + DEFAULT_Y_AXIS_PILL_GAP - 1e-6,
      `Expected >= ${DEFAULT_Y_AXIS_PILL_HEIGHT + DEFAULT_Y_AXIS_PILL_GAP}px separation, got ${yDark - yRed}px`
    );
    // Dark stays inside bottom edge (600 - 2 = 598)
    assert.ok(yDark + half <= paneHeight - 2 + 1e-6);
    // Off-screen level stays untouched at its off-screen rawY (never clamped onto bottom edge)
    assert.equal(yOffscreen, convertToPixel(32500));
  });

  it('protects the elevated 1.5px-bordered live price tag + countdown on compressed 1W charts and never displaces livePriceTag itself', () => {
    assert.equal(Y_AXIS_PILL_OVERLAY_NAMES.has('livePriceTag'), false);

    const elevatedPriceMarkStyle: PriceMarkStyleLike = {
      show: true,
      last: {
        show: true,
        text: {
          show: true,
          size: 12,
          paddingTop: 4,
          paddingBottom: 4,
          borderSize: 1.5,
        },
        extendTexts: [
          {
            show: true,
            position: 'below_price',
            size: 10,
            paddingTop: 1,
            paddingBottom: 3,
            borderSize: 0,
          },
        ],
      },
    };

    const withCountdown = computeLivePriceExclusionBox({
      priceY: 250,
      lastPrice: 68500,
      priceMarkStyle: elevatedPriceMarkStyle,
      hasCountdownText: true,
    });
    assert.deepEqual(withCountdown, {
      top: 238.5, // 250 - 6 - 4 - 1.5
      bottom: 275.5, // 250 + 6 + 4 + 1.5 + 14
      anchorPrice: 68500,
    });

    const withoutCountdown = computeLivePriceExclusionBox({
      priceY: 250,
      lastPrice: 68500,
      priceMarkStyle: elevatedPriceMarkStyle,
      hasCountdownText: false,
    });
    assert.deepEqual(withoutCountdown, {
      top: 238.5,
      bottom: 261.5,
      anchorPrice: 68500,
    });

    // Simulate a compressed 1W chart with livePriceTag, drawing, alert, and Avg Entry all within a few pixels of spot
    const nowMs = Date.UTC(2026, 0, 10, 12, 30, 0);
    const barOpenMs = Date.UTC(2026, 0, 5, 0, 0, 0);
    const toY = (price: number) => 250 + (68500 - price) * 0.005;
    const overlays = [
      { id: 'live_price_tag_overlay', name: 'livePriceTag', visible: true, points: [{ value: 0 }] },
      { id: 'draw_above', name: 'horizontalStraightLine', visible: true, points: [{ value: 69200 }] },
      { id: 'alert_below', name: 'priceAlertLine', visible: true, points: [{ value: 67800 }] },
      { id: 'avg_entry', name: 'avgEntryLine', visible: true, points: [{ value: 66900 }] },
    ];
    const chart = {
      getDataList: () => [{ close: 68500, timestamp: barOpenMs }],
      getOverlays: () => overlays,
      getStyles: () => ({ candle: { priceMark: elevatedPriceMarkStyle } }),
      getSymbol: () => ({ ticker: 'BTCUSDT' }),
      getPeriod: () => ({ span: 1, type: 'week' }),
    };
    const yAxis = { convertToPixel: toY, convertToNicePixel: toY };

    const yDrawAbove = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[1],
      rawY: toY(69200),
      paneHeight: 500,
      nowMs,
    });
    const yAlertBelow = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[2],
      rawY: toY(67800),
      paneHeight: 500,
      nowMs,
    });
    const yAvgEntry = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[3],
      rawY: toY(66900),
      paneHeight: 500,
      nowMs,
    });

    const half = DEFAULT_Y_AXIS_PILL_HEIGHT / 2; // 9.5
    // Drawing above spot stays strictly clear of the 1.5px white top border of the live price badge
    assert.ok(yDrawAbove + half <= withCountdown!.top - DEFAULT_Y_AXIS_PILL_GAP + 1e-6);
    // Alert below spot stays strictly clear of the live price + countdown bottom border
    assert.ok(yAlertBelow - half >= withCountdown!.bottom + DEFAULT_Y_AXIS_PILL_GAP - 1e-6);
    // Avg Entry stacks cleanly below the displaced alert without colliding
    assert.ok(yAvgEntry - yAlertBelow >= DEFAULT_Y_AXIS_PILL_HEIGHT + DEFAULT_Y_AXIS_PILL_GAP - 1e-6);
  });

  it('displaces aiTaLevelLine right-axis pills cleanly around the elevated live price tag and sibling pills', () => {
    const nowMs = Date.UTC(2026, 0, 10, 12, 30, 0);
    const barOpenMs = Date.UTC(2026, 0, 10, 12, 0, 0);
    const toY = (price: number) => 250 + (700 - price) * 1.4;
    const overlays = [
      { id: 'ai_ta_level_1W_resistance_0', name: 'aiTaLevelLine', visible: true, points: [{ value: 704 }] },
      { id: 'ai_ta_level_1W_support_1', name: 'aiTaLevelLine', visible: true, points: [{ value: 694 }] },
      { id: 'alert_near', name: 'priceAlertLine', visible: true, points: [{ value: 692 }] },
    ];
    const chart = {
      getDataList: () => [{ close: 700, timestamp: barOpenMs }],
      getOverlays: () => overlays,
      getStyles: () => ({ candle: { priceMark: DEFAULT_PRICE_MARK_STYLE } }),
      getSymbol: () => ({ ticker: 'ZECUSDT' }),
      getPeriod: () => ({ span: 1, type: 'hour' }),
    };
    const yAxis = { convertToPixel: toY, convertToNicePixel: toY };
    const exclusion = computeLivePriceExclusionBox({
      priceY: 250,
      lastPrice: 700,
      priceMarkStyle: DEFAULT_PRICE_MARK_STYLE,
      hasCountdownText: true,
    })!;

    const yAiRes = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[0],
      rawY: toY(704),
      paneHeight: 500,
      nowMs,
    });
    const yAiSup = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[1],
      rawY: toY(694),
      paneHeight: 500,
      nowMs,
    });
    const yAlert = resolveChartYAxisPillY({
      chart,
      yAxis,
      overlay: overlays[2],
      rawY: toY(692),
      paneHeight: 500,
      nowMs,
    });

    const half = DEFAULT_Y_AXIS_PILL_HEIGHT / 2;
    assert.ok(yAiRes + half <= exclusion.top - DEFAULT_Y_AXIS_PILL_GAP + 1e-6);
    assert.ok(yAiSup - half >= exclusion.bottom + DEFAULT_Y_AXIS_PILL_GAP - 1e-6);
    assert.ok(yAlert - yAiSup >= DEFAULT_Y_AXIS_PILL_HEIGHT + DEFAULT_Y_AXIS_PILL_GAP - 1e-6);
  });
});

