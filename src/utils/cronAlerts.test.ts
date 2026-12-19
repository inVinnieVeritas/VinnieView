import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALERT_OUTLIER_DEVIATION_THRESHOLD,
  computeEmaSeries,
  doesQuoteSymbolMatchAlert,
  escapeTelegramHtml,
  evaluateEmaAlertOnBars,
  evaluateServerAlertTrigger,
  formatTelegramAlertMessage,
  formatTelegramSymbolLabel,
  formatTelegramTestMessage,
  getLatestEmaValue,
  isLivePricePlausibleForBars,
  needsFreshSpotConfirmation,
  resolveServerAlertSource,
  validateConfirmedSpotTrigger,
  verifyUpstreamSpotSymbolMatch,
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

test('doesQuoteSymbolMatchAlert matches equivalent Binance forms and rejects cross-symbol or cross-exchange mismatches', () => {
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', 'BTCUSDT'), true);
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', 'btc/usdt'), true);
  assert.equal(doesQuoteSymbolMatchAlert('OKX:BTC-USDT', 'okx:btc-usdt'), true);
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', 'BNBUSDT'), false);
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', 'BCHUSDT'), false);
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', 'SPY'), false);
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', 'BTCEUR'), false);
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', 'OKX:BTC-USDT'), false);
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', 'KRAKEN:BTC-USD'), false);
  assert.equal(doesQuoteSymbolMatchAlert('BTCUSDT', ''), false);
});

test('needsFreshSpotConfirmation flags >10% outliers and missing server history without over-triggering normal ticks', () => {
  // Exact reported incident: BTCUSDT target $38,386.35, last valid ~$47,145, bogus tick $673.10
  const bogus = needsFreshSpotConfirmation({
    candidatePrice: 673.1,
    targetPrice: 38386.35,
    lastValidPrice: 47145,
    threshold: ALERT_OUTLIER_DEVIATION_THRESHOLD,
    requireWhenHistoryMissing: true,
  });
  assert.equal(bogus.required, true);
  assert.equal(bogus.reason, 'last_price_deviation');

  // >10% deviation from target alone even when no prior price is cached
  const targetOutlier = needsFreshSpotConfirmation({
    candidatePrice: 673.1,
    targetPrice: 38386.35,
    lastValidPrice: null,
    threshold: ALERT_OUTLIER_DEVIATION_THRESHOLD,
    requireWhenHistoryMissing: false,
  });
  assert.equal(targetOutlier.required, true);
  assert.equal(targetOutlier.reason, 'target_deviation');

  // Client-submitted trigger with missing server history requires spot confirmation
  const missingHist = needsFreshSpotConfirmation({
    candidatePrice: 38350,
    targetPrice: 38386.35,
    lastValidPrice: null,
    threshold: ALERT_OUTLIER_DEVIATION_THRESHOLD,
    requireWhenHistoryMissing: true,
  });
  assert.equal(missingHist.required, true);
  assert.equal(missingHist.reason, 'missing_history');

  // Normal tick within 10% of both target and existing server history skips extra spot check
  const normal = needsFreshSpotConfirmation({
    candidatePrice: 38350,
    targetPrice: 38386.35,
    lastValidPrice: 38900,
    threshold: ALERT_OUTLIER_DEVIATION_THRESHOLD,
    requireWhenHistoryMissing: true,
  });
  assert.equal(normal.required, false);
  assert.equal(normal.reason, null);
});

