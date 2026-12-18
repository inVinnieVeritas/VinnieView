import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendWatchlistSymbol,
  areDrawingsEqual,
  buildWorkspaceBackup,
  createDefaultWorkspace,
  DEFAULT_EMA_COLORS,
  DEFAULT_SMA_COLORS,
  getWatchlistSectionKey,
  hasLocalCustomizations,
  hasUnmergedLocalDifferences,
  hexToRgba,
  isValidSymbol,
  loadLocalWorkspace,
  LOCAL_STORAGE_KEY,
  LOCAL_WATCHLIST_BACKUP_KEY,
  MAX_BRUSH_POINTS,
  mergeBootstrappedCloudWorkspace,
  mergeWorkspaces,
  migrateLegacyInterval,
  migrateLegacySymbol,
  nextWatchlistFlagColor,
  normalizeWatchlistSymbol,
  reconcileRemoteWatchlist,
  reconcileRemoteWatchlistFlags,
  removeWatchlistSymbol,
  resolveBollStyle,
  WATCHLIST_FLAG_CYCLE,
  resolveIndicatorLegendTypography,
  resolveMacdStyle,
  resolveMovingAverageColors,
  resolveMovingAverageLines,
  resolveRowDensity,
  resolveRsiStyle,
  resolveTickerFontSize,
  resolveVolStyle,
  resolveVwapStyle,
  sanitizeCollapsedWatchlistSections,
  sanitizeDisplay,
  sanitizeDrawing,
  sanitizeIndicatorColors,
  sanitizeIndicators,
  sanitizeWatchlist,
  sanitizeWatchlistFlags,
  sanitizeWorkspace,
  saveLocalWorkspace,
  stripUndefinedDeep,
  symbolToDocKey,
  validateWorkspaceBackup,
} from './storage';

