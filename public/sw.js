const CACHE_PREFIX = 'iet-pwa-cache-';
const CACHE_NAME = `${CACHE_PREFIX}v30`;
const APP_ROUTES = new Set(['/', '/review', '/analytics', '/wallets', '/budgets', '/groups', '/settings']);
const APP_ASSETS = new Set([
  '/styles/tokens.css',
  '/styles/app.css',
  '/manifest.webmanifest',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/src/main.js',
  '/src/lib/classifier/auto-classify.js',
  '/src/lib/db/idb-store.js',
  '/src/lib/db/seed.js',
  '/src/lib/db/sync-engine.js',
  '/src/lib/format/vnd.js',
  '/src/lib/i18n/dictionaries.js',
  '/src/lib/ledger/balances.js',
  '/src/lib/ledger/group-fund.js',
  '/src/lib/native/android-bridge.js',
  '/src/lib/parsers/bank-notifications.js',
  '/src/lib/parsers/itemized-note.js',
  '/src/lib/parsers/smart-text.js',
  '/src/lib/parsers/transfer-matcher.js',
  '/src/services/geminiSmartEntry.js',
  '/src/ui/analytics-view.js',
  '/src/ui/charts.js',
  '/src/ui/currency-input.js',
  '/src/ui/dom.js',
  '/src/ui/entity-icons.js',
  '/src/ui/group-detail-sheet.js',
  '/src/ui/groups-view.js',
  '/src/ui/icons.js',
  '/src/ui/overview-view.js',
  '/src/ui/quick-add-sheet.js',
  '/src/ui/review-view.js',
  '/src/ui/savings-ledger-sheet.js',
  '/src/ui/settings-view.js',
  '/src/ui/split-bill-sheet.js',
  '/src/ui/tx-detail-sheet.js',
  '/src/ui/wallet-detail-sheet.js',
  '/src/ui/wallets-plan-view.js',
  '/src/utils/smartCategorizer.js',
]);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(['/', ...APP_ASSETS].map((path) => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const oldKeys = keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME);
    await Promise.all(oldKeys.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, cacheKey, refreshCache) {
  const response = await fetch(request).catch(() => Response.error());
  if (response.type === 'error' || response.status >= 500) {
    const cached = await caches.match(cacheKey, { cacheName: CACHE_NAME }).catch(() => undefined);
    return cached || response;
  }
  if (refreshCache && response.ok && !response.redirected && response.status !== 206) {
    const copy = response.clone();
    await caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, copy)).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('Range')) return;

  if (request.mode === 'navigate' && APP_ROUTES.has(url.pathname)) {
    event.respondWith(networkFirst(request, '/', url.pathname === '/' && !url.search));
  } else if (!url.search && APP_ASSETS.has(url.pathname)) {
    event.respondWith(networkFirst(request, url.pathname, true));
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Sổ Thu Chi — Nhắc duyệt giao dịch',
    body: 'Kiểm tra biến động số dư hôm nay và ghi thêm chi tiêu tiền mặt.',
    url: '/review',
  };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch (_) {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: payload.url || '/review' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let targetUrl = new URL('/review', self.location.origin);
  try {
    const url = new URL(event.notification.data?.url || '/review', self.location.origin);
    if (url.origin === self.location.origin) targetUrl = url;
  } catch (_) {}

  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const matchingClient = clients.find((client) => client.url === targetUrl.href);
    if (matchingClient) return matchingClient.focus();

    const client = await clients[0]?.navigate(targetUrl.href).catch(() => null);
    return client ? client.focus() : self.clients.openWindow(targetUrl.href);
  })());
});
