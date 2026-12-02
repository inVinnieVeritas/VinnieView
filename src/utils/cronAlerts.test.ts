import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEmaSeries,
  escapeTelegramHtml,
  evaluateEmaAlertOnBars,
  evaluateServerAlertTrigger,
  formatTelegramAlertMessage,
  formatTelegramSymbolLabel,
  formatTelegramTestMessage,
  getLatestEmaValue,
  resolveServerAlertSource,
} from './cronAlerts';

test('resolveServerAlertSource routes all 4 market feeds including continuous futures and slash pairs', () => {
  assert.equal(resolveServerAlertSource('BTCUSDT'), 'binance');
  assert.equal(resolveServerAlertSource('HYPE/USDT'), 'binance');
  assert.equal(resolveServerAlertSource('KRAKEN:XMR-USD'), 'kraken');
  assert.equal(resolveServerAlertSource('KUCOIN:XMR-USDT'), 'kucoin');
  assert.equal(resolveServerAlertSource('OKX:SOL-USDT'), 'okx');
  assert.equal(
    resolveServerAlertSource('DEX:solana:BONK:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'),
    'dex'
  );
  assert.equal(resolveServerAlertSource('ES1!'), 'yahoo');
  assert.equal(resolveServerAlertSource('GC=F'), 'yahoo');
  assert.equal(resolveServerAlertSource('SPY'), 'yahoo');
});

test('evaluateServerAlertTrigger evaluates above, below, and cross conditions while skipping already-triggered alerts', () => {
  assert.equal(
    evaluateServerAlertTrigger(
      { active: true, triggeredAt: null, condition: 'above', targetPrice: 100 },
      95,
      100.5
    ),
    true
  );
  assert.equal(
    evaluateServerAlertTrigger(
      { active: true, triggeredAt: null, condition: 'above', targetPrice: 100 },
      95,
      99.5
    ),
    false
  );
  assert.equal(
    evaluateServerAlertTrigger(
      { active: true, triggeredAt: null, condition: 'below', targetPrice: 50 },
      52,
      49.9
    ),
    true
  );
  assert.equal(
    evaluateServerAlertTrigger(
      { active: true, triggeredAt: null, condition: 'cross', targetPrice: 200 },
      195,
      201
    ),
    true
  );
  assert.equal(
    evaluateServerAlertTrigger(
      { active: true, triggeredAt: null, condition: 'cross', targetPrice: 200 },
      205,
      199
    ),
    true
  );
  assert.equal(
    evaluateServerAlertTrigger(
      { active: true, triggeredAt: null, condition: 'cross', targetPrice: 200 },
      190,
      195
    ),
    false
  );
  // Already triggered alerts must never re-fire
  assert.equal(
    evaluateServerAlertTrigger(
      { active: true, triggered: true, triggeredAt: null, condition: 'above', targetPrice: 100 },
      95,
      120
    ),
    false
  );
  assert.equal(
    evaluateServerAlertTrigger(
      { active: true, triggeredAt: 1700000000000, condition: 'above', targetPrice: 100 },
      95,
      120
    ),
    false
  );
});

test('Telegram message formatting escapes HTML and renders clean ticker labels including dynamic EMA alerts', () => {
  assert.equal(escapeTelegramHtml('<script>alert("x") & 1</script>'), '&lt;script&gt;alert("x") &amp; 1&lt;/script&gt;');
  assert.equal(formatTelegramSymbolLabel('BTCUSDT'), 'BTC/USDT');
  assert.equal(formatTelegramSymbolLabel('KRAKEN:XMR-USD'), 'XMR/USD (Kraken)');
  assert.equal(formatTelegramSymbolLabel('KUCOIN:XMR-USDT'), 'XMR/USDT (KuCoin)');
  assert.equal(formatTelegramSymbolLabel('OKX:ETH-USDT'), 'ETH/USDT (OKX)');
  assert.equal(
    formatTelegramSymbolLabel('DEX:solana:BONK:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'),
    'BONK (SOL DEX)'
  );
  assert.equal(formatTelegramSymbolLabel('ES1!'), 'ES1!');

  const msg = formatTelegramAlertMessage({
    symbol: 'ES1!',
    condition: 'above',
    targetPrice: 6000,
    triggeredPrice: 6012.5,
    note: 'Breakout > 6000 & retest',
  });
  assert.match(msg, /<b>ES1!<\/b> crossed above <b>\$6,000\.00<\/b>/);
  assert.match(msg, /Triggered Price: <code>\$6,012\.50<\/code>/);
  assert.match(msg, /Note: Breakout &gt; 6000 &amp; retest/);

  const emaMsg = formatTelegramAlertMessage({
    symbol: 'BTCUSDT',
    alertType: 'ema',
    condition: 'crosses_above',
    emaPeriod: 200,
    emaTimeframe: '1d',
    emaTriggerOn: 'candle_close',
    targetPrice: 91250.5,
    triggeredPrice: 92400,
    note: 'Daily trend reclaim',
  });
  assert.match(emaMsg, /VinnieView EMA Alert/);
  assert.match(emaMsg, /<b>BTC\/USDT<\/b> crossed above <b>1D EMA 200<\/b>/);
  assert.match(emaMsg, /1D EMA 200: <code>\$91,250\.50<\/code>/);
  assert.match(emaMsg, /Trigger Mode: Candle Close/);

  const testMsg = formatTelegramTestMessage('trader@example.com');
  assert.match(testMsg, /VinnieView Telegram Connected/);
  assert.match(testMsg, /trader@example\.com/);
});

