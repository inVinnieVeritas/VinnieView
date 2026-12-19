import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePriceAlertTrigger,
  inferDefaultAlertCondition,
  mergeAlerts,
  reconcileRemoteAlerts,
  resolveAlertSource,
  sanitizePriceAlert,
} from './alerts';
import type { PriceAlert } from '../types/trading';

function makeAlert(overrides: Partial<PriceAlert> = {}): PriceAlert {
  return {
    id: 'alert_test_1',
    symbol: 'BTCUSDT',
    source: 'binance',
    condition: 'above',
    targetPrice: 100000,
    active: true,
    triggeredAt: null,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

test('resolveAlertSource identifies all market feeds accurately', () => {
  assert.equal(resolveAlertSource('BTCUSDT'), 'binance');
  assert.equal(resolveAlertSource('KRAKEN:XMR-USD'), 'kraken');
  assert.equal(resolveAlertSource('KUCOIN:XMR-USDT'), 'kucoin');
  assert.equal(resolveAlertSource('OKX:LIT-USDT'), 'okx');
  assert.equal(
    resolveAlertSource('DEX:solana:GRASS:4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R'),
    'dex'
  );
  assert.equal(resolveAlertSource('NVDA'), 'yahoo');
  assert.equal(resolveAlertSource('IWDA.AS'), 'yahoo');
});

test('sanitizePriceAlert validates fields and rejects invalid entries', () => {
  assert.equal(sanitizePriceAlert(null), null);
  assert.equal(sanitizePriceAlert({ symbol: '', targetPrice: 100 }), null);
  assert.equal(sanitizePriceAlert({ symbol: 'NVDA', targetPrice: -5 }), null);

  const cleaned = sanitizePriceAlert({
    id: 'alert_nvda_1',
    symbol: 'NVDA',
    condition: 'below',
    targetPrice: 125.5,
    note: '  Support level  ',
    active: true,
    triggeredAt: null,
  });

  assert.ok(cleaned);
  assert.equal(cleaned.source, 'yahoo');
  assert.equal(cleaned.condition, 'below');
  assert.equal(cleaned.targetPrice, 125.5);
  assert.equal(cleaned.note, 'Support level');
});

test('evaluatePriceAlertTrigger handles above, below, cross, and paused alerts', () => {
  const above = makeAlert({ condition: 'above', targetPrice: 100 });
  assert.equal(evaluatePriceAlertTrigger(above, 95, 99.5), false);
  assert.equal(evaluatePriceAlertTrigger(above, 99.5, 100), true);
  assert.equal(evaluatePriceAlertTrigger({ ...above, active: false }, 99, 105), false);

  const below = makeAlert({ condition: 'below', targetPrice: 100 });
  assert.equal(evaluatePriceAlertTrigger(below, 105, 100.1), false);
  assert.equal(evaluatePriceAlertTrigger(below, 100.1, 99.9), true);

  const cross = makeAlert({ condition: 'cross', targetPrice: 100 });
  assert.equal(evaluatePriceAlertTrigger(cross, 98, 99), false);
  assert.equal(evaluatePriceAlertTrigger(cross, 99, 101), true);
  assert.equal(evaluatePriceAlertTrigger(cross, 102, 99.5), true);
  assert.equal(evaluatePriceAlertTrigger(cross, null, 100), true);
  assert.equal(evaluatePriceAlertTrigger(cross, null, 105), false);

  // Cross-symbol guard: BTCUSDT alert must never fire on BNBUSDT or SPY quote at $673.10
  const btcBelow = makeAlert({ symbol: 'BTCUSDT', condition: 'below', targetPrice: 38386.35 });
  assert.equal(evaluatePriceAlertTrigger(btcBelow, 47145, 673.1, 'BNBUSDT'), false);
  assert.equal(evaluatePriceAlertTrigger(btcBelow, 47145, 673.1, 'SPY'), false);
  assert.equal(evaluatePriceAlertTrigger(btcBelow, 47145, 673.1, 'OKX:BTC-USDT'), false);
  assert.equal(evaluatePriceAlertTrigger(btcBelow, 38500, 38300, 'BTCUSDT'), true);
});

test('mergeAlerts deduplicates by id and keeps newest updatedAt', () => {
  const oldCloud = makeAlert({ id: 'a1', targetPrice: 90, updatedAt: 1000, createdAt: 1000 });
  const newerLocal = makeAlert({ id: 'a1', targetPrice: 95, updatedAt: 2000, createdAt: 1000 });
  const extraCloud = makeAlert({ id: 'a2', symbol: 'NVDA', source: 'yahoo', createdAt: 3000 });

  const merged = mergeAlerts([newerLocal], [oldCloud, extraCloud]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'a2');
  assert.equal(merged[1].targetPrice, 95);
});

test('inferDefaultAlertCondition chooses above or below relative to current price', () => {
  assert.equal(inferDefaultAlertCondition(110, 100), 'above');
  assert.equal(inferDefaultAlertCondition(90, 100), 'below');
  assert.equal(inferDefaultAlertCondition(100, null), 'above');
});

test('reconcileRemoteAlerts applies cross-device targetPrice edits immediately while protecting in-flight writes', () => {
  const remoteMoved = makeAlert({ id: 'a1', targetPrice: 96500, createdAt: 2000, updatedAt: 5000 });
  const remoteStale = makeAlert({ id: 'a2', targetPrice: 92000, createdAt: 1500, updatedAt: 2000 });
  const remoteDeleting = makeAlert({ id: 'a3', targetPrice: 88000, createdAt: 1000, updatedAt: 1000 });

  const localDragging = makeAlert({ id: 'a2', targetPrice: 93400, createdAt: 1500, updatedAt: 6000 });
  const localNew = makeAlert({ id: 'a4', targetPrice: 105000, createdAt: 3000, updatedAt: 6000 });

  const pendingUpdates = new Map<string, PriceAlert>([
    ['a2', localDragging],
    ['a4', localNew],
  ]);
  const pendingDeletes = new Set<string>(['a3']);

  const reconciled = reconcileRemoteAlerts(
    [remoteMoved, remoteStale, remoteDeleting],
    pendingUpdates,
    pendingDeletes
  );

  assert.deepEqual(
    reconciled.map((a) => ({ id: a.id, targetPrice: a.targetPrice })),
    [
      { id: 'a4', targetPrice: 105000 },
      { id: 'a1', targetPrice: 96500 },
      { id: 'a2', targetPrice: 93400 },
    ]
  );

  // Once pending maps are empty (as on another device), remote snapshot applies verbatim
  const deviceB = reconcileRemoteAlerts([remoteMoved], new Map(), new Set());
  assert.equal(deviceB.length, 1);
  assert.equal(deviceB[0].targetPrice, 96500);
});

test('sanitizePriceAlert validates dynamic EMA alerts across 1d/1w/lower timeframes and conditions', () => {
  const validEma = sanitizePriceAlert({
    id: 'alert_ema_200_1d',
    symbol: 'ES1!',
    alertType: 'ema',
    condition: 'within_pct',
    emaPeriod: 200,
    emaTimeframe: '1d',
    emaTriggerOn: 'candle_close',
    withinPct: 1.25,
    targetPrice: 0,
    active: true,
    triggeredAt: null,
  });

  assert.ok(validEma);
  assert.equal(validEma.alertType, 'ema');
  assert.equal(validEma.source, 'yahoo');
  assert.equal(validEma.emaPeriod, 200);
  assert.equal(validEma.emaTimeframe, '1d');
  assert.equal(validEma.emaTriggerOn, 'candle_close');
  assert.equal(validEma.withinPct, 1.25);

  // Invalid EMA period rejected
  assert.equal(
    sanitizePriceAlert({
      symbol: 'BTCUSDT',
      alertType: 'ema',
      condition: 'crosses_above',
      emaPeriod: 1,
      emaTimeframe: '1w',
    }),
    null
  );
});


