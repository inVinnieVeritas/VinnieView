import assert from 'node:assert/strict';
import test from 'node:test';
import { extractBaseTicker, getSymbolVenueLabel } from './market';
import { sanitizeDrawing, sanitizeWorkspace } from './storage';

if (typeof globalThis.window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    value: { navigator: { userAgent: 'node' } },
    configurable: true,
  });
}

const {
  calculateBollingerBands,
  calculateSimpleMovingAverages,
  calculateVwap,
  calculateWilderRsi,
  SMA_LINE_COLORS,
} = await import('./customIndicators');

test('calculateSimpleMovingAverages computes true arithmetic mean across all periods with distinct colors', () => {
  const closes = [10, 20, 30, 40, 50, 60];
  const bars = closes.map((close, idx) => ({
    timestamp: 1_700_000_000_000 + idx * 3_600_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 100,
  }));

  const result = calculateSimpleMovingAverages(bars, [3, 5]);
  assert.equal(result.length, 6);

  // Period 3 (sma0)
  assert.equal(result[0].sma0, undefined);
  assert.equal(result[1].sma0, undefined);
  assert.equal(result[2].sma0, 20); // (10+20+30)/3
  assert.equal(result[3].sma0, 30); // (20+30+40)/3
  assert.equal(result[4].sma0, 40); // (30+40+50)/3
  assert.equal(result[5].sma0, 50); // (40+50+60)/3

  // Period 5 (sma1)
  assert.equal(result[3].sma1, undefined);
  assert.equal(result[4].sma1, 30); // (10+20+30+40+50)/5
  assert.equal(result[5].sma1, 40); // (20+30+40+50+60)/5

  // Distinct line colors per period
  assert.equal(new Set(SMA_LINE_COLORS).size, SMA_LINE_COLORS.length);
  assert.ok(SMA_LINE_COLORS.length >= 6);
});

test('calculateWilderRsi matches TradingView Wilder RMA smoothing and handles boundaries', () => {
  // Classic Wilder's RSI(14) test series (first 16 closes)
  const closes = [
    44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42,
    45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00,
  ];
  const bars = closes.map((close, idx) => ({
    timestamp: 1_700_000_000_000 + idx * 86_400_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 100,
  }));

  const rsi = calculateWilderRsi(bars, 14);
  assert.equal(rsi.length, closes.length);
  for (let i = 0; i < 14; i++) {
    assert.equal(rsi[i].rsi, undefined);
  }
  // Bar 14: initial Wilder RSI = 70.4641... -> ~70.46
  assert.ok(Math.abs((rsi[14].rsi ?? 0) - 70.4641) < 0.01);
  // Bar 15: Wilder RMA smoothed RSI = 66.2496... -> ~66.25
  assert.ok(Math.abs((rsi[15].rsi ?? 0) - 66.2496) < 0.01);

  // Boundary: strictly increasing -> 100
  const upBars = [1, 2, 3, 4, 5].map((close, idx) => ({
    timestamp: 1_700_000_000_000 + idx * 3_600_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 10,
  }));
  const upRsi = calculateWilderRsi(upBars, 3);
  assert.equal(upRsi[3].rsi, 100);
  assert.equal(upRsi[4].rsi, 100);

  // Boundary: strictly decreasing -> 0
  const downBars = [5, 4, 3, 2, 1].map((close, idx) => ({
    timestamp: 1_700_000_000_000 + idx * 3_600_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 10,
  }));
  const downRsi = calculateWilderRsi(downBars, 3);
  assert.equal(downRsi[3].rsi, 0);
  assert.equal(downRsi[4].rsi, 0);

  // Boundary: completely flat -> 50
  const flatBars = [10, 10, 10, 10].map((close, idx) => ({
    timestamp: 1_700_000_000_000 + idx * 3_600_000,
    open: close,
    high: close,
    low: close,
    close,
    volume: 10,
  }));
  const flatRsi = calculateWilderRsi(flatBars, 2);
  assert.equal(flatRsi[2].rsi, 50);
  assert.equal(flatRsi[3].rsi, 50);
});

test('calculateBollingerBands computes accurate SMA mid and stdDev bands', () => {
  const closes = [10, 12, 14, 16, 18];
  const bars = closes.map((close, idx) => ({
    timestamp: 1_700_000_000_000 + idx * 3_600_000,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 100,
  }));

  const result = calculateBollingerBands(bars, 3, 2);
  assert.equal(result.length, 5);
  assert.equal(result[0].mid, undefined);
  assert.equal(result[1].mid, undefined);

  // Window [10, 12, 14] -> mean = 12, variance = (4 + 0 + 4)/3 = 8/3
  const expectedSigma = Math.sqrt(8 / 3);
  assert.ok(Math.abs((result[2].mid ?? 0) - 12) < 1e-9);
  assert.ok(Math.abs((result[2].up ?? 0) - (12 + 2 * expectedSigma)) < 1e-9);
  assert.ok(Math.abs((result[2].dn ?? 0) - (12 - 2 * expectedSigma)) < 1e-9);

  // Window [14, 16, 18] -> mean = 16
  assert.ok(Math.abs((result[4].mid ?? 0) - 16) < 1e-9);
  assert.ok((result[4].up ?? 0) > (result[4].mid ?? 0));
  assert.ok((result[4].dn ?? 0) < (result[4].mid ?? 0));
});

