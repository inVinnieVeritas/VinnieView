import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { OhlcBar } from '../types/trading';
import {
  alignAndBuildRatioBars,
  alignOverlayCloseSeries,
  buildRatioSymbol,
  computeGuardedRatioBar,
  computeRatioQuote,
  formatRatioDisplay,
  getUtcCalendarKey,
  inferRatioPrecisionFromBars,
  inferRatioPricePrecision,
  isRatioSymbol,
  parseRatioSearchExpression,
  parseRatioSymbol,
} from './ratio';
import {
  getWatchlistSectionKey,
  isValidSymbol,
  migrateLegacySymbol,
  sanitizeCompareOverlays,
  symbolToDocKey,
} from './storage';

describe('Ratio symbol parsing & formatting', () => {
  it('builds, validates, parses, and formats cross-asset ratio symbols', () => {
    const built = buildRatioSymbol('BTCUSDT', 'NVDA');
    assert.equal(built, 'RATIO:BTCUSDT/NVDA');
    assert.equal(isRatioSymbol(built!), true);
    assert.equal(isRatioSymbol('BTCUSDT'), false);

    const parsed = parseRatioSymbol(built!);
    assert.deepEqual(parsed, {
      canonical: 'RATIO:BTCUSDT/NVDA',
      numerator: 'BTCUSDT',
      denominator: 'NVDA',
      displayLabel: 'BTCUSDT / NVDA',
    });
    assert.equal(formatRatioDisplay(built!), 'BTCUSDT / NVDA');
  });

  it('rejects nested ratios and identical legs, and preserves DEX case', () => {
    assert.equal(buildRatioSymbol('BTCUSDT', 'BTCUSDT'), null);
    assert.equal(buildRatioSymbol('RATIO:BTCUSDT/NVDA', 'ETHUSDT'), null);
    assert.equal(parseRatioSymbol('RATIO:ONLYONE'), null);

    const dexLeg = 'DEX:solana:SOL:So11111111111111111111111111111111111111112';
    const dexRatio = buildRatioSymbol(dexLeg, 'NVDA');
    assert.equal(dexRatio, `RATIO:${dexLeg}/NVDA`);
    const parsedDex = parseRatioSymbol(dexRatio!);
    assert.equal(parsedDex?.numerator, dexLeg);
    assert.equal(parsedDex?.denominator, 'NVDA');
  });

  it('parses search expressions while preserving spot pairs like BTC/USD and HYPE/USDT', () => {
    const knownBases = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'LINK', 'HYPE']);

    // Preserve standard spot quote lookups
    assert.equal(parseRatioSearchExpression('BTC/USD', knownBases), null);
    assert.equal(parseRatioSearchExpression('BTC/USDT', knownBases), null);
    assert.equal(parseRatioSearchExpression('HYPE/USDT', knownBases), null);
    assert.equal(parseRatioSearchExpression('BTC/EUR', knownBases), null);

    // Cross-asset & crypto/crypto ratios
    const btcNvda = parseRatioSearchExpression('BTC / NVDA', knownBases);
    assert.equal(btcNvda?.canonical, 'RATIO:BTCUSDT/NVDA');
    assert.equal(btcNvda?.displayLabel, 'BTCUSDT / NVDA');

    const nvdaBtc = parseRatioSearchExpression('NVDA/BTC', knownBases);
    assert.equal(nvdaBtc?.canonical, 'RATIO:NVDA/BTCUSDT');

    const ethBtc = parseRatioSearchExpression('ETH / BTC', knownBases);
    assert.equal(ethBtc?.canonical, 'RATIO:ETHUSDT/BTCUSDT');

    const btcGold = parseRatioSearchExpression('BTC / GC1!', knownBases);
    assert.equal(btcGold?.canonical, 'RATIO:BTCUSDT/GC1!');
  });
});

