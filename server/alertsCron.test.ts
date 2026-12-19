import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MIRROR_OWNER_BUCKET,
  applyObservedCronPricesWithOutlierGuard,
  buildClientAlertDedupKey,
  buildCronAlertDedupKey,
  buildMirrorAlertListFromMemory,
  buildMirrorTriggeredListFromMemory,
  collectCronFetchRequirements,
  createTelegramDeliveryTracker,
  evaluateSingleCronAlert,
  extractVerifiedBulkBinanceFallbackPrice,
  hydrateAlertsFromMirrorSnapshot,
  readTelegramCredentials,
  reconcileClientSyncedAlerts,
  runCronAlertsEvaluationCycle,
  sendTelegramMessage,
  type CronAlertsStateStores,
} from './alertsCron.ts';
import {
  MAX_ALERTS_PER_USER,
  type ServerAlertRecord,
  type ServerTriggeredRecord,
} from './firestoreRest.ts';
import { createSpotRejectionCooldownTracker } from './spotChecks.ts';

function makeMockResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function makeStores(): CronAlertsStateStores {
  return {
    activeAlertsByUid: new Map(),
    triggeredAlertsByUid: new Map(),
    triggeredMirrorById: new Map(),
    lastObservedPriceBySymbol: new Map(),
    spotRejectionCooldown: createSpotRejectionCooldownTracker(),
    telegramDeliveryTracker: createTelegramDeliveryTracker(),
  };
}

test('extractVerifiedBulkBinanceFallbackPrice verifies exact symbol match and rejects cross-symbol responses', () => {
  assert.equal(
    extractVerifiedBulkBinanceFallbackPrice('BTCUSDT', { symbol: 'BTCUSDT', price: '47125.50' }),
    47125.5
  );
  assert.equal(
    extractVerifiedBulkBinanceFallbackPrice('BTC/USDT', { symbol: 'BTCUSDT', price: '47125.50' }),
    47125.5
  );
  // Cross-symbol contamination: BTCUSDT requested but BNBUSDT $673.10 returned -> rejected
  assert.equal(
    extractVerifiedBulkBinanceFallbackPrice('BTCUSDT', { symbol: 'BNBUSDT', price: '673.10' }),
    null
  );
  assert.equal(
    extractVerifiedBulkBinanceFallbackPrice('BTCUSDT', { symbol: 'BTCUSDT', price: '-5' }),
    null
  );
  assert.equal(extractVerifiedBulkBinanceFallbackPrice('BTCUSDT', null), null);
});

test('applyObservedCronPricesWithOutlierGuard blocks unconfirmed >10% jumps and rejected symbols', () => {
  const lastObserved = new Map<string, number>([
    ['BTCUSDT', 47000],
    ['ETHUSDT', 2500],
    ['NVDA', 120],
    ['SOLUSDT', 180],
  ]);

  const latestPrices = new Map<string, number>([
    ['BTCUSDT', 673.1], // >10% unconfirmed outlier -> MUST be skipped
    ['ETHUSDT', 2550], // +2% normal move -> updated
    ['NVDA', 138], // +15% gap BUT confirmed by fresh spot -> updated
    ['SOLUSDT', 179], // in rejectedSymbols -> skipped
    ['AAPL', 210], // first observation -> recorded
  ]);

  const res = applyObservedCronPricesWithOutlierGuard({
    latestPrices,
    lastObservedPriceBySymbol: lastObserved,
    rejectedSymbols: new Set(['SOLUSDT']),
    confirmedSpotSymbols: new Set(['NVDA']),
  });

  assert.equal(lastObserved.get('BTCUSDT'), 47000);
  assert.equal(lastObserved.get('ETHUSDT'), 2550);
  assert.equal(lastObserved.get('NVDA'), 138);
  assert.equal(lastObserved.get('SOLUSDT'), 180);
  assert.equal(lastObserved.get('AAPL'), 210);
  assert.deepEqual(res.skippedOutliers, ['BTCUSDT']);
  assert.deepEqual(res.updated.sort(), ['AAPL', 'ETHUSDT', 'NVDA']);
});

