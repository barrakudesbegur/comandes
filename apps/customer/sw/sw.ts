/**
 * The customer app's service worker, served at /sw.js (vite.config.ts compiles it; it has no imports).
 *
 * Hand-written rather than vite-plugin-pwa: it does three small things, and Workbox's runtime, precache manifest and
 * update prompts would weigh more than the app's own code. It's also one file both quina-musical and we can read.
 * - **Web Push:** shows the notification comandes sends ("La comanda 12 és llesta") and opens the order on tap.
 * - **App shell:** keeps the last index.html and the hashed assets, so a reload during a brief drop still opens the
 *   app (ADR 0007). Pages always try the network first; the API (`/v1`) is never cached.
 * - Nothing else: no background sync, no precache list. A new deploy takes over on the next load.
 */

declare const self: ServiceWorkerGlobalScope;

const SHELL_CACHE = 'comandes-shell-v1';
const SHELL_KEY = '/__shell';

/** What comandes' Web Push sends (apps/api › integrations › web push). Anything else falls back to a generic text. */
interface PushPayload {
  readonly title: string;
  readonly body: string;
  /** The page to open on tap, on this origin: the order. */
  readonly url: string;
  /** One notification per order: a newer one replaces it. */
  readonly tag?: string;
}

function readPayload(event: PushEvent): PushPayload {
  const fallback: PushPayload = { title: 'comandes', body: 'La teva comanda té novetats.', url: '/' };
  try {
    const data: unknown = event.data?.json();
    if (typeof data !== 'object' || data === null) return fallback;
    const title = 'title' in data && typeof data.title === 'string' ? data.title : fallback.title;
    const body = 'body' in data && typeof data.body === 'string' ? data.body : fallback.body;
    const rawUrl = 'url' in data && typeof data.url === 'string' ? data.url : fallback.url;
    // Only ever open pages of this app.
    const url = new URL(rawUrl, self.location.origin).origin === self.location.origin ? rawUrl : fallback.url;
    const tag = 'tag' in data && typeof data.tag === 'string' ? data.tag : undefined;
    return { title, body, url, ...(tag === undefined ? {} : { tag }) };
  } catch {
    return fallback;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== SHELL_CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/v1/')) return;

  if (request.mode === 'navigate') {
    // Network first: every page is the same index.html, kept as the shell for when the network is gone.
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const response = await fetch(request);
          if (response.ok) await cache.put(SHELL_KEY, response.clone());
          return response;
        } catch (error) {
          const shell = await cache.match(SHELL_KEY);
          if (shell !== undefined) return shell;
          throw error;
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    // Hashed file names never change, so the first copy is good forever.
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cached = await cache.match(request);
        if (cached !== undefined) return cached;
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      })(),
    );
  }
});

self.addEventListener('push', (event) => {
  const payload = readPayload(event);
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icon-192.png',
      // Android's status bar draws only the badge's alpha: a colour icon would be a white square. The comanda mark,
      // white on clear, 96 px (design/app-icon/build.py).
      badge: '/badge-96.png',
      data: { url: payload.url },
      ...(payload.tag === undefined ? {} : { tag: payload.tag }),
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data: unknown = event.notification.data;
  const path =
    typeof data === 'object' && data !== null && 'url' in data && typeof data.url === 'string' ? data.url : '/';
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => client.url === target) ?? windows[0];
      if (open !== undefined) {
        await open.focus();
        if (open.url !== target) await open.navigate(target);
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
