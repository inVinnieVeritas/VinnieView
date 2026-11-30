import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  areDrawingsEqual,
  buildWorkspaceBackup,
  createDefaultWorkspace,
  DEFAULT_EMA_COLORS,
  DEFAULT_SMA_COLORS,
  getWatchlistSectionKey,
  hasUnmergedLocalDifferences,
  isValidSymbol,
  MAX_BRUSH_POINTS,
  mergeWorkspaces,
  migrateLegacyInterval,
  migrateLegacySymbol,
  nextWatchlistFlagColor,
  normalizeWatchlistSymbol,
  reconcileRemoteWatchlist,
  resolveIndicatorLegendTypography,
  resolveMovingAverageColors,
  resolveMovingAverageLines,
  sanitizeCollapsedWatchlistSections,
  sanitizeDrawing,
  sanitizeIndicatorColors,
  sanitizeIndicators,
  sanitizeWatchlistFlags,
  sanitizeWorkspace,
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
});