test('calculateBollingerBands omits negative or near-zero DN on 1M / log scale to prevent candle squashing', () => {
  // Rapid parabolic monthly growth where mid - 2*sigma goes negative or near zero
  const closes = [
    1000, 1200, 1500, 2000, 3000, 5000, 8000, 12000, 20000, 35000,
    55000, 75000, 95000, 100000, 105000, 110000, 112000, 115000, 118000, 120000,
  ];
  const bars = closes.map((close, idx) => ({
    timestamp: Date.UTC(2024, idx, 1),
    open: close * 0.95,
    high: close * 1.05,
    low: close * 0.9,
    close,
    volume: 1000,
  }));

  const unguarded = calculateBollingerBands(bars, 20, 2);
  assert.ok((unguarded[19].dn ?? 0) < 0);

  const guardedLog = calculateBollingerBands(bars, 20, 2, {
    guardLogScale: true,
    interval: '1M',
  });
  assert.ok((guardedLog[19].up ?? 0) > 0);
  assert.ok((guardedLog[19].mid ?? 0) > 0);
  assert.equal(guardedLog[19].dn, undefined);

  // Calm series where DN stays safely above the candle floor still renders normally on 1M + log
  const calmBars = Array.from({ length: 20 }, (_, idx) => {
    const close = 100 + (idx % 2 === 0 ? 2 : -2);
    return {
      timestamp: Date.UTC(2024, idx, 1),
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: 500,
    };
  });
  const guardedCalm = calculateBollingerBands(calmBars, 20, 2, {
    guardLogScale: true,
    interval: '1M',
  });
  assert.ok(typeof guardedCalm[19].dn === 'number' && guardedCalm[19].dn > 90);
});

test('calculateVwap resets per UTC day on intraday bars and runs cumulatively on daily bars', () => {
  const day1 = Date.UTC(2026, 0, 1, 0, 0, 0);
  const day2 = Date.UTC(2026, 0, 2, 0, 0, 0);

  const intradayBars = [
    { timestamp: day1, open: 100, high: 103, low: 97, close: 100, volume: 10 }, // tp = 100
    { timestamp: day1 + 3_600_000, open: 100, high: 113, low: 107, close: 110, volume: 30 }, // tp = 110 -> vwap = (1000+3300)/40 = 107.5
    { timestamp: day2, open: 200, high: 203, low: 197, close: 200, volume: 5 }, // resets on day2 -> tp = 200
  ];

  const intraday = calculateVwap(intradayBars);
  assert.ok(Math.abs((intraday[0].vwap ?? 0) - 100) < 1e-9);
  assert.ok(Math.abs((intraday[1].vwap ?? 0) - 107.5) < 1e-9);
  assert.ok(Math.abs((intraday[2].vwap ?? 0) - 200) < 1e-9);

  const dailyBars = [
    { timestamp: day1, open: 100, high: 100, low: 100, close: 100, volume: 10 },
    { timestamp: day2, open: 200, high: 200, low: 200, close: 200, volume: 10 },
  ];
  const daily = calculateVwap(dailyBars);
  assert.ok(Math.abs((daily[0].vwap ?? 0) - 100) < 1e-9);
  assert.ok(Math.abs((daily[1].vwap ?? 0) - 150) < 1e-9);
});

test('extractBaseTicker and getSymbolVenueLabel normalize Binance, OKX, DEX, and Stocks cleanly', () => {
  assert.equal(extractBaseTicker('BTCUSDT'), 'BTC');
  assert.equal(extractBaseTicker('ETHUSDC'), 'ETH');
  assert.equal(extractBaseTicker('SOLEUR'), 'SOL');
  assert.equal(extractBaseTicker('OKX:LIT-USDT'), 'LIT');
  assert.equal(
    extractBaseTicker('DEX:solana:GRASS:7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm'),
    'GRASS'
  );
  assert.equal(extractBaseTicker('AAPL', 'stock'), 'AAPL');
  assert.equal(extractBaseTicker('IWDA.AS', 'stock'), 'IWDA');

  assert.equal(getSymbolVenueLabel('BTCUSDT'), 'Binance');
  assert.equal(getSymbolVenueLabel('OKX:LIT-USDT'), 'OKX');
  assert.equal(
    getSymbolVenueLabel('DEX:solana:GRASS:7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm'),
    'DEX'
  );
  assert.equal(getSymbolVenueLabel('NVDA'), 'Yahoo');
});

test('storage sanitizer accepts new drawing overlays, VWAP, and showWatermark preference', () => {
  for (const name of ['verticalStraightLine', 'straightLine', 'rectBox', 'priceRange']) {
    const clean = sanitizeDrawing({
      id: `id_${name}`,
      name,
      points: [
        { timestamp: 1_700_000_000_000, value: 100 },
        { timestamp: 1_700_003_600_000, value: 120 },
      ],
      styles: { color: '#2962ff', lineStyle: 'solid', lineWidth: 2 },
      lock: false,
    });
    assert.ok(clean, `Expected ${name} to pass sanitizeDrawing`);
    assert.equal(clean?.name, name);
  }

  const ws = sanitizeWorkspace({
    indicators: {
      vwap: { enabled: true },
      boll: { enabled: true, period: 25, stdDev: 2.5 },
    },
    display: {
      showWatermark: false,
    },
  });
  assert.equal(ws.indicators.vwap.enabled, true);
  assert.equal(ws.indicators.boll.enabled, true);
  assert.equal(ws.indicators.boll.period, 25);
  assert.equal(ws.indicators.boll.stdDev, 2.5);
  assert.equal(ws.display.showWatermark, false);
});
