import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFirestoreDocumentsBaseUrl,
  buildMarkAlertTriggeredCommitPayload,
  decodeAlertMirrorDocument,
  decodeBriefMirrorDocument,
  decodeUserFirestoreAlertRows,
  encodeAlertMirrorPatchBody,
  encodeBriefMirrorPatchBody,
  extractBearerToken,
  extractBearerTokenFromHeader,
  fetchAlertMirrorFromFirestore,
  fetchBriefMirrorFromFirestore,
  fetchUserFirestoreAlertsViaRest,
  getAlertMirrorDocumentUrl,
  getAlertMirrorKey,
  getBriefMirrorDocumentUrl,
  getBriefMirrorKey,
  loadFirebaseAppletClientConfig,
  markFirestoreAlertTriggeredViaRest,
  MAX_ALERTS_PER_USER,
  patchAlertMirrorInFirestore,
  patchBriefMirrorInFirestore,
  readFirestoreFieldBool,
  readFirestoreFieldNumber,
  readFirestoreFieldString,
  readFirestoreFieldTriggeredAt,
  verifyFirebaseIdToken,
  type FirebaseAppletClientConfig,
  type MirrorAlertEntry,
  type ServerBriefSnapshot,
  type ServerTriggeredRecord,
} from './firestoreRest.ts';

const TEST_CONFIG: FirebaseAppletClientConfig = {
  projectId: 'vinnie-test-proj',
  apiKey: 'AIzaTestApiKey123456',
  firestoreDatabaseId: '(default)',
};

const VALID_TOKEN = 'eyJhbGciOiJSUzI1NiIsImtpZCI6InRlc3QifQ.valid-firebase-token-payload';

function makeMockResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

test('extractBearerTokenFromHeader and extractBearerToken validate format and bounds', () => {
  assert.equal(extractBearerTokenFromHeader(undefined), null);
  assert.equal(extractBearerTokenFromHeader('Basic abcdefghijklmnopqrstuvwx'), null);
  assert.equal(extractBearerTokenFromHeader('Bearer short'), null);
  assert.equal(extractBearerTokenFromHeader(`Bearer ${'a'.repeat(4097)}`), null);
  assert.equal(
    extractBearerTokenFromHeader(`Bearer   ${VALID_TOKEN}  `),
    VALID_TOKEN
  );

  const req = {
    header: (name: string) =>
      name.toLowerCase() === 'authorization' ? `Bearer ${VALID_TOKEN}` : undefined,
  };
  assert.equal(extractBearerToken(req), VALID_TOKEN);
});

test('Firestore field readers parse string, boolean, number, and triggeredAt values safely', () => {
  const fields: Record<string, unknown> = {
    str: { stringValue: 'BTCUSDT' },
    badStr: { integerValue: '123' },
    flag: { booleanValue: true },
    dbl: { doubleValue: 47250.5 },
    nanDbl: { doubleValue: Number.NaN },
    intStr: { integerValue: '1700000000000' },
    intNum: { integerValue: 42 },
  };

  assert.equal(readFirestoreFieldString(fields, 'str'), 'BTCUSDT');
  assert.equal(readFirestoreFieldString(fields, 'badStr'), null);
  assert.equal(readFirestoreFieldBool(fields, 'flag'), true);
  assert.equal(readFirestoreFieldBool(fields, 'str'), null);
  assert.equal(readFirestoreFieldNumber(fields, 'dbl'), 47250.5);
  assert.equal(readFirestoreFieldNumber(fields, 'nanDbl'), null);
  assert.equal(readFirestoreFieldNumber(fields, 'intStr'), 1700000000000);
  assert.equal(readFirestoreFieldNumber(fields, 'intNum'), 42);

  assert.equal(readFirestoreFieldTriggeredAt({ triggeredAt: { nullValue: null } }), null);
  assert.equal(readFirestoreFieldTriggeredAt({}), null);
  assert.equal(
    readFirestoreFieldTriggeredAt({ triggeredAt: { timestampValue: '2026-12-19T13:00:00.000Z' } }),
    Date.parse('2026-12-19T13:00:00.000Z')
  );
  assert.equal(
    readFirestoreFieldTriggeredAt({ triggeredAt: { integerValue: '1766149200000' } }),
    1766149200000
  );
  assert.equal(
    readFirestoreFieldTriggeredAt({ triggeredAt: { integerValue: '-5' } }),
    null
  );
});