test('mirror serialization, hydration, and client sync reconciliation preserve state accurately', () => {
  const activeByUid = new Map<string, Map<string, ServerAlertRecord>>([
    [
      'u1',
      new Map([
        [
          'a1',
          {
            id: 'a1',
            ownerId: 'u1',
            symbol: 'BTCUSDT',
            source: 'binance',
            alertType: 'price',
            condition: 'below',
            targetPrice: 38386.35,
            active: true,
            triggeredAt: null,
            createdAt: 1_766_100_000_000,
          },
        ],
        [
          'a2',
          {
            id: 'a2',
            ownerId: 'u1',
            symbol: 'AAPL',
            source: 'yahoo',
            alertType: 'ema',
            condition: 'within_pct',
            targetPrice: 0,
            emaPeriod: 200,
            emaTimeframe: '1d',
            emaTriggerOn: 'candle_close',
            withinPct: 1.5,
            active: true,
            triggeredAt: null,
            createdAt: 1_766_100_005_000,
          },
        ],
        [
          'a_inactive',
          {
            id: 'a_inactive',
            ownerId: 'u1',
            symbol: 'ETHUSDT',
            source: 'binance',
            alertType: 'price',
            condition: 'above',
            targetPrice: 3000,
            active: false,
            triggeredAt: 1_766_110_000_000,
          },
        ],
      ]),
    ],
  ]);

  const mirrorAlerts = buildMirrorAlertListFromMemory(activeByUid, 1_766_150_000_000);
  assert.equal(mirrorAlerts.length, 2);
  assert.equal(mirrorAlerts[0].id, 'a1');
  assert.equal(mirrorAlerts[1].id, 'a2');
  assert.equal(mirrorAlerts[1].withinPct, 1.5);

  const triggeredMirror = new Map<string, ServerTriggeredRecord>([
    ['t_old', { id: 't_old', triggeredAt: 1000, triggeredPrice: 100 }],
  ]);
  const triggeredByUid = new Map<string, Map<string, ServerTriggeredRecord>>([
    ['u1', new Map([['t_new', { id: 't_new', triggeredAt: 2000, triggeredPrice: 200 }]])],
  ]);
  const mergedTriggered = buildMirrorTriggeredListFromMemory(triggeredMirror, triggeredByUid);
  assert.deepEqual(
    mergedTriggered.map((t) => t.id),
    ['t_new', 't_old']
  );

  // Hydrate cold-start state from mirror snapshot (skips alerts already in triggered)
  const coldTriggered = new Map<string, ServerTriggeredRecord>();
  const coldActive = new Map<string, Map<string, ServerAlertRecord>>();
  const dedupIds = new Set<string>();
  const toCheck: ServerAlertRecord[] = [];
  hydrateAlertsFromMirrorSnapshot(
    {
      alerts: [
        mirrorAlerts[0],
        { ...mirrorAlerts[1], id: 't_already' },
      ],
      triggered: [{ id: 't_already', triggeredAt: 5000, triggeredPrice: 210 }],
    },
    coldTriggered,
    coldActive,
    dedupIds,
    toCheck
  );
  assert.equal(toCheck.length, 1);
  assert.equal(toCheck[0].id, 'a1');
  assert.equal(toCheck[0].ownerId, MIRROR_OWNER_BUCKET);
  assert.equal(coldActive.get(MIRROR_OWNER_BUCKET)?.size, 1);

  // Client sync reconciliation returns background-triggered alerts unless explicitly re-armed
  const pendingMap = new Map<string, ServerTriggeredRecord>([
    ['a_bg_fired', { id: 'a_bg_fired', triggeredAt: 10_000, triggeredPrice: 38000 }],
    ['a_rearmed', { id: 'a_rearmed', triggeredAt: 10_000, triggeredPrice: 38000 }],
  ]);
  const synced = reconcileClientSyncedAlerts({
    uid: 'u1',
    rawAlerts: [
      {
        id: 'a_bg_fired',
        symbol: 'BTCUSDT',
        alertType: 'price',
        condition: 'below',
        targetPrice: 38386.35,
        active: true,
        triggeredAt: null,
        updatedAt: 10_500, // within 1000ms grace -> NOT re-armed
      },
      {
        id: 'a_rearmed',
        symbol: 'BTCUSDT',
        alertType: 'price',
        condition: 'below',
        targetPrice: 35000,
        active: true,
        triggeredAt: null,
        updatedAt: 15_000, // > triggeredAt + 1000 -> explicitly re-armed
      },
    ],
    isValidSymbol: () => true,
    pendingTriggeredMap: pendingMap,
    triggeredMirrorById: new Map(),
    nowMs: 20_000,
  });

  assert.deepEqual(
    synced.pendingTriggered.map((t) => t.id),
    ['a_bg_fired']
  );
  assert.equal(synced.nextActiveMap.has('a_bg_fired'), false);
  assert.equal(synced.nextActiveMap.has('a_rearmed'), true);
  assert.equal(pendingMap.has('a_rearmed'), false);

  // Verify MAX_ALERTS_PER_USER cap in mirror alert serialization
  const hugeMap = new Map<string, ServerAlertRecord>();
  for (let i = 0; i < MAX_ALERTS_PER_USER + 15; i++) {
    hugeMap.set(`id_${i}`, {
      id: `id_${i}`,
      ownerId: 'u1',
      symbol: 'BTCUSDT',
      source: 'binance',
      alertType: 'price',
      condition: 'above',
      targetPrice: 50000 + i,
      active: true,
      triggeredAt: null,
    });
  }
  assert.equal(buildMirrorAlertListFromMemory(new Map([['u1', hugeMap]])).length, MAX_ALERTS_PER_USER);
});

