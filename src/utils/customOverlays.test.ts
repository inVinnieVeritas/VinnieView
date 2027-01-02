import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidGiphyMediaUrl,
  sanitizeDrawing,
  sanitizeGifExtendData,
} from './storage';
import { cloneDrawingWithOffset } from './drawingHistory';

if (typeof globalThis.window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    value: { navigator: { userAgent: 'node' } },
    configurable: true,
  });
}

const {
  AI_TA_LABEL_HEIGHT_PX,
  AI_TA_LABEL_LEFT_MARGIN_PX,
  AI_TA_LABEL_LINE_OFFSET_PX,
  AI_TA_LABEL_MAX_RIGHT_RATIO,
  AI_TA_LABEL_STAGGER_GAP_PX,
  AI_TA_LEVEL_BG_COLOR,
  AI_TA_LEVEL_COLOR,
  AI_TA_LEVEL_DASHED_VALUE,
  AI_TA_LEVEL_HOVER_LINE_WIDTH,
  AI_TA_LEVEL_LINE_WIDTH,
  ALERT_LABEL_LEFT_MARGIN_PX,
  ALERT_LABEL_LEFT_ZONE_WIDTH_PX,
  ALERT_LABEL_MIN_VERTICAL_GAP_PX,
  AVG_ENTRY_LABEL_BACKDROP_COLOR,
  AVG_ENTRY_OVERLAY_Z_LEVEL,
  AVG_ENTRY_PNL_GAP_PX,
  AVG_ENTRY_PNL_NEGATIVE_COLOR,
  AVG_ENTRY_PNL_POSITIVE_COLOR,
  blendHexColors,
  buildAiTaChartLabelStyle,
  buildAiTaLevelOverlayDescriptors,
  buildAiTaYAxisPillStyle,
  buildAvgEntryChartLabelStyle,
  buildAvgEntryPnlChartLabelStyle,
  buildLineLabelRect,
  buildSecondaryYAxisPillStyle,
  buildTradeExecutionMarkerFigures,
  buildTransparentChartLabelStyle,
  computeAvgEntryBadgeX,
  computeAvgEntryLabelLayout,
  computeAvgEntryUnrealizedPnl,
  computeFibonacciLevels,
  computeLivePriceTagGeometry,
  computeMeasureMetrics,
  createAiTaLevelOverlayExtendData,
  createPriceAlertOverlayExtendData,
  doLabelRectsOverlap,
  EMOJI_CATEGORIES,
  EMOJI_MARKER_OVERLAY_Z_LEVEL,
  estimateChartLabelWidth,
  formatAiTaLevelBadgeText,
  formatChartAlertBadgeText,
  formatMeasureElapsed,
  getAiTaLevelKey,
  HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX,
  LIVE_PRICE_OVERLAY_Z_LEVEL,
  LIVE_PRICE_TAG_BORDER_SIZE,
  resolveAiTaLevelLabelLayout,
  resolveAvgEntryVerticalPlacement,
  resolveHorizontalStraightLineLabelLayout,
  resolveLivePriceDirectionColor,
  resolveOverlayChartLabelSize,
  SECONDARY_Y_AXIS_PILL_BG_BASE,
  shouldShowAlertOverlayLabel,
  TRADE_MARKER_OVERLAY_Z_LEVEL,
} = await import('./customOverlays');