test('mirror keys and document URLs are deterministic, namespaced, and URL-encoded', () => {
  assert.equal(getAlertMirrorKey(''), null);
  assert.equal(getAlertMirrorKey('   '), null);
  assert.equal(getBriefMirrorKey(''), null);

  const alertKey = getAlertMirrorKey('my-cron-secret');
  const briefKey = getBriefMirrorKey('my-cron-secret');
  assert.ok(alertKey && /^[a-f0-9]{64}$/.test(alertKey));
  assert.ok(briefKey && /^[a-f0-9]{64}$/.test(briefKey));
  assert.notEqual(alertKey, briefKey);
  assert.equal(alertKey, getAlertMirrorKey('  my-cron-secret  '));

  const baseUrl = buildFirestoreDocumentsBaseUrl({
    projectId: 'my proj',
    apiKey: 'k',
    firestoreDatabaseId: '(default)',
  });
  assert.equal(
    baseUrl,
    'https://firestore.googleapis.com/v1/projects/my%20proj/databases/(default)/documents'
  );

  assert.equal(
    getAlertMirrorDocumentUrl({ config: TEST_CONFIG, cronSecret: 'my-cron-secret' }),
    `https://firestore.googleapis.com/v1/projects/vinnie-test-proj/databases/(default)/documents/alertMirrors/${alertKey}`
  );
  assert.equal(
    getBriefMirrorDocumentUrl({ config: TEST_CONFIG, cronSecret: 'my-cron-secret' }),
    `https://firestore.googleapis.com/v1/projects/vinnie-test-proj/databases/(default)/documents/briefMirrors/${briefKey}`
  );
  assert.equal(getAlertMirrorDocumentUrl({ config: null, cronSecret: 'my-cron-secret' }), null);
});

