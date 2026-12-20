export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId: string;
}

export type FirebaseConfigSource = 'env' | 'json' | 'none';

export interface ResolvedFirebaseClientConfig {
  config: FirebaseClientConfig | null;
  source: FirebaseConfigSource;
  isConfigured: boolean;
}

export interface FirebaseClientEnvLike {
  VITE_FIREBASE_API_KEY?: unknown;
  VITE_FIREBASE_AUTH_DOMAIN?: unknown;
  VITE_FIREBASE_PROJECT_ID?: unknown;
  VITE_FIREBASE_APP_ID?: unknown;
  VITE_FIREBASE_STORAGE_BUCKET?: unknown;
  VITE_FIREBASE_MESSAGING_SENDER_ID?: unknown;
  VITE_FIREBASE_FIRESTORE_DATABASE_ID?: unknown;
}

function readTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function buildConfigFromFields(fields: {
  apiKey: unknown;
  authDomain: unknown;
  projectId: unknown;
  appId: unknown;
  storageBucket?: unknown;
  messagingSenderId?: unknown;
  firestoreDatabaseId?: unknown;
}): FirebaseClientConfig | null {
  const apiKey = readTrimmedString(fields.apiKey);
  const authDomain = readTrimmedString(fields.authDomain);
  const projectId = readTrimmedString(fields.projectId);
  const appId = readTrimmedString(fields.appId);

  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }

  const storageBucket = readTrimmedString(fields.storageBucket);
  const messagingSenderId = readTrimmedString(fields.messagingSenderId);
  const firestoreDatabaseId = readTrimmedString(fields.firestoreDatabaseId) || '(default)';

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    firestoreDatabaseId,
  };
}

/**
 * Resolves the browser Firebase Web SDK configuration with deterministic precedence:
 * 1. Explicit `VITE_FIREBASE_*` environment variables (requires apiKey, authDomain, projectId, appId).
 * 2. Optional `firebase-applet-config.json` loaded via Vite virtual module.
 * 3. `null` (clean unconfigured local/demo fallback).
 */
export function resolveFirebaseClientConfig(
  env: FirebaseClientEnvLike | null | undefined,
  jsonConfig: Record<string, unknown> | null | undefined
): ResolvedFirebaseClientConfig {
  if (env && typeof env === 'object') {
    const fromEnv = buildConfigFromFields({
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      firestoreDatabaseId: env.VITE_FIREBASE_FIRESTORE_DATABASE_ID,
    });
    if (fromEnv) {
      return {
        config: fromEnv,
        source: 'env',
        isConfigured: true,
      };
    }
  }

  if (jsonConfig && typeof jsonConfig === 'object') {
    const fromJson = buildConfigFromFields({
      apiKey: jsonConfig.apiKey,
      authDomain: jsonConfig.authDomain,
      projectId: jsonConfig.projectId,
      appId: jsonConfig.appId,
      storageBucket: jsonConfig.storageBucket,
      messagingSenderId: jsonConfig.messagingSenderId,
      firestoreDatabaseId: jsonConfig.firestoreDatabaseId,
    });
    if (fromJson) {
      return {
        config: fromJson,
        source: 'json',
        isConfigured: true,
      };
    }
  }

  return {
    config: null,
    source: 'none',
    isConfigured: false,
  };
}

/**
 * Builds a clean URL that enters interactive Demo Mode (`?demo=1`) while preserving
 * the current pathname and unrelated query parameters.
 */
export function buildEnterDemoUrl(locationHref?: string): string {
  const href =
    typeof locationHref === 'string'
      ? locationHref
      : typeof window !== 'undefined'
        ? window.location.href
        : 'http://localhost:3000/';
  try {
    const url = new URL(href);
    url.searchParams.set('demo', '1');
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/?demo=1';
  }
}