test('collectCronFetchRequirements and evaluateSingleCronAlert handle static and EMA alerts cleanly', () => {
  const staticAlert: ServerAlertRecord = {
    id: 'static_1',
    ownerId: 'u1',
    symbol: 'BTCUSDT',
    source: 'binance',
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    active: true,
    triggeredAt: null,
  };
  const candleCloseEma: ServerAlertRecord = {
    id: 'ema_cc',
    ownerId: 'u1',
    symbol: 'AAPL',
    source: 'yahoo',
    alertType: 'ema',
    condition: 'within_pct',
    targetPrice: 0,
    emaPeriod: 20,
    emaTimeframe: '1d',
    emaTriggerOn: 'candle_close',
    withinPct: 1,
    active: true,
    triggeredAt: null,
  };
  const liveEma: ServerAlertRecord = {
    id: 'ema_live',
    ownerId: 'u1',
    symbol: 'ETHUSDT',
    source: 'binance',
    alertType: 'ema',
    condition: 'crosses_below',
    targetPrice: 0,
    emaPeriod: 50,
    emaTimeframe: '4h',
    emaTriggerOn: 'live_price',
    active: true,
    triggeredAt: null,
  };

  const reqs = collectCronFetchRequirements([staticAlert, candleCloseEma, liveEma]);
  assert.deepEqual(reqs.priceNeededSymbols, ['BTCUSDT', 'ETHUSDT']);
  assert.equal(reqs.emaCandlePairs.size, 2);
  assert.ok(reqs.emaCandlePairs.has('AAPL::1d'));
  assert.ok(reqs.emaCandlePairs.has('ETHUSDT::4h'));

  const evalHit = evaluateSingleCronAlert({
    alert: staticAlert,
    prevPrice: 38500,
    latestPrices: new Map([['BTCUSDT', 38200]]),
    barsByPair: new Map(),
    nowMs: 1_766_150_000_000,
  });
  assert.deepEqual(evalHit, {
    triggered: true,
    triggeredPrice: 38200,
    resolvedTargetPrice: 38386.35,
  });

  const evalMiss = evaluateSingleCronAlert({
    alert: staticAlert,
    prevPrice: 47000,
    latestPrices: new Map([['BTCUSDT', 47100]]),
    barsByPair: new Map(),
    nowMs: 1_766_150_000_000,
  });
  assert.equal(evalMiss.triggered, false);
});