test('decodeUserFirestoreAlertRows decodes valid static & EMA alerts and skips inactive/malformed rows', () => {
  const isValidSymbol = (s: string) => ['BTCUSDT', 'AAPL', 'ETHUSDT'].includes(s);
  const longNote = 'x'.repeat(260);
  const nowMs = 1_766_149_200_000;

  const rows = [
    {
      document: {
        name: 'projects/p/databases/(default)/documents/users/u1/alerts/alert_static_1',
        fields: {
          active: { booleanValue: true },
          triggered: { booleanValue: false },
          triggeredAt: { nullValue: null },
          symbol: { stringValue: 'BTCUSDT' },
          alertType: { stringValue: 'price' },
          condition: { stringValue: 'below' },
          targetPrice: { doubleValue: 38386.35 },
          note: { stringValue: longNote },
          createdAt: { timestampValue: '2026-12-19T10:00:00.000Z' },
        },
      },
    },
    {
      document: {
        name: 'projects/p/databases/(default)/documents/users/u1/alerts/alert_ema_1',
        fields: {
          active: { booleanValue: true },
          triggered: { booleanValue: false },
          symbol: { stringValue: 'AAPL' },
          alertType: { stringValue: 'ema' },
          condition: { stringValue: 'within_pct' },
          emaPeriod: { integerValue: '200' },
          emaTimeframe: { stringValue: '4h' },
          emaTriggerOn: { stringValue: 'live_price' },
          withinPct: { doubleValue: 1.256 },
          createdAt: { integerValue: '1766100000000' },
        },
      },
    },
    // Already triggered -> skipped
    {
      document: {
        name: 'projects/p/databases/(default)/documents/users/u1/alerts/alert_triggered',
        fields: {
          active: { booleanValue: true },
          triggered: { booleanValue: true },
          symbol: { stringValue: 'BTCUSDT' },
          condition: { stringValue: 'above' },
          targetPrice: { doubleValue: 50000 },
        },
      },
    },
    // Invalid symbol -> skipped
    {
      document: {
        name: 'projects/p/databases/(default)/documents/users/u1/alerts/alert_bad_sym',
        fields: {
          active: { booleanValue: true },
          triggered: { booleanValue: false },
          symbol: { stringValue: 'UNKNOWN' },
          condition: { stringValue: 'above' },
          targetPrice: { doubleValue: 10 },
        },
      },
    },
    // Invalid alert ID -> skipped
    {
      document: {
        name: 'projects/p/databases/(default)/documents/users/u1/alerts/bad id!',
        fields: {
          active: { booleanValue: true },
          triggered: { booleanValue: false },
          symbol: { stringValue: 'BTCUSDT' },
          condition: { stringValue: 'above' },
          targetPrice: { doubleValue: 50000 },
        },
      },
    },
    // Out-of-range EMA period -> skipped
    {
      document: {
        name: 'projects/p/databases/(default)/documents/users/u1/alerts/alert_bad_ema',
        fields: {
          active: { booleanValue: true },
          triggered: { booleanValue: false },
          symbol: { stringValue: 'ETHUSDT' },
          alertType: { stringValue: 'ema' },
          condition: { stringValue: 'crosses_above' },
          emaPeriod: { integerValue: '999' },
        },
      },
    },
  ];

  const decoded = decodeUserFirestoreAlertRows(rows, 'u1', VALID_TOKEN, isValidSymbol, nowMs);
  assert.equal(decoded.length, 2);

  assert.equal(decoded[0].id, 'alert_static_1');
  assert.equal(decoded[0].symbol, 'BTCUSDT');
  assert.equal(decoded[0].source, 'binance');
  assert.equal(decoded[0].alertType, 'price');
  assert.equal(decoded[0].condition, 'below');
  assert.equal(decoded[0].targetPrice, 38386.35);
  assert.equal(decoded[0].note?.length, 200);
  assert.equal(decoded[0].createdAt, Date.parse('2026-12-19T10:00:00.000Z'));
  assert.equal(decoded[0].fromFirestoreRest, true);

  assert.equal(decoded[1].id, 'alert_ema_1');
  assert.equal(decoded[1].symbol, 'AAPL');
  assert.equal(decoded[1].source, 'yahoo');
  assert.equal(decoded[1].alertType, 'ema');
  assert.equal(decoded[1].emaPeriod, 200);
  assert.equal(decoded[1].emaTimeframe, '4h');
  assert.equal(decoded[1].emaTriggerOn, 'live_price');
  assert.equal(decoded[1].withinPct, 1.26);
  assert.equal(decoded[1].createdAt, 1766100000000);
});

test('buildMarkAlertTriggeredCommitPayload builds static and EMA commit payloads', () => {
  const staticPayload = buildMarkAlertTriggeredCommitPayload(TEST_CONFIG, 'uid1', 'alert1');
  assert.equal(
    staticPayload.commitUrl,
    'https://firestore.googleapis.com/v1/projects/vinnie-test-proj/databases/(default)/documents:commit'
  );
  const staticWrite = (staticPayload.body.writes as Array<Record<string, unknown>>)[0];
  assert.deepEqual((staticWrite.updateMask as { fieldPaths: string[] }).fieldPaths, [
    'active',
    'triggered',
  ]);
  assert.equal(
    (staticWrite.update as { name: string }).name,
    'projects/vinnie-test-proj/databases/(default)/documents/users/uid1/alerts/alert1'
  );

  const emaPayload = buildMarkAlertTriggeredCommitPayload(TEST_CONFIG, 'uid1', 'alert2', 195.42);
  const emaWrite = (emaPayload.body.writes as Array<Record<string, unknown>>)[0];
  assert.deepEqual((emaWrite.updateMask as { fieldPaths: string[] }).fieldPaths, [
    'active',
    'triggered',
    'targetPrice',
    'lastEmaValue',
  ]);
  const emaFields = (emaWrite.update as { fields: Record<string, unknown> }).fields;
  assert.deepEqual(emaFields.targetPrice, { doubleValue: 195.42 });
  assert.deepEqual(emaFields.lastEmaValue, { doubleValue: 195.42 });
});

