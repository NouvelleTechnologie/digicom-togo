// notifications.js
// Alertes « nouveau produit » : le serveur surveille la collection `produits` et envoie une notification
// push (Firebase Cloud Messaging) à tous les appareils abonnés au sujet « nouveaux-produits ».
//  - POST /api/notifications/subscribe : abonne un appareil (jeton FCM envoyé par la boutique).
//  - demarrerAlertes() : détecte les produits mis en ligne et envoie UNE notification par lot.
// Chaque produit annoncé est marqué dans la collection `alertes_envoyees` (réservée au serveur) :
// aucun doublon, même si le serveur redémarre ou s'il y a plusieurs instances.

export const SUJET = 'nouveaux-produits';
const SHOP_PAR_DEFAUT = 'https://nouvelletechnologie.github.io/digicom-togo/';

const millis = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v ? new Date(v).getTime() || 0 : 0);
const fcfa = (n) => `${(Number(n) || 0).toLocaleString('fr-FR')} F`;

function prixEffectif(p) {
  const promoValide = p.prixPromo > 0 && (!p.promoFin || millis(p.promoFin) > Date.now());
  return promoValide ? p.prixPromo : p.prix;
}

// Même règle de visibilité que la boutique (actif, validé, abonnement ou lien partenaire), avec du stock.
export function produitEnLigne(p, maintenant = Date.now()) {
  if (!p || p.actif === false) return false;
  if (p.statut !== undefined && p.statut !== 'valide') return false;
  if (p.partenaire === true && /^https:\/\//i.test(String(p.lienAffilie || '').trim())) return true;
  return millis(p.abonneFin) > maintenant && Number(p.stock) > 0;
}

export function estRecent(p, ageMaxMs, maintenant = Date.now()) {
  const t = millis(p && p.createdAt);
  return t > 0 && maintenant - t <= ageMaxMs;
}

// produits : [{ id, ...données }]. Toutes les valeurs de `data` sont des chaînes (exigence de FCM).
export function construireMessage(produits, shopUrl = SHOP_PAR_DEFAUT) {
  if (!Array.isArray(produits) || !produits.length) return null;
  const boutique = shopUrl.endsWith('/') ? shopUrl : `${shopUrl}/`;
  const nom = (p) => String(p.nom || 'Nouveau produit').replace(/\s+/g, ' ').trim().slice(0, 80);

  if (produits.length === 1) {
    const p = produits[0];
    const photo = p.images && p.images[0] && p.images[0].url;
    const data = {
      titre: '🆕 Nouveau sur DigiCom Togo',
      corps: `${nom(p)} – ${fcfa(prixEffectif(p))}${p.abonneNom ? ` · ${String(p.abonneNom).slice(0, 40)}` : ''}`,
      url: `${boutique}#/p/${encodeURIComponent(p.id)}`,
      tag: `np-${p.id}`
    };
    if (typeof photo === 'string' && /^https:\/\//i.test(photo)) data.image = photo;
    return { data };
  }

  const noms = produits.slice(0, 3).map(nom).join(', ');
  return {
    data: {
      titre: `🆕 ${produits.length} nouveaux produits`,
      corps: `${noms}${produits.length > 3 ? '…' : ''}`,
      url: boutique,
      tag: 'np-lot'
    }
  };
}

export function demarrerAlertes({
  db,
  messaging,
  shopUrl = process.env.SHOP_URL || SHOP_PAR_DEFAUT,
  journal = console,
  delaiMs = 20000,
  ageMaxMs = 24 * 3600 * 1000,
  reessaiMs = 30000,
  maintenant = () => Date.now()
}) {
  const enAttente = new Map(); // id -> données du produit, en attendant le prochain envoi
  const deja = new Set(); // identifiants déjà traités par ce processus
  let minuteur = null;
  let arret = false;
  let desabonner = null;
  let premierPassage = true;
  let premierDemarrage = false;

  const marqueurs = () => db.collection('alertes_envoyees');
  const dejaAnnonce = (e) => e && (e.code === 6 || /ALREADY_EXISTS/i.test(String(e.message || '')));

  async function envoyerLot() {
    minuteur = null;
    const lot = [...enAttente.entries()].map(([id, data]) => ({ id, ...data }));
    enAttente.clear();
    const aEnvoyer = [];
    for (const p of lot) {
      deja.add(p.id);
      try {
        // create() échoue si le marqueur existe : c'est ce qui évite tout doublon.
        await marqueurs().doc(p.id).create({ produitId: p.id, nom: String(p.nom || '').slice(0, 120), envoyeLe: new Date() });
        aEnvoyer.push(p);
      } catch (e) {
        if (!dejaAnnonce(e)) journal.error('alertes : marquage impossible pour', p.id, e && e.message ? e.message : e);
      }
    }
    const message = construireMessage(aEnvoyer, shopUrl);
    if (!message) return;
    try {
      const idMessage = await messaging.send({
        topic: SUJET,
        data: message.data,
        webpush: { headers: { TTL: '86400', Urgency: 'normal' } }
      });
      journal.log(`alertes : ${aEnvoyer.length} produit(s) annoncé(s) (${idMessage})`);
    } catch (e) {
      journal.error('alertes : envoi impossible :', e && e.message ? e.message : e);
      // On retire les marqueurs : l'annonce sera retentée au prochain passage (si le produit est encore récent).
      await Promise.all(aEnvoyer.map((p) => { deja.delete(p.id); return marqueurs().doc(p.id).delete().catch(() => {}); }));
    }
  }

  async function amorcer(candidats) {
    // Tout premier démarrage : on marque l'existant sans envoyer, pour ne pas annoncer d'anciens produits.
    for (const [id, p] of candidats) {
      deja.add(id);
      await marqueurs().doc(id).create({ produitId: id, nom: String(p.nom || '').slice(0, 120), envoyeLe: new Date(), amorce: true }).catch(() => {});
    }
  }

  function ecouter() {
    if (arret) return;
    desabonner = db.collection('produits').onSnapshot(
      (snap) => {
        const candidats = new Map();
        const t = maintenant();
        for (const ch of snap.docChanges()) {
          if (ch.type === 'removed' || deja.has(ch.doc.id) || enAttente.has(ch.doc.id)) continue;
          const p = ch.doc.data();
          if (produitEnLigne(p, t) && estRecent(p, ageMaxMs, t)) candidats.set(ch.doc.id, p);
        }
        if (premierPassage) {
          premierPassage = false;
          if (premierDemarrage) { amorcer(candidats).catch(() => {}); return; }
        }
        for (const [id, p] of candidats) enAttente.set(id, p);
        if (enAttente.size && !minuteur) minuteur = setTimeout(() => { envoyerLot().catch((e) => journal.error('alertes :', e && e.message ? e.message : e)); }, delaiMs);
      },
      (e) => {
        journal.error('alertes : écoute des produits interrompue :', e && e.message ? e.message : e);
        desabonner = null;
        premierPassage = false;
        if (!arret) setTimeout(ecouter, reessaiMs);
      }
    );
  }

  const pret = (async () => {
    try {
      const vide = (await marqueurs().limit(1).get()).empty;
      premierDemarrage = vide;
    } catch (e) {
      journal.error('alertes : lecture des marqueurs impossible :', e && e.message ? e.message : e);
    }
    ecouter();
  })();

  return {
    pret,
    arreter() {
      arret = true;
      if (minuteur) clearTimeout(minuteur);
      if (typeof desabonner === 'function') desabonner();
    }
  };
}

const ipClient = (req) => String((req.get('x-forwarded-for') || '').split(',')[0] || req.ip || 'inconnue').trim();

export function enregistrerRouteAbonnement(app, obtenirMessaging, { journal = console } = {}) {
  const appels = new Map(); // ip -> { debut, n }

  app.post('/api/notifications/subscribe', async (req, res) => {
    // Limite simple : 30 abonnements par heure et par adresse IP.
    const ip = ipClient(req);
    const t = Date.now();
    const e = appels.get(ip);
    if (!e || t - e.debut > 3600000) appels.set(ip, { debut: t, n: 1 });
    else if (++e.n > 30) return res.status(429).json({ error: 'Trop de demandes. Réessayez plus tard.', retryable: true });
    if (appels.size > 5000) for (const [cle, v] of appels) if (t - v.debut > 3600000) appels.delete(cle);

    const token = req.body && req.body.token;
    if (typeof token !== 'string' || token.length < 50 || token.length > 4096 || !/^[A-Za-z0-9_:.\-]+$/.test(token)) {
      return res.status(400).json({ error: 'Jeton de notification invalide.' });
    }
    const messaging = obtenirMessaging();
    if (!messaging) return res.status(503).json({ error: 'Alertes non configurées sur le serveur.', retryable: false });

    try {
      const r = await messaging.subscribeToTopic(token, SUJET);
      if (r && r.failureCount > 0) return res.status(400).json({ error: 'Appareil non reconnu pour les alertes.' });
      return res.json({ ok: true });
    } catch (err) {
      journal.error('abonnement aux alertes :', err && err.message ? err.message : err);
      return res.status(502).json({ error: 'Abonnement impossible pour le moment. Réessayez.', retryable: true });
    }
  });
}
