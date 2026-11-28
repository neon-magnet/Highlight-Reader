// Service worker: keeps the app usable offline.
//   app shell  → precached; the page itself is network-first so updates arrive when online
//   dict/*.json → cache-first (filled as words are looked up, or all at once from the app)
//   fonts / Tesseract.js files → cache-first after first use
const BUILD = '__BUILD__';                 // replaced with the commit SHA when deployed
const SHELL = 'hr-shell-' + BUILD;
const DICT = 'hr-dict';
const EXT = 'hr-ext';
const SHELL_FILES = [
  './', 'index.html', 'manifest.webmanifest', 'licenses.txt', 'privacy.html',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];
const EXT_HOSTS = /^(fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|tessdata\.projectnaptha\.com)$/;

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(SHELL)
      .then(c => c.addAll(SHELL_FILES.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('hr-shell-') && k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreSearch: name === SHELL });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone()).catch(() => {});
  return res;
}

async function networkFirst(req, name, fallbackUrl) {
  const cache = await caches.open(name);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))
    ]);
    if (res.ok) cache.put(fallbackUrl || req, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    const hit = await cache.match(fallbackUrl || req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    const p = url.pathname;
    if (/\/dict\/index\.json$/.test(p)) { e.respondWith(networkFirst(req, DICT)); return; }
    if (/\/dict\/[^/]+\.json$/.test(p)) { e.respondWith(cacheFirst(req, DICT)); return; }
    if (req.mode === 'navigate' || /\/(index\.html)?$/.test(p)) {
      e.respondWith(networkFirst(req, SHELL, new URL('index.html', self.registration.scope).href));
      return;
    }
    if (/\/sw\.js$/.test(p)) return;
    e.respondWith(cacheFirst(req, SHELL));
    return;
  }
  if (EXT_HOSTS.test(url.hostname)) e.respondWith(cacheFirst(req, EXT));
});