test('encodeAlertMirrorPatchBody and decodeAlertMirrorDocument round-trip static, EMA, and triggered records', () => {
  const alerts: MirrorAlertEntry[] = [
    {
      id: 'a1',
      symbol: 'BTCUSDT',
      source: 'binance',
      alertType: 'price',
      condition: 'below',
      targetPrice: 38386.35,
      createdAt: 1766100000000,
    },
    {
      id: 'a2',
      symbol: 'ETHUSDT',
      source: 'binance',
      alertType: 'ema',
      condition: 'within_pct',
      targetPrice: 0,
      emaPeriod: 50,
      emaTimeframe: '1d',
      emaTriggerOn: 'candle_close',
      withinPct: 2.5,
      createdAt: 1766100005000,
    },
  ];
  const triggered: ServerTriggeredRecord[] = [
    {
      id: 't1',
      triggeredAt: 1766149200000,
      triggeredPrice: 38200.12,
    },
    {
      id: 't2',
      triggeredAt: 1766149300000,
      triggeredPrice: 2450.5,
      triggeredEmaValue: 2448.1,
    },
  ];

  const encoded = encodeAlertMirrorPatchBody(alerts, triggered, 1766150000000);
  const decoded = decodeAlertMirrorDocument(
    encoded as Parameters<typeof decodeAlertMirrorDocument>[0],
    () => true
  );

  assert.deepEqual(decoded.alerts, alerts);
  assert.deepEqual(decoded.triggered, triggered);

  // Verify MAX_ALERTS_PER_USER capping
  const oversized = Array.from({ length: MAX_ALERTS_PER_USER + 10 }, (_, idx) => ({
    ...alerts[0],
    id: `alert_${idx}`,
  }));
  const encodedCapped = encodeAlertMirrorPatchBody(oversized, [], 1766150000000);
  const decodedCapped = decodeAlertMirrorDocument(
    encodedCapped as Parameters<typeof decodeAlertMirrorDocument>[0],
    () => true
  );
  assert.equal(decodedCapped.alerts.length, MAX_ALERTS_PER_USER);
});

test('encodeBriefMirrorPatchBody and decodeBriefMirrorDocument round-trip settings, watchlist, and portfolio', () => {
  const snapshot: ServerBriefSnapshot = {
    settings: {
      cadence: 'daily',
      dayOfWeek: 'monday',
      depth: 'detailed',
      timezone: 'Europe/Brussels',
      includePortfolioPnl: true,
      includeWatchlistMovers: true,
      includeApproachingAlerts: true,
      approachingThresholdPct: 5,
      includeAiRecap: false,
    },
    watchlist: ['BTCUSDT', 'AAPL'],
    portfolio: [
      {
        symbol: 'BTCUSDT',
        assetType: 'crypto',
        quantity: 0.5,
        avgBuyPrice: 42000,
        currency: 'USD',
      },
    ],
    updatedAt: 1766150000000,
  };

  const encoded = encodeBriefMirrorPatchBody(snapshot);
  const decoded = decodeBriefMirrorDocument(
    encoded as Parameters<typeof decodeBriefMirrorDocument>[0],
    (raw) => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []),
    (raw) =>
      Array.isArray(raw)
        ? (raw.filter(Boolean) as ServerBriefSnapshot['portfolio'])
        : []
  );

  assert.deepEqual(decoded, snapshot);
});