test('sendTelegramMessage and delivery dedup tracker handle unconfigured, success, HTTP error, and network failure', async () => {
  assert.deepEqual(readTelegramCredentials({}), { botToken: '', chatId: '' });

  // Unconfigured
  const unconfigured = await sendTelegramMessage('<b>test</b>', {
    credentials: { botToken: '', chatId: '' },
  });
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.configured, false);

  // Success with mocked fetchImpl
  const sentBodies: Array<Record<string, unknown>> = [];
  const okRes = await sendTelegramMessage('<b>BTCUSDT</b> triggered', {
    credentials: { botToken: '123:ABC', chatId: '-100123' },
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), 'https://api.telegram.org/bot123:ABC/sendMessage');
      sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return makeMockResponse(200, { ok: true });
    }) as typeof fetch,
  });
  assert.deepEqual(okRes, { ok: true, configured: true });
  assert.equal(sentBodies[0]?.chat_id, '-100123');
  assert.equal(sentBodies[0]?.parse_mode, 'HTML');

  // HTTP 400 error extracts description
  const errRes = await sendTelegramMessage('<b>test</b>', {
    credentials: { botToken: '123:ABC', chatId: '-100123' },
    fetchImpl: (async () =>
      makeMockResponse(400, { description: 'Bad Request: chat not found' })) as typeof fetch,
  });
  assert.deepEqual(errRes, {
    ok: false,
    configured: true,
    error: 'Bad Request: chat not found',
  });

  // Network error returns graceful failure
  const netErr = await sendTelegramMessage('<b>test</b>', {
    credentials: { botToken: '123:ABC', chatId: '-100123' },
    fetchImpl: (async () => {
      throw new Error('ECONNRESET');
    }) as typeof fetch,
  });
  assert.equal(netErr.ok, false);
  assert.equal(netErr.configured, true);

  // Dedup keys & delivery slot tracker
  assert.equal(
    buildClientAlertDedupKey('u1', 'a1', 'price', 38386.35),
    'u1:a1:38386.35'
  );
  assert.equal(
    buildClientAlertDedupKey('u1', 'a2', 'ema', 0, '4h', 200),
    'u1:a2:ema:4h:200'
  );
  assert.equal(
    buildCronAlertDedupKey({ id: 'a1', alertType: 'price', targetPrice: 38386.35 }),
    'a1:38386.35'
  );

  const tracker = createTelegramDeliveryTracker({ ttlMs: 1000, maxEntries: 2 });
  assert.equal(tracker.claimSlot('k1', 100), true);
  assert.equal(tracker.claimSlot('k1', 500), false);
  assert.equal(tracker.claimSlot('k1', 1100), true);
});

