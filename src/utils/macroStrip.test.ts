import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MacroStripItem } from '../types/trading';
import {
  computeVsBtcSpread,
  isBtcMacroSymbol,
  MACRO_STRIP_DISPLAY_ORDER,
  orderMacroStripItems,
} from './macroStrip';

function makeItem(id: MacroStripItem['id'], label: string): MacroStripItem {
  return {
    id,
    label,
    name: label,
    chartSymbol: id === 'DXY' || id === 'US10Y' ? null : id === 'BTC' ? 'BTCUSDT' : id,
    upstreamSymbol: id,
    displayFormat: id === 'US10Y' ? 'yield' : id === 'DXY' ? 'index' : 'price',
    changeUnit: id === 'US10Y' ? 'bps' : 'pct',
    price: 100,
    previousClose: 99,
    changePct: 1,
    changeBps: id === 'US10Y' ? 2.5 : null,
    sparkline: [99, 100],
    status: 'ok',
    updatedAt: 1_700_000_000_000,
  };
}

describe('MacroContextStrip helpers (ordering, BTC detection, vs BTC spread)', () => {
  it('places BTC/USD first followed by traditional macro benchmarks (SPY, QQQ, GLD, DXY, 10Y Yield)', () => {
    const input: MacroStripItem[] = [
      makeItem('US10Y', '10Y Yield'),
      makeItem('GLD', 'GLD'),
      makeItem('SPY', 'SPY'),
      makeItem('BTC', 'BTC/USD'),
      makeItem('DXY', 'DXY'),
      makeItem('QQQ', 'QQQ'),
    ];

    assert.deepEqual(MACRO_STRIP_DISPLAY_ORDER, ['BTC', 'SPY', 'QQQ', 'GLD', 'DXY', 'US10Y']);

    const grouped = orderMacroStripItems(input);
    assert.deepEqual(
      grouped.ordered.map((i) => i.id),
      ['BTC', 'SPY', 'QQQ', 'GLD', 'DXY', 'US10Y']
    );
    assert.deepEqual(
      grouped.crypto.map((i) => i.id),
      ['BTC']
    );
    assert.deepEqual(
      grouped.traditional.map((i) => i.id),
      ['SPY', 'QQQ', 'GLD', 'DXY', 'US10Y']
    );
  });

  it('recognizes spot BTC symbols across exchanges while excluding ratios and non-BTC assets', () => {
    assert.equal(isBtcMacroSymbol('BTCUSDT'), true);
    assert.equal(isBtcMacroSymbol('btcUsd'), true);
    assert.equal(isBtcMacroSymbol('BTC-USD'), true);
    assert.equal(isBtcMacroSymbol('BTC/USD'), true);
    assert.equal(isBtcMacroSymbol('KRAKEN:BTC-USD'), true);
    assert.equal(isBtcMacroSymbol('KRAKEN:XBT-USD'), true);
    assert.equal(isBtcMacroSymbol('OKX:BTC-USDT'), true);
    assert.equal(isBtcMacroSymbol('KUCOIN:BTC-USDC'), true);

    assert.equal(isBtcMacroSymbol('RATIO:BTCUSDT/NVDA'), false);
    assert.equal(isBtcMacroSymbol('RATIO:ETHUSDT/BTCUSDT'), false);
    assert.equal(isBtcMacroSymbol('ETHUSDT'), false);
    assert.equal(isBtcMacroSymbol('NVDA'), false);
    assert.equal(isBtcMacroSymbol('SPY'), false);
    assert.equal(isBtcMacroSymbol('WBTCUSDT'), false);
    assert.equal(isBtcMacroSymbol(''), false);
  });

  it('computes and formats positive, negative, and flat vs BTC spreads cleanly', () => {
    const lagging = computeVsBtcSpread({
      activeSymbol: 'ETHUSDT',
      activeChangePct: -4.48,
      btcChangePct: 2.84,
    });
    assert.deepEqual(lagging, {
      spreadPct: -4.48 - 2.84,
      text: 'vs BTC -7.32%',
      tone: 'down',
    });

    const outperforming = computeVsBtcSpread({
      activeSymbol: 'SOLUSDT',
      activeChangePct: 4.68,
      btcChangePct: 2.84,
    });
    assert.equal(outperforming?.text, 'vs BTC +1.84%');
    assert.equal(outperforming?.tone, 'up');

    const flat = computeVsBtcSpread({
      activeSymbol: 'NVDA',
      activeChangePct: 2.839,
      btcChangePct: 2.84,
    });
    assert.deepEqual(flat, {
      spreadPct: 0,
      text: 'vs BTC 0.00%',
      tone: 'neutral',
    });
  });

  it('hides the vs BTC spread badge when viewing BTC, outside chart view, or when change data is missing', () => {
    assert.equal(
      computeVsBtcSpread({
        activeSymbol: 'BTCUSDT',
        activeChangePct: 2.84,
        btcChangePct: 2.84,
      }),
      null
    );
    assert.equal(
      computeVsBtcSpread({
        activeSymbol: 'KRAKEN:BTC-USD',
        activeChangePct: 2.9,
        btcChangePct: 2.84,
      }),
      null
    );
    assert.equal(
      computeVsBtcSpread({
        activeSymbol: 'NVDA',
        activeChangePct: null,
        btcChangePct: 2.84,
      }),
      null
    );
    assert.equal(
      computeVsBtcSpread({
        activeSymbol: 'NVDA',
        activeChangePct: 3.12,
        btcChangePct: null,
      }),
      null
    );
    assert.equal(
      computeVsBtcSpread({
        activeSymbol: 'NVDA',
        activeChangePct: 3.12,
        btcChangePct: 2.84,
        isChartActive: false,
      }),
      null
    );
  });
});