describe('Dynamic ratio precision & zero/NaN guards', () => {
  it('infers precision across wide ratio magnitudes (2 to 8 decimals)', () => {
    assert.equal(inferRatioPricePrecision(650), 2);
    assert.equal(inferRatioPricePrecision(42.5), 3);
    assert.equal(inferRatioPricePrecision(1.2345), 4);
    assert.equal(inferRatioPricePrecision(0.0523), 5);
    assert.equal(inferRatioPricePrecision(0.00142), 6);
    assert.equal(inferRatioPricePrecision(0.00018), 7);
    assert.equal(inferRatioPricePrecision(0.000045), 8);
    assert.equal(inferRatioPricePrecision(0), 4);
    assert.equal(inferRatioPricePrecision(Number.NaN), 4);
  });

  it('guards against zero/negative/NaN denominators and keeps OHLC invariants valid', () => {
    const barA: OhlcBar = {
      timestamp: 1_700_000_000_000,
      open: 100_000,
      high: 105_000,
      low: 95_000,
      close: 102_000,
      volume: 1000,
    };
    const zeroBarB: OhlcBar = {
      timestamp: 1_700_000_000_000,
      open: 0,
      high: 10,
      low: 0,
      close: 0,
      volume: 0,
    };
    assert.equal(computeGuardedRatioBar(barA, zeroBarB, barA.timestamp), null);

    const nanCloseBarB: OhlcBar = {
      timestamp: 1_700_000_000_000,
      open: 100,
      high: 100,
      low: 90,
      close: Number.NaN,
      volume: 10,
    };
    assert.equal(computeGuardedRatioBar(barA, nanCloseBarB, barA.timestamp), null);

    // Partial NaN open with valid close falls back cleanly to flat close division (no NaN output)
    const partialNanBarB: OhlcBar = {
      timestamp: 1_700_000_000_000,
      open: Number.NaN,
      high: 100,
      low: 90,
      close: 100,
      volume: 10,
    };
    const fallbackRatio = computeGuardedRatioBar(barA, partialNanBarB, barA.timestamp);
    assert.ok(fallbackRatio);
    assert.equal(fallbackRatio.close, 1020);
    assert.ok(Number.isFinite(fallbackRatio.open));

    const validBarB: OhlcBar = {
      timestamp: 1_700_000_000_000,
      open: 100,
      high: 110,
      low: 90,
      close: 105,
      volume: 500,
    };
    const ratio = computeGuardedRatioBar(barA, validBarB, barA.timestamp);
    assert.ok(ratio);
    assert.ok(ratio.high >= Math.max(ratio.open, ratio.close));
    assert.ok(ratio.low <= Math.min(ratio.open, ratio.close));
    assert.equal(ratio.close, 102_000 / 105);
  });
});