test('REST operations use injected fetchImpl without live network calls', async () => {
  const calls: Array<{ url: string; method?: string }> = [];

  // verifyFirebaseIdToken
  const verified = await verifyFirebaseIdToken(
    { header: () => `Bearer ${VALID_TOKEN}` },
    {
      config: TEST_CONFIG,
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), method: init?.method });
        return makeMockResponse(200, {
          users: [{ localId: 'user_abc_123', email: 'trader@example.com' }],
        });
      }) as typeof fetch,
    }
  );
  assert.deepEqual(verified, {
    uid: 'user_abc_123',
    email: 'trader@example.com',
    idToken: VALID_TOKEN,
  });
  assert.match(calls[0].url, /identitytoolkit\.googleapis\.com\/v1\/accounts:lookup/);

  // verifyFirebaseIdToken failure returns null
  const failedAuth = await verifyFirebaseIdToken(
    { header: () => `Bearer ${VALID_TOKEN}` },
    {
      config: TEST_CONFIG,
      fetchImpl: (async () => makeMockResponse(400, { error: { message: 'INVALID_ID_TOKEN' } })) as typeof fetch,
    }
  );
  assert.equal(failedAuth, null);

  // fetchUserFirestoreAlertsViaRest
  const fetchedAlerts = await fetchUserFirestoreAlertsViaRest('user_abc_123', VALID_TOKEN, {
    config: TEST_CONFIG,
    isValidSymbol: (s) => s === 'BTCUSDT',
    fetchImpl: (async () =>
      makeMockResponse(200, [
        {
          document: {
            name: 'projects/vinnie-test-proj/databases/(default)/documents/users/user_abc_123/alerts/a_1',
            fields: {
              active: { booleanValue: true },
              triggered: { booleanValue: false },
              symbol: { stringValue: 'BTCUSDT' },
              condition: { stringValue: 'below' },
              targetPrice: { doubleValue: 38386.35 },
            },
          },
        },
      ])) as typeof fetch,
  });
  assert.equal(fetchedAlerts.length, 1);
  assert.equal(fetchedAlerts[0].id, 'a_1');

  // markFirestoreAlertTriggeredViaRest
  const committed = await markFirestoreAlertTriggeredViaRest('user_abc_123', 'a_1', VALID_TOKEN, undefined, {
    config: TEST_CONFIG,
    fetchImpl: (async () => makeMockResponse(200, {})) as typeof fetch,
  });
  assert.equal(committed, true);

  // fetchAlertMirrorFromFirestore 404 -> empty snapshot
  const emptyMirror = await fetchAlertMirrorFromFirestore({
    config: TEST_CONFIG,
    cronSecret: 'secret-1',
    isValidSymbol: () => true,
    fetchImpl: (async () => makeMockResponse(404, {})) as typeof fetch,
  });
  assert.deepEqual(emptyMirror, { alerts: [], triggered: [] });

  // patchAlertMirrorInFirestore sends PATCH with expected updateMask
  let patchUrlSeen = '';
  let patchMethodSeen = '';
  const patched = await patchAlertMirrorInFirestore([], [], {
    config: TEST_CONFIG,
    cronSecret: 'secret-1',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      patchUrlSeen = String(url);
      patchMethodSeen = init?.method ?? '';
      return makeMockResponse(200, {});
    }) as typeof fetch,
  });
  assert.equal(patched, true);
  assert.equal(patchMethodSeen, 'PATCH');
  assert.match(patchUrlSeen, /updateMask\.fieldPaths=alerts/);
  assert.match(patchUrlSeen, /updateMask\.fieldPaths=triggered/);
  assert.match(patchUrlSeen, /updateMask\.fieldPaths=updatedAt/);

  // fetchBriefMirrorFromFirestore 404 -> null
  const missingBrief = await fetchBriefMirrorFromFirestore({
    config: TEST_CONFIG,
    cronSecret: 'secret-1',
    sanitizeWatchlist: () => [],
    sanitizePortfolio: () => [],
    fetchImpl: (async () => makeMockResponse(404, {})) as typeof fetch,
  });
  assert.equal(missingBrief, null);

  // patchBriefMirrorInFirestore
  const briefPatched = await patchBriefMirrorInFirestore(
    {
      settings: {
        cadence: 'weekly',
        dayOfWeek: 'sunday',
        depth: 'basic',
        includePortfolioPnl: true,
        includeWatchlistMovers: true,
        includeApproachingAlerts: true,
        approachingThresholdPct: 3,
        includeAiRecap: false,
      },
      watchlist: ['BTCUSDT'],
      portfolio: [],
      updatedAt: 1766150000000,
    },
    {
      config: TEST_CONFIG,
      cronSecret: 'secret-1',
      fetchImpl: (async () => makeMockResponse(200, {})) as typeof fetch,
    }
  );
  assert.equal(briefPatched, true);
});

