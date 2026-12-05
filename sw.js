const CACHE = 'digicom-acheteurs-v4';
const SHELL = [
  './', './index.html', './styles.css', './app.js', './config.js',
  './manifest.json', './icon.svg', './icon-192.png', './icon-512.png', './icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  // On ajoute les fichiers un par un : si l'un manque, l'installation n'échoue pas
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Firebase, Google, esm.sh et autres domaines : pas de cache ici
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('./')))
  );
});

// ---- Alertes « nouveau produit » (notifications push envoyées par le serveur DigiCom via Firebase Cloud Messaging) ----
self.addEventListener('push', (e) => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch (_) { try { p = { data: { corps: e.data.text() } }; } catch (__) { p = {}; } }
  const d = Object.assign({}, p.notification || {}, p.data || {});
  const titre = d.titre || d.title || 'DigiCom Togo';
  const options = {
    body: d.corps || d.body || 'Un nouveau produit vient d\u2019\u00eatre mis en ligne.',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: d.tag || 'nouveau-produit',
    data: { url: d.url || d.click_action || './' }
  };
  if (d.image) options.image = d.image;
  e.waitUntil(self.registration.showNotification(titre, options));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const cible = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (liste) => {
    for (const c of liste) {
      if (c.url.startsWith(self.registration.scope) && 'focus' in c) {
        try { await c.focus(); if ('navigate' in c) await c.navigate(cible); return; } catch (_) { /* on ouvre une fenêtre */ }
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(cible);
  }));
});
