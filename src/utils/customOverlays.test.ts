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
  ALERT_LABEL_LEFT_MARGIN_PX,
  ALERT_LABEL_LEFT_ZONE_WIDTH_PX,
  ALERT_LABEL_MIN_VERTICAL_GAP_PX,
  blendHexColors,
  buildSecondaryYAxisPillStyle,
  computeAvgEntryBadgeX,
  computeFibonacciLevels,
  computeLivePriceTagGeometry,
  computeMeasureMetrics,
  createPriceAlertOverlayExtendData,
  EMOJI_CATEGORIES,
  formatChartAlertBadgeText,
  formatMeasureElapsed,
  LIVE_PRICE_OVERLAY_Z_LEVEL,
  LIVE_PRICE_TAG_BORDER_SIZE,
  resolveLivePriceDirectionColor,
  SECONDARY_Y_AXIS_PILL_BG_BASE,
  shouldShowAlertOverlayLabel,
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
});