test('validateConfirmedSpotTrigger blocks bogus $673.10 BTCUSDT, fails closed on outage, and allows real >10% earnings gaps', () => {
  // Bogus $673.10 vs real Binance spot $47,145 -> rejected
  const rejectedBogus = validateConfirmedSpotTrigger({
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    candidatePrice: 673.1,
    confirmedSpotPrice: 47145,
    previousPrice: 47000,
  });
  assert.equal(rejectedBogus.confirmed, false);
  assert.equal(rejectedBogus.reason, 'spot_price_mismatch');

  // Network/upstream spot check unavailable -> fail closed
  const failClosed = validateConfirmedSpotTrigger({
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    candidatePrice: 673.1,
    confirmedSpotPrice: null,
    previousPrice: 47000,
  });
  assert.equal(failClosed.confirmed, false);
  assert.equal(failClosed.reason, 'spot_check_unavailable');

  // Legitimate >10% overnight earnings gap (e.g. NVDA $98 -> $115, target $110 above) -> confirmed!
  const realGap = validateConfirmedSpotTrigger({
    alertType: 'price',
    condition: 'above',
    targetPrice: 110,
    candidatePrice: 115,
    confirmedSpotPrice: 115.2,
    previousPrice: 98,
  });
  assert.equal(realGap.confirmed, true);
  assert.equal(realGap.reason, 'confirmed');
  assert.equal(realGap.effectivePrice, 115.2);

  // Spot within 5% of candidate, but fresh spot bounced back above target for a "below" alert -> rejected
  const bounced = validateConfirmedSpotTrigger({
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    candidatePrice: 38350,
    confirmedSpotPrice: 38450,
    previousPrice: 38900,
  });
  assert.equal(bounced.confirmed, false);
  assert.equal(bounced.reason, 'spot_condition_not_met');

  // Candle-close EMA alert: rejects bogus $673.10 against $47k spot, confirms legitimate close
  const bogusEma = validateConfirmedSpotTrigger({
    alertType: 'ema',
    condition: 'crosses_below',
    emaTriggerOn: 'candle_close',
    targetPrice: 38386.35,
    candidatePrice: 673.1,
    confirmedSpotPrice: 47145,
  });
  assert.equal(bogusEma.confirmed, false);
  assert.equal(bogusEma.reason, 'spot_price_mismatch');

  const validEma = validateConfirmedSpotTrigger({
    alertType: 'ema',
    condition: 'crosses_below',
    emaTriggerOn: 'candle_close',
    targetPrice: 38386.35,
    candidatePrice: 38200,
    confirmedSpotPrice: 38180,
  });
  assert.equal(validEma.confirmed, true);
  assert.equal(validEma.effectivePrice, 38200);
});

test('verifyUpstreamSpotSymbolMatch handles venue-native formats including Kraken aliases and Yahoo continuous futures', () => {
  // Binance
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'binance',
      requestedSymbol: 'BTCUSDT',
      upstreamSymbol: 'BTCUSDT',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'binance',
      requestedSymbol: 'BTCUSDT',
      upstreamSymbol: 'BNBUSDT',
    }),
    false
  );

  // OKX
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'okx',
      requestedSymbol: 'OKX:BTC-USDT',
      upstreamSymbol: 'BTC-USDT',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'okx',
      requestedSymbol: 'OKX:BTC-USDT',
      upstreamSymbol: 'BNB-USDT',
    }),
    false
  );

  // Kraken legacy aliases
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'kraken',
      requestedSymbol: 'KRAKEN:BTC-USD',
      upstreamSymbol: 'XXBTZUSD',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'kraken',
      requestedSymbol: 'KRAKEN:BTC-USDT',
      upstreamSymbol: 'XBTUSDT',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'kraken',
      requestedSymbol: 'KRAKEN:ETH-USD',
      upstreamSymbol: 'XETHZUSD',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'kraken',
      requestedSymbol: 'KRAKEN:BTC-USD',
      upstreamSymbol: 'XETHZUSD',
    }),
    false
  );

  // KuCoin
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'kucoin',
      requestedSymbol: 'KUCOIN:XMR-USDT',
      upstreamSymbol: 'XMR-USDT',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'kucoin',
      requestedSymbol: 'KUCOIN:XMR-USDT',
      upstreamSymbol: 'BTC-USDT',
    }),
    false
  );

  // DEX pool address
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'dex',
      requestedSymbol: 'DEX:solana:BONK:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      upstreamSymbol: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'dex',
      requestedSymbol: 'DEX:solana:BONK:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      upstreamSymbol: 'So11111111111111111111111111111111111111112',
    }),
    false
  );

  // Yahoo stocks + continuous futures (ES1! -> ES=F)
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'yahoo',
      requestedSymbol: 'NVDA',
      upstreamSymbol: 'NVDA',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'yahoo',
      requestedSymbol: 'ES1!',
      upstreamSymbol: 'ES=F',
    }),
    true
  );
  assert.equal(
    verifyUpstreamSpotSymbolMatch({
      source: 'yahoo',
      requestedSymbol: 'NVDA',
      upstreamSymbol: 'SPY',
    }),
    false
  );
});

test('isLivePricePlausibleForBars rejects contaminated cross-symbol EMA live prices', () => {
  const btcBars = [
    { timestamp: 1700000000000, close: 46800 },
    { timestamp: 1700003600000, close: 47050 },
    { timestamp: 1700007200000, close: 47145 },
  ];
  assert.equal(isLivePricePlausibleForBars(673.1, btcBars, ALERT_OUTLIER_DEVIATION_THRESHOLD), false);
  assert.equal(isLivePricePlausibleForBars(46900, btcBars, ALERT_OUTLIER_DEVIATION_THRESHOLD), true);
  assert.equal(isLivePricePlausibleForBars(undefined, btcBars), false);
  assert.equal(isLivePricePlausibleForBars(0, btcBars), false);
});