describe('Workspace migration, sanitization, and backup validation', () => {
  it('auto-maps legacy Kraken symbols and numeric intervals to Binance format', () => {
    assert.equal(migrateLegacySymbol('BTC/USD'), 'BTCUSDT');
    assert.equal(migrateLegacySymbol('XBT/USD'), 'BTCUSDT');
    assert.equal(migrateLegacySymbol('BTC/EUR'), 'BTCEUR');
    assert.equal(migrateLegacySymbol('SOL/USDC'), 'SOLUSDC');
    assert.equal(migrateLegacySymbol('ETHUSDT'), 'ETHUSDT');
    assert.equal(migrateLegacySymbol('INVALID/XYZ'), null);

    assert.equal(migrateLegacyInterval(1), '1m');
    assert.equal(migrateLegacyInterval(60), '1h');
    assert.equal(migrateLegacyInterval(240), '4h');
    assert.equal(migrateLegacyInterval(1440), '1d');
    assert.equal(migrateLegacyInterval(10080), '1w');
    assert.equal(migrateLegacyInterval(43200), '1M');
    assert.equal(migrateLegacyInterval('4h'), '4h');
    assert.equal(migrateLegacyInterval('1M'), '1M');
    assert.equal(migrateLegacyInterval('unknown'), '1h');
  });

  it('migrates legacy Kraken workspace payloads cleanly including drawings and priceScale default', () => {
    const legacy = {
      activeSymbol: 'BTC/USD',
      activeInterval: 240,
      watchlist: ['BTC/USD', 'ETH/USD', 'BTC/EUR'],
      display: { showGrid: false, candleType: 'candle_stroke' },
      drawingsBySymbol: {
        'BTC/USD': [
          {
            id: 'd1',
            name: 'horizontalStraightLine',
            points: [{ timestamp: 1700000000000, value: 90000 }],
            styles: { color: '#089981', lineStyle: 'solid', lineWidth: 2 },
            lock: false,
          },
        ],
      },
    };

    const sanitized = sanitizeWorkspace(legacy);
    assert.equal(sanitized.activeSymbol, 'BTCUSDT');
    assert.equal(sanitized.activeInterval, '4h');
    assert.deepEqual(sanitized.watchlist, ['BTCUSDT', 'ETHUSDT', 'BTCEUR']);
    assert.equal(sanitized.display.priceScale, 'normal');
    assert.equal(sanitized.display.showGrid, false);
    assert.equal(sanitized.drawingsBySymbol.BTCUSDT?.length, 1);
    assert.equal(symbolToDocKey('BTC/USD'), 'BTCUSDT');
  });

  it('round-trips JSON workspace backups preserving logarithmic priceScale and drawings', () => {
    const ws = createDefaultWorkspace();
    ws.activeSymbol = 'SOLUSDT';
    ws.activeInterval = '15m';
    ws.display.priceScale = 'logarithm';
    ws.drawingsBySymbol.SOLUSDT = [
      {
        id: 'trend_1',
        name: 'segment',
        points: [
          { timestamp: 1700000000000, value: 180.5 },
          { timestamp: 1700003600000, value: 192.25 },
        ],
        styles: { color: '#2962ff', lineStyle: 'dashed', lineWidth: 3 },
        lock: true,
      },
    ];

    const payload = buildWorkspaceBackup(ws);
    const parsed = validateWorkspaceBackup(JSON.stringify(payload));
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.workspace.activeSymbol, 'SOLUSDT');
      assert.equal(parsed.workspace.activeInterval, '15m');
      assert.equal(parsed.workspace.display.priceScale, 'logarithm');
      assert.equal(
        areDrawingsEqual(parsed.workspace.drawingsBySymbol.SOLUSDT ?? [], ws.drawingsBySymbol.SOLUSDT),
        true
      );
    }
  });

  it('merges local and cloud workspaces without duplicating drawings or tickers', () => {
    const cloud = createDefaultWorkspace();
    cloud.watchlist = ['BTCUSDT', 'ETHUSDT'];
    cloud.drawingsBySymbol.BTCUSDT = [
      {
        id: 'a1',
        name: 'priceLine',
        points: [{ timestamp: 1000, value: 95000 }],
        styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
        lock: false,
      },
    ];

    const local = createDefaultWorkspace();
    local.watchlist = ['ETHUSDT', 'SOLUSDT'];
    local.drawingsBySymbol.BTCUSDT = [
      cloud.drawingsBySymbol.BTCUSDT[0],
      {
        id: 'a2',
        name: 'horizontalStraightLine',
        points: [{ timestamp: 2000, value: 92000 }],
        styles: { color: '#f23645', lineStyle: 'solid', lineWidth: 2 },
        lock: false,
      },
    ];

    const merged = mergeWorkspaces(cloud, local);
    assert.deepEqual(merged.watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
    assert.equal(merged.drawingsBySymbol.BTCUSDT.length, 2);
  });

  it('preserves case-sensitive Base58 pool addresses for canonical on-chain DEX symbols', () => {
    const grassSym = 'DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk';
    assert.equal(migrateLegacySymbol(grassSym), grassSym);
    assert.equal(
      symbolToDocKey(grassSym),
      'DEX_solana_GRASS_GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk'
    );

    const sanitized = sanitizeWorkspace({
      activeSymbol: grassSym,
      watchlist: ['BTCUSDT', grassSym],
      drawingsBySymbol: {
        [grassSym]: [
          {
            id: 'grass_line_1',
            name: 'horizontalStraightLine',
            points: [{ timestamp: 1700000000000, value: 0.365 }],
            styles: { color: '#089981', lineStyle: 'solid', lineWidth: 2 },
            lock: false,
          },
        ],
      },
    });
    assert.equal(sanitized.activeSymbol, grassSym);
    assert.deepEqual(sanitized.watchlist, ['BTCUSDT', grassSym]);
    assert.equal(sanitized.drawingsBySymbol[grassSym]?.length, 1);
  });

  it('supports stock and ETF tickers including dots, hyphens, indices, and 1-char tickers', () => {
    assert.equal(migrateLegacySymbol('aapl'), 'AAPL');
    assert.equal(migrateLegacySymbol('BRK-B'), 'BRK-B');
    assert.equal(migrateLegacySymbol('IWDA.AS'), 'IWDA.AS');
    assert.equal(migrateLegacySymbol('^GSPC'), '^GSPC');
    assert.equal(migrateLegacySymbol('F'), 'F');

    assert.equal(symbolToDocKey('AAPL'), 'AAPL');
    assert.equal(symbolToDocKey('BRK-B'), 'BRK_B');
    assert.equal(symbolToDocKey('IWDA.AS'), 'IWDA_AS');
    assert.equal(symbolToDocKey('^GSPC'), 'IDX_GSPC');

    const sanitized = sanitizeWorkspace({
      activeSymbol: 'IWDA.AS',
      watchlist: ['BTCUSDT', 'AAPL', 'BRK-B', 'IWDA.AS'],
      drawingsBySymbol: {
        'BRK-B': [
          {
            id: 'stock_line_1',
            name: 'horizontalStraightLine',
            points: [{ timestamp: 1700000000000, value: 420 }],
            styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
            lock: false,
          },
        ],
      },
    });
    assert.equal(sanitized.activeSymbol, 'IWDA.AS');
    assert.deepEqual(sanitized.watchlist, ['BTCUSDT', 'AAPL', 'BRK-B', 'IWDA.AS']);
    assert.equal(sanitized.drawingsBySymbol['BRK-B']?.length, 1);
  });

  it('preserves canonical OKX spot symbols and maps them to Firestore-safe doc keys', () => {
    const okxSym = 'OKX:LIT-USDT';
    assert.equal(migrateLegacySymbol(okxSym), okxSym);
    assert.equal(migrateLegacySymbol('okx:lit-usdt'), okxSym);
    assert.equal(symbolToDocKey(okxSym), 'OKX_LIT_USDT');

    const sanitized = sanitizeWorkspace({
      activeSymbol: okxSym,
      watchlist: ['BTCUSDT', okxSym],
      drawingsBySymbol: {
        [okxSym]: [
          {
            id: 'okx_line_1',
            name: 'horizontalStraightLine',
            points: [{ timestamp: 1700000000000, value: 1.85 }],
            styles: { color: '#f59e0b', lineStyle: 'solid', lineWidth: 2 },
            lock: false,
          },
        ],
      },
    });
    assert.equal(sanitized.activeSymbol, okxSym);
    assert.deepEqual(sanitized.watchlist, ['BTCUSDT', okxSym]);
    assert.equal(sanitized.drawingsBySymbol[okxSym]?.length, 1);
  });

  it('preserves canonical Kraken and KuCoin spot symbols and maps them to Firestore-safe doc keys', () => {
    const krakenSym = 'KRAKEN:XMR-USD';
    const kucoinSym = 'KUCOIN:XMR-USDT';
    assert.equal(migrateLegacySymbol(krakenSym), krakenSym);
    assert.equal(migrateLegacySymbol('kraken:xmr-usd'), krakenSym);
    assert.equal(migrateLegacySymbol(kucoinSym), kucoinSym);
    assert.equal(migrateLegacySymbol('kucoin:xmr-usdt'), kucoinSym);
    assert.equal(symbolToDocKey(krakenSym), 'KRAKEN_XMR_USD');
    assert.equal(symbolToDocKey(kucoinSym), 'KUCOIN_XMR_USDT');

    const sanitized = sanitizeWorkspace({
      activeSymbol: krakenSym,
      watchlist: ['BTCUSDT', krakenSym, kucoinSym],
      drawingsBySymbol: {
        [krakenSym]: [
          {
            id: 'kraken_line_1',
            name: 'horizontalStraightLine',
            points: [{ timestamp: 1700000000000, value: 215 }],
            styles: { color: '#a78bfa', lineStyle: 'solid', lineWidth: 2 },
            lock: false,
          },
        ],
      },
    });
    assert.equal(sanitized.activeSymbol, krakenSym);
    assert.deepEqual(sanitized.watchlist, ['BTCUSDT', krakenSym, kucoinSym]);
    assert.equal(sanitized.drawingsBySymbol[krakenSym]?.length, 1);
  });

  it('sanitizes rayLine, infoLine, crossline, priceChannelLine, brush, and dotted lineStyle cleanly', () => {
    for (const tool of ['rayLine', 'infoLine', 'crossline', 'priceChannelLine'] as const) {
      const clean = sanitizeDrawing({
        id: `id_${tool}`,
        name: tool,
        points: [
          { timestamp: 1700000000000, value: 100 },
          { timestamp: 1700003600000, value: 105 },
        ],
        styles: { color: '#ffffff', lineStyle: 'dotted', lineWidth: 3 },
        lock: false,
      });
      assert.ok(clean, `Expected ${tool} to sanitize`);
      assert.equal(clean.styles.lineStyle, 'dotted');
      assert.equal(clean.styles.lineWidth, 3);
      assert.equal(clean.styles.color, '#ffffff');
    }

    // Brush with >200 points should be downsampled cleanly to MAX_BRUSH_POINTS preserving endpoints
    const rawBrushPoints = Array.from({ length: 350 }, (_, i) => ({
      timestamp: 1700000000000 + i * 60_000,
      value: 100 + i * 0.25,
    }));
    const brushClean = sanitizeDrawing({
      id: 'brush_1',
      name: 'brush',
      points: rawBrushPoints,
      styles: { color: '#a855f7', lineStyle: 'dotted', lineWidth: 2 },
      lock: false,
    });
    assert.ok(brushClean);
    assert.equal(brushClean.points.length, MAX_BRUSH_POINTS);
    assert.equal(brushClean.points[0].timestamp, rawBrushPoints[0].timestamp);
    assert.equal(
      brushClean.points[MAX_BRUSH_POINTS - 1].timestamp,
      rawBrushPoints[rawBrushPoints.length - 1].timestamp
    );

    // Non-brush overlays with >10 points remain rejected
    const oversizedSegment = sanitizeDrawing({
      id: 'bad_seg',
      name: 'segment',
      points: rawBrushPoints.slice(0, 12),
      styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
      lock: false,
    });
    assert.equal(oversizedSegment, null);

    // simpleAnnotation with extendData text note serializes cleanly and clamps at 200 chars
    const noteClean = sanitizeDrawing({
      id: 'note_1',
      name: 'simpleAnnotation',
      points: [{ timestamp: 1700000000000, value: 94500 }],
      styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
      lock: false,
      extendData: 'Breakout retest zone ' + 'x'.repeat(250),
    });
    assert.ok(noteClean);
    assert.equal(typeof noteClean.extendData, 'string');
    assert.equal((noteClean.extendData as string).length, 200);
  });

  it('sanitizes optional EMA/SMA per-period hex colors cleanly while preserving backward compatibility', () => {
    // Existing workspaces without colors keep colors omitted and resolve to defaults
    const legacyIndicators = sanitizeIndicators({
      ema: { enabled: true, periods: [20, 50, 200] },
      sma: { enabled: true, periods: [20, 50] },
    });
    assert.equal('colors' in legacyIndicators.ema, false);
    assert.equal('colors' in legacyIndicators.sma, false);
    assert.deepEqual(
      resolveMovingAverageColors(legacyIndicators.ema.periods, legacyIndicators.ema.colors, DEFAULT_EMA_COLORS),
      ['#f59e0b', '#2962ff', '#a855f7']
    );
    assert.deepEqual(
      resolveMovingAverageColors(legacyIndicators.sma.periods, legacyIndicators.sma.colors, DEFAULT_SMA_COLORS),
      ['#38bdf8', '#ec4899']
    );

    // Custom valid hex colors are normalized to lowercase, clamped to period count, and invalid entries stripped
    const customIndicators = sanitizeIndicators({
      ema: {
        enabled: true,
        periods: [10, 20, 50],
        colors: ['#FF00AA', 'not-a-color', '#00FF99', '#112233', '#445566'],
      },
      sma: {
        enabled: true,
        periods: [20, 50],
        colors: ['#AABBCC'],
      },
    });
    assert.deepEqual(customIndicators.ema.colors, ['#ff00aa', '#00ff99', '#112233']);
    assert.deepEqual(customIndicators.sma.colors, ['#aabbcc']);
    assert.deepEqual(
      resolveMovingAverageColors(customIndicators.sma.periods, customIndicators.sma.colors, DEFAULT_SMA_COLORS),
      ['#aabbcc', '#ec4899']
    );

    // All-invalid colors array collapses to undefined so no empty array is sent to Firestore
    assert.equal(sanitizeIndicatorColors(['bad', '#123', 123]), undefined);

    // Backup round-trip preserves custom EMA/SMA colors, line widths, styles, enabledLines, and legendTypography
    const ws = createDefaultWorkspace();
    ws.indicators.ema.colors = ['#ff5500', '#00cc88', '#ffffff'];
    ws.indicators.ema.lineWidths = [1, 3, 4];
    ws.indicators.ema.lineStyles = ['solid', 'dashed', 'dotted'];
    ws.indicators.ema.enabledLines = [true, false, true];
    ws.indicators.sma.colors = ['#eab308', '#f43f5e'];
    ws.indicators.sma.lineWidths = [2, 4];
    ws.indicators.sma.lineStyles = ['dotted', 'dashed'];
    ws.indicators.sma.enabledLines = [false, true];
    ws.indicators.legendTypography = {
      fontSize: 13,
      fontWeight: 'bold',
      fontFamily: 'inter',
    };
    const backup = buildWorkspaceBackup(ws);
    const parsed = validateWorkspaceBackup(JSON.stringify(backup));
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.deepEqual(parsed.workspace.indicators.ema.colors, ['#ff5500', '#00cc88', '#ffffff']);
      assert.deepEqual(parsed.workspace.indicators.ema.lineWidths, [1, 3, 4]);
      assert.deepEqual(parsed.workspace.indicators.ema.lineStyles, ['solid', 'dashed', 'dotted']);
      assert.deepEqual(parsed.workspace.indicators.ema.enabledLines, [true, false, true]);
      assert.deepEqual(parsed.workspace.indicators.sma.colors, ['#eab308', '#f43f5e']);
      assert.deepEqual(parsed.workspace.indicators.sma.lineWidths, [2, 4]);
      assert.deepEqual(parsed.workspace.indicators.sma.lineStyles, ['dotted', 'dashed']);
      assert.deepEqual(parsed.workspace.indicators.sma.enabledLines, [false, true]);
      assert.deepEqual(parsed.workspace.indicators.legendTypography, {
        fontSize: 13,
        fontWeight: 'bold',
        fontFamily: 'inter',
      });

      const resolvedEma = resolveMovingAverageLines(parsed.workspace.indicators.ema, DEFAULT_EMA_COLORS);
      assert.equal(resolvedEma.length, 3);
      assert.deepEqual(resolvedEma[1], {
        period: 50,
        color: '#00cc88',
        lineWidth: 3,
        lineStyle: 'dashed',
        enabled: false,
      });
    }

    // Legacy workspaces without lineWidths/lineStyles/enabledLines/legendTypography stay clean and resolve safely
    assert.equal('lineWidths' in legacyIndicators.ema, false);
    assert.equal('lineStyles' in legacyIndicators.ema, false);
    assert.equal('enabledLines' in legacyIndicators.ema, false);
    assert.equal('legendTypography' in legacyIndicators, false);
    assert.deepEqual(resolveIndicatorLegendTypography(legacyIndicators.legendTypography), {
      fontSize: 11,
      fontWeight: 'normal',
      fontFamily: 'mono',
    });
  });

  it('cycles watchlist flag colors and categorizes symbols into crypto (including DEX) and stocks sections', () => {
    assert.equal(nextWatchlistFlagColor(null), 'red');
    assert.equal(nextWatchlistFlagColor(undefined), 'red');
    assert.equal(nextWatchlistFlagColor('red'), 'blue');
    assert.equal(nextWatchlistFlagColor('blue'), 'green');
    assert.equal(nextWatchlistFlagColor('green'), 'amber');
    assert.equal(nextWatchlistFlagColor('amber'), null);

    // Binance, OKX & on-chain DEX pools -> crypto
    assert.equal(getWatchlistSectionKey('BTCUSDT'), 'crypto');
    assert.equal(getWatchlistSectionKey('ETHUSDC'), 'crypto');
    assert.equal(getWatchlistSectionKey('OKX:LIT-USDT'), 'crypto');
    assert.equal(
      getWatchlistSectionKey('DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk'),
      'crypto'
    );
    // Stocks, ETFs & continuous futures -> stocks
    assert.equal(getWatchlistSectionKey('AAPL'), 'stocks');
    assert.equal(getWatchlistSectionKey('IWDA.AS'), 'stocks');
    assert.equal(getWatchlistSectionKey('BRK-B'), 'stocks');
    assert.equal(getWatchlistSectionKey('ES1!'), 'stocks');
    assert.equal(getWatchlistSectionKey('NQ1!'), 'stocks');
    assert.equal(getWatchlistSectionKey('GC1!'), 'stocks');
    assert.equal(getWatchlistSectionKey('CL1!'), 'stocks');
    assert.equal(getWatchlistSectionKey('BTC1!'), 'stocks');
    assert.equal(getWatchlistSectionKey('ES=F'), 'stocks');

    // Futures symbols pass validation and map to collision-free Firestore doc keys
    assert.equal(isValidSymbol('ES1!'), true);
    assert.equal(isValidSymbol('NQ1!'), true);
    assert.equal(isValidSymbol('ES=F'), true);
    assert.equal(isValidSymbol('ES2!'), false);
    assert.equal(isValidSymbol('ES=X'), false);
    assert.equal(symbolToDocKey('ES1!'), 'FUT_ES_1');
    assert.equal(symbolToDocKey('ES=F'), 'FUT_ES_F');
    assert.equal(symbolToDocKey('BTC1!'), 'FUT_BTC_1');
  });

  it('sanitizes watchlist flags and collapsed sections cleanly while remaining backward-compatible', () => {
    // Legacy workspace without flags or collapsed sections stays valid with undefined optional fields
    const legacy = sanitizeWorkspace({
      activeSymbol: 'BTCUSDT',
      watchlist: ['BTCUSDT', 'AAPL'],
    });
    assert.equal(legacy.watchlistFlags, undefined);
    assert.equal(legacy.collapsedWatchlistSections, undefined);

    // Direct helper sanitization rejects invalid colors/keys and strips orphaned flags
    const flags = sanitizeWatchlistFlags(
      {
        'BTC/USD': 'red',
        AAPL: 'green',
        INVALID: 'purple',
        NOT_IN_LIST: 'blue',
      },
      ['BTCUSDT', 'AAPL']
    );
    assert.deepEqual(flags, { BTCUSDT: 'red', AAPL: 'green' });
    assert.equal(sanitizeWatchlistFlags({ AAPL: 'purple' }, ['AAPL']), undefined);

    // Legacy dex key is gracefully ignored while crypto and stocks are preserved
    const collapsed = sanitizeCollapsedWatchlistSections({
      crypto: true,
      dex: true,
      stocks: 'yes',
      unknown: true,
    });
    assert.deepEqual(collapsed, { crypto: true });
    assert.equal(sanitizeCollapsedWatchlistSections({ crypto: false, dex: true }), undefined);

    // Absorbs inline WatchlistItem objects ({ symbol, flagColor }) into watchlist + watchlistFlags
    const withInlineItems = sanitizeWorkspace({
      activeSymbol: 'BTCUSDT',
      watchlist: [
        { symbol: 'BTCUSDT', flagColor: 'amber' },
        { symbol: 'AAPL', flagColor: 'blue' },
        'OKX:LIT-USDT',
      ],
      collapsedWatchlistSections: { stocks: true },
    });
    assert.deepEqual(withInlineItems.watchlist, ['BTCUSDT', 'AAPL', 'OKX:LIT-USDT']);
    assert.deepEqual(withInlineItems.watchlistFlags, { BTCUSDT: 'amber', AAPL: 'blue' });
    assert.deepEqual(withInlineItems.collapsedWatchlistSections, { stocks: true });

    // Merge preserves cloud flags while filling in local-only entries, and uses newer updatedAt for collapsed sections
    const cloud = createDefaultWorkspace();
    cloud.watchlist = ['BTCUSDT', 'ETHUSDT'];
    cloud.watchlistFlags = { BTCUSDT: 'red' };
    cloud.collapsedWatchlistSections = { crypto: true };
    cloud.updatedAt = 2000;

    const local = createDefaultWorkspace();
    local.watchlist = ['ETHUSDT', 'AAPL'];
    local.watchlistFlags = { BTCUSDT: 'green', AAPL: 'blue' };
    local.collapsedWatchlistSections = { stocks: true };
    local.updatedAt = 1000;

    const merged = mergeWorkspaces(cloud, local);
    assert.deepEqual(merged.watchlistFlags, { BTCUSDT: 'red', AAPL: 'blue' });
    assert.deepEqual(merged.collapsedWatchlistSections, { crypto: true });

    local.updatedAt = 3000;
    const mergedNewerLocal = mergeWorkspaces(cloud, local);
    assert.deepEqual(mergedNewerLocal.collapsedWatchlistSections, { stocks: true });
  });

  it('preserves explicit null ("none") watchlist flags across cycle, JSON storage, merges, and remote reconciliation', () => {
    // Cycle explicitly includes null ("none") and returns to null after amber
    assert.deepEqual(WATCHLIST_FLAG_CYCLE, [null, 'red', 'blue', 'green', 'amber']);
    assert.equal(nextWatchlistFlagColor(undefined), 'red');
    assert.equal(nextWatchlistFlagColor(null), 'red');
    assert.equal(nextWatchlistFlagColor('red'), 'blue');
    assert.equal(nextWatchlistFlagColor('blue'), 'green');
    assert.equal(nextWatchlistFlagColor('green'), 'amber');
    assert.equal(nextWatchlistFlagColor('amber'), null);

    // sanitizeWatchlistFlags retains explicit null entries (never strips null as falsy/invalid)
    const cleared = sanitizeWatchlistFlags(
      { BTCUSDT: null, ETHUSDT: 'blue', AAPL: 'invalid' },
      ['BTCUSDT', 'ETHUSDT', 'AAPL']
    );
    assert.deepEqual(cleared, { BTCUSDT: null, ETHUSDT: 'blue' });

    // Only explicit null entry is preserved through sanitizeWorkspace + JSON round-trip (localStorage)
    const wsWithCleared = sanitizeWorkspace({
      activeSymbol: 'BTCUSDT',
      watchlist: ['BTCUSDT', 'ETHUSDT'],
      watchlistFlags: { BTCUSDT: null },
    });
    assert.deepEqual(wsWithCleared.watchlistFlags, { BTCUSDT: null });
    const roundTripped = sanitizeWorkspace(JSON.parse(JSON.stringify(wsWithCleared)));
    assert.deepEqual(roundTripped.watchlistFlags, { BTCUSDT: null });

    // Explicit null in cloud overrides stale color in local during mergeWorkspaces
    const cloudCleared = createDefaultWorkspace();
    cloudCleared.watchlist = ['BTCUSDT', 'ETHUSDT'];
    cloudCleared.watchlistFlags = { BTCUSDT: null, ETHUSDT: 'green' };

    const localPriorColor = createDefaultWorkspace();
    localPriorColor.watchlist = ['BTCUSDT', 'ETHUSDT'];
    localPriorColor.watchlistFlags = { BTCUSDT: 'red', ETHUSDT: 'green' };

    const mergedAfterClear = mergeWorkspaces(cloudCleared, localPriorColor);
    assert.equal(mergedAfterClear.watchlistFlags?.BTCUSDT, null);
    assert.equal(mergedAfterClear.watchlistFlags?.ETHUSDT, 'green');

    // Explicit cloud null is recognized as intentional clear, not "missing", in hasUnmergedLocalDifferences
    assert.equal(hasUnmergedLocalDifferences(localPriorColor, cloudCleared), false);

    // A default workspace with only explicit null flags does not count as customized
    const defaultWithNullFlag = createDefaultWorkspace();
    defaultWithNullFlag.watchlistFlags = { BTCUSDT: null };
    assert.equal(hasLocalCustomizations(defaultWithNullFlag), false);

    // Stale remote snapshot with old color cannot overwrite a pending local clear (null)
    const pendingClear = new Map<string, 'red' | 'blue' | 'green' | 'amber' | null>([
      ['BTCUSDT', null],
    ]);
    const reconciled = reconcileRemoteWatchlistFlags(
      { BTCUSDT: 'amber', ETHUSDT: 'blue' },
      pendingClear,
      ['BTCUSDT', 'ETHUSDT']
    );
    assert.deepEqual(reconciled, { BTCUSDT: null, ETHUSDT: 'blue' });
  });

  it('suppresses local-merge banner when local data matches default seed symbols or is already synced in cloud', () => {
    const cloud = createDefaultWorkspace();
    cloud.watchlist = ['NVDA', 'BTCUSDT'];
    cloud.watchlistFlags = { NVDA: 'green' };
    cloud.drawingsBySymbol.NVDA = [
      {
        id: 'line_1',
        name: 'horizontalStraightLine',
        points: [{ timestamp: 1700000000000, value: 140 }],
        styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
        lock: false,
      },
    ];
    const cloudPortfolio = [
      {
        id: 'h_nvda',
        symbol: 'NVDA',
        assetType: 'stock' as const,
        quantity: 1,
        avgBuyPrice: 120,
        currency: 'USD',
      },
    ];

    // 1. Fresh default seed local workspace -> suppressed automatically
    const defaultLocal = createDefaultWorkspace();
    assert.equal(hasUnmergedLocalDifferences(defaultLocal, cloud, [], cloudPortfolio), false);

    // 2. Local offline cache identical to cloud workspace + portfolio -> suppressed automatically
    assert.equal(
      hasUnmergedLocalDifferences(structuredClone(cloud), cloud, [...cloudPortfolio], cloudPortfolio),
      false
    );

    // 3. Genuine unmerged local symbol -> detected
    const customLocal = structuredClone(cloud);
    customLocal.watchlist.push('AAPL');
    assert.equal(hasUnmergedLocalDifferences(customLocal, cloud, [], cloudPortfolio), true);

    // 4. Genuine unmerged local portfolio holding -> detected
    assert.equal(
      hasUnmergedLocalDifferences(
        defaultLocal,
        cloud,
        [
          {
            id: 'h_sol',
            symbol: 'SOLUSDT',
            assetType: 'crypto',
            quantity: 10,
            avgBuyPrice: 150,
            currency: 'USD',
          },
        ],
        cloudPortfolio
      ),
      true
    );
  });

  it('normalizes Binance slash pairs and ETFs for watchlist persistence and protects pending local adds from stale snapshots', () => {
    assert.equal(normalizeWatchlistSymbol('HYPE/USDT'), 'HYPEUSDT');
    assert.equal(normalizeWatchlistSymbol('spy'), 'SPY');
    assert.equal(normalizeWatchlistSymbol('ES1!'), 'ES1!');
    assert.equal(normalizeWatchlistSymbol('OKX:LIT-USDT'), 'OKX:LIT-USDT');
    assert.equal(
      normalizeWatchlistSymbol('DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk'),
      'DEX:solana:GRASS:GTJ2S27UL7yZ3TdTwpKjfNcxeEZRkRPHjpj5Fubwb8Mk'
    );

    // Stale remote snapshot missing newly added HYPEUSDT and SPY must NOT drop them
    const staleRemote = ['BTCUSDT', 'ETHUSDT', 'XRPUSDT'];
    const reconciled = reconcileRemoteWatchlist(staleRemote, {
      adds: new Set(['HYPEUSDT', 'SPY']),
      removals: new Set(['XRPUSDT']),
    });
    assert.deepEqual(reconciled, ['BTCUSDT', 'ETHUSDT', 'HYPEUSDT', 'SPY']);

    // Once server confirms HYPEUSDT and SPY, no duplicates are introduced
    const confirmedRemote = ['BTCUSDT', 'ETHUSDT', 'HYPEUSDT', 'SPY'];
    const reconciledAfterConfirm = reconcileRemoteWatchlist(confirmedRemote, {
      adds: new Set(['HYPEUSDT']),
      removals: new Set(),
    });
    assert.deepEqual(reconciledAfterConfirm, ['BTCUSDT', 'ETHUSDT', 'HYPEUSDT', 'SPY']);
  });

  it('sanitizes, resolves, and round-trips universal indicator styles for BOLL, VWAP, VOL, RSI, and MACD', () => {
    assert.equal(hexToRgba('#26a69a', 0.25), 'rgba(38, 166, 154, 0.25)');
    assert.equal(hexToRgba('invalid', 0.5), 'rgba(41, 98, 255, 0.5)');

    const sanitized = sanitizeIndicators({
      boll: {
        enabled: true,
        period: 21,
        stdDev: 0.5,
        upper: { color: '#FF00AA', lineWidth: 3, lineStyle: 'dashed' },
        basis: { color: '#FFFFFF', lineWidth: 99, lineStyle: 'dotted' },
        lower: { color: '#00FFCC', lineWidth: 1, lineStyle: 'solid' },
        showFill: true,
        fillColor: '#2962FF',
        fillOpacity: 85, // clamped to 50
      },
      vwap: {
        enabled: true,
        line: { color: '#38BDF8', lineWidth: 4, lineStyle: 'dotted' },
      },
      vol: {
        enabled: true,
        upColor: '#10B981',
        downColor: '#EF4444',
        showMa: true,
        maPeriod: 25,
        maLine: { color: '#F59E0B', lineWidth: 2, lineStyle: 'dashed' },
      },
      rsi: {
        enabled: true,
        period: 9,
        line: { color: '#EC4899', lineWidth: 3, lineStyle: 'solid' },
        showBands: false,
        bandColor: '#A855F7',
        bandOpacity: -10, // clamped to 0
      },
      macd: {
        enabled: true,
        fast: 8,
        slow: 17,
        signal: 9,
        macdLine: { color: '#2962FF', lineWidth: 2, lineStyle: 'solid' },
        signalLine: { color: '#F97316', lineWidth: 2, lineStyle: 'dashed' },
        histUpColor: '#26A69A',
        histDownColor: '#F23645',
      },
    });

    assert.equal(sanitized.boll.period, 21);
    assert.equal(sanitized.boll.stdDev, 0.5);
    assert.deepEqual(sanitized.boll.upper, { color: '#ff00aa', lineWidth: 3, lineStyle: 'dashed' });
    // Out-of-range width falls back cleanly to default width (2)
    assert.deepEqual(sanitized.boll.basis, { color: '#ffffff', lineWidth: 2, lineStyle: 'dotted' });
    assert.deepEqual(sanitized.boll.lower, { color: '#00ffcc', lineWidth: 1, lineStyle: 'solid' });
    assert.equal(sanitized.boll.showFill, true);
    assert.equal(sanitized.boll.fillColor, '#2962ff');
    assert.equal(sanitized.boll.fillOpacity, 50);

    assert.deepEqual(sanitized.vwap.line, { color: '#38bdf8', lineWidth: 4, lineStyle: 'dotted' });

    assert.equal(sanitized.vol.upColor, '#10b981');
    assert.equal(sanitized.vol.downColor, '#ef4444');
    assert.equal(sanitized.vol.showMa, true);
    assert.equal(sanitized.vol.maPeriod, 25);
    assert.deepEqual(sanitized.vol.maLine, { color: '#f59e0b', lineWidth: 2, lineStyle: 'dashed' });

    assert.equal(sanitized.rsi.period, 9);
    assert.deepEqual(sanitized.rsi.line, { color: '#ec4899', lineWidth: 3, lineStyle: 'solid' });
    assert.equal(sanitized.rsi.showBands, false);
    assert.equal(sanitized.rsi.bandColor, '#a855f7');
    assert.equal(sanitized.rsi.bandOpacity, 0);

    assert.deepEqual(sanitized.macd.macdLine, {
      color: '#2962ff',
      lineWidth: 2,
      lineStyle: 'solid',
    });
    assert.deepEqual(sanitized.macd.signalLine, {
      color: '#f97316',
      lineWidth: 2,
      lineStyle: 'dashed',
    });
    assert.equal(sanitized.macd.histUpColor, '#26a69a');
    assert.equal(sanitized.macd.histDownColor, '#f23645');

    // Resolvers provide clean defaults when optional style keys are absent (legacy workspace)
    const legacy = sanitizeIndicators({});
    const resolvedBoll = resolveBollStyle(legacy.boll);
    assert.equal(resolvedBoll.upper.color, '#26a69a');
    assert.equal(resolvedBoll.basis.lineStyle, 'dashed');
    assert.equal(resolvedBoll.showFill, true);
    assert.equal(resolvedBoll.fillOpacity, 12);
    assert.equal(resolveVwapStyle(legacy.vwap).line.color, '#06b6d4');
    assert.equal(resolveVolStyle(legacy.vol).showMa, false);
    assert.equal(resolveRsiStyle(legacy.rsi).bandOpacity, 8);
    assert.equal(resolveMacdStyle(legacy.macd).macdLine.color, '#2962ff');

    // Round-trip through JSON workspace backup preserves all universal indicator style overrides
    const ws = createDefaultWorkspace();
    ws.indicators = sanitized;
    const backup = buildWorkspaceBackup(ws, []);
    const restored = validateWorkspaceBackup(JSON.stringify(backup));
    assert.equal(restored.ok, true);
    if (restored.ok) {
      assert.deepEqual(restored.workspace.indicators, sanitized);
    }
  });

  it('sanitizes, clamps, and round-trips Display & Typography tickerFontSize and rowDensity settings', () => {
    // Legacy display object without typography fields defaults to 13px + compact
    const legacy = sanitizeDisplay({
      showGrid: true,
      candleType: 'candle_solid',
      priceScale: 'normal',
      showWatermark: true,
    });
    assert.equal(legacy.tickerFontSize, 13);
    assert.equal(legacy.rowDensity, 'compact');
    assert.equal(resolveTickerFontSize(legacy), 13);
    assert.equal(resolveRowDensity(legacy), 'compact');

    // Clamps out-of-range font sizes to 12..18 integer px and rejects invalid density strings
    const clampedHigh = sanitizeDisplay({ tickerFontSize: 28.4, rowDensity: 'comfortable' });
    assert.equal(clampedHigh.tickerFontSize, 18);
    assert.equal(clampedHigh.rowDensity, 'comfortable');

    const clampedLow = sanitizeDisplay({ tickerFontSize: 8, rowDensity: 'gigantic' });
    assert.equal(clampedLow.tickerFontSize, 12);
    assert.equal(clampedLow.rowDensity, 'compact');

    // Valid preset value (17px + comfortable) round-trips cleanly through workspace & JSON backup
    const ws = createDefaultWorkspace();
    ws.display = sanitizeDisplay({
      ...ws.display,
      tickerFontSize: 17,
      rowDensity: 'comfortable',
    });
    const backup = buildWorkspaceBackup(ws, []);
    const restored = validateWorkspaceBackup(JSON.stringify(backup));
    assert.equal(restored.ok, true);
    if (restored.ok) {
      assert.equal(restored.workspace.display.tickerFontSize, 17);
      assert.equal(restored.workspace.display.rowDensity, 'comfortable');
    }
  });

  it('recursively strips undefined keys while preserving null and Firestore FieldValue-like sentinels', () => {
    class MockSentinel {
      readonly kind = 'serverTimestamp';
    }
    const sentinel = new MockSentinel();
    const input = {
      display: {
        showGrid: true,
        tickerFontSize: 15,
        rowDensity: 'comfortable',
        unused: undefined,
      },
      note: undefined,
      triggeredAt: null,
      items: ['ES1!', undefined, { a: 1, b: undefined }],
      updatedAt: sentinel,
    };

    const cleaned = stripUndefinedDeep(input) as Record<string, unknown>;
    assert.equal('note' in cleaned, false);
    assert.equal(cleaned.triggeredAt, null);
    assert.equal(cleaned.updatedAt, sentinel);
    assert.deepEqual(cleaned.display, {
      showGrid: true,
      tickerFontSize: 15,
      rowDensity: 'comfortable',
    });
    assert.deepEqual(cleaned.items, ['ES1!', { a: 1 }]);
  });

  it('removes only an unmapped ticker like DCTR without dropping other watchlist items', () => {
    const initial = ['BTCUSDT', 'ETHUSDT', 'DCTR', 'SOLUSDT', 'AAPL'];
    const afterRemove = removeWatchlistSymbol(initial, 'DCTR');
    assert.deepEqual(afterRemove, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'AAPL']);

    // Case-insensitive and whitespace-tolerant single removal
    const afterLower = removeWatchlistSymbol(initial, ' dctr ');
    assert.deepEqual(afterLower, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'AAPL']);

    // Removing a symbol not present leaves the entire watchlist intact
    const afterMissing = removeWatchlistSymbol(afterRemove, 'NONEXISTENT');
    assert.deepEqual(afterMissing, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'AAPL']);
  });

  it('isolates corrupted watchlist entries in sanitizeWatchlist without dropping valid tickers', () => {
    const throwingObj = Object.defineProperty({}, 'symbol', {
      enumerable: true,
      get() {
        throw new Error('corrupted getter');
      },
    });
    const cleaned = sanitizeWatchlist([
      'BTCUSDT',
      null,
      undefined,
      12345,
      '',
      'INVALID///BAD',
      throwingObj,
      'DCTR',
      'ETHUSDT',
      'BTCUSDT',
    ]);
    assert.deepEqual(cleaned, ['BTCUSDT', 'DCTR', 'ETHUSDT']);
  });

  it('prevents accidental empty remote watchlist overwrites while removing a single unmapped ticker', () => {
    const localAfterRemovingDctr = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
    const reconciled = reconcileRemoteWatchlist(
      [],
      {
        adds: new Set(),
        removals: new Set(['DCTR']),
      },
      localAfterRemovingDctr
    );
    assert.deepEqual(reconciled, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  });

  it('guards localStorage against accidental empty overwrites and recovers from corrupted entries', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
    };

    const ws = createDefaultWorkspace();
    ws.watchlist = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DCTR'];
    saveLocalWorkspace(ws, { storage: mockStorage });
    assert.equal(store.has(LOCAL_WATCHLIST_BACKUP_KEY), true);

    // Accidental empty overwrite (without allowEmptyWatchlist) must NOT wipe saved tickers
    saveLocalWorkspace({ ...ws, watchlist: [] }, { storage: mockStorage });
    const afterAccidentalEmpty = loadLocalWorkspace(mockStorage);
    assert.deepEqual(afterAccidentalEmpty.watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DCTR']);

    // Removing DCTR leaves the remaining 3 symbols cleanly persisted
    const afterRemovingDctr = { ...ws, watchlist: removeWatchlistSymbol(ws.watchlist, 'DCTR') };
    saveLocalWorkspace(afterRemovingDctr, { storage: mockStorage });
    assert.deepEqual(loadLocalWorkspace(mockStorage).watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

    // Corrupted main workspace JSON recovers saved tickers from backup instead of wiping to 0
    store.set(LOCAL_STORAGE_KEY, '{not-valid-json');
    assert.deepEqual(loadLocalWorkspace(mockStorage).watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

    // Corrupted watchlist entries in main JSON recover saved tickers from backup
    store.set(
      LOCAL_STORAGE_KEY,
      JSON.stringify({ ...afterRemovingDctr, watchlist: [null, 'BAD///TICKER', {}] })
    );
    assert.deepEqual(loadLocalWorkspace(mockStorage).watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

    // Explicit empty save (when user removes the very last symbol) is honored
    saveLocalWorkspace({ ...ws, watchlist: [] }, { allowEmptyWatchlist: true, storage: mockStorage });
    assert.deepEqual(loadLocalWorkspace(mockStorage).watchlist, []);
  });

  it('immutably appends and deduplicates watchlist symbols without dropping existing items', () => {
    const initial = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
    const appended = appendWatchlistSymbol(initial, 'doge/usdt');
    assert.equal(appended.changed, true);
    assert.equal(appended.addedSymbol, 'DOGEUSDT');
    assert.deepEqual(appended.watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT']);
    // Original array must not be mutated
    assert.deepEqual(initial, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

    // Appending an already-present symbol (even via alias) is a no-op and preserves all items
    const duplicate = appendWatchlistSymbol(appended.watchlist, 'BTC/USD');
    assert.equal(duplicate.changed, false);
    assert.equal(duplicate.addedSymbol, 'BTCUSDT');
    assert.deepEqual(duplicate.watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT']);

    // Invalid symbol does not mutate or empty existing items
    const invalid = appendWatchlistSymbol(appended.watchlist, 'INVALID///BAD');
    assert.equal(invalid.changed, false);
    assert.equal(invalid.addedSymbol, null);
    assert.deepEqual(invalid.watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT']);
  });

  it('prevents an empty remote snapshot + pending add from collapsing the watchlist to a single item', () => {
    const localWithAdded = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT'];
    const reconciled = reconcileRemoteWatchlist(
      [],
      {
        adds: new Set(['DOGEUSDT']),
        removals: new Set(),
      },
      localWithAdded
    );
    assert.deepEqual(reconciled, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT']);

    // Single-item local watchlist is also protected against accidental empty remote snapshot
    const singlePreserved = reconcileRemoteWatchlist(
      [],
      { adds: new Set(), removals: new Set() },
      ['BTCUSDT']
    );
    assert.deepEqual(singlePreserved, ['BTCUSDT']);

    // Explicit removal of the final item still resolves to []
    const explicitLastRemoval = reconcileRemoteWatchlist(
      [],
      { adds: new Set(), removals: new Set(['BTCUSDT']) },
      ['BTCUSDT']
    );
    assert.deepEqual(explicitLastRemoval, []);
  });

  it('preserves non-empty local watchlist and pending edits when bootstrapping against an empty or stale cloud doc', () => {
    const localWs = createDefaultWorkspace();
    localWs.watchlist = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
    localWs.watchlistFlags = { BTCUSDT: 'green' };

    const emptyCloudWs = createDefaultWorkspace();
    emptyCloudWs.watchlist = [];

    const mergedFromEmptyCloud = mergeBootstrappedCloudWorkspace(emptyCloudWs, localWs);
    assert.deepEqual(mergedFromEmptyCloud.workspace.watchlist, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
    assert.equal(mergedFromEmptyCloud.workspace.watchlistFlags?.BTCUSDT, 'green');
    assert.equal(mergedFromEmptyCloud.shouldSyncCloudWatchlist, true);

    const populatedCloudWs = createDefaultWorkspace();
    populatedCloudWs.watchlist = ['BTCUSDT', 'ETHUSDT', 'DCTR'];
    const mergedWithPending = mergeBootstrappedCloudWorkspace(populatedCloudWs, localWs, {
      adds: new Set(['DOGEUSDT']),
      removals: new Set(['DCTR']),
    });
    assert.deepEqual(mergedWithPending.workspace.watchlist, ['BTCUSDT', 'ETHUSDT', 'DOGEUSDT']);
    assert.equal(mergedWithPending.shouldSyncCloudWatchlist, true);

    const cleanCloudMerge = mergeBootstrappedCloudWorkspace(populatedCloudWs, localWs);
    assert.deepEqual(cleanCloudMerge.workspace.watchlist, ['BTCUSDT', 'ETHUSDT', 'DCTR']);
    assert.equal(cleanCloudMerge.shouldSyncCloudWatchlist, false);
  });
});


