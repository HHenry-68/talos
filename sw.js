// Offline app shell. Serves the saved copy at once. Changing CACHE is what publishes an update.
// Requests to other origins are never touched or stored.
const CACHE = 'talos-v20';
const SHELL = [
  './', 'styles.css', 'manifest.webmanifest', 'assets/workspace.webp',
  'assets/fonts/roboto-condensed-latin-400-normal.woff2', 'assets/fonts/roboto-condensed-latin-600-normal.woff2',
  'voice/runtime/ort.wasm.min.mjs', 'voice/runtime/ort-wasm-simd-threaded.mjs', // the voice models are saved by js/voice/bronze.js
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png',
  ...['main', 'net/endpoints', 'ui/ui-map', 'ui/stage', 'ui/animation', 'ui/chat', 'ui/panels', 'ui/windows', 'ui/settings-panel', 'ui/drawer',
    'ai/grok', 'ai/verify', 'ai/search', 'ai/providers', 'ai/agent', 'ai/prompt', 'ai/errors', 'ai/feeds', 'voice/audio', 'voice/tts', 'voice/bronze', 'voice/bronze-worker', 'voice/mic', 'voice/speech-text',
    'tools/index', 'tools/scores', 'tools/news', 'tools/feed', 'tools/live', 'tools/alarms', 'storage/db', 'storage/memory', 'storage/settings'].map((name) => `js/${name}.js`),
];

self.addEventListener('install', (event) => {
  // 'reload' skips the browser's own cache, so old and new files are never mixed.
  const files = SHELL.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(files)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((key) => key !== CACHE && !key.startsWith('talos-voice-'));
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
    // Pages up to version 16 can't refresh themselves (later ones do, in main.js). Not awaited: the load waits for this event.
    if (old.some((key) => Number(key.split('-v')[1]) <= 16)) {
      for (const tab of await self.clients.matchAll({ type: 'window' })) tab.navigate(tab.url).catch(() => {});
    }
  })());
});
// Chrome lets a page use several processor cores only with these headers, and GitHub Pages can't send them.
function isolate(response) {
  if (!response.ok) return response;
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
// Each release is one complete set of files, so an old file never runs beside a new one.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return isolate((await cache.match(request.mode === 'navigate' ? './' : request)) ?? await fetch(request));
  })());
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((tabs) => (tabs[0] ? tabs[0].focus() : self.clients.openWindow('./'))));
});
