import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, isFirebaseConfigured, signInWithGoogle } from '../firebase';

export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth) return null;
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  try {
    return await currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

/**
 * Performs a fetch with the signed-in Firebase user's Bearer ID token attached.
 * Returns null without sending a network request if no user is currently signed in
 * or Firebase is unconfigured.
 * Automatically retries once with a forced token refresh if the server returns 401.
 */
export async function authFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response | null> {
  const token = await getFirebaseIdToken(false);
  if (!token) return null;

  const buildHeaders = (bearer: string): Headers => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${bearer}`);
    return headers;
  };

  const response = await fetch(input, {
    ...init,
    headers: buildHeaders(token),
  });

  if (response.status === 401 && auth?.currentUser && !init.signal?.aborted) {
    const refreshedToken = await getFirebaseIdToken(true);
    if (refreshedToken && refreshedToken !== token) {
      return fetch(input, {
        ...init,
        headers: buildHeaders(refreshedToken),
      });
    }
  }

  return response;
}

export function useFirebaseAuthUser(): {
  user: User | null;
  authReady: boolean;
  firebaseConfigured: boolean;
  signIn: () => Promise<void>;
} {
  const [user, setUser] = useState<User | null>(() => auth?.currentUser ?? null);
  const [authReady, setAuthReady] = useState<boolean>(() => !auth || Boolean(auth.currentUser));

  useEffect(() => {
    if (!auth) {
      setUser(null);
      setAuthReady(true);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const signIn = async () => {
    if (!isFirebaseConfigured) return;
    try {
      await signInWithGoogle();
    } catch {
      // Popup closed or sign-in cancelled by user
    }
  };

  return { user, authReady, firebaseConfigured: isFirebaseConfigured, signIn };
}