test('runCronAlertsEvaluationCycle rejects BTCUSDT $673.10 outlier and fires genuine confirmed triggers', async () => {
  const nowMs = 1_766_149_200_000;

  // Scenario 1: BTCUSDT false-positive ($673.10) when live spot is $47,120 -> rejected, alert stays armed
  const outlierStores = makeStores();
  const btcAlert: ServerAlertRecord = {
    id: 'btc_alert_1',
    ownerId: 'u1',
    symbol: 'BTCUSDT',
    source: 'binance',
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    active: true,
    triggeredAt: null,
  };
  outlierStores.activeAlertsByUid.set('u1', new Map([['btc_alert_1', btcAlert]]));
  outlierStores.lastObservedPriceBySymbol.set('BTCUSDT', 47100);

  let telegramSent = 0;
  let mirrorPatched = 0;
  const warnings: unknown[] = [];

  const outlierRes = await runCronAlertsEvaluationCycle({
    activeAlertsToCheck: [btcAlert],
    latestPrices: new Map([['BTCUSDT', 673.1]]),
    barsByPair: new Map(),
    stores: outlierStores,
    fetchSpotPrice: async () => ({
      price: 47120,
      upstreamSymbol: 'BTCUSDT',
      source: 'binance',
    }),
    markFirestoreAlertTriggered: async () => true,
    patchAlertMirror: async () => {
      mirrorPatched += 1;
      return true;
    },
    sendTelegram: async () => {
      telegramSent += 1;
      return { ok: true, configured: true };
    },
    nowMs,
    logger: { warn: (...args: unknown[]) => warnings.push(args) },
  });

  assert.equal(outlierRes.checked, 1);
  assert.equal(outlierRes.triggered, 0);
  assert.equal(telegramSent, 0);
  assert.equal(mirrorPatched, 0);
  assert.equal(outlierStores.activeAlertsByUid.get('u1')?.has('btc_alert_1'), true);
  assert.equal(outlierStores.lastObservedPriceBySymbol.get('BTCUSDT'), 47100);
  assert.equal(outlierStores.spotRejectionCooldown.isInCooldown('btc_alert_1', nowMs + 1000), true);
  assert.equal(warnings.length, 1);

  // Scenario 2: Legitimate trigger within 10% -> fires Telegram, commits Firestore REST, patches mirror
  const legitStores = makeStores();
  const legitAlert: ServerAlertRecord = {
    id: 'btc_legit_1',
    ownerId: 'u1',
    symbol: 'BTCUSDT',
    source: 'binance',
    alertType: 'price',
    condition: 'below',
    targetPrice: 38386.35,
    active: true,
    triggeredAt: null,
    fromFirestoreRest: true,
    idToken: 'fake-id-token-value-1234567890',
  };
  legitStores.activeAlertsByUid.set('u1', new Map([['btc_legit_1', legitAlert]]));
  legitStores.lastObservedPriceBySymbol.set('BTCUSDT', 38500);

  const sentMessages: string[] = [];
  let firestoreMarked = 0;
  let legitMirrorPatched = 0;

  const legitRes = await runCronAlertsEvaluationCycle({
    activeAlertsToCheck: [legitAlert],
    latestPrices: new Map([['BTCUSDT', 38250]]),
    barsByPair: new Map(),
    stores: legitStores,
    fetchSpotPrice: async () => null,
    markFirestoreAlertTriggered: async (uid, alertId) => {
      assert.equal(uid, 'u1');
      assert.equal(alertId, 'btc_legit_1');
      firestoreMarked += 1;
      return true;
    },
    patchAlertMirror: async (alerts, triggered) => {
      assert.equal(alerts.length, 0);
      assert.equal(triggered.length, 1);
      assert.equal(triggered[0].id, 'btc_legit_1');
      legitMirrorPatched += 1;
      return true;
    },
    sendTelegram: async (html) => {
      sentMessages.push(html);
      return { ok: true, configured: true };
    },
    nowMs,
  });

  assert.equal(legitRes.checked, 1);
  assert.equal(legitRes.triggered, 1);
  assert.equal(firestoreMarked, 1);
  assert.equal(legitMirrorPatched, 1);
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0], /38,250/);
  assert.equal(legitStores.activeAlertsByUid.get('u1')?.has('btc_legit_1'), false);
  assert.equal(legitStores.triggeredMirrorById.get('btc_legit_1')?.triggeredPrice, 38250);
  assert.equal(legitStores.lastObservedPriceBySymbol.get('BTCUSDT'), 38250);
});
