import assert from 'node:assert/strict';
import { construirePage, enregistrerRoutePartage } from '../partage.js';

const SHOP = 'https://exemple.github.io/boutique/';
let ok = 0;
const cas = async (nom, fn) => { await fn(); ok += 1; console.log(`OK  ${nom}`); };

await cas('La page contient la photo du produit (pas le logo) dans og:image', async () => {
  const page = construirePage({
    produit: { nom: 'Igname <fraîche>', prix: 2500, categorie: 'Alimentation', abonneNom: 'MAWUENA', description: 'Belle igname\nde Kpalimé', images: [{ url: 'https://stockage.test/photo.jpg?a=1&b=2' }] },
    id: 'abc123', urlPage: 'https://srv.test/partage/abc123', shopUrl: SHOP
  });
  assert.match(page, /property="og:image" content="https:\/\/stockage\.test\/photo\.jpg\?a=1&amp;b=2"/);
  assert.doesNotMatch(page, /icon-512/);
  assert.match(page, /og:title" content="Igname &lt;fraîche&gt; – 2[\s\u202f\u00a0]500 F"/);
  assert.match(page, /location\.replace\("https:\/\/exemple\.github\.io\/boutique\/#\/p\/abc123"\)/);
  assert.match(page, /twitter:card" content="summary_large_image"/);
});

await cas('Produit sans photo https : retour au logo de la boutique', async () => {
  const page = construirePage({ produit: { nom: 'X', prix: 100, images: [{ url: 'http://pas-https/x.jpg' }] }, id: 'a', urlPage: 'u', shopUrl: SHOP });
  assert.match(page, /og:image" content="https:\/\/exemple\.github\.io\/boutique\/icon-512\.png"/);
});

await cas('Prix promo valide pris en compte', async () => {
  const page = construirePage({ produit: { nom: 'X', prix: 1000, prixPromo: 800 }, id: 'a', urlPage: 'u', shopUrl: SHOP });
  assert.match(page, /X – 800 F/);
});

function simulerRoute(db) {
  let gestionnaire;
  enregistrerRoutePartage({ get: (_chemin, h) => { gestionnaire = h; } }, () => db, { shopUrl: SHOP, journal: { error() {}, log() {} } });
  return async (id, ip = '1.1.1.1') => {
    const res = { code: 200, corps: '', set() {}, status(c) { this.code = c; return this; }, type() { return this; }, send(c) { this.corps = c; return this; } };
    await gestionnaire({ params: { id }, ip, protocol: 'https', get: () => 'srv.test' }, res);
    return res;
  };
}

await cas('Route : produit trouvé -> page avec sa photo', async () => {
  const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ nom: 'Maïs', prix: 500, images: [{ url: 'https://s.test/m.jpg' }] }) }) }) }) };
  const r = await simulerRoute(db)('produit1');
  assert.match(r.corps, /s\.test\/m\.jpg/);
});

await cas('Route : produit inactif ou introuvable -> page générique (logo), jamais d’erreur', async () => {
  const inactif = { collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ nom: 'Caché', actif: false }) }) }) }) };
  const r1 = await simulerRoute(inactif)('p2');
  assert.doesNotMatch(r1.corps, /Caché/);
  const panne = { collection: () => { throw new Error('Firestore KO'); } };
  const r2 = await simulerRoute(panne)('p3');
  assert.equal(r2.code, 200);
  assert.match(r2.corps, /icon-512/);
});

await cas('Route : identifiant invalide refusé sans lecture Firestore', async () => {
  let lu = false;
  const db = { collection: () => { lu = true; return {}; } };
  const r = await simulerRoute(db)('../../etc/passwd');
  assert.equal(lu, false);
  assert.match(r.corps, /icon-512/);
});

await cas('Route : limite de 60 pages par minute et par adresse', async () => {
  const appeler = simulerRoute(null);
  let dernier;
  for (let i = 0; i < 61; i += 1) dernier = await appeler('x', '9.9.9.9');
  assert.equal(dernier.code, 429);
});

console.log(`\n${ok} tests réussis.`);
