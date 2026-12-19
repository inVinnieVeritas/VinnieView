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
  assert.ok(blueprint.firestore['/alertMirrors/{mirrorKey}']);
  assert.ok(blueprint.firestore['/briefMirrors/{mirrorKey}']);
  assert.match(rulesContent, /match\s+\/users\/\{userId\}/);
  assert.match(rulesContent, /match\s+\/symbolDrawings\/\{symbolKey\}/);
  assert.match(rulesContent, /match\s+\/portfolio\/\{docId\}/);
  assert.match(rulesContent, /match\s+\/alerts\/\{alertId\}/);
  assert.match(rulesContent, /match\s+\/alertMirrors\/\{mirrorKey\}/);
  assert.match(rulesContent, /match\s+\/briefMirrors\/\{mirrorKey\}/);
  assert.match(rulesContent, /isValidMirrorKey/);
  assert.match(rulesContent, /isValidAlertMirrorWrite/);
  assert.match(rulesContent, /isValidBriefMirrorWrite/);
});

test('firestore.rules enforces strict owner isolation while allowing flexible workspace preference updates', () => {
  assert.match(rulesContent, /request\.auth != null/);
  assert.match(rulesContent, /request\.auth\.uid == userId/);
  assert.match(rulesContent, /allow list:\s*if false;/);
  assert.match(rulesContent, /resource\.data\.ownerId\s*==\s*request\.auth\.uid/);
  assert.match(rulesContent, /\(USDT\|USDC\|EUR\)/);
  assert.match(rulesContent, /\^KRAKEN:\[A-Z0-9\]\{1,20\}-\(USD\|USDT\|USDC\|EUR\)\$/);
  assert.match(rulesContent, /\^KUCOIN:\[A-Z0-9\]\{1,20\}-\(USDT\|USDC\|EUR\)\$/);
  assert.match(rulesContent, /\^OKX:\[A-Z0-9\]\{1,20\}-\(USDT\|USDC\|EUR\)\$/);
  assert.match(rulesContent, /RATIO:\[a-zA-Z0-9/);
  assert.match(rulesContent, /DEX:\(solana\|eth\|base/);
  assert.match(rulesContent, /\^\[A-Z0-9\]\{1,10\}1!\$/);
  assert.match(rulesContent, /\^\[A-Z0-9\]\{1,10\}=F\$/);
  assert.match(rulesContent, /docId\s*==\s*'holdings'/);
  assert.match(rulesContent, /\['binance', 'kraken', 'kucoin', 'okx', 'dex', 'yahoo', 'ratio'\]/);
  assert.match(
    rulesContent,
    /\['above', 'below', 'cross', 'crosses_above', 'crosses_below', 'within_pct'\]/
  );
  assert.match(rulesContent, /\['candle_close', 'live_price'\]/);
  assert.match(rulesContent, /isValidUserWorkspaceWrite/);
  assert.match(rulesContent, /isValidSymbolDrawingsWrite/);
  assert.match(rulesContent, /isValidPortfolioHoldingsWrite/);
  assert.match(rulesContent, /isValidPriceAlertWrite/);
  // Ensure no rigid key allowlists block Display & Typography or future workspace preference fields
  assert.doesNotMatch(rulesContent, /affectedKeys\(\)\.hasOnly\(/);
  assert.doesNotMatch(rulesContent, /\.keys\(\)\.hasOnly\(/);
  // Ensure the broad wildcard subcollection catch-all rule has been removed
  assert.doesNotMatch(rulesContent, /match\s+\/\{subcollection\}\/\{docId\}/);
});