test('loadFirebaseAppletClientConfig enforces VITE_FIREBASE_* > JSON > null precedence without mutating global cache', () => {
  const jsonReader = () => ({
    projectId: 'json-proj',
    apiKey: 'json-api-key',
    firestoreDatabaseId: 'json-db',
  });

  // 1. Env vars take precedence over JSON
  assert.deepEqual(
    loadFirebaseAppletClientConfig({
      env: {
        VITE_FIREBASE_PROJECT_ID: ' env-proj ',
        VITE_FIREBASE_API_KEY: ' env-api-key ',
        VITE_FIREBASE_FIRESTORE_DATABASE_ID: ' env-db ',
      },
      readJson: jsonReader,
    }),
    {
      projectId: 'env-proj',
      apiKey: 'env-api-key',
      firestoreDatabaseId: 'env-db',
    }
  );

  // Env vars default firestoreDatabaseId to (default) when omitted
  assert.deepEqual(
    loadFirebaseAppletClientConfig({
      env: {
        VITE_FIREBASE_PROJECT_ID: 'env-proj',
        VITE_FIREBASE_API_KEY: 'env-api-key',
      },
      readJson: () => null,
    }),
    {
      projectId: 'env-proj',
      apiKey: 'env-api-key',
      firestoreDatabaseId: '(default)',
    }
  );

  // 2. Partial env vars fall through cleanly to JSON
  assert.deepEqual(
    loadFirebaseAppletClientConfig({
      env: {
        VITE_FIREBASE_PROJECT_ID: 'only-project-id',
        VITE_FIREBASE_API_KEY: '   ',
      },
      readJson: jsonReader,
    }),
    {
      projectId: 'json-proj',
      apiKey: 'json-api-key',
      firestoreDatabaseId: 'json-db',
    }
  );

  // JSON defaults firestoreDatabaseId to (default) when omitted
  assert.deepEqual(
    loadFirebaseAppletClientConfig({
      env: {},
      readJson: () => ({ projectId: 'json-proj', apiKey: 'json-api-key' }),
    }),
    {
      projectId: 'json-proj',
      apiKey: 'json-api-key',
      firestoreDatabaseId: '(default)',
    }
  );

  // 3. Returns null when both env and JSON are absent or incomplete
  assert.equal(
    loadFirebaseAppletClientConfig({
      env: {},
      readJson: () => null,
    }),
    null
  );
  assert.equal(
    loadFirebaseAppletClientConfig({
      env: { VITE_FIREBASE_PROJECT_ID: 'only-proj' },
      readJson: () => ({ projectId: 'missing-key' }),
    }),
    null
  );
});

test('verifyFirebaseIdToken fails closed (returns null without network call) when Firebase config is null', async () => {
  let fetchCalled = false;
  const result = await verifyFirebaseIdToken(
    { header: () => `Bearer ${VALID_TOKEN}` },
    {
      config: null,
      fetchImpl: (async () => {
        fetchCalled = true;
        return makeMockResponse(200, { users: [{ localId: 'should-not-run' }] });
      }) as typeof fetch,
    }
  );
  assert.equal(result, null);
  assert.equal(fetchCalled, false);
});

