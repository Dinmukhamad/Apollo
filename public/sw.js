/* Apollo: offline support.
   The page is network-first (a new deploy shows up on the next open), with the cached copy as the
   offline fallback; icons and the manifest are cache-first; Google Fonts are stale-while-revalidate.
   Course materials come from the API after login (/api/content/…): network-first, the last copy is kept
   for offline in CONTENT and removed by the page on logout. */
const VERSION = 'pbq-shell-v41-english-practical';
const CONTENT = 'pbq-content-v1';
const FONTS = 'pbq-fonts-v1';
const PYODIDE = 'pbq-pyodide-0.26.4';
const PYODIDE_PREFIX = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
const SHELL = [
  './',
  'manifest.webmanifest',
  'favicon.ico',
  'icons/apollo-dawn.ico',
  'icons/apollo-dawn.svg',
  'icons/apollo-dawn-32.png',
  'icons/apollo-dawn-180.png',
  'icons/apollo-dawn-192.png',
  'icons/apollo-dawn-512.png',
  'icons/apollo-dawn-maskable-512.png',
  'icons/terminal-192.png',
  'english.html',
  'english.js',
  'focus.js',
  'tutor.js',
  'library.js',
  'pages.js',
  'rename.js'
];
const PAGE_TIMEOUT_MS = 4000;
// Same stylesheet URL as the page's <link> in index.html: change both together.
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap';
const FONT_SUBSETS = ['cyrillic', 'latin', 'latin-ext'];

self.addEventListener('install', event => {
  event.waitUntil(Promise.all([
    // one by one: a file missing from a deploy is skipped instead of failing the whole install (and every later update)
    caches.open(VERSION).then(cache => Promise.all(SHELL.map(u => cache.add(u).catch(() => {})))),
    warmFonts().catch(() => {})  // fonts are a nicety: never fail the install over them
  ]).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== FONTS && k !== PYODIDE && k !== CONTENT).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin && /\/(english\.(html|js)|focus\.js|tutor\.js|library\.js|pages\.js|rename\.js)$/.test(url.pathname)) {
    // the English course is its own page, focus.js and tutor.js — the circle of both courses (focus block and AI mentor),
    // library.js and pages.js — books and audiobooks, the reader's pages, rename.js — the copies under the site's former name (pdf.js in vendor/ is versioned and stays cache-first): fresh from the network, the cached
    // copy when offline — and never stored as './' (the home page), which pageFirst would do with any navigation
    event.respondWith(networkFirst(event, VERSION));
  } else if (url.origin === self.location.origin) {
    const isPage = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
    event.respondWith(isPage ? pageFirst(event) : cacheFirst(req));
  } else if (url.pathname.startsWith('/api/content/')) {
    // course materials from the API (only for a signed-in account): fresh from the network, the last copy when offline
    event.respondWith(networkFirst(event, CONTENT));
  } else if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(fontsSWR(event));
  } else if (req.url.startsWith(PYODIDE_PREFIX)) {
    // Python for the task checker: ~12 MB, versioned URL, so it never changes once cached
    event.respondWith(caches.open(PYODIDE).then(async cache => {
      const hit = await cache.match(req, { ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    }));
  }
});

async function pageFirst(event) {
  const cache = await caches.open(VERSION);
  const network = fetch(event.request).then(res => {
    if (res.ok) cache.put('./', res.clone());
    return res;
  });
  event.waitUntil(network.catch(() => {}));
  const timeout = new Promise(resolve => setTimeout(resolve, PAGE_TIMEOUT_MS));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch (e) { /* offline: fall back to the cached page */ }
  const cached = await cache.match('./');
  return cached || network;
}

async function networkFirst(event, name = VERSION) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(event.request);
    if (res.ok) cache.put(event.request.url, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(event.request, { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

// Cache the stylesheet and the Russian/Latin font files right away, so the very first offline launch keeps the fonts.
async function warmFonts() {
  const cache = await caches.open(FONTS);
  const res = await fetch(FONT_CSS, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) return;
  const css = await res.clone().text();
  await cache.put(FONT_CSS, res);
  const urls = new Set();
  for (const m of css.matchAll(/\/\* ([a-z-]+) \*\/\s*@font-face\s*{[^}]*?url\(([^)]+)\)/g)) {
    if (FONT_SUBSETS.includes(m[1])) urls.add(m[2]);
  }
  await Promise.all([...urls].map(u => fetch(u, { mode: 'cors', credentials: 'omit' }).then(r => r.ok && cache.put(u, r))));
}

async function fontsSWR(event) {
  const cache = await caches.open(FONTS);
  const hit = await cache.match(event.request, { ignoreVary: true });
  const network = fetch(event.request).then(res => {
    if (res.ok || res.type === 'opaque') cache.put(event.request, res.clone());
    return res;
  });
  if (hit) {
    event.waitUntil(network.catch(() => {}));
    return hit;
  }
  return network;
}
