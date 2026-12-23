import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import rawFirebaseAppletConfig from 'virtual:firebase-config';
import { isDemoMode } from './utils/demoMode';
import {
  resolveFirebaseClientConfig,
  type FirebaseClientConfig,
  type FirebaseConfigSource,
} from './utils/firebaseConfig';

const demoModeActive = isDemoMode();

const resolvedFirebase = demoModeActive
  ? {
      config: null,
      isConfigured: false,
      source: 'none' as FirebaseConfigSource,
    }
  : resolveFirebaseClientConfig(import.meta.env, rawFirebaseAppletConfig);

export const isFirebaseConfigured: boolean = resolvedFirebase.isConfigured;
export const firebaseConfigSource: FirebaseConfigSource = resolvedFirebase.source;

function initFirestoreClient(firebaseApp: FirebaseApp, config: FirebaseClientConfig): Firestore {
  const databaseId = config.firestoreDatabaseId;
  const isBrowser = typeof window !== 'undefined';

  if (!isBrowser) {
    return getFirestore(firebaseApp, databaseId);
  }

  // Force HTTP long-polling in browser environments so streaming WebChannel requests
  // are never buffered indefinitely by iframes, proxies, or VPNs (prevents the 10s
  // "Could not reach Cloud Firestore backend" offline timeout).
  try {
    return initializeFirestore(
      firebaseApp,
      {
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      databaseId
    );
  } catch {
    // Fallback when IndexedDB is unavailable (e.g., restricted iframe / private mode)
    try {
      return initializeFirestore(
        firebaseApp,
        {
          experimentalForceLongPolling: true,
          localCache: memoryLocalCache(),
        },
        databaseId
      );
    } catch {
      return getFirestore(firebaseApp, databaseId);
    }
  }
}

export const app: FirebaseApp | null = resolvedFirebase.config
  ? initializeApp(resolvedFirebase.config)
  : null;
export const db: Firestore | null =
  app && resolvedFirebase.config ? initFirestoreClient(app, resolvedFirebase.config) : null;
export const auth: Auth | null = app ? getAuth(app) : null;

const googleProvider = app ? new GoogleAuthProvider() : null;
if (googleProvider) {
  googleProvider.setCustomParameters({ prompt: 'select_account' });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  code?: string | null;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function extractFirestoreErrorCode(error: unknown): string | null {
  if (error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code;
  }
  if (error instanceof Error && error.message.startsWith('{')) {
    try {
      const parsed = JSON.parse(error.message) as { code?: unknown };
      if (typeof parsed.code === 'string' && parsed.code) {
        return parsed.code;
      }
    } catch {
      // Ignore non-JSON error messages
    }
  }
  return null;
}

export function isFirestoreOfflineError(error: unknown): boolean {
  const code = extractFirestoreErrorCode(error);
  if (code === 'unavailable' || code === 'failed-precondition') {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    message.includes('the client is offline') ||
    message.includes('Could not reach Cloud Firestore backend') ||
    message.includes('unavailable')
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const code = extractFirestoreErrorCode(error);
  const currentUser = auth?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    code,
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  const serialized = JSON.stringify(errInfo);
  if (code !== 'unavailable') {
    console.error(
      `Firestore Error [${code ?? 'unknown'}] (${operationType} ${path ?? 'unknown-path'}):`,
      serialized
    );
  }
  const wrapped = Object.assign(new Error(serialized), { code: code ?? undefined });
  throw wrapped;
}

export async function signInWithGoogle(): Promise<User> {
  if (!auth || !googleProvider) {
    throw new Error('Firebase authentication is not configured in this environment.');
  }
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  if (!auth) return;
  await firebaseSignOut(auth);
}

async function testConnection(): Promise<void> {
  if (!db || isDemoMode()) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline') &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (isFirebaseConfigured && !isDemoMode()) {
  void testConnection();
}
