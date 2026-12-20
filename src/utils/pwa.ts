import { useEffect, useState } from 'react';
import type { PushSubscriptionRecord } from '../types/trading';
import { isDefaultDemoModeEnv } from './demoMode';

function getBaseUrl(): string {
  const raw =
    typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (isDefaultDemoModeEnv()) {
    return Promise.resolve(null);
  }
  const isSecureContext =
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  if (!isSecureContext) {
    return Promise.resolve(null);
  }

  const baseUrl = getBaseUrl();
  return navigator.serviceWorker
    .register(`${baseUrl}sw.js`, { scope: baseUrl })
    .then((reg) => {
      // Promptly check for updated service worker builds on page load
      void reg.update().catch(() => {});
      return reg;
    })
    .catch((err) => {
      console.warn('Service worker registration skipped:', err);
      return null;
    });
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function getVapidPublicKey(): string {
  const key = (import.meta.env?.VITE_VAPID_PUBLIC_KEY ?? '').trim();
  return key;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export type BrowserPushPermission = 'unsupported' | 'default' | 'granted' | 'denied';

export function getNotificationPermissionState(): BrowserPushPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export interface PushSubscribeResult {
  permission: BrowserPushPermission;
  subscription: PushSubscriptionRecord | null;
  vapidConfigured: boolean;
  message: string;
}

export async function requestAndSubscribeWebPush(): Promise<PushSubscribeResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      permission: 'unsupported',
      subscription: null,
      vapidConfigured: Boolean(getVapidPublicKey()),
      message: 'Browser notifications are not supported on this device.',
    };
  }

  const permission = await Notification.requestPermission();
  const vapidKey = getVapidPublicKey();

  if (permission !== 'granted') {
    return {
      permission,
      subscription: null,
      vapidConfigured: Boolean(vapidKey),
      message:
        permission === 'denied'
          ? 'Notifications are blocked in browser settings.'
          : 'Notification permission was dismissed.',
    };
  }

  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {
      permission,
      subscription: null,
      vapidConfigured: Boolean(vapidKey),
      message: 'Local browser alerts enabled. Background PushManager is unavailable on this browser.',
    };
  }

  if (!vapidKey) {
    return {
      permission,
      subscription: null,
      vapidConfigured: false,
      message:
        'Browser alerts enabled while VinnieView is open. Add VITE_VAPID_PUBLIC_KEY to activate background server Web Push.',
    };
  }

  try {
    const baseUrl = getBaseUrl();
    const registration =
      (await navigator.serviceWorker.getRegistration(baseUrl)) ?? (await registerServiceWorker());
    if (!registration) {
      return {
        permission,
        subscription: null,
        vapidConfigured: true,
        message: 'Browser alerts enabled, but service worker is unavailable in this context.',
      };
    }

    let pushSub = await registration.pushManager.getSubscription();
    if (!pushSub) {
      pushSub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      });
    }

    const json = pushSub.toJSON();
    const endpoint = typeof json.endpoint === 'string' ? json.endpoint : pushSub.endpoint;
    const record: PushSubscriptionRecord = {
      endpoint,
      ...(json.keys?.p256dh ? { p256dh: json.keys.p256dh } : {}),
      ...(json.keys?.auth ? { auth: json.keys.auth } : {}),
      updatedAt: Date.now(),
    };

    return {
      permission,
      subscription: record,
      vapidConfigured: true,
      message: 'Web Push subscription active and synced to your account.',
    };
  } catch (err) {
    return {
      permission,
      subscription: null,
      vapidConfigured: true,
      message:
        err instanceof Error
          ? `Push subscription failed: ${err.message}`
          : 'Unable to subscribe to Web Push right now.',
    };
  }
}

export async function unsubscribeWebPush(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration(getBaseUrl());
    const existing = await registration?.pushManager?.getSubscription();
    if (existing) {
      await existing.unsubscribe();
    }
  } catch {
    // Ignore cleanly
  }
}

export async function showLocalPriceAlertNotification(
  title: string,
  body: string,
  symbol: string
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    const baseUrl = getBaseUrl();
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration(baseUrl);
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: `${baseUrl}icon-192.png`,
          badge: `${baseUrl}favicon-64.png`,
          tag: `vinnieview-alert-${symbol}`,
          data: { url: baseUrl, symbol },
        });
        return;
      }
    }
    new Notification(title, {
      body,
      icon: `${baseUrl}icon-192.png`,
    });
  } catch {
    // Ignore blocked notification errors cleanly
  }
}