test('computeEmaSeries and getLatestEmaValue match standard SMA-seeded exponential moving average', () => {
  const closes = [10, 11, 12, 13, 14];
  const series = computeEmaSeries(closes, 3);
  assert.equal(series[0], null);
  assert.equal(series[1], null);
  // SMA(10,11,12) = 11
  assert.equal(series[2], 11);
  // k = 2/(3+1) = 0.5 -> 13*0.5 + 11*0.5 = 12
  assert.equal(series[3], 12);
  // 14*0.5 + 12*0.5 = 13
  assert.equal(series[4], 13);

  const bars = closes.map((close, idx) => ({ timestamp: 1700000000000 + idx * 86_400_000, close }));
  // Live price override on final bar (16 -> 16*0.5 + 12*0.5 = 14)
  assert.equal(getLatestEmaValue(bars, 3, 16), 14);
});

test('evaluateEmaAlertOnBars evaluates 1D candle_close crosses_above, crosses_below, and respects alert createdAt', () => {
  const DAY = 86_400_000;
  const start = 1700000000000;
  // Bars 0..4 establish EMA(3) around ~100, bar 4 closes below EMA, bar 5 closes above EMA, bar 6 is still forming
  const closes = [105, 104, 103, 100, 95, 108, 107];
  const bars = closes.map((close, i) => ({ timestamp: start + i * DAY, close }));
  const nowMs = start + 6 * DAY + 3_600_000; // 1 hour into forming bar 6

  // Alert created BEFORE bar 5 closed -> should trigger on bar 5 close!
  const hit = evaluateEmaAlertOnBars(
    {
      active: true,
      triggeredAt: null,
      condition: 'crosses_above',
      emaPeriod: 3,
      emaTimeframe: '1d',
      emaTriggerOn: 'candle_close',
      createdAt: start + 4 * DAY,
    },
    bars,
    { nowMs }
  );
  assert.equal(hit.triggered, true);
  assert.equal(hit.evaluatedPrice, 108);
  assert.equal(hit.evaluatedBarTime, start + 5 * DAY);
  assert.ok(hit.emaValue !== null && hit.emaValue < 108);

  // Alert created AFTER bar 5 closed -> must wait for bar 6 to close instead of firing retroactively
  const tooNew = evaluateEmaAlertOnBars(
    {
      active: true,
      triggeredAt: null,
      condition: 'crosses_above',
      emaPeriod: 3,
      emaTimeframe: '1d',
      emaTriggerOn: 'candle_close',
      createdAt: start + 6 * DAY + 60_000,
    },
    bars,
    { nowMs }
  );
  assert.equal(tooNew.triggered, false);
});

test('evaluateEmaAlertOnBars evaluates live_price crosses_below and within_pct on 1W timeframe', () => {
  const WEEK = 7 * 86_400_000;
  const start = 1700000000000;
  const closes = [90, 95, 100, 105, 110, 108];
  const bars = closes.map((close, i) => ({ timestamp: start + i * WEEK, close }));
  const nowMs = start + 5 * WEEK + 86_400_000;

  // Live price drops from 106 (above EMA) to 95 (below EMA)
  const crossDown = evaluateEmaAlertOnBars(
    {
      active: true,
      triggeredAt: null,
      condition: 'crosses_below',
      emaPeriod: 3,
      emaTimeframe: '1w',
      emaTriggerOn: 'live_price',
      createdAt: start,
    },
    bars,
    { nowMs, livePrice: 95, previousObservedPrice: 106 }
  );
  assert.equal(crossDown.triggered, true);
  assert.equal(crossDown.evaluatedPrice, 95);

  // Within 1.5% of live EMA (~105.6)
  const near = evaluateEmaAlertOnBars(
    {
      active: true,
      triggeredAt: null,
      condition: 'within_pct',
      withinPct: 1.5,
      emaPeriod: 3,
      emaTimeframe: '1w',
      emaTriggerOn: 'live_price',
      createdAt: start,
    },
    bars,
    { nowMs, livePrice: 105.5 }
  );
  assert.equal(near.triggered, true);
  assert.ok(near.distancePct !== null && Math.abs(near.distancePct) <= 1.5);
});

