import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
) as { firestore: Record<string, unknown> };

test('firestore.rules enforces rules_version 2 and default-deny safety net', () => {
  assert.match(rulesContent, /rules_version\s*=\s*'2'/);
  assert.match(rulesContent, /match\s+\/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('firestore.rules secures every collection defined in firebase-blueprint.json', () => {
  assert.ok(blueprint.firestore['/users/{userId}']);
  assert.ok(blueprint.firestore['/users/{userId}/symbolDrawings/{symbolKey}']);
  assert.ok(blueprint.firestore['/users/{userId}/portfolio/{docId}']);
  assert.ok(blueprint.firestore['/users/{userId}/alerts/{alertId}']);
  assert.match(rulesContent, /match\s+\/users\/\{userId\}/);
  assert.match(rulesContent, /match\s+\/symbolDrawings\/\{symbolKey\}/);
  assert.match(rulesContent, /match\s+\/portfolio\/\{docId\}/);
  assert.match(rulesContent, /match\s+\/alerts\/\{alertId\}/);
});

test('firestore.rules validates Binance, OKX, DEX, and stock/ETF symbols, portfolio holdings, and blocks bypasses', () => {
  assert.match(rulesContent, /\(USDT\|USDC\|EUR\)/);
  assert.match(rulesContent, /\^OKX:\[A-Z0-9\]\{1,20\}-\(USDT\|USDC\|EUR\)\$/);
  assert.match(rulesContent, /DEX:\(solana\|eth\|base/);
  assert.match(rulesContent, /\^\[A-Z0-9\]\{1,10\}1!\$/);
  assert.match(rulesContent, /\^\[A-Z0-9\]\{1,10\}=F\$/);
  assert.match(rulesContent, /\^\[A-Z0-9\^\]\[A-Z0-9\.\\\\-\^\]\{0,19\}\$/);
  assert.match(rulesContent, /\['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M'\]/);
  assert.match(rulesContent, /\['normal', 'logarithm'\]/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(rulesContent, /allow list:\s*if false;/);
  assert.match(rulesContent, /resource\.data\.ownerId\s*==\s*request\.auth\.uid/);
  assert.match(rulesContent, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rulesContent, /incoming\(\)\.createdAt\s*==\s*request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt\s*==\s*request\.time/);
  assert.match(rulesContent, /existsAfter\(/);
  assert.match(rulesContent, /'emojiMarker'/);
  assert.match(rulesContent, /'verticalStraightLine'/);
  assert.match(rulesContent, /'straightLine'/);
  assert.match(rulesContent, /'rectBox'/);
  assert.match(rulesContent, /'priceRange'/);
  assert.match(rulesContent, /'rayLine'/);
  assert.match(rulesContent, /'infoLine'/);
  assert.match(rulesContent, /'crossline'/);
  assert.match(rulesContent, /'priceChannelLine'/);
  assert.match(rulesContent, /'brush'/);
  assert.match(rulesContent, /'simpleAnnotation'/);
  assert.match(rulesContent, /item\.extendData is string && item\.extendData\.size\(\) <= 200/);
  assert.match(rulesContent, /\['solid', 'dashed', 'dotted'\]/);
  assert.match(rulesContent, /item\.points\.size\(\)\s*<=\s*200/);
  assert.match(rulesContent, /'vwap'/);
  assert.match(rulesContent, /'showWatermark'/);
  assert.match(rulesContent, /isValidEmojiExtendData/);
  assert.match(rulesContent, /isValidPortfolioHoldings/);
  assert.match(rulesContent, /isValidHoldingItem/);
  assert.match(rulesContent, /isValidTransactionItem/);
  assert.match(rulesContent, /'realizedPnl'/);
  assert.match(rulesContent, /'transactions'/);
  assert.match(rulesContent, /\['buy', 'sell'\]/);
  assert.match(rulesContent, /docId\s*==\s*'holdings'/);
  assert.match(rulesContent, /'crypto', 'stock'/);
  assert.match(rulesContent, /isValidHexColor/);
  assert.match(rulesContent, /isValidColorList/);
  assert.match(rulesContent, /isValidLineWidthList/);
  assert.match(rulesContent, /isValidLineStyleList/);
  assert.match(rulesContent, /isValidBoolList/);
  assert.match(rulesContent, /isValidLegendTypography/);
  assert.match(
    rulesContent,
    /hasOnly\(\['enabled', 'periods', 'colors', 'lineWidths', 'lineStyles', 'enabledLines'\]\)/
  );
  assert.match(rulesContent, /!\('colors' in ind\.ema\) \|\| isValidColorList\(ind\.ema\.colors\)/);
  assert.match(rulesContent, /!\('colors' in ind\.sma\) \|\| isValidColorList\(ind\.sma\.colors\)/);
  assert.match(
    rulesContent,
    /!\('legendTypography' in ind\) \|\| isValidLegendTypography\(ind\.legendTypography\)/
  );
  assert.match(rulesContent, /isValidIndicatorLineStyle/);
  assert.match(rulesContent, /isValidOpacityPercent/);
  assert.match(rulesContent, /'upper', 'basis', 'lower', 'showFill', 'fillColor', 'fillOpacity'/);
  assert.match(rulesContent, /'upColor', 'downColor', 'showMa', 'maPeriod', 'maLine'/);
  assert.match(rulesContent, /'line', 'showBands', 'bandColor', 'bandOpacity'/);
  assert.match(rulesContent, /'macdLine', 'signalLine', 'histUpColor', 'histDownColor'/);
  assert.match(rulesContent, /isValidWatchlistFlags/);
  assert.match(rulesContent, /isValidCollapsedWatchlistSections/);
  assert.match(rulesContent, /\['red', 'blue', 'green', 'amber'\]/);
  assert.match(rulesContent, /\['crypto', 'dex', 'stocks'\]/);
  assert.match(rulesContent, /'watchlistFlags'/);
  assert.match(rulesContent, /'collapsedWatchlistSections'/);
  assert.match(rulesContent, /'pushSubscription'/);
  assert.match(rulesContent, /isValidPushSubscription/);
  assert.match(rulesContent, /isValidPriceAlert/);
  assert.match(rulesContent, /\['binance', 'okx', 'dex', 'yahoo'\]/);
  assert.match(rulesContent, /\['above', 'below', 'cross'\]/);
  assert.doesNotMatch(rulesContent, /'measureTool'/);
});
