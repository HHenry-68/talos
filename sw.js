// Offline app shell. Serves the saved copy at once and refreshes it in the background.
// Requests to other origins are never touched or stored.
const CACHE = 'talos-v14';
const SHELL = [
  './', 'styles.css', 'manifest.webmanifest', 'assets/workspace.webp',
  'assets/fonts/roboto-condensed-latin-400-normal.woff2', 'assets/fonts/roboto-condensed-latin-600-normal.woff2',
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png',
  ...['main', 'net/endpoints', 'ui/ui-map', 'ui/stage', 'ui/animation', 'ui/chat', 'ui/panels', 'ui/windows', 'ui/settings-panel', 'ui/drawer',
    'ai/grok', 'ai/verify', 'ai/search', 'ai/providers', 'ai/agent', 'ai/prompt', 'ai/errors', 'ai/feeds', 'voice/audio', 'voice/tts', 'voice/mic', 'voice/speech-text',
    'tools/index', 'tools/scores', 'tools/news', 'tools/feed', 'tools/live', 'tools/alarms', 'storage/db', 'storage/memory', 'storage/settings'].map((name) => `js/${name}.js`),
];

self.addEventListener('install', (event) => {
  // 'reload' skips the browser's own cache, so old and new files are never mixed.
  const files = SHELL.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(files)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = request.mode === 'navigate' ? './' : request;
    const saved = await cache.match(key);
    const fresh = fetch(request, { cache: 'no-cache' }).then((response) => {
      if (response.ok) cache.put(key, response.clone());
      return response;
    });
    if (saved) { event.waitUntil(fresh.catch(() => {})); return saved; }
    return fresh;
  })());
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((tabs) => (tabs[0] ? tabs[0].focus() : self.clients.openWindow('./'))));
});
