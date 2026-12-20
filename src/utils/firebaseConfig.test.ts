import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEnterDemoUrl,
  resolveFirebaseClientConfig,
} from './firebaseConfig.ts';

const SAMPLE_JSON = {
  apiKey: 'json-api-key',
  authDomain: 'json-proj.firebaseapp.com',
  projectId: 'json-proj',
  appId: '1:111:web:json',
  storageBucket: 'json-proj.firebasestorage.app',
  messagingSenderId: '111222333',
  firestoreDatabaseId: 'custom-json-db',
};

test('resolveFirebaseClientConfig prefers VITE_FIREBASE_* env vars over JSON config', () => {
  const result = resolveFirebaseClientConfig(
    {
      VITE_FIREBASE_API_KEY: '  env-api-key  ',
      VITE_FIREBASE_AUTH_DOMAIN: 'env-proj.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'env-proj',
      VITE_FIREBASE_APP_ID: '1:999:web:env',
      VITE_FIREBASE_STORAGE_BUCKET: 'env-proj.firebasestorage.app',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '999888777',
      VITE_FIREBASE_FIRESTORE_DATABASE_ID: 'env-db',
    },
    SAMPLE_JSON
  );

  assert.equal(result.isConfigured, true);
  assert.equal(result.source, 'env');
  assert.deepEqual(result.config, {
    apiKey: 'env-api-key',
    authDomain: 'env-proj.firebaseapp.com',
    projectId: 'env-proj',
    appId: '1:999:web:env',
    storageBucket: 'env-proj.firebasestorage.app',
    messagingSenderId: '999888777',
    firestoreDatabaseId: 'env-db',
  });
});

test('resolveFirebaseClientConfig defaults firestoreDatabaseId to (default) and omits empty optional fields', () => {
  const result = resolveFirebaseClientConfig(
    {
      VITE_FIREBASE_API_KEY: 'env-api-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'env-proj.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'env-proj',
      VITE_FIREBASE_APP_ID: '1:999:web:env',
      VITE_FIREBASE_STORAGE_BUCKET: '   ',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '',
    },
    null
  );

  assert.equal(result.isConfigured, true);
  assert.equal(result.source, 'env');
  assert.deepEqual(result.config, {
    apiKey: 'env-api-key',
    authDomain: 'env-proj.firebaseapp.com',
    projectId: 'env-proj',
    appId: '1:999:web:env',
    firestoreDatabaseId: '(default)',
  });
});

test('resolveFirebaseClientConfig falls through partial/blank env vars to JSON config', () => {
  const result = resolveFirebaseClientConfig(
    {
      VITE_FIREBASE_API_KEY: 'env-api-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'env-proj.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: '   ',
      VITE_FIREBASE_APP_ID: '1:999:web:env',
    },
    SAMPLE_JSON
  );

  assert.equal(result.isConfigured, true);
  assert.equal(result.source, 'json');
  assert.deepEqual(result.config, {
    apiKey: 'json-api-key',
    authDomain: 'json-proj.firebaseapp.com',
    projectId: 'json-proj',
    appId: '1:111:web:json',
    storageBucket: 'json-proj.firebasestorage.app',
    messagingSenderId: '111222333',
    firestoreDatabaseId: 'custom-json-db',
  });
});

test('resolveFirebaseClientConfig defaults firestoreDatabaseId to (default) for JSON when omitted', () => {
  const result = resolveFirebaseClientConfig(undefined, {
    apiKey: 'json-api-key',
    authDomain: 'json-proj.firebaseapp.com',
    projectId: 'json-proj',
    appId: '1:111:web:json',
  });

  assert.equal(result.isConfigured, true);
  assert.equal(result.source, 'json');
  assert.equal(result.config?.firestoreDatabaseId, '(default)');
});

test('resolveFirebaseClientConfig returns clean unconfigured state when both env and JSON are absent or incomplete', () => {
  assert.deepEqual(resolveFirebaseClientConfig(undefined, null), {
    config: null,
    source: 'none',
    isConfigured: false,
  });

  assert.deepEqual(
    resolveFirebaseClientConfig(
      { VITE_FIREBASE_API_KEY: 'only-key' },
      { projectId: 'missing-required-fields' }
    ),
    {
      config: null,
      source: 'none',
      isConfigured: false,
    }
  );
});

test('buildEnterDemoUrl sets demo=1 while preserving pathname, query params, and hash', () => {
  assert.equal(
    buildEnterDemoUrl('https://vinnieview.example.com/app?symbol=BTCUSDT#chart'),
    '/app?symbol=BTCUSDT&demo=1#chart'
  );
  assert.equal(
    buildEnterDemoUrl('http://localhost:3000/?demo=0&foo=bar'),
    '/?demo=1&foo=bar'
  );
  assert.equal(buildEnterDemoUrl('not-a-valid-url'), '/?demo=1');
});