const {
  ALL_CHART_MARKER_IDS,
  getChartMarkerDataUri,
  getChartMarkerIconDefinition,
  getChartMarkerLabel,
  getChartMarkerSvgString,
  normalizeChartMarkerSymbol,
} = await import('./chartMarkerIcons');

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

  it('provides crisp vector SVG assets for every curated chart marker and preserves legacy IDs', () => {
    const allCategoryItems = EMOJI_CATEGORIES.flatMap((c) => [...c.items]);
    assert.equal(allCategoryItems.length, ALL_CHART_MARKER_IDS.length);

    for (const id of allCategoryItems) {
      const def = getChartMarkerIconDefinition(id);
      assert.ok(def, `Missing vector icon definition for ${id}`);
      assert.equal(def.id, id);
      assert.ok(getChartMarkerLabel(id).length > 0);

      const svg = getChartMarkerSvgString(id, 144);
      assert.ok(svg && svg.startsWith('<svg ') && svg.includes('viewBox="0 0 36 36"'));
      assert.ok(svg.endsWith('</svg>'));

      const uri = getChartMarkerDataUri(id);
      assert.ok(uri && uri.startsWith('data:image/svg+xml;charset=utf-8,'));
    }

    // Variation-selector-stripped legacy IDs resolve to canonical vector definitions
    assert.equal(normalizeChartMarkerSymbol('⚠'), '⚠️');
    assert.equal(normalizeChartMarkerSymbol('✈'), '✈️');
    assert.equal(normalizeChartMarkerSymbol('⬆'), '⬆️');
    assert.ok(getChartMarkerDataUri('⚠')?.startsWith('data:image/svg+xml;charset=utf-8,'));

    // Unknown custom legacy emojis degrade cleanly without throwing
    assert.equal(getChartMarkerIconDefinition('🦊'), null);
    assert.equal(getChartMarkerDataUri('🦊'), null);
    assert.equal(getChartMarkerLabel('🦊'), '🦊');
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

  it('strictly validates GIPHY HTTPS CDN URLs and blocks untrusted schemes or hosts', () => {
    assert.equal(isValidGiphyMediaUrl('https://media.giphy.com/media/abc123/200.gif'), true);
    assert.equal(isValidGiphyMediaUrl('https://media3.giphy.com/media/xyz/giphy.webp'), true);
    assert.equal(isValidGiphyMediaUrl('https://i.giphy.com/media/abc/200.gif'), true);

    assert.equal(isValidGiphyMediaUrl('http://media.giphy.com/media/abc123/200.gif'), false);
    assert.equal(isValidGiphyMediaUrl('javascript:alert(1)'), false);
    assert.equal(isValidGiphyMediaUrl('data:image/svg+xml,<svg/>'), false);
    assert.equal(isValidGiphyMediaUrl('https://evil.com/media/abc/200.gif'), false);
    assert.equal(isValidGiphyMediaUrl('https://giphy.com.evil.com/media/abc/200.gif'), false);
    assert.equal(isValidGiphyMediaUrl(''), false);
  });

  it('sanitizes, clamps, and clones gifMarker drawings safely', () => {
    const validGif = sanitizeDrawing({
      id: 'drw_gif_1',
      name: 'gifMarker',
      points: [{ timestamp: 1700000000000, value: 94500 }],
      styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
      lock: true,
      extendData: {
        giphyId: 'abc123XYZ',
        url: 'https://media.giphy.com/media/abc123XYZ/200.gif',
        previewUrl: 'https://media.giphy.com/media/abc123XYZ/100.gif',
        title: 'Bullish Rocket Sticker',
        mediaType: 'sticker',
        width: 999,
        aspectRatio: 10,
        opacity: 0.02,
      },
    });
    assert.ok(validGif);
    assert.equal(validGif.name, 'gifMarker');
    assert.deepEqual(validGif.extendData, {
      giphyId: 'abc123XYZ',
      url: 'https://media.giphy.com/media/abc123XYZ/200.gif',
      previewUrl: 'https://media.giphy.com/media/abc123XYZ/100.gif',
      title: 'Bullish Rocket Sticker',
      mediaType: 'sticker',
      width: 420,
      aspectRatio: 1,
      opacity: 0.15,
    });

    // Cloned gifMarker preserves independent extendData and offsets price
    const cloned = cloneDrawingWithOffset(validGif, 125, { unlock: true });
    assert.ok(cloned);
    assert.equal(cloned.lock, false);
    assert.equal(cloned.points[0].value, 94625);
    assert.deepEqual(cloned.extendData, validGif.extendData);
    assert.notEqual(cloned.extendData, validGif.extendData);

    // Rejects gifMarker with non-GIPHY or non-HTTPS URLs
    assert.equal(
      sanitizeGifExtendData({
        giphyId: 'bad1',
        url: 'https://example.com/spoof.gif',
        mediaType: 'gif',
        width: 120,
        aspectRatio: 1,
        opacity: 1,
      }),
      null
    );
    assert.equal(
      sanitizeDrawing({
        id: 'drw_gif_bad',
        name: 'gifMarker',
        points: [{ timestamp: 1700000000000, value: 94500 }],
        styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
        lock: false,
        extendData: {
          giphyId: 'bad1',
          url: 'http://media.giphy.com/media/bad1/200.gif',
          mediaType: 'sticker',
          width: 120,
          aspectRatio: 1,
          opacity: 1,
        },
      }),
      null
    );
  });

  it('sanitizes, normalizes, and clones TradingView sticker transforms (size 16-240, rotation, flipX, opacity) with legacy backward compatibility', async () => {
    const {
      normalizeStickerRotation,
      sanitizeEmojiExtendData,
    } = await import('./storage');

    assert.equal(normalizeStickerRotation(0), 0);
    assert.equal(normalizeStickerRotation(360), 0);
    assert.equal(normalizeStickerRotation(-45), 315);
    assert.equal(normalizeStickerRotation(405), 45);
    assert.equal(normalizeStickerRotation(Number.NaN), 0);

    // Transformed emojiMarker clamps size (16..240), normalizes rotation, preserves flipX & opacity
    const transformedEmoji = sanitizeDrawing({
      id: 'drw_emoji_tx',
      name: 'emojiMarker',
      points: [{ timestamp: 1700000000000, value: 95000 }],
      styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
      lock: false,
      extendData: {
        symbol: '🚀',
        fontSize: 320,
        color: '#ffffff',
        rotation: -30,
        flipX: true,
        opacity: 0.65,
      },
    });
    assert.ok(transformedEmoji);
    assert.deepEqual(transformedEmoji.extendData, {
      symbol: '🚀',
      fontSize: 240,
      color: '#ffffff',
      rotation: 330,
      flipX: true,
      opacity: 0.65,
    });

    // Minimum size clamp (16px) & omitting default rotation=0 / flipX=false / opacity=1
    assert.deepEqual(
      sanitizeEmojiExtendData({
        symbol: '🎯',
        fontSize: 8,
        color: '#ffffff',
        rotation: 360,
        flipX: false,
        opacity: 1,
      }),
      {
        symbol: '🎯',
        fontSize: 16,
        color: '#ffffff',
      }
    );

    // Cloned transformed emoji keeps rotation, flipX, opacity independently
    const clonedEmoji = cloneDrawingWithOffset(transformedEmoji, 250);
    assert.ok(clonedEmoji);
    assert.deepEqual(clonedEmoji.extendData, transformedEmoji.extendData);
    assert.notEqual(clonedEmoji.extendData, transformedEmoji.extendData);

    // GIF marker preserves rotation and flipX alongside width and opacity
    const rotatedGif = sanitizeGifExtendData({
      giphyId: 'rotGif1',
      url: 'https://media.giphy.com/media/rotGif1/200.gif',
      previewUrl: 'https://media.giphy.com/media/rotGif1/100.gif',
      title: 'Bullish Moon',
      mediaType: 'sticker',
      width: 150,
      aspectRatio: 1.25,
      opacity: 0.8,
      rotation: 90,
      flipX: true,
    });
    assert.deepEqual(rotatedGif, {
      giphyId: 'rotGif1',
      url: 'https://media.giphy.com/media/rotGif1/200.gif',
      previewUrl: 'https://media.giphy.com/media/rotGif1/100.gif',
      title: 'Bullish Moon',
      mediaType: 'sticker',
      width: 150,
      aspectRatio: 1.25,
      opacity: 0.8,
      rotation: 90,
      flipX: true,
    });
  });

  it('resolves Microsoft Fluent 3D URLs with variation-selector fallback and searches the 300+ emoji catalog', async () => {
    const {
      emojiToCodepointHex,
      getFluentEmojiCandidateUrls,
    } = await import('./fluentEmoji');
    const {
      EMOJI_CATALOG,
      EMOJI_CATALOG_CATEGORIES,
      getCatalogItemsByCategory,
      searchEmojiCatalog,
    } = await import('./emojiCatalog');

    assert.equal(emojiToCodepointHex('🚀'), '1f680');
    assert.equal(emojiToCodepointHex('⚠️'), '26a0-fe0f');

    // Legacy variation-selector-stripped warning sign upgrades cleanly to 26a0-fe0f first
    const warnUrls = getFluentEmojiCandidateUrls('⚠');
    assert.ok(warnUrls[0].endsWith('/26a0-fe0f.webp'));
    assert.ok(warnUrls[1].endsWith('/26a0.webp'));

    // Rich searchable catalog covers 250+ emojis across all 4 categories with Trading & Crypto pinned
    assert.ok(EMOJI_CATALOG.length >= 250, `Expected >=250 catalog emojis, got ${EMOJI_CATALOG.length}`);
    assert.equal(EMOJI_CATALOG_CATEGORIES[0].id, 'trading');

    const tradingSymbols = new Set(getCatalogItemsByCategory('trading').map((i) => i.symbol));
    for (const required of ['🚀', '🐂', '🐻', '💀', '🎯', '🚩', '💣', '⚠️', '💰', '👀', '🔥', '✅']) {
      assert.ok(tradingSymbols.has(required), `Missing required trading sticker ${required}`);
    }

    const rocketMatches = searchEmojiCatalog('rocket');
    assert.equal(rocketMatches[0]?.symbol, '🚀');

    const rektMatches = searchEmojiCatalog('rekt');
    assert.ok(rektMatches.some((item) => item.symbol === '💀'));
  });

  it('positions the Avg Entry inline label left-of-center and clamps cleanly on narrow viewports', () => {
    const label = 'Avg Entry $68,420.50';

    // Desktop pane: anchored ~26% from left edge, well clear of right-side candles & price axis
    const desktopX = computeAvgEntryBadgeX(1200, label);
    assert.equal(desktopX, 312);

    // Medium pane: still ~26% from left edge
    const mediumX = computeAvgEntryBadgeX(600, label);
    assert.equal(mediumX, 156);

    // Narrow viewport: clamped inward so the badge never spills onto the right price axis
    const narrowX = computeAvgEntryBadgeX(200, label);
    assert.ok(narrowX >= 12);
    assert.ok(narrowX < Math.round(200 * 0.26));

    // Ultra-narrow / degenerate widths never clip past left margin
    assert.equal(computeAvgEntryBadgeX(120, label), 12);
    assert.equal(computeAvgEntryBadgeX(0, label), 12);
    assert.equal(computeAvgEntryBadgeX(Number.NaN, label), 12);
  });

  it('hides colliding on-chart alert labels within 20px vertically and reveals hovered alerts on top', () => {
    assert.equal(ALERT_LABEL_LEFT_MARGIN_PX, 12);
    assert.equal(ALERT_LABEL_MIN_VERTICAL_GAP_PX, 20);

    // Well-spaced alerts (>= 20px apart) all show their labels
    const spaced = [
      { id: 'a1', y: 100 },
      { id: 'a2', y: 120 },
      { id: 'a3', y: 165 },
    ];
    assert.equal(shouldShowAlertOverlayLabel('a1', spaced, { paneHeight: 500 }), true);
    assert.equal(shouldShowAlertOverlayLabel('a2', spaced, { paneHeight: 500 }), true);
    assert.equal(shouldShowAlertOverlayLabel('a3', spaced, { paneHeight: 500 }), true);

    // Compressed higher-timeframe cluster (< 20px apart) hides colliding labels while keeping distant label visible
    const compressed = [
      { id: 'c1', y: 200 },
      { id: 'c2', y: 211 },
      { id: 'c3', y: 219 },
      { id: 'far', y: 310 },
    ];
    assert.equal(shouldShowAlertOverlayLabel('c1', compressed, { paneHeight: 500 }), false);
    assert.equal(shouldShowAlertOverlayLabel('c2', compressed, { paneHeight: 500 }), false);
    assert.equal(shouldShowAlertOverlayLabel('c3', compressed, { paneHeight: 500 }), false);
    assert.equal(shouldShowAlertOverlayLabel('far', compressed, { paneHeight: 500 }), true);

    // Hovering an alert inside a colliding cluster temporarily reveals ONLY that alert's label
    const hoveredCluster = [
      { id: 'c1', y: 200, hovered: false },
      { id: 'c2', y: 211, hovered: true },
      { id: 'c3', y: 219, hovered: false },
    ];
    assert.equal(shouldShowAlertOverlayLabel('c1', hoveredCluster, { paneHeight: 500 }), false);
    assert.equal(shouldShowAlertOverlayLabel('c2', hoveredCluster, { paneHeight: 500 }), true);
    assert.equal(shouldShowAlertOverlayLabel('c3', hoveredCluster, { paneHeight: 500 }), false);

    // Off-screen alerts outside the visible viewport never suppress visible on-screen alert labels
    const withOffscreen = [
      { id: 'visible', y: 12 },
      { id: 'offscreen_top', y: -40 },
      { id: 'offscreen_bottom', y: 545 },
    ];
    assert.equal(shouldShowAlertOverlayLabel('visible', withOffscreen, { paneHeight: 500 }), true);
  });

  it('hides resting alert labels that collide with left-side drawing labels (<= 180px) and reveals them on hover', () => {
    assert.equal(ALERT_LABEL_LEFT_ZONE_WIDTH_PX, 180);

    const alerts = [
      { id: 'near_target', y: 150, hovered: false },
      { id: 'clear_alert', y: 240, hovered: false },
    ];
    const drawingLabels = [
      // Left-side horizontal line label like "Target 2" within 20px vertically of near_target
      { id: 'draw_target2', x: 12, y: 158 },
      // Far-right drawing label at same Y as clear_alert should NOT hide the left-aligned alert label
      { id: 'draw_right', x: 420, y: 242 },
    ];

    assert.equal(
      shouldShowAlertOverlayLabel('near_target', alerts, {
        paneHeight: 500,
        drawingLabels,
      }),
      false
    );
    assert.equal(
      shouldShowAlertOverlayLabel('clear_alert', alerts, {
        paneHeight: 500,
        drawingLabels,
      }),
      true
    );

    // Hovering the colliding alert line or its Y-axis pill still reveals the full label on top
    assert.equal(
      shouldShowAlertOverlayLabel(
        'near_target',
        [
          { id: 'near_target', y: 150, hovered: true },
          { id: 'clear_alert', y: 240, hovered: false },
        ],
        {
          paneHeight: 500,
          drawingLabels,
        }
      ),
      true
    );
  });

  it('always seeds recreated priceAlertLine overlays with hovered: false so timeframe switches cannot stick labels open', () => {
    const recreated = createPriceAlertOverlayExtendData({
      alertId: 'a1',
      alertType: 'price',
      condition: 'above',
      active: true,
      triggered: false,
      chartInterval: '1w',
      note: 'Weekly level',
    });

    assert.equal(recreated.hovered, false);
    assert.equal(recreated.chartInterval, '1w');

    // Colliding recreated alerts must remain hidden at rest until genuinely hovered again
    const candidates = [
      { id: 'price_alert_a1', y: 200, hovered: recreated.hovered },
      { id: 'price_alert_a2', y: 210, hovered: false },
    ];
    assert.equal(shouldShowAlertOverlayLabel('price_alert_a1', candidates, { paneHeight: 500 }), false);
  });

  it('styles secondary Y-axis pills as dark-themed outlined badges with stroke_fill and readable hover contrast', () => {
    const resting = buildSecondaryYAxisPillStyle('#f59e0b');
    assert.equal(resting.style, 'stroke_fill');
    assert.equal(resting.borderSize, 1);
    assert.equal(resting.borderColor, '#f59e0b');
    assert.equal(resting.backgroundColor, blendHexColors('#f59e0b', SECONDARY_Y_AXIS_PILL_BG_BASE, 0.18));
    assert.notEqual(resting.backgroundColor, '#f59e0b');
    assert.equal(resting.color, blendHexColors('#ffffff', '#f59e0b', 0.62));
    assert.equal(resting.weight, '600');

    const hovered = buildSecondaryYAxisPillStyle('#f59e0b', { hovered: true });
    assert.equal(hovered.style, 'stroke_fill');
    assert.equal(hovered.color, '#ffffff');
    assert.equal(hovered.weight, '700');
    assert.equal(hovered.backgroundColor, blendHexColors('#f59e0b', SECONDARY_Y_AXIS_PILL_BG_BASE, 0.3));

    const muted = buildSecondaryYAxisPillStyle('#64748b', { muted: true });
    assert.equal(muted.style, 'stroke_fill');
    assert.equal(muted.borderColor, '#475569');
    assert.equal(muted.color, '#cbd5e1');
  });

  it('elevates livePriceTag above hovered overlays with unified border geometry and a left-pointing notch', () => {
    // Must exceed KLineCharts hover promotion (Number.MAX_SAFE_INTEGER) so no secondary pill paints over it
    assert.ok(Number.isFinite(LIVE_PRICE_OVERLAY_Z_LEVEL));
    assert.ok(LIVE_PRICE_OVERLAY_Z_LEVEL > Number.MAX_SAFE_INTEGER);
    assert.equal(LIVE_PRICE_TAG_BORDER_SIZE, 1.5);

    const withCountdown = computeLivePriceTagGeometry({
      priceY: 250,
      axisWidth: 78,
      isFromZero: true,
      hasCountdown: true,
    });
    assert.equal(withCountdown.priceCenterY, 250);
    assert.equal(withCountdown.outerTop, 238.5); // 250 - 10 - 1.5
    assert.equal(withCountdown.outerBottom, 275.5); // 250 + 10 + 14 + 1.5
    assert.ok(withCountdown.notchTipX < withCountdown.bodyLeft);
    assert.equal(withCountdown.textAlign, 'left');
    assert.ok(withCountdown.countdownCenterY !== null && withCountdown.countdownCenterY > 250);

    const leftAxisNoCountdown = computeLivePriceTagGeometry({
      priceY: 250,
      axisWidth: 78,
      isFromZero: false,
      hasCountdown: false,
    });
    assert.equal(leftAxisNoCountdown.outerTop, 238.5);
    assert.equal(leftAxisNoCountdown.outerBottom, 261.5); // 250 + 10 + 1.5
    assert.ok(leftAxisNoCountdown.notchTipX > leftAxisNoCountdown.bodyRight);
    assert.equal(leftAxisNoCountdown.textAlign, 'right');
    assert.equal(leftAxisNoCountdown.countdownCenterY, null);

    // Directional fill matches candle up / down / flat polarity
    assert.equal(resolveLivePriceDirectionColor({ open: 100, close: 105 }), '#089981');
    assert.equal(resolveLivePriceDirectionColor({ open: 100, close: 95 }), '#f23645');
    assert.equal(resolveLivePriceDirectionColor({ open: 100, close: 100 }), '#787b86');
  });

  it('builds ephemeral high-contrast violet AI TA level overlays with 1D/1W prefixed tags, per-level hidden filtering, and blocks drawing persistence', () => {
    assert.equal(AI_TA_LEVEL_COLOR, '#c084fc');
    assert.equal(AI_TA_LEVEL_BG_COLOR, '#2e1065');
    assert.deepEqual(AI_TA_LEVEL_DASHED_VALUE, [6, 4]);
    assert.equal(AI_TA_LEVEL_LINE_WIDTH, 1);
    assert.equal(AI_TA_LEVEL_HOVER_LINE_WIDTH, 1.5);

    const yPillRest = buildAiTaYAxisPillStyle();
    assert.equal(yPillRest.style, 'stroke_fill');
    assert.equal(yPillRest.backgroundColor, '#2e1065');
    assert.equal(yPillRest.borderColor, '#c084fc');
    assert.equal(yPillRest.borderSize, 1.5);
    assert.equal(yPillRest.color, '#ffffff');
    assert.equal(yPillRest.weight, '700');

    const resData = createAiTaLevelOverlayExtendData({
      levelId: 'ai_ta_ZECUSDT_1D_0_resistance',
      timeframe: '1D',
      type: 'resistance',
      price: 965,
      label: 'Range Ceiling',
      note: 'Multi-week rejection zone',
      currencySymbol: '$',
    });
    assert.equal(resData.hovered, false);
    assert.equal(
      formatAiTaLevelBadgeText({
        timeframe: resData.timeframe,
        type: resData.type,
        price: 965,
        precision: 2,
        note: resData.note,
        hovered: false,
      }),
      'AI 1D Res · $965.00'
    );
    assert.equal(
      formatAiTaLevelBadgeText({
        timeframe: resData.timeframe,
        type: resData.type,
        price: 965,
        precision: 2,
        note: resData.note,
        hovered: true,
      }),
      'AI 1D Res · $965.00 — Multi-week rejection zone'
    );

    assert.equal(
      formatAiTaLevelBadgeText({
        timeframe: '1W',
        type: 'support',
        price: 588.3,
        precision: 2,
        note: 'Prior breakout base',
        hovered: false,
      }),
      'AI 1W Sup · $588.30'
    );

    assert.equal(
      formatAiTaLevelBadgeText({
        timeframe: '1W',
        type: 'target',
        price: 1388,
        precision: 2,
        note: 'Upper channel target',
        hovered: false,
      }),
      'AI 1W Target · $1,388.00'
    );

    const sampleLevels = [
      { type: 'resistance' as const, price: 965, label: 'Ceiling', note: 'Supply cap' },
      { type: 'support' as const, price: 588.3, label: 'Floor', note: 'Demand base' },
      { type: 'target' as const, price: -10, label: 'Invalid', note: 'Skipped' },
    ];
    const descriptors = buildAiTaLevelOverlayDescriptors({
      symbol: 'ZECUSDT',
      timeframe: '1W',
      levels: sampleLevels,
    });
    assert.equal(descriptors.length, 2);
    assert.equal(descriptors[0].id, 'ai_ta_ZECUSDT_1W_0_resistance');
    assert.equal(descriptors[0].extendData.hovered, false);
    assert.equal(descriptors[1].id, 'ai_ta_ZECUSDT_1W_1_support');

    // Per-level eye exclusion removes ONLY the hidden level while keeping remaining overlay IDs stable
    const hiddenKey = getAiTaLevelKey(sampleLevels[0], 0);
    const filtered = buildAiTaLevelOverlayDescriptors({
      symbol: 'ZECUSDT',
      timeframe: '1W',
      levels: sampleLevels,
      hiddenLevelKeys: [hiddenKey],
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 'ai_ta_ZECUSDT_1W_1_support');

    // Ephemeral AI TA overlays must NEVER be accepted into persisted user drawings
    const rejectedDrawing = sanitizeDrawing({
      id: 'ai_ta_ZECUSDT_1W_0_resistance',
      name: 'aiTaLevelLine',
      points: [{ value: 965 }],
      styles: { color: AI_TA_LEVEL_COLOR, lineStyle: 'dashed', lineWidth: 2 },
      lock: true,
    });
    assert.equal(rejectedDrawing, null);
  });

  it('positions horizontalStraightLine labels left-aligned near the left edge and resolves left-zone collisions cleanly', () => {
    assert.equal(HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX, ALERT_LABEL_LEFT_MARGIN_PX);

    // Single horizontal line renders left-aligned at x = 12, cleanly above the line
    const single = resolveHorizontalStraightLineLabelLayout(
      'drw_1',
      [{ id: 'drw_1', y: 200 }],
      { paneHeight: 500 }
    );
    assert.equal(single.show, true);
    assert.equal(single.x, HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX);
    assert.equal(single.align, 'left');
    assert.equal(single.baseline, 'bottom');
    assert.ok(single.y < 200);

    // Line near the top edge flips cleanly below the line so it never clips off-screen
    const topEdge = resolveHorizontalStraightLineLabelLayout(
      'drw_top',
      [{ id: 'drw_top', y: 14 }],
      { paneHeight: 500 }
    );
    assert.equal(topEdge.show, true);
    assert.equal(topEdge.x, HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX);
    assert.equal(topEdge.align, 'left');
    assert.equal(topEdge.baseline, 'top');
    assert.ok(topEdge.y > 14);

    // Two closely spaced horizontal lines stay readable: top stays above, lower flips below
    const closePair = [
      { id: 'drw_a', y: 200 },
      { id: 'drw_b', y: 210 },
    ];
    const layoutA = resolveHorizontalStraightLineLabelLayout('drw_a', closePair, {
      paneHeight: 500,
    });
    const layoutB = resolveHorizontalStraightLineLabelLayout('drw_b', closePair, {
      paneHeight: 500,
    });
    assert.equal(layoutA.show, true);
    assert.equal(layoutA.baseline, 'bottom');
    assert.equal(layoutB.show, true);
    assert.equal(layoutB.baseline, 'top');
    assert.equal(layoutB.x, HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX);

    // A 3rd tightly packed line inside the same 14px band suppresses rather than stacking unreadably
    const crowdedTriple = [
      { id: 'drw_a', y: 200 },
      { id: 'drw_b', y: 208 },
      { id: 'drw_c', y: 214 },
    ];
    const layoutC = resolveHorizontalStraightLineLabelLayout('drw_c', crowdedTriple, {
      paneHeight: 500,
    });
    assert.equal(layoutC.show, false);

    // Left-zone Avg Entry obstacle causes a nearby horizontal line label to flip below cleanly
    const vsAvgEntry = resolveHorizontalStraightLineLabelLayout(
      'drw_near_avg',
      [{ id: 'drw_near_avg', y: 200 }],
      {
        paneHeight: 500,
        leftZoneObstacles: [{ id: 'avg_entry', x: 120, y: 200 }],
        leftZoneWidthPx: ALERT_LABEL_LEFT_ZONE_WIDTH_PX,
      }
    );
    assert.equal(vsAvgEntry.show, true);
    assert.equal(vsAvgEntry.baseline, 'top');

    // Alert/AI labels yield cleanly when a horizontalStraightLine sits in the left margin at the same Y
    assert.equal(
      shouldShowAlertOverlayLabel('alert_1', [{ id: 'alert_1', y: 200, hovered: false }], {
        paneHeight: 500,
        drawingLabels: [{ id: 'drw_1', x: HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX, y: 200 }],
      }),
      false
    );

    // Horizontal line and resting AI labels remain transparent with no border box
    const hLineStyle = buildTransparentChartLabelStyle('#c084fc');
    assert.equal(hLineStyle.color, '#c084fc');
    assert.equal(hLineStyle.backgroundColor, 'transparent');
    assert.equal(hLineStyle.borderColor, 'transparent');
    assert.equal(hLineStyle.borderSize, 0);

    // Only Avg Entry uses the canvas-matched #131722 knockout backdrop to stay readable over compressed lines
    const avgEntryStyle = buildAvgEntryChartLabelStyle();
    assert.equal(avgEntryStyle.backgroundColor, AVG_ENTRY_LABEL_BACKDROP_COLOR);
    assert.equal(avgEntryStyle.backgroundColor, 'rgba(19, 23, 34, 0.92)');
    assert.equal(avgEntryStyle.borderColor, 'transparent');
    assert.equal(avgEntryStyle.borderSize, 0);
    assert.equal(avgEntryStyle.borderRadius, 2);
    assert.equal(avgEntryStyle.weight, '700');

    const aiRestStyle = buildAiTaChartLabelStyle({ hovered: false });
    assert.equal(aiRestStyle.backgroundColor, 'transparent');
    assert.equal(aiRestStyle.borderColor, 'transparent');
    assert.equal(aiRestStyle.borderSize, 0);

    // Hovering an ephemeral AI level uses a light translucent hover-only pill for the expanded note
    const aiHoverStyle = buildAiTaChartLabelStyle({ hovered: true });
    assert.equal(aiHoverStyle.color, '#ffffff');
    assert.equal(aiHoverStyle.backgroundColor, 'rgba(46, 16, 101, 0.78)');
    assert.equal(aiHoverStyle.borderSize, 1);
  });

  it('staggers closely spaced resting AI levels horizontally without mutual suppression and checks 2D Avg Entry bounds', () => {
    const targetText = 'AI 1D Target · $0.1868';
    const resText = 'AI 1D Res · $0.1788';
    const targetWidth = estimateChartLabelWidth(targetText);
    const resWidth = estimateChartLabelWidth(resText);

    // 1. Two closely spaced AI levels (~8px apart vertically) must NOT mutually suppress each other.
    // Pass in reverse order to prove greedy placement is deterministically ordered top-to-bottom.
    const closePair = [
      { id: 'ai_res', y: 148, type: 'resistance' as const, text: resText, hovered: false },
      { id: 'ai_target', y: 140, type: 'target' as const, text: targetText, hovered: false },
    ];
    const targetLayout = resolveAiTaLevelLabelLayout('ai_target', closePair, {
      paneWidth: 960,
      paneHeight: 500,
    });
    const resLayout = resolveAiTaLevelLabelLayout('ai_res', closePair, {
      paneWidth: 960,
      paneHeight: 500,
    });

    assert.equal(targetLayout.show, true);
    assert.equal(targetLayout.x, AI_TA_LABEL_LEFT_MARGIN_PX);
    assert.equal(targetLayout.y, 140 - AI_TA_LABEL_LINE_OFFSET_PX);
    assert.equal(targetLayout.staggered, false);

    assert.equal(resLayout.show, true);
    assert.equal(resLayout.staggered, true);
    assert.equal(resLayout.y, 148 - AI_TA_LABEL_LINE_OFFSET_PX);
    assert.ok(
      resLayout.x >= AI_TA_LABEL_LEFT_MARGIN_PX + targetWidth + AI_TA_LABEL_STAGGER_GAP_PX,
      `Expected staggered x (${resLayout.x}) >= ${AI_TA_LABEL_LEFT_MARGIN_PX + targetWidth + AI_TA_LABEL_STAGGER_GAP_PX}`
    );

    // Placed 2D rects must not overlap
    const targetRect = buildLineLabelRect({
      x: targetLayout.x,
      lineY: 140,
      width: targetWidth,
      height: AI_TA_LABEL_HEIGHT_PX,
      baseline: targetLayout.baseline,
    });
    const resRect = buildLineLabelRect({
      x: resLayout.x,
      lineY: 148,
      width: resWidth,
      height: AI_TA_LABEL_HEIGHT_PX,
      baseline: resLayout.baseline,
    });
    assert.equal(doLabelRectsOverlap(targetRect, resRect), false);

    // 2. Deterministic tie-breaking at identical pixel Y: Target -> Res -> Sup
    const sameY = [
      { id: 'ai_sup', y: 220, type: 'support' as const, text: 'AI 1D Sup · $0.1750' },
      { id: 'ai_res', y: 220, type: 'resistance' as const, text: resText },
      { id: 'ai_target', y: 220, type: 'target' as const, text: targetText },
    ];
    const tieTarget = resolveAiTaLevelLabelLayout('ai_target', sameY, {
      paneWidth: 1000,
      paneHeight: 500,
    });
    const tieRes = resolveAiTaLevelLabelLayout('ai_res', sameY, {
      paneWidth: 1000,
      paneHeight: 500,
    });
    const tieSup = resolveAiTaLevelLabelLayout('ai_sup', sameY, {
      paneWidth: 1000,
      paneHeight: 500,
    });
    assert.equal(tieTarget.show, true);
    assert.equal(tieTarget.x, AI_TA_LABEL_LEFT_MARGIN_PX);
    assert.equal(tieRes.show, true);
    assert.ok(tieRes.x > tieTarget.x);
    assert.equal(tieSup.show, true);
    assert.ok(tieSup.x > tieRes.x);

    // 3. An Avg Entry label positioned further right (~26% pane width) does NOT suppress
    // a far-left AI label at the same Y because their 2D X bounds do not overlap.
    const avgText = 'Avg Entry $0.1820';
    const avgX = computeAvgEntryBadgeX(960, avgText);
    const avgWidth = estimateChartLabelWidth(avgText);
    const avgRect = buildLineLabelRect({
      x: avgX,
      lineY: 148,
      width: avgWidth,
      height: AI_TA_LABEL_HEIGHT_PX,
      lineOffsetPx: 4,
    });
    assert.ok(avgX > AI_TA_LABEL_LEFT_MARGIN_PX + resWidth + 10);

    const soloNearAvg = resolveAiTaLevelLabelLayout(
      'ai_res',
      [{ id: 'ai_res', y: 148, type: 'resistance', text: resText }],
      {
        paneWidth: 960,
        paneHeight: 500,
        obstacles: [avgRect],
      }
    );
    assert.equal(soloNearAvg.show, true);
    assert.equal(soloNearAvg.x, AI_TA_LABEL_LEFT_MARGIN_PX);
    assert.equal(soloNearAvg.staggered, false);

    // When a second close AI label staggers right into Avg Entry's X span, it jumps cleanly past Avg Entry
    const pairWithAvg = resolveAiTaLevelLabelLayout('ai_res', closePair, {
      paneWidth: 1000,
      paneHeight: 500,
      obstacles: [
        buildLineLabelRect({
          x: computeAvgEntryBadgeX(1000, avgText),
          lineY: 148,
          width: avgWidth,
          height: AI_TA_LABEL_HEIGHT_PX,
          lineOffsetPx: 4,
        }),
      ],
    });
    const avgRight1000 = computeAvgEntryBadgeX(1000, avgText) + avgWidth;
    assert.equal(pairWithAvg.show, true);
    assert.equal(pairWithAvg.staggered, true);
    assert.ok(pairWithAvg.x >= avgRight1000 + AI_TA_LABEL_STAGGER_GAP_PX);
    assert.ok(pairWithAvg.x + resWidth <= 1000 * AI_TA_LABEL_MAX_RIGHT_RATIO);

    // 4. Suppresses a staggered resting label only if staggering would cross ~55% of pane width,
    // while keeping the higher-priority label visible and still revealing the suppressed label on hover.
    const narrowTarget = resolveAiTaLevelLabelLayout('ai_target', closePair, {
      paneWidth: 460,
      paneHeight: 500,
    });
    const narrowResRest = resolveAiTaLevelLabelLayout('ai_res', closePair, {
      paneWidth: 460,
      paneHeight: 500,
    });
    assert.equal(narrowTarget.show, true);
    assert.equal(narrowTarget.x, AI_TA_LABEL_LEFT_MARGIN_PX);
    assert.equal(narrowResRest.show, false);

    const narrowResHovered = resolveAiTaLevelLabelLayout(
      'ai_res',
      [
        { id: 'ai_res', y: 148, type: 'resistance', text: resText, hovered: true },
        { id: 'ai_target', y: 140, type: 'target', text: targetText, hovered: false },
      ],
      {
        paneWidth: 460,
        paneHeight: 500,
      }
    );
    assert.equal(narrowResHovered.show, true);
    assert.equal(narrowResHovered.x, AI_TA_LABEL_LEFT_MARGIN_PX);

    // 5. Higher-priority manual drawing obstacle at x=12 causes AI label to stagger right cleanly
    const manualObstacle = buildLineLabelRect({
      x: HORIZONTAL_LINE_LABEL_LEFT_MARGIN_PX,
      lineY: 200,
      width: estimateChartLabelWidth('Key Pivot', { charWidthPx: 6.4 }),
      height: 18,
    });
    const aiBesideManual = resolveAiTaLevelLabelLayout(
      'ai_res',
      [{ id: 'ai_res', y: 202, type: 'resistance', text: resText }],
      {
        paneWidth: 960,
        paneHeight: 500,
        obstacles: [manualObstacle],
      }
    );
    assert.equal(aiBesideManual.show, true);
    assert.equal(aiBesideManual.staggered, true);
    assert.ok(aiBesideManual.x >= manualObstacle.right + AI_TA_LABEL_STAGGER_GAP_PX);

    // 6. 2D X-overlap guard on alerts: far-right Avg Entry does not suppress a left-margin alert
    assert.equal(
      shouldShowAlertOverlayLabel('alert_1', [{ id: 'alert_1', y: 148, hovered: false }], {
        paneHeight: 500,
        targetWidth: estimateChartLabelWidth('Alert > 0.18', { extraPaddingPx: 14 }),
        drawingLabels: [{ id: 'avg_entry', x: avgX, y: 148, width: avgWidth }],
      }),
      true
    );
  });

  it('computes and formats live unrealized P&L for Avg Entry across positive, negative, flat, missing-price, and missing-quantity cases', () => {
    assert.equal(AVG_ENTRY_PNL_POSITIVE_COLOR, '#34d399');
    assert.equal(AVG_ENTRY_PNL_NEGATIVE_COLOR, '#f87171');

    // Positive P&L with quantity -> high-contrast emerald (#34d399) with % before $
    const pos = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 100,
      currentPrice: 151.2,
      quantity: 399.86 / 51.2,
      currency: 'USD',
    });
    assert.ok(pos);
    assert.equal(pos.isPositive, true);
    assert.equal(pos.color, '#34d399');
    assert.equal(pos.text, '+51.2% (+$399.86)');

    // Negative P&L with quantity -> bright coral-red (#f87171) with % before $
    const neg = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 100,
      currentPrice: 78.6,
      quantity: 228.95 / 21.4,
      currency: 'USD',
    });
    assert.ok(neg);
    assert.equal(neg.isPositive, false);
    assert.equal(neg.color, '#f87171');
    assert.equal(neg.text, '-21.4% (-$228.95)');

    // Flat / zero P&L -> green (>= 0) with +0.0% (+$0.00)
    const flat = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 50,
      currentPrice: 50,
      quantity: 10,
      currency: 'USD',
    });
    assert.ok(flat);
    assert.equal(flat.isPositive, true);
    assert.equal(flat.color, AVG_ENTRY_PNL_POSITIVE_COLOR);
    assert.equal(flat.dollarPnl, 0);
    assert.equal(flat.pctPnl, 0);
    assert.equal(flat.text, '+0.0% (+$0.00)');

    // Compact formatting for large/small dollar amounts and EUR currency
    const largeGain = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 1000,
      currentPrice: 1250,
      quantity: 500,
      currency: 'USD',
    });
    assert.ok(largeGain);
    assert.equal(largeGain.text, '+25.0% (+$125.0K)');

    const millionLoss = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 1000,
      currentPrice: 500,
      quantity: 3000,
      currency: 'USD',
    });
    assert.ok(millionLoss);
    assert.equal(millionLoss.text, '-50.0% (-$1.50M)');

    const tinyGain = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 0.001,
      currentPrice: 0.00142,
      quantity: 10,
      currency: 'USD',
    });
    assert.ok(tinyGain);
    assert.equal(tinyGain.text, '+42.0% (+$0.0042)');

    const eurGain = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 100,
      currentPrice: 110,
      quantity: 2,
      currency: 'EUR',
    });
    assert.ok(eurGain);
    assert.equal(eurGain.text, '+10.0% (+€20.00)');

    // Missing or <= 0 quantity -> percentage-only suffix
    const noQtyPos = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 100,
      currentPrice: 151.2,
      quantity: 0,
    });
    assert.ok(noQtyPos);
    assert.equal(noQtyPos.dollarPnl, null);
    assert.equal(noQtyPos.color, AVG_ENTRY_PNL_POSITIVE_COLOR);
    assert.equal(noQtyPos.text, '+51.2%');

    const noQtyNeg = computeAvgEntryUnrealizedPnl({
      avgEntryPrice: 100,
      currentPrice: 93.8,
      quantity: undefined,
    });
    assert.ok(noQtyNeg);
    assert.equal(noQtyNeg.dollarPnl, null);
    assert.equal(noQtyNeg.color, AVG_ENTRY_PNL_NEGATIVE_COLOR);
    assert.equal(noQtyNeg.text, '-6.2%');

    // Invalid avgEntryPrice or missing/non-finite currentPrice -> cleanly omitted (null)
    assert.equal(
      computeAvgEntryUnrealizedPnl({ avgEntryPrice: 0, currentPrice: 100, quantity: 5 }),
      null
    );
    assert.equal(
      computeAvgEntryUnrealizedPnl({ avgEntryPrice: -10, currentPrice: 100, quantity: 5 }),
      null
    );
    assert.equal(
      computeAvgEntryUnrealizedPnl({ avgEntryPrice: 100, currentPrice: null, quantity: 5 }),
      null
    );
    assert.equal(
      computeAvgEntryUnrealizedPnl({ avgEntryPrice: 100, currentPrice: Number.NaN, quantity: 5 }),
      null
    );
    assert.equal(
      computeAvgEntryUnrealizedPnl({
        avgEntryPrice: 100,
        currentPrice: Number.POSITIVE_INFINITY,
        quantity: 5,
      }),
      null
    );
  });

  it('expands Avg Entry 2D collision bounding box and uses knockout backdrop, higher zLevel, and smart vertical flip placement', () => {
    assert.ok(AVG_ENTRY_OVERLAY_Z_LEVEL > 0);
    assert.ok(AVG_ENTRY_OVERLAY_Z_LEVEL < LIVE_PRICE_OVERLAY_Z_LEVEL);

    const avgBaseStyle = buildAvgEntryChartLabelStyle();
    const pnlStyle = buildAvgEntryPnlChartLabelStyle(AVG_ENTRY_PNL_POSITIVE_COLOR);
    assert.equal(pnlStyle.color, '#34d399');
    assert.equal(pnlStyle.weight, avgBaseStyle.weight);
    assert.equal(pnlStyle.weight, '700');
    assert.equal(pnlStyle.backgroundColor, 'rgba(19, 23, 34, 0.92)');
    assert.equal(pnlStyle.borderColor, 'transparent');
    assert.equal(pnlStyle.borderSize, 0);
    assert.equal(pnlStyle.borderRadius, 2);
    assert.equal(pnlStyle.paddingLeft, 3);
    assert.equal(pnlStyle.paddingRight, 3);

    // Other horizontal and resting AI labels remain strictly transparent
    assert.equal(buildTransparentChartLabelStyle('#2962ff').backgroundColor, 'transparent');
    assert.equal(buildAiTaChartLabelStyle({ hovered: false }).backgroundColor, 'transparent');

    // Smart vertical placement: defaults above when clear
    const clearAbove = resolveAvgEntryVerticalPlacement({
      lineY: 200,
      peerLineYs: [150, 260],
      paneHeight: 500,
    });
    assert.equal(clearAbove.drawBelow, false);
    assert.equal(clearAbove.baseline, 'bottom');
    assert.equal(clearAbove.y, 196);

    // Flips cleanly below when another horizontal line sits within 16px above and 16px below is clear
    const crowdedAbove = resolveAvgEntryVerticalPlacement({
      lineY: 200,
      peerLineYs: [188, 250],
      paneHeight: 500,
    });
    assert.equal(crowdedAbove.drawBelow, true);
    assert.equal(crowdedAbove.baseline, 'top');
    assert.equal(crowdedAbove.y, 204);

    // Stays above when crowded within 16px on BOTH sides
    const crowdedBoth = resolveAvgEntryVerticalPlacement({
      lineY: 200,
      peerLineYs: [190, 212],
      paneHeight: 500,
    });
    assert.equal(crowdedBoth.drawBelow, false);
    assert.equal(crowdedBoth.baseline, 'bottom');
    assert.equal(crowdedBoth.y, 196);

    // Near top edge always flips below; near bottom edge stays above even if crowded above
    const nearTop = resolveAvgEntryVerticalPlacement({
      lineY: 18,
      peerLineYs: [],
      paneHeight: 500,
    });
    assert.equal(nearTop.drawBelow, true);
    assert.equal(nearTop.baseline, 'top');

    const nearBottom = resolveAvgEntryVerticalPlacement({
      lineY: 492,
      peerLineYs: [484],
      paneHeight: 500,
    });
    assert.equal(nearBottom.drawBelow, false);
    assert.equal(nearBottom.baseline, 'bottom');

    const withoutPnl = computeAvgEntryLabelLayout({
      paneWidth: 1100,
      avgBuyPrice: 0.182,
      currentPrice: null,
      totalQuantity: 5000,
      currency: 'USD',
      precision: 4,
    });
    assert.equal(withoutPnl.pnl, null);
    assert.equal(withoutPnl.pnlX, null);

    const withPnl = computeAvgEntryLabelLayout({
      paneWidth: 1100,
      avgBuyPrice: 0.182,
      currentPrice: 0.2752,
      totalQuantity: 4290.34,
      currency: 'USD',
      precision: 4,
    });
    assert.ok(withPnl.pnl);
    assert.equal(withPnl.pnl.isPositive, true);
    assert.equal(withPnl.pnlX, withPnl.baseX + withPnl.baseWidth + AVG_ENTRY_PNL_GAP_PX);
    assert.ok(
      withPnl.totalWidth >= withPnl.baseWidth + AVG_ENTRY_PNL_GAP_PX + withPnl.pnlWidth,
      `Expected expanded Avg Entry width (${withPnl.totalWidth}) to cover yellow label + 6px gap + P&L suffix`
    );
    assert.ok(withPnl.totalWidth > withoutPnl.totalWidth);

    // Narrow pane clamps combined Avg Entry + P&L label inward so P&L never overflows right edge
    const narrowWithPnl = computeAvgEntryLabelLayout({
      paneWidth: 320,
      avgBuyPrice: 68420.5,
      currentPrice: 95000,
      totalQuantity: 0.5,
      currency: 'USD',
      precision: 2,
    });
    assert.ok(narrowWithPnl.baseX >= 12);
    assert.ok(narrowWithPnl.baseX < Math.round(320 * 0.26));

    // A staggered AI level label near Avg Entry must jump cleanly past the FULL combined width (yellow + P&L)
    const expandedAvgRect = buildLineLabelRect({
      x: withPnl.baseX,
      lineY: 148,
      width: withPnl.totalWidth,
      height: AI_TA_LABEL_HEIGHT_PX,
      lineOffsetPx: 4,
    });
    const closePair = [
      { id: 'ai_target', y: 140, type: 'target' as const, text: 'AI 1D Target · $0.1868' },
      { id: 'ai_res', y: 148, type: 'resistance' as const, text: 'AI 1D Res · $0.1788' },
    ];
    const staggeredAi = resolveAiTaLevelLabelLayout('ai_res', closePair, {
      paneWidth: 1400,
      paneHeight: 500,
      obstacles: [expandedAvgRect],
    });
    assert.equal(staggeredAi.show, true);
    assert.equal(staggeredAi.staggered, true);
    assert.ok(
      staggeredAi.x >= expandedAvgRect.right + AI_TA_LABEL_STAGGER_GAP_PX,
      `Expected staggered AI label x (${staggeredAi.x}) to clear expanded Avg Entry + P&L right edge (${expandedAvgRect.right})`
    );
  });

  it('orders emoji markers and trade execution markers strictly below Avg Entry and above base drawings, with aligned canvas figures', () => {
    assert.ok(
      EMOJI_MARKER_OVERLAY_Z_LEVEL > 0,
      `Expected EMOJI_MARKER_OVERLAY_Z_LEVEL (${EMOJI_MARKER_OVERLAY_Z_LEVEL}) to sit above base drawings (0)`
    );
    assert.ok(
      EMOJI_MARKER_OVERLAY_Z_LEVEL < TRADE_MARKER_OVERLAY_Z_LEVEL,
      `Expected EMOJI_MARKER_OVERLAY_Z_LEVEL (${EMOJI_MARKER_OVERLAY_Z_LEVEL}) < TRADE_MARKER_OVERLAY_Z_LEVEL (${TRADE_MARKER_OVERLAY_Z_LEVEL})`
    );
    assert.ok(
      EMOJI_MARKER_OVERLAY_Z_LEVEL < AVG_ENTRY_OVERLAY_Z_LEVEL,
      `Expected EMOJI_MARKER_OVERLAY_Z_LEVEL (${EMOJI_MARKER_OVERLAY_Z_LEVEL}) < AVG_ENTRY_OVERLAY_Z_LEVEL (${AVG_ENTRY_OVERLAY_Z_LEVEL})`
    );
    assert.ok(
      TRADE_MARKER_OVERLAY_Z_LEVEL < AVG_ENTRY_OVERLAY_Z_LEVEL,
      `Expected TRADE_MARKER_OVERLAY_Z_LEVEL (${TRADE_MARKER_OVERLAY_Z_LEVEL}) < AVG_ENTRY_OVERLAY_Z_LEVEL (${AVG_ENTRY_OVERLAY_Z_LEVEL})`
    );
    assert.ok(
      AVG_ENTRY_OVERLAY_Z_LEVEL < LIVE_PRICE_OVERLAY_Z_LEVEL,
      `Expected AVG_ENTRY_OVERLAY_Z_LEVEL (${AVG_ENTRY_OVERLAY_Z_LEVEL}) < LIVE_PRICE_OVERLAY_Z_LEVEL (${LIVE_PRICE_OVERLAY_Z_LEVEL})`
    );

    const figures = buildTradeExecutionMarkerFigures({
      items: [
        { id: 'tx-1', holdingId: 'h1', type: 'buy', dataIndex: 10, price: 62000 },
        { id: 'tx-2', holdingId: 'h1', type: 'buy', dataIndex: 10, price: 62050 },
        { id: 'tx-3', holdingId: 'h1', type: 'sell', dataIndex: 14, price: 71000 },
        { id: 'tx-off', holdingId: 'h1', type: 'buy', dataIndex: 99, price: 50000 },
      ],
      paneWidth: 360,
      paneHeight: 400,
      resolvePixel: (item) => {
        if (item.id === 'tx-off') return { x: 800, y: 120 };
        if (item.id === 'tx-1') return { x: 140, y: 220 };
        if (item.id === 'tx-2') return { x: 140, y: 219 };
        return { x: 240, y: 130 };
      },
    });

    assert.equal(figures.length, 3);
    assert.equal(figures[0].type, 'tradeExecutionMarkerBadge');
    assert.equal(figures[0].ignoreEvent, true);
    assert.equal(figures[0].attrs.isBuy, true);
    assert.equal(figures[0].attrs.badgeY, 234);
    assert.equal(figures[1].attrs.badgeY, 252);
    assert.equal(figures[2].attrs.isBuy, false);
    assert.equal(figures[2].attrs.badgeY, 116);
  });

  it('uses 11.5px overlay chart label sizing on phone viewports while preserving 11px on desktop and transparent resting boxes', () => {
    assert.equal(resolveOverlayChartLabelSize(false), 11);
    assert.equal(resolveOverlayChartLabelSize(true), 11.5);

    const mobileLineStyle = buildTransparentChartLabelStyle('#38bdf8', { isPhoneViewport: true });
    assert.equal(mobileLineStyle.size, 11.5);
    assert.equal(mobileLineStyle.backgroundColor, 'transparent');
    assert.equal(mobileLineStyle.borderSize, 0);

    const mobileAiStyle = buildAiTaChartLabelStyle({ hovered: false, isPhoneViewport: true });
    assert.equal(mobileAiStyle.size, 11.5);
    assert.equal(mobileAiStyle.backgroundColor, 'transparent');

    const mobileAvgStyle = buildAvgEntryChartLabelStyle({ isPhoneViewport: true });
    assert.equal(mobileAvgStyle.size, 11.5);
    assert.equal(mobileAvgStyle.backgroundColor, AVG_ENTRY_LABEL_BACKDROP_COLOR);

    const mobilePnlStyle = buildAvgEntryPnlChartLabelStyle(AVG_ENTRY_PNL_POSITIVE_COLOR, {
      isPhoneViewport: true,
    });
    assert.equal(mobilePnlStyle.size, 11.5);
    assert.equal(mobilePnlStyle.backgroundColor, AVG_ENTRY_LABEL_BACKDROP_COLOR);
  });
});




