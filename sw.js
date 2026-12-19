// À CHANGER à chaque mise en ligne : sans cela, les téléphones gardent l'ancien code en cache.
const CACHE = 'budget-fcfa-v7';
// Indispensables : si l'un manque, l'installation échoue et l'ancienne version reste active (comportement voulu).
const CORE = ['./', 'index.html', 'styles.css', 'core.js', 'db.js', 'app.js', 'calc.js', 'export.js', 'manifest.webmanifest'];
// Polices et icônes : un fichier absent ne doit pas empêcher le mode hors ligne.
const OPTIONAL = ['fonts/atkinson-hyperlegible-latin-400-normal.woff2', 'fonts/atkinson-hyperlegible-latin-700-normal.woff2',
  'fonts/bricolage-grotesque-latin-wght-normal.woff2', 'icons/kita.svg',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];

// L'installation précharge tout, puis la nouvelle version prend la main sans attendre :
// plus besoin de fermer tous les onglets ni de toucher un bouton.
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    // cache: 'reload' contourne le cache HTTP de GitHub Pages, qui peut garder un fichier périmé plusieurs minutes.
    await c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })));
    await Promise.allSettled(OPTIONAL.map((u) => c.add(new Request(u, { cache: 'reload' }))));
  }));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

// Réponse immédiate depuis le cache (l'application marche hors ligne et sur réseau lent),
// puis mise à jour du cache en arrière-plan : la version publiée arrive à l'ouverture suivante au plus tard.
self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  const nav = request.mode === 'navigate';
  const key = nav ? 'index.html' : request;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(key);
    const fresh = fetch(new Request(nav ? 'index.html' : request, { cache: 'no-cache' }))
      .then((res) => { if (res.ok) cache.put(key, res.clone()); return res; })
      .catch(() => null);
    e.waitUntil(fresh);
    return hit || (await fresh) || Response.error();
  })());
});