describe('Cross-asset timestamp alignment', () => {
  it('aligns 1D crypto (00:00 UTC) vs Yahoo stock (13:30 UTC) by UTC date with weekend carry-forward', () => {
    // Thu 2025-01-02, Fri 2025-01-03, Sat 2025-01-04, Sun 2025-01-05, Mon 2025-01-06
    const thuUtc = Date.UTC(2025, 0, 2, 0, 0, 0);
    const friUtc = Date.UTC(2025, 0, 3, 0, 0, 0);
    const satUtc = Date.UTC(2025, 0, 4, 0, 0, 0);
    const sunUtc = Date.UTC(2025, 0, 5, 0, 0, 0);
    const monUtc = Date.UTC(2025, 0, 6, 0, 0, 0);

    assert.equal(getUtcCalendarKey(Date.UTC(2025, 0, 2, 14, 30, 0), '1d'), '2025-01-02');

    const cryptoBars: OhlcBar[] = [
      { timestamp: thuUtc, open: 95000, high: 96000, low: 94000, close: 95500, volume: 10 },
      { timestamp: friUtc, open: 95500, high: 97000, low: 95000, close: 96000, volume: 10 },
      { timestamp: satUtc, open: 96000, high: 98000, low: 95500, close: 97500, volume: 8 },
      { timestamp: sunUtc, open: 97500, high: 99000, low: 97000, close: 98000, volume: 9 },
      { timestamp: monUtc, open: 98000, high: 100000, low: 97500, close: 99000, volume: 12 },
    ];

    // Yahoo daily bars arrive at US market open (14:30 UTC in winter), missing Sat & Sun
    const stockBars: OhlcBar[] = [
      { timestamp: Date.UTC(2025, 0, 2, 14, 30, 0), open: 138, high: 140, low: 137, close: 139, volume: 100 },
      { timestamp: Date.UTC(2025, 0, 3, 14, 30, 0), open: 139, high: 142, low: 138, close: 140, volume: 110 },
      { timestamp: Date.UTC(2025, 0, 6, 14, 30, 0), open: 141, high: 146, low: 140, close: 145, volume: 120 },
    ];

    const result = alignAndBuildRatioBars(cryptoBars, stockBars, '1d');
    assert.equal(result.length, 5);
    // Friday uses Fri stock close 140
    assert.ok(Math.abs(result[1].close - 96000 / 140) < 1e-6);
    // Saturday & Sunday carry forward Friday stock close 140 (flat synthetic bar)
    assert.ok(Math.abs(result[2].close - 97500 / 140) < 1e-6);
    assert.ok(Math.abs(result[2].open - 96000 / 140) < 1e-6);
    assert.ok(Math.abs(result[3].close - 98000 / 140) < 1e-6);
    // Monday uses Monday stock bar 145
    assert.ok(Math.abs(result[4].close - 99000 / 145) < 1e-6);

    // Inverted NVDA / BTCUSDT should have high precision (~6 decimals)
    const inverted = alignAndBuildRatioBars(stockBars, cryptoBars, '1d');
    assert.equal(inverted.length, 3);
    assert.equal(inferRatioPrecisionFromBars(inverted), 6);
  });

  it('aligns intraday 1h crypto (:00) vs Yahoo US stock (:30) without returning empty bars', () => {
    const baseDay = Date.UTC(2025, 0, 3, 14, 0, 0); // 14:00 UTC
    const crypto1h: OhlcBar[] = [
      { timestamp: baseDay, open: 95000, high: 95500, low: 94800, close: 95200, volume: 10 },
      { timestamp: baseDay + 3600_000, open: 95200, high: 96000, low: 95100, close: 95800, volume: 12 }, // 15:00
      { timestamp: baseDay + 2 * 3600_000, open: 95800, high: 96200, low: 95600, close: 96000, volume: 11 }, // 16:00
    ];
    // Yahoo 1h bars start at 14:30, 15:30, 16:30 UTC
    const stock1h: OhlcBar[] = [
      { timestamp: baseDay + 30 * 60_000, open: 140, high: 141, low: 139, close: 140.5, volume: 50 }, // 14:30
      { timestamp: baseDay + 90 * 60_000, open: 140.5, high: 142, low: 140, close: 141.5, volume: 60 }, // 15:30
    ];

    const btcOverNvda = alignAndBuildRatioBars(crypto1h, stock1h, '1h');
    assert.equal(btcOverNvda.length, 2); // 15:00 matches 14:30, 16:00 matches 15:30
    assert.ok(Math.abs(btcOverNvda[0].close - 95800 / 140.5) < 1e-6);
    assert.ok(Math.abs(btcOverNvda[1].close - 96000 / 141.5) < 1e-6);

    const nvdaOverBtc = alignAndBuildRatioBars(stock1h, crypto1h, '1h');
    assert.equal(nvdaOverBtc.length, 2); // 14:30 matches 14:00, 15:30 matches 15:00
    assert.ok(Math.abs(nvdaOverBtc[0].close - 140.5 / 95200) < 1e-9);
  });

  it('aligns compare overlay closes and computes ratio quote accurately', () => {
    const mainBars: OhlcBar[] = [
      { timestamp: Date.UTC(2025, 0, 2, 0, 0, 0), open: 100, high: 105, low: 99, close: 102, volume: 1 },
      { timestamp: Date.UTC(2025, 0, 3, 0, 0, 0), open: 102, high: 106, low: 101, close: 104, volume: 1 },
      { timestamp: Date.UTC(2025, 0, 4, 0, 0, 0), open: 104, high: 108, low: 103, close: 106, volume: 1 },
    ];
    const overlayBars: OhlcBar[] = [
      { timestamp: Date.UTC(2025, 0, 2, 14, 30, 0), open: 50, high: 52, low: 49, close: 51, volume: 1 },
      { timestamp: Date.UTC(2025, 0, 3, 14, 30, 0), open: 51, high: 55, low: 50, close: 54, volume: 1 },
    ];
    const aligned = alignOverlayCloseSeries(mainBars, overlayBars, '1d');
    assert.deepEqual(aligned, [51, 54, 54]); // Saturday carries forward Friday's 54

    const quote = computeRatioQuote(
      'RATIO:BTCUSDT/NVDA',
      { symbol: 'BTCUSDT', price: 100_000, changePct: 10, updatedAt: 1000 },
      { symbol: 'NVDA', price: 100, changePct: 0, updatedAt: 1000 }
    );
    assert.ok(quote);
    assert.equal(quote.price, 1000);
    assert.ok(Math.abs(quote.changePct - 10) < 1e-6);
  });
});

describe('Ratio & Compare persistence in storage.ts', () => {
  it('validates, migrates, categorizes, and encodes Firestore doc keys for RATIO symbols', () => {
    const sym = 'RATIO:BTCUSDT/NVDA';
    assert.equal(isValidSymbol(sym), true);
    assert.equal(migrateLegacySymbol('ratio:btcusdt/nvda'), sym);
    assert.equal(getWatchlistSectionKey(sym), 'ratios');
    assert.equal(symbolToDocKey(sym), 'RATIO_BTCUSDT_NVDA');

    const overlays = sanitizeCompareOverlays([
      { symbol: 'nvda', color: '#f59e0b', visible: true },
      { symbol: 'NVDA', color: '#22c55e', visible: false }, // deduped
      { symbol: 'RATIO:BTCUSDT/NVDA', color: '#a855f7', visible: false },
    ]);
    assert.equal(overlays.length, 2);
    assert.equal(overlays[0].symbol, 'NVDA');
    assert.equal(overlays[1].symbol, 'RATIO:BTCUSDT/NVDA');
    assert.equal(overlays[1].visible, false);
  });
});
