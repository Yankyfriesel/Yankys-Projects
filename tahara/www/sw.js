// Network first, saved copy when offline. Only the app's own files are kept, never personal data.
const C = 'luach-1', F = ['./', 'index.html', 'style.css', 'calc.js', 'guide.js', 'app.js', 'icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.json',
  ...['assistant-hebrew-wght', 'assistant-latin-wght', 'frank-ruhl-libre-hebrew-500', 'frank-ruhl-libre-hebrew-700', 'frank-ruhl-libre-latin-500', 'frank-ruhl-libre-latin-700'].map(x => `fonts/${x}-normal.woff2`)];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(F)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('luach-') && x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
