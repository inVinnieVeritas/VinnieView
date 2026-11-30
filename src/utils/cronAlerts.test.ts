import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeTelegramHtml,
  evaluateServerAlertTrigger,
  formatTelegramAlertMessage,
  formatTelegramSymbolLabel,
  formatTelegramTestMessage,
  resolveServerAlertSource,
} from './cronAlerts';

test('resolveServerAlertSource routes all 4 market feeds including continuous futures and slash pairs', () => {
  assert.equal(resolveServerAlertSource('BTCUSDT'), 'binance');
  assert.equal(resolveServerAlertSource('HYPE/USDT'), 'binance');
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

test('Telegram message formatting escapes HTML and renders clean ticker labels', () => {
  assert.equal(escapeTelegramHtml('<script>alert("x") & 1</script>'), '&lt;script&gt;alert("x") &amp; 1&lt;/script&gt;');
  assert.equal(formatTelegramSymbolLabel('BTCUSDT'), 'BTC/USDT');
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

  const testMsg = formatTelegramTestMessage('trader@example.com');
  assert.match(testMsg, /VinnieView Telegram Connected/);
  assert.match(testMsg, /trader@example\.com/);
});
