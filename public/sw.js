/* VinnieView Network-First PWA Service Worker + Web Push Handler */
const CACHE_NAME = 'vinnieview-shell-v1';
const APP_SHELL_URLS = [
  '/',
  '/manifest.json',
  '/vinnieview-icon.png',
  '/icon-192.png',
  '/favicon-64.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .catch(() => {
        // Ignore transient install cache misses cleanly
      })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableAppAsset(request, url) {
  if (request.method !== 'GET') return false;
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/api/')) return false;
  if (url.pathname.startsWith('/__')) return false;

  if (request.mode === 'navigate') return true;

  const dest = request.destination;
  if (
    dest === 'document' ||
    dest === 'script' ||
    dest === 'style' ||
    dest === 'image' ||
    dest === 'font' ||
    dest === 'manifest'
  ) {
    return true;
  }

  return /\.(html|js|mjs|css|png|svg|ico|json|woff2?)$/i.test(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (!isCacheableAppAsset(request, url)) {
    return;
  }

  // Network-first strategy so new builds take effect immediately without stale cache lock-in
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
          const copy = networkResponse.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(request, copy))
            .catch(() => {});
        }
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const shell = await caches.match('/');
          if (shell) return shell;
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      })
  );
});

// Handle incoming Web Push events
self.addEventListener('push', (event) => {
  let payload = {
    title: 'VinnieView Price Alert',
    body: 'A tracked price level was triggered.',
    symbol: '',
    url: '/',
    tag: 'vinnieview-price-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
        body: typeof parsed.body === 'string' && parsed.body ? parsed.body : payload.body,
        symbol: typeof parsed.symbol === 'string' ? parsed.symbol : '',
        url: typeof parsed.url === 'string' && parsed.url ? parsed.url : '/',
        tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
      };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icon-192.png',
      badge: '/favicon-64.png',
      tag: payload.tag,
      data: {
        url: payload.url,
        symbol: payload.symbol,
      },
    })
  );
});

// Focus or open VinnieView when clicking a price alert notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const targetUrl = typeof notifData.url === 'string' && notifData.url ? notifData.url : '/';
  const targetSymbol = typeof notifData.symbol === 'string' ? notifData.symbol : '';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if (targetSymbol) {
            client.postMessage({ type: 'VINNIEVIEW_OPEN_SYMBOL', symbol: targetSymbol });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        const destination = targetSymbol
          ? `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}symbol=${encodeURIComponent(targetSymbol)}`
          : targetUrl;
        return self.clients.openWindow(destination);
      }
      return undefined;
    })
  );
});
