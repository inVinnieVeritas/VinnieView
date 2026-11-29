import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  areDrawingsEqual,
  buildWorkspaceBackup,
  createDefaultWorkspace,
  MAX_BRUSH_POINTS,
  mergeWorkspaces,
  migrateLegacyInterval,
  migrateLegacySymbol,
  sanitizeDrawing,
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
});
