// Оболонка застосунку працює офлайн; дані завжди йдуть у мережу. Зміна VERSION оновлює застосунок на телефонах.
const VERSION = 'svodka-1.3.0';
const FONTS = 'svodka-fonts'; // обраний шрифт працює й без зв'язку
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'calc.js', 'fonts.js', 'config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // чистимо лише свої кеші: на цій самій адресі github.io може жити й інший застосунок
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('svodka-') && k !== VERSION && k !== FONTS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? 'index.html' : e.request;
  e.respondWith(caches.open(VERSION).then(async c => (await c.match(key, { ignoreSearch: true })) || fetch(e.request)));
});
