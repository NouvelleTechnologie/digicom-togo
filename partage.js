// partage.js
// Lien de partage d'un produit : GET /partage/:id
// Les robots de WhatsApp, Facebook, Telegram... lisent les balises Open Graph de cette page et affichent
// la PHOTO du produit (au lieu du logo de la boutique). Les personnes, elles, sont redirigées aussitôt
// vers la fiche du produit dans la boutique.

const SHOP_PAR_DEFAUT = 'https://nouvelletechnologie.github.io/digicom-togo/';

const esc = (valeur) => String(valeur ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const fcfa = (n) => `${(Number(n) || 0).toLocaleString('fr-FR')} F`;
const millis = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v ? new Date(v).getTime() || 0 : 0);

function prixEffectif(p) {
  const promoValide = p.prixPromo > 0 && (!p.promoFin || millis(p.promoFin) > Date.now());
  return promoValide ? p.prixPromo : p.prix;
}

export function construirePage({ produit, id, urlPage, shopUrl }) {
  const boutique = shopUrl.endsWith('/') ? shopUrl : `${shopUrl}/`;
  const cible = produit ? `${boutique}#/p/${encodeURIComponent(id)}` : boutique;
  const logo = `${boutique}icon-512.png`;

  let titre = 'Boutique DigiCom Togo';
  let description = 'La boutique en ligne du Togo : produits locaux, paiement mobile, livraison suivie en direct.';
  let image = logo;

  if (produit) {
    const premiere = produit.images?.[0]?.url;
    if (typeof premiere === 'string' && /^https:\/\//i.test(premiere)) image = premiere;
    titre = `${produit.nom} – ${fcfa(prixEffectif(produit))}`;
    const morceaux = [produit.categorie, produit.abonneNom ? `par ${produit.abonneNom}` : '']
      .filter(Boolean).join(' · ');
    const extrait = String(produit.description || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    description = [morceaux, extrait].filter(Boolean).join(' — ') || description;
  }

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titre)} | DigiCom Togo</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="noindex">
<meta property="og:type" content="${produit ? 'product' : 'website'}">
<meta property="og:site_name" content="DigiCom Togo">
<meta property="og:locale" content="fr_FR">
<meta property="og:title" content="${esc(titre)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(urlPage)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:alt" content="${esc(produit ? produit.nom : 'DigiCom Togo')}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(titre)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(image)}">
</head>
<body style="font-family:system-ui,sans-serif;padding:24px">
<p>Ouverture de la boutique DigiCom Togo…</p>
<p><a href="${esc(cible)}">Cliquez ici si rien ne se passe</a></p>
<script>location.replace(${JSON.stringify(cible).replace(/</g, '\\u003c')});</script>
</body>
</html>`;
}

export function enregistrerRoutePartage(app, obtenirDb, { shopUrl = process.env.SHOP_URL || SHOP_PAR_DEFAUT, journal = console } = {}) {
  const cache = new Map(); // id -> { t, page }
  const appels = new Map(); // ip -> { debut, n }

  app.get('/partage/:id', async (req, res) => {
    // Limite simple par adresse IP : 60 pages par minute.
    const ip = req.ip || 'inconnue';
    const maintenant = Date.now();
    const e = appels.get(ip);
    if (!e || maintenant - e.debut > 60000) appels.set(ip, { debut: maintenant, n: 1 });
    else if (++e.n > 60) return res.status(429).type('text').send('Trop de demandes. Réessayez dans une minute.');
    if (appels.size > 5000) for (const [cle, v] of appels) if (maintenant - v.debut > 60000) appels.delete(cle);

    const id = String(req.params.id || '');
    const urlPage = `${req.protocol}://${req.get('host')}/partage/${encodeURIComponent(id)}`;
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex' });

    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
      return res.send(construirePage({ produit: null, id, urlPage, shopUrl }));
    }

    const enCache = cache.get(id);
    if (enCache && maintenant - enCache.t < 60000) return res.send(enCache.page);

    let produit = null;
    try {
      const db = obtenirDb();
      if (db) {
        const snap = await db.collection('produits').doc(id).get();
        if (snap.exists) {
          const donnees = snap.data();
          if (donnees.actif !== false && (donnees.statut === undefined || donnees.statut === 'valide')) produit = donnees;
        }
      }
    } catch (error) {
      journal.error('partage : lecture du produit impossible :', error?.message || error);
    }

    const page = construirePage({ produit, id, urlPage, shopUrl });
    if (cache.size > 500) cache.clear();
    cache.set(id, { t: maintenant, page });
    return res.send(page);
  });
}
