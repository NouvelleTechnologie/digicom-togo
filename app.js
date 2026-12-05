import React, { useState, useEffect, useRef, useContext, createContext } from 'react';
import { createRoot } from 'react-dom/client';
import htm from 'htm';
import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import { getFirestore, collection, doc, getDoc, setDoc, onSnapshot, updateDoc, query, where, writeBatch, increment, serverTimestamp } from 'firebase/firestore';
import { firebaseConfig, FRAIS, CATS, PAY, ETAPES, SHARE_BASE, POPULAIRE_MIN, SERVER_URL, VAPID_KEY, PUB_DEFILEMENT_MS } from './config.js';

const html = htm.bind(React.createElement);
const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
const db = getFirestore(fb, 'default');

// ---------- utilitaires ----------
const fcfa = (n) => (Number(n) || 0).toLocaleString('fr-FR') + ' F';
const ms = (v) => (v && v.toMillis ? v.toMillis() : v ? new Date(v).getTime() : 0);
const normTel = (s) => { let d = String(s).replace(/\D/g, ''); if (d.startsWith('228') && d.length > 8) d = d.slice(3); return d; };
const telMail = (d) => `228${d}@digicom.tg`; // le numéro sert d'identifiant
const prixEff = (p) => (p.prixPromo > 0 && (!p.promoFin || ms(p.promoFin) > Date.now()) ? p.prixPromo : p.prix);
const enPromo = (p) => prixEff(p) < p.prix;
const lienOk = (p) => p.partenaire === true && typeof p.lienAffilie === 'string' && /^https:\/\//i.test(p.lienAffilie.trim());
const visible = (p) => p.actif !== false && (p.statut === undefined || p.statut === 'valide') && (lienOk(p) || ms(p.abonneFin) > Date.now());
const go = (p) => { location.hash = p; };
// Mise en avant : une commande pèse 3 fois plus qu'un « j'aime ».
const nbLikes = (p) => Math.max(0, Number(p.likes) || 0);
const nbVendus = (p) => Math.max(0, Number(p.vendus) || 0);
const score = (p) => nbLikes(p) + 3 * nbVendus(p);
const noteTxt = (n) => n.toFixed(1).replace('.', ',');
// Publicités (collection « ads ») : image https obligatoire ; lien https ou interne (#/p/ID, #/b/ID) facultatif.
const lienPubOk = (l) => typeof l === 'string' && /^(https:\/\/|#\/)/.test(l.trim());
const pubActive = (a) => a.actif !== false && /^https:\/\//i.test(String(a.image || '').trim()) && (!a.debut || ms(a.debut) <= Date.now()) && (!a.fin || ms(a.fin) > Date.now());
// Alertes « nouveau produit » : notification du système (si autorisée et si la boutique n'est pas au premier plan).
const alertesPossibles = () => typeof Notification !== 'undefined' && 'serviceWorker' in navigator;
const notifier = async (titre, corps, lien, tag, image) => {
  try {
    if (!alertesPossibles() || Notification.permission !== 'granted' || document.visibilityState === 'visible') return;
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(titre, { body: corps, icon: './icon-192.png', badge: './icon-192.png', tag, data: { url: lien }, ...(image ? { image } : {}) });
  } catch (e) { console.warn('Notification non affichée :', e?.message || e); }
};
// Notifications push (appli fermée) : jeton Firebase Cloud Messaging envoyé au serveur DigiCom, qui l'abonne aux alertes.
async function abonnerPush() {
  if (!VAPID_KEY || !SERVER_URL || !alertesPossibles() || Notification.permission !== 'granted') return false;
  const m = await import('firebase/messaging');
  if (!(await m.isSupported())) return false;
  const reg = await navigator.serviceWorker.ready;
  const token = await m.getToken(m.getMessaging(fb), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) return false;
  let connu = '';
  try { connu = localStorage.getItem('dc_push_token') || ''; } catch {}
  if (connu === token) return true;
  const r = await fetch(SERVER_URL.replace(/\/+$/, '') + '/api/notifications/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
  if (!r.ok) throw new Error('Abonnement refusé par le serveur (' + r.status + ')');
  try { localStorage.setItem('dc_push_token', token); } catch {}
  return true;
}
const erreur = (e) => {
  const c = e?.code || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found')) return 'Numéro ou mot de passe incorrect.';
  if (c.includes('email-already-in-use')) return 'Ce numéro a déjà un compte. Connecte-toi.';
  if (c.includes('weak-password')) return 'Mot de passe trop court (6 caractères minimum).';
  if (c.includes('network')) return 'Pas de connexion internet.';
  if (c.includes('permission-denied')) return 'Action refusée. Réessaie ou contacte le support.';
  return e?.message || 'Une erreur est survenue.';
};
const useHash = () => {
  const [h, setH] = useState(location.hash.slice(1) || '/');
  useEffect(() => { const f = () => { setH(location.hash.slice(1) || '/'); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return h;
};
const useLive = (mk, deps) => {
  const [d, setD] = useState(null);
  useEffect(() => { const q = mk(); if (!q) { setD([]); return; } return onSnapshot(q, (s) => setD(s.docs.map((x) => ({ id: x.id, ...x.data() }))), (e) => { console.error(e); setD([]); }); }, deps);
  return d;
};

// ---------- contexte ----------
const Ctx = createContext(null);
const useC = () => useContext(Ctx);

function App() {
  const hash = useHash();
  const [sess, setSess] = useState({ user: null, profile: null, ready: false, err: '' });
  const [cart, setCart] = useState(() => { try { return JSON.parse(localStorage.getItem('dc_panier')) || []; } catch { return []; } });
  useEffect(() => { try { localStorage.setItem('dc_panier', JSON.stringify(cart)); } catch {} }, [cart]);

  const charger = async (u) => {
    if (!u) { setSess({ user: null, profile: null, ready: true, err: '' }); return; }
    try {
      const s = await getDoc(doc(db, 'users', u.uid));
      if (!s.exists() || s.data().role !== 'acheteur' || s.data().actif === false) {
        await signOut(auth);
        setSess({ user: null, profile: null, ready: true, err: "Ce compte ne peut pas utiliser cette application (équipe : utilise DigiCom Pro)." });
        return;
      }
      setSess({ user: u, profile: { uid: u.uid, ...s.data() }, ready: true, err: '' });
    } catch (e) { setSess({ user: null, profile: null, ready: true, err: erreur(e) }); }
  };
  useEffect(() => onAuthStateChanged(auth, (u) => { if (!window.__ins) charger(u); }), []);

  const produitsBruts = useLive(() => collection(db, 'produits'), []);
  const produits = (produitsBruts || []).filter(visible).sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
  const favDoc = useLive(() => (sess.user ? query(collection(db, 'favoris'), where('uid', '==', sess.user.uid)) : null), [sess.user?.uid]);
  const favs = favDoc && favDoc[0] ? favDoc[0].ids || [] : [];

  // Notes des producteurs (collection « notes », lecture publique) : moyenne par producteur.
  const avis = useLive(() => collection(db, 'notes'), []) || [];
  const statsNotes = {};
  avis.forEach((n) => { const s = statsNotes[n.abonneId] || (statsNotes[n.abonneId] = { somme: 0, n: 0 }); s.somme += Number(n.note) || 0; s.n += 1; });
  const noteDe = (id) => (statsNotes[id] && statsNotes[id].n ? { moy: statsNotes[id].somme / statsNotes[id].n, n: statsNotes[id].n } : null);

  // Publicités gérées depuis la collection « ads » (voir LISEZ-MOI-BOUTIQUE.md).
  const pubsBrutes = useLive(() => collection(db, 'ads'), []);
  const pubs = (pubsBrutes || []).filter(pubActive).sort((a, b) => (Number(a.ordre) || 0) - (Number(b.ordre) || 0));

  // Nouveautés : produits mis en ligne depuis la dernière visite (la toute première visite sert de point de départ).
  const [vuLe, setVuLe] = useState(() => { try { return Number(localStorage.getItem('dc_vu_produits')) || 0; } catch { return 0; } });
  const marquerVu = () => { const t = Date.now(); try { localStorage.setItem('dc_vu_produits', String(t)); } catch {} setVuLe(t); };
  useEffect(() => { if (produitsBruts !== null && !vuLe) marquerVu(); }, [produitsBruts === null]);
  const nouveaux = vuLe ? produits.filter((p) => ms(p.createdAt) > vuLe && (lienOk(p) || p.stock > 0)) : [];
  const nouvIds = new Set(nouveaux.map((p) => p.id));

  // Pendant que la boutique est ouverte : alerte dès qu'un produit apparaît en direct.
  const connus = useRef(null);
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (produitsBruts === null) return;
    const ids = new Set(produits.map((p) => p.id));
    if (connus.current === null) { connus.current = ids; return; }
    const frais = produits.filter((p) => !connus.current.has(p.id) && ms(p.createdAt) > Date.now() - 30 * 60 * 1000 && (lienOk(p) || p.stock > 0));
    connus.current = ids;
    if (!frais.length) return;
    const un = frais.length === 1 ? frais[0] : null;
    const texte = un ? un.nom + ' vient d’arriver' : frais.length + ' nouveaux produits viennent d’arriver';
    const lien = un ? '#/p/' + un.id : '#/';
    setToast({ texte, lien });
    notifier('🆕 Nouveau sur DigiCom Togo', texte, lien, un ? 'np-' + un.id : 'np-lot', un?.images?.[0]?.url);
  }, [produitsBruts]);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 9000); return () => clearTimeout(t); }, [toast]);

  // Produits mis en avant : les mieux classés par likes + commandes (au moins POPULAIRE_MIN).
  const populaires = produits.filter((p) => score(p) >= POPULAIRE_MIN && (lienOk(p) || p.stock > 0)).sort((a, b) => score(b) - score(a)).slice(0, 8);
  const popIds = new Set(populaires.map((p) => p.id));

  const toggleFav = async (id) => {
    if (!sess.user) return go('/compte');
    const aime = favs.includes(id);
    const ids = aime ? favs.filter((x) => x !== id) : [...favs, id];
    try { await setDoc(doc(db, 'favoris', sess.user.uid), { uid: sess.user.uid, ids }); } catch (e) { console.error(e); alert(erreur(e)); return; }
    // Compteur public de « j'aime » : un échec (règles Firestore pas encore mises à jour) ne gêne pas le favori.
    updateDoc(doc(db, 'produits', id), { likes: increment(aime ? -1 : 1) }).catch((e) => console.warn('Compteur de likes non mis à jour :', e?.code || e));
  };
  const ajouter = (p, q = 1) => setCart((l) => {
    const ex = l.find((i) => i.id === p.id);
    if (ex) return l.map((i) => (i.id === p.id ? { ...i, qte: Math.min(p.stock, i.qte + q) } : i));
    return [...l, { id: p.id, nom: p.nom, image: p.images?.[0]?.url || '', qte: Math.min(p.stock, q), abonneId: p.abonneId, abonneNom: p.abonneNom || '' }];
  });
  const nbPanier = cart.reduce((s, i) => s + i.qte, 0);
  const v = { ...sess, charger: () => charger(auth.currentUser), produits, favs, toggleFav, cart, setCart, ajouter, populaires, popIds, noteDe, avis, pubs, nouveaux, nouvIds, marquerVu };

  let page;
  const [, r, a] = hash.split('/');
  if (!sess.ready || produitsBruts === null) page = html`<div className="plein"><div className="spin" /></div>`;
  else if (r === 'p') page = html`<${Produit} id=${a} />`;
  else if (r === 'b') page = html`<${Boutique} id=${a} />`;
  else if (r === 'favoris') page = html`<${Favoris} />`;
  else if (r === 'panier') page = html`<${Panier} />`;
  else if (r === 'commandes') page = html`<${Commandes} />`;
  else if (r === 'c') page = html`<${Suivi} id=${a} />`;
  else if (r === 'compte') page = html`<${Compte} />`;
  else page = html`<${Accueil} />`;

  const Tab = (p, ico, label, key) => html`<a href=${'#/' + p} className=${(r || '') === key ? 'on' : ''}><b>${ico}</b>${label}</a>`;
  return html`<${Ctx.Provider} value=${v}>
    <div className="app">
      <header className="hero">
        <div className="marque"><b>DigiCom Togo</b> <small>· la boutique du Togo</small></div>
        <nav className="tabbar" aria-label="Navigation principale">
          ${Tab('', '🏠', 'Accueil', '')}${Tab('favoris', '♥', 'Favoris', 'favoris')}${Tab('panier', '🛒', 'Panier' + (nbPanier ? ` (${nbPanier})` : ''), 'panier')}${Tab('commandes', '📦', 'Commandes', 'commandes')}${Tab('compte', '👤', 'Compte', 'compte')}
        </nav>
      </header>
      ${toast && html`<div className="toast" role="status"><a href=${toast.lien} onClick=${() => setToast(null)}>🆕 ${toast.texte} · Voir</a><button type="button" aria-label="Fermer" onClick=${() => setToast(null)}>✕</button></div>`}
      <main className="page">${page}</main>
    </div><//>`;
}

// ---------- éléments ----------
const Prix = ({ p }) => html`<span className="prix">${fcfa(prixEff(p))}</span>${enPromo(p) && html`<span className="barre">${fcfa(p.prix)}</span>`}`;
const Etoiles = ({ note }) => html`<span className="note-v" title=${noteTxt(note.moy) + ' sur 5 (' + note.n + ' avis)'}>★ ${noteTxt(note.moy)} <small>(${note.n})</small></span>`;

const Carte = ({ p }) => {
  const { favs, toggleFav, popIds, noteDe, nouvIds } = useC();
  const nt = lienOk(p) ? null : noteDe(p.abonneId);
  const l = nbLikes(p), v = nbVendus(p);
  return html`<div className="prod">
    <div className="badges">${!lienOk(p) && p.stock <= 0 && html`<span className="epuise">Épuisé</span>`}${(lienOk(p) || p.stock > 0) && enPromo(p) && html`<span className="promo-b">Promo</span>`}${popIds.has(p.id) && html`<span className="pop-b">🔥 Populaire</span>`}${nouvIds.has(p.id) && html`<span className="new-b">🆕 Nouveau</span>`}</div>
    <button className="coeur" onClick=${() => toggleFav(p.id)} aria-label="Favori">${favs.includes(p.id) ? '❤️' : '🤍'}</button>
    <a href=${'#/p/' + p.id} style=${{ color: 'inherit', textDecoration: 'none' }}>
      ${p.images?.[0]?.url ? html`<img src=${p.images[0].url} alt=${p.nom} loading="lazy" />` : html`<div className="vignette" />`}
      <div className="inf"><b>${p.nom}</b><${Prix} p=${p} /><br /><small className="gris">${lienOk(p) ? 'Offre partenaire' : p.abonneNom}</small>${nt && html` <${Etoiles} note=${nt} />`}
        ${(l > 0 || v > 0) && html`<small className="stats">${l > 0 ? '♥ ' + l : ''}${l > 0 && v > 0 ? ' · ' : ''}${v > 0 ? '🛒 ' + v + ' vendu' + (v > 1 ? 's' : '') : ''}</small>`}</div>
    </a></div>`;
};

// Note du producteur : réservée aux acheteurs dont la commande a été livrée (une note par acheteur et par producteur, modifiable).
function NoterProducteur({ abonneId, abonneNom, autorise }) {
  const { user, profile } = useC();
  const [note, setNote] = useState(0);
  const [com, setCom] = useState('');
  const [etat, setEtat] = useState({ t: '', m: '' });
  const [busy, setBusy] = useState(false);
  const idDoc = user ? user.uid + '_' + abonneId : '';
  useEffect(() => {
    if (!user || !abonneId) return undefined;
    let vivant = true;
    getDoc(doc(db, 'notes', idDoc)).then((s) => { if (vivant && s.exists()) { setNote(Number(s.data().note) || 0); setCom(s.data().commentaire || ''); } }).catch(() => {});
    return () => { vivant = false; };
  }, [idDoc]);
  if (!user || !autorise) return null;
  const envoyer = async () => {
    if (note < 1) return setEtat({ t: 'err', m: 'Choisis une note de 1 à 5 étoiles.' });
    setBusy(true); setEtat({ t: '', m: '' });
    try {
      await setDoc(doc(db, 'notes', idDoc), { acheteurId: user.uid, acheteurNom: String(profile?.nom || '').split(' ')[0].slice(0, 30), abonneId, abonneNom: abonneNom || '', note, commentaire: com.trim().slice(0, 200), updatedAt: serverTimestamp() });
      setEtat({ t: 'ok', m: 'Merci ! Ta note est enregistrée.' });
    } catch (e) { setEtat({ t: 'err', m: erreur(e) }); }
    setBusy(false);
  };
  return html`<div className="carte"><b>⭐ Note ${abonneNom || 'le producteur'}</b>
    <div className="etoiles-choix" role="radiogroup" aria-label="Note de 1 à 5 étoiles">${[1, 2, 3, 4, 5].map((n) => html`<button type="button" key=${n} className=${n <= note ? 'on' : ''} role="radio" aria-checked=${n === note} aria-label=${n + (n > 1 ? ' étoiles' : ' étoile')} onClick=${() => setNote(n)}>★</button>`)}</div>
    <label>Commentaire (facultatif)</label><textarea value=${com} maxLength="200" onChange=${(e) => setCom(e.target.value)} placeholder="Qualité, fraîcheur, ponctualité…" />
    ${etat.m && html`<p className=${'alerte ' + etat.t}>${etat.m}</p>`}
    <button type="button" className="btn plein-l" disabled=${busy} onClick=${envoyer}>${busy ? 'Envoi…' : 'Enregistrer ma note'}</button></div>`;
}

// Bannières publicitaires : défilement automatique, étiquette « Publicité » toujours visible.
function Pubs() {
  const { pubs } = useC();
  const [i, setI] = useState(0);
  const [pause, setPause] = useState(false);
  const n = pubs.length;
  useEffect(() => { if (n < 2 || pause) return undefined; const t = setInterval(() => setI((x) => (x + 1) % n), PUB_DEFILEMENT_MS); return () => clearInterval(t); }, [n, pause]);
  if (!n) return null;
  const a = pubs[Math.min(i, n - 1)];
  const lien = lienPubOk(a.lien) ? a.lien.trim() : '';
  const contenu = html`<img src=${a.image.trim()} alt=${a.titre || 'Publicité'} /><span className="pub-etiq">Publicité</span>${(a.titre || a.texte) && html`<div className="pub-txt">${a.titre && html`<b>${a.titre}</b>`}${a.texte && html`<span>${a.texte}</span>`}</div>`}`;
  return html`<section className="pubs" aria-label="Publicité" onMouseEnter=${() => setPause(true)} onMouseLeave=${() => setPause(false)}>
    ${!lien ? html`<div className="pub">${contenu}</div>`
      : lien.startsWith('#/') ? html`<a className="pub" href=${lien}>${contenu}</a>`
      : html`<a className="pub" href=${lien} target="_blank" rel="sponsored nofollow noopener">${contenu}</a>`}
    ${n > 1 && html`<div className="pub-pts">${pubs.map((x, k) => html`<button key=${x.id} type="button" className=${k === Math.min(i, n - 1) ? 'on' : ''} aria-label=${'Publicité ' + (k + 1)} onClick=${() => setI(k)} />`)}</div>`}
  </section>`;
}

// Proposition d'activer les alertes « nouveau produit » (jamais de demande automatique : un geste de l'utilisateur est requis).
function CarteAlertes() {
  const [etat, setEtat] = useState(() => (alertesPossibles() ? Notification.permission : 'non'));
  const [ferme, setFerme] = useState(() => { try { const t = Number(localStorage.getItem('dc_alertes_ferme')); return !!t && Date.now() - t < 14 * 864e5; } catch { return false; } });
  const [msg, setMsg] = useState('');
  useEffect(() => { if (etat === 'granted') abonnerPush().catch((e) => console.warn('Alertes push non activées :', e?.message || e)); }, [etat]);
  if (etat === 'non' || etat === 'denied') return null;
  if (etat === 'granted') return msg ? html`<p className="alerte ok">${msg}</p>` : null;
  if (ferme) return null;
  const activer = async () => {
    try {
      const r = await Notification.requestPermission();
      setEtat(r);
      if (r === 'granted') setMsg(VAPID_KEY && SERVER_URL ? 'Alertes activées : tu seras prévenu à chaque nouveau produit.' : 'Alertes activées : tu seras prévenu des nouveaux produits tant que DigiCom reste ouvert.');
    } catch (e) { setMsg('Impossible d’activer les alertes sur cet appareil.'); }
  };
  const fermer = () => { try { localStorage.setItem('dc_alertes_ferme', String(Date.now())); } catch {} setFerme(true); };
  return html`<div className="carte alertes"><span>🔔 Reçois une alerte à chaque nouveau produit.</span><div><button type="button" className="btn mini" onClick=${activer}>Activer</button><button type="button" className="btn mini gris-b" aria-label="Plus tard" onClick=${fermer}>✕</button></div></div>`;
}

function Accueil() {
  const { produits, populaires, nouveaux, marquerVu } = useC();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const liste = produits.filter((p) => (!cat || p.categorie === cat) && (!q || (p.nom + ' ' + (p.description || '')).toLowerCase().includes(q.toLowerCase())));
  const offres = produits.filter((p) => enPromo(p) && (lienOk(p) || p.stock > 0));
  const sections = !q && !cat;
  return html`<div>
    <input placeholder="Rechercher un produit…" value=${q} onChange=${(e) => setQ(e.target.value)} />
    <div className="chips">${['', ...CATS].map((c) => html`<button key=${c} className=${cat === c ? 'on' : ''} onClick=${() => setCat(c)}>${c || 'Tout'}</button>`)}</div>
    ${sections && html`<${Pubs} />`}
    ${sections && html`<${CarteAlertes} />`}
    ${sections && nouveaux.length > 0 && html`<div className="nouv"><div className="ligne"><h2>🆕 ${nouveaux.length} nouveau${nouveaux.length > 1 ? 'x produits' : ' produit'} en ligne</h2><button type="button" className="btn mini gris-b" onClick=${marquerVu}>Marquer comme vu</button></div><div className="rang">${nouveaux.slice(0, 8).map((p) => html`<${Carte} key=${p.id} p=${p} />`)}</div></div>`}
    ${sections && populaires.length > 0 && html`<h2 style=${{ marginTop: nouveaux.length ? 14 : 0 }}>⭐ Les plus populaires</h2><div className="rang">${populaires.map((p) => html`<${Carte} key=${p.id} p=${p} />`)}</div>`}
    ${sections && offres.length > 0 && html`<h2 style=${{ marginTop: populaires.length ? 14 : 4 }}>🔥 Offres du jour</h2><div className="rang">${offres.map((p) => html`<${Carte} key=${p.id} p=${p} />`)}</div>`}
    ${sections && (populaires.length > 0 || offres.length > 0) && html`<h2 style=${{ marginTop: 14 }}>Tous les produits</h2>`}
    ${!liste.length && html`<p className="vide">Aucun produit trouvé.</p>`}
    <div className="grille">${liste.map((p) => html`<${Carte} key=${p.id} p=${p} />`)}</div></div>`;
}

function Produit({ id }) {
  const { produits, ajouter, favs, toggleFav, cart, popIds, noteDe } = useC();
  const [qte, setQte] = useState(1);
  const [ok, setOk] = useState(false);
  const p = produits.find((x) => x.id === id);
  const photo = useRef(null);
  const urlPhoto = p?.images?.[0]?.url || '';
  // Précharge la photo : le partage natif doit démarrer tout de suite après le clic.
  useEffect(() => {
    photo.current = null;
    if (!urlPhoto || !navigator.canShare) return undefined;
    let vivant = true;
    fetch(urlPhoto, { mode: 'cors' }).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (vivant && b && b.type.startsWith('image/')) photo.current = b; }).catch(() => {});
    return () => { vivant = false; };
  }, [urlPhoto]);
  if (!p) return html`<p className="vide">Produit indisponible.</p>`;
  const aff = lienOk(p);
  const deja = cart.find((i) => i.id === p.id)?.qte || 0;
  const reste = p.stock - deja;
  const nt = aff ? null : noteDe(p.abonneId);
  const l = nbLikes(p), v = nbVendus(p);
  // Lien partagé : si SHARE_BASE est renseigné, l'aperçu du lien (WhatsApp, Facebook…) montre la photo du produit.
  const lien = SHARE_BASE ? SHARE_BASE.replace(/\/+$/, '') + '/partage/' + p.id : `${location.origin}${location.pathname}#/p/${p.id}`;
  const texte = `${p.nom} – ${fcfa(prixEff(p))} sur DigiCom Togo`;
  const wa = 'https://wa.me/?text=' + encodeURIComponent(`${texte} ${lien}`);
  const partager = async () => {
    if (navigator.share) {
      try {
        const b = photo.current;
        if (b) {
          const f = new File([b], 'produit-digicom.' + (b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg'), { type: b.type });
          if (navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: p.nom, text: `${texte}\n${lien}` }); return; }
        }
        await navigator.share({ title: p.nom, text: texte, url: lien });
        return;
      } catch (e) { if (e?.name === 'AbortError') return; }
    }
    window.open(wa, '_blank', 'noopener');
  };
  return html`<div>
    <button className="btn mini gris-b" onClick=${() => history.back()}>← Retour</button>
    <div className="fiche" style=${{ marginTop: 10 }}>
      <div className="fiche-photos"><div className="galerie">${(p.images || []).map((im, i) => html`<img key=${i} src=${im.url} alt=${p.nom} />`)}</div></div>
      <div className="fiche-info">
        <h2>${p.nom}${popIds.has(p.id) && html`<span className="pop-b inline">🔥 Populaire</span>`}</h2>
        <p className="total"><${Prix} p=${p} /></p>
        ${(l > 0 || v > 0) && html`<p><small className="gris">${l > 0 ? '♥ ' + l + ' j’aime' : ''}${l > 0 && v > 0 ? ' · ' : ''}${v > 0 ? '🛒 ' + v + ' commandé' + (v > 1 ? 's' : '') : ''}</small></p>`}
        ${aff ? html`<p><small className="gris">Offre partenaire · ${p.categorie} · prix indicatif, susceptible de varier</small></p>`
          : html`<p><a href=${'#/b/' + p.abonneId}>🏪 ${p.abonneNom}</a>${nt && html` <${Etoiles} note=${nt} />`} · <small className="gris">${p.categorie} · ${p.stock > 0 ? p.stock + ' en stock' : 'épuisé'}</small></p>`}
        <p style=${{ margin: '10px 0', whiteSpace: 'pre-wrap' }}>${p.description}</p>
        ${aff ? html`<a className="btn plein-l" href=${p.lienAffilie.trim()} target="_blank" rel="sponsored nofollow noopener">Voir l'offre sur AliExpress</a>
          <p className="alerte info" style=${{ marginTop: 10 }}>☢️ Lien d'affiliation : DigiCom Togo te donne l'occasion de percevoir une commission chez AliExpress, sans frais pour pour l'acheteur. ⚠️Le paiement et la livraison se font sur le site du vendeur partenaire.</p>`
        : reste > 0 ? html`<div className="qte"><button onClick=${() => setQte(Math.max(1, qte - 1))}>−</button><b>${qte}</b><button onClick=${() => setQte(Math.min(reste, qte + 1))}>+</button></div>
          <button className="btn plein-l" onClick=${() => { ajouter(p, qte); setOk(true); }}>Ajouter au panier</button>` : html`<p className="alerte info">${p.stock > 0 ? 'Tout le stock est déjà dans ton panier.' : 'Produit épuisé.'}</p>`}
        ${ok && html`<p className="alerte ok">Ajouté ! <a href="#/panier">Voir le panier</a></p>`}
        <div className="actions"><button className="btn gris-b" onClick=${() => toggleFav(p.id)}>${favs.includes(p.id) ? '❤️ Dans mes favoris' : '🤍 Ajouter aux favoris'}</button><button className="btn gris-b" onClick=${partager}>📤 Partager</button><a className="wa" href=${wa} target="_blank" rel="noopener">WhatsApp</a></div>
      </div>
    </div></div>`;
}

function Boutique({ id }) {
  const { produits, noteDe, avis, user } = useC();
  const l = produits.filter((p) => p.abonneId === id).sort((a, b) => score(b) - score(a));
  const nom = l[0]?.abonneNom || 'Boutique';
  const nt = noteDe(id);
  const cmds = useLive(() => (user ? query(collection(db, 'commandes'), where('acheteurId', '==', user.uid)) : null), [user?.uid]);
  const autorise = (cmds || []).some((c) => c.statut === 'livree' && (c.abonneIds || []).includes(id));
  const commentaires = avis.filter((a) => a.abonneId === id && a.commentaire).sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt)).slice(0, 5);
  return html`<div><button className="btn mini gris-b" onClick=${() => history.back()}>← Retour</button>
    <h2 style=${{ marginTop: 10 }}>🏪 ${nom}</h2>
    <p className="gris">${l.length} produit${l.length > 1 ? 's' : ''}${nt ? html` · <${Etoiles} note=${nt} />` : ' · pas encore noté'}</p>
    ${!l.length && html`<p className="vide">Cette boutique n'a aucun produit disponible.</p>`}
    <div className="grille">${l.map((p) => html`<${Carte} key=${p.id} p=${p} />`)}</div>
    <${NoterProducteur} abonneId=${id} abonneNom=${nom} autorise=${autorise} />
    ${!autorise && html`<p className="gris" style=${{ marginTop: 10, fontSize: 13 }}>Les clients dont la commande a été livrée peuvent noter ce producteur.</p>`}
    ${commentaires.length > 0 && html`<div className="carte"><b>Avis des clients</b>${commentaires.map((c, i) => html`<div className="avis" key=${i}><span className="note-v">${'★'.repeat(Math.max(1, Math.min(5, Number(c.note) || 1)))}</span> <b>${c.acheteurNom || 'Client'}</b><br /><small className="gris">${c.commentaire}</small></div>`)}</div>`}</div>`;
}

function Favoris() {
  const { produits, favs, user } = useC();
  if (!user) return html`<${Invite} texte="Connecte-toi pour garder tes produits préférés." />`;
  const l = produits.filter((p) => favs.includes(p.id));
  return html`<div><h2>Mes favoris</h2>${!l.length && html`<p className="vide">Touche le ♥ sur un produit pour l'ajouter ici.</p>`}<div className="grille">${l.map((p) => html`<${Carte} key=${p.id} p=${p} />`)}</div></div>`;
}

const Invite = ({ texte }) => html`<div className="carte"><h2>Compte requis</h2><p className="gris">${texte}</p><a className="btn plein-l" style=${{ display: 'block', textAlign: 'center', textDecoration: 'none' }} href="#/compte">Connexion / Inscription</a></div>`;

function Panier() {
  const { cart, setCart, produits, user, profile } = useC();
  const [f, setF] = useState({ adresse: '', quartier: '', tel: profile?.tel || '' });
  const [mode, setMode] = useState('moov');
  const [refs, setRefs] = useState({});
  const [vend, setVend] = useState({});
  const [code, setCode] = useState('');
  const [promo, setPromo] = useState(null);
  const [msg, setMsg] = useState({ t: '', m: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (profile?.tel) setF((x) => (x.tel ? x : { ...x, tel: profile.tel })); }, [profile?.tel]);

  const lignes = cart.map((i) => { const p = produits.find((x) => x.id === i.id); return p && p.stock > 0 ? { ...i, nom: p.nom, prix: prixEff(p), stock: p.stock, qte: Math.min(i.qte, p.stock) } : null; }).filter(Boolean);
  const ids = [...new Set(lignes.map((l) => l.abonneId))];
  useEffect(() => { if (!user) return; ids.forEach((id) => { if (vend[id] === undefined) getDoc(doc(db, 'boutiques', id)).then((s) => setVend((v) => ({ ...v, [id]: s.exists() ? s.data() : {} }))).catch(() => {}); }); }, [lignes.length, user?.uid]);

  if (!lignes.length) return html`<p className="vide">Ton panier est vide. <a href="#/">Voir les produits</a></p>`;
  const sous = lignes.reduce((s, l) => s + l.prix * l.qte, 0);
  const remise = promo ? Math.min(sous, promo.type === 'pourcent' ? Math.round((sous * promo.valeur) / 100) : promo.valeur) : 0;
  const total = sous - remise + FRAIS;
  const mobile = mode !== 'livraison';
  const setQte = (id, q) => setCart(cart.map((i) => (i.id === id ? { ...i, qte: Math.max(1, q) } : i)));

  const appliquer = async () => {
    setMsg({ t: '', m: '' });
    try {
      const s = await getDoc(doc(db, 'promos', code.trim().toUpperCase()));
      const d = s.exists() ? s.data() : null;
      if (!d || d.actif === false || (d.fin && ms(d.fin) < Date.now()) || (d.min && sous < d.min)) { setPromo(null); return setMsg({ t: 'err', m: 'Code invalide, expiré ou panier trop petit.' }); }
      setPromo({ code: s.id, type: d.type, valeur: Number(d.valeur) });
      setMsg({ t: 'ok', m: 'Code appliqué !' });
    } catch (e) { setMsg({ t: 'err', m: 'Impossible de vérifier le code.' }); }
  };

  const commander = async (e) => {
    e.preventDefault();
    if (mobile && ids.some((id) => !(refs[id] || '').trim())) return setMsg({ t: 'err', m: 'Saisis la référence de transaction pour chaque vendeur.' });
    setBusy(true);
    try {
      const cRef = doc(collection(db, 'commandes'));
      const b = writeBatch(db);
      b.set(cRef, {
        acheteurId: user.uid, acheteurNom: profile.nom, telephone: f.tel.trim(), adresse: f.adresse.trim(), quartier: f.quartier.trim(),
        items: lignes.map((l) => ({ id: l.id, nom: l.nom, prix: l.prix, qte: l.qte, abonneId: l.abonneId, abonneNom: l.abonneNom })),
        abonneIds: ids, sousTotal: sous, remise, promo: promo ? promo.code : null, frais: FRAIS, total,
        paiement: { mode, refs: mobile ? refs : {} }, statut: 'en_attente', livreurId: null, livreurNom: null,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      lignes.forEach((l) => b.update(doc(db, 'produits', l.id), { stock: increment(-l.qte), vendus: increment(l.qte) }));
      await b.commit();
      setCart([]);
      go('/c/' + cRef.id);
    } catch (x) { setMsg({ t: 'err', m: x.code === 'permission-denied' ? 'Stock insuffisant pour un produit. Réduis les quantités.' : erreur(x) }); }
    setBusy(false);
  };

  return html`<form onSubmit=${commander}><h2>Mon panier</h2>
    ${lignes.map((l) => html`<div className="carte item" key=${l.id}><img src=${l.image} alt="" /><div><b>${l.nom}</b><br /><small className="gris">${l.abonneNom}</small><br /><span className="prix">${fcfa(l.prix * l.qte)}</span>
      <div className="qte" style=${{ marginLeft: 10 }}><button type="button" onClick=${() => setQte(l.id, l.qte - 1)}>−</button><b>${l.qte}</b><button type="button" onClick=${() => setQte(l.id, Math.min(l.stock, l.qte + 1))}>+</button></div></div>
      <button type="button" className="btn mini gris-b" onClick=${() => setCart(cart.filter((i) => i.id !== l.id))}>✕</button></div>`)}
    <div className="carte"><label>Code promo</label><div className="deux"><input value=${code} onChange=${(e) => setCode(e.target.value)} placeholder="EX : BIENVENUE" /><button type="button" className="btn gris-b" onClick=${appliquer}>Appliquer</button></div></div>
    <div className="carte"><div className="ligne"><span>Sous-total</span><span>${fcfa(sous)}</span></div>
      ${remise > 0 && html`<div className="ligne"><span>Remise (${promo.code})</span><span>− ${fcfa(remise)}</span></div>`}
      <div className="ligne"><span>Livraison</span><span>${fcfa(FRAIS)}</span></div><div className="ligne total"><span>Total</span><span>${fcfa(total)}</span></div></div>
    ${msg.m && html`<p className=${'alerte ' + msg.t}>${msg.m}</p>`}
    ${!user ? html`<${Invite} texte="Crée ton compte (30 secondes) pour valider ta commande. Ton panier est conservé." />` : html`
    <div className="carte"><h3>Livraison</h3><label>Quartier</label><input value=${f.quartier} onChange=${(e) => setF({ ...f, quartier: e.target.value })} placeholder="Ex. Tokoin, Adidogomé, Bè…" required />
      <label>Adresse précise (repère)</label><textarea value=${f.adresse} onChange=${(e) => setF({ ...f, adresse: e.target.value })} required />
      <label>Téléphone</label><input type="tel" value=${f.tel} onChange=${(e) => setF({ ...f, tel: e.target.value })} required />
      <h3>Paiement</h3><select value=${mode} onChange=${(e) => setMode(e.target.value)}>${Object.entries(PAY).map(([k, n]) => html`<option key=${k} value=${k}>${n}</option>`)}</select>
      ${mobile && ids.map((id) => { const b = vend[id] || {}; const nom = lignes.find((l) => l.abonneId === id).abonneNom; const part = lignes.filter((l) => l.abonneId === id).reduce((s, l) => s + l.prix * l.qte, 0);
        return html`<div key=${id} style=${{ marginTop: 10 }}><p className="alerte info">Envoie <b>${fcfa(part)}</b> à <b>${nom}</b> par ${PAY[mode]} : <b>${(mode === 'moov' ? b.moov : b.mixx) || 'numéro non renseigné'}</b></p>
        <label>Référence de transaction (${nom})</label><input value=${refs[id] || ''} onChange=${(e) => setRefs({ ...refs, [id]: e.target.value })} placeholder="ID reçu par SMS" /></div>`; })}
    </div><button className="btn plein-l" disabled=${busy}>${busy ? 'Envoi…' : 'Confirmer la commande · ' + fcfa(total)}</button>`}</form>`;
}

function Commandes() {
  const { user } = useC();
  const cmds = useLive(() => (user ? query(collection(db, 'commandes'), where('acheteurId', '==', user.uid)) : null), [user?.uid]);
  if (!user) return html`<${Invite} texte="Connecte-toi pour suivre tes commandes." />`;
  if (!cmds) return html`<div className="plein"><div className="spin" /></div>`;
  if (!cmds.length) return html`<p className="vide">Tu n'as pas encore commandé.</p>`;
  return html`<div><h2>Mes commandes</h2>${[...cmds].sort((a, b) => ms(b.createdAt) - ms(a.createdAt)).map((o) => html`<a key=${o.id} href=${'#/c/' + o.id} className="carte" style=${{ display: 'block', color: 'inherit', textDecoration: 'none' }}>
    <div className="ligne"><b>#${o.id.slice(0, 6).toUpperCase()}</b><span className=${'badge ' + o.statut}>${(ETAPES.find((e) => e[0] === o.statut) || [])[1]}</span></div>
    <small className="gris">${o.items.length} article${o.items.length > 1 ? 's' : ''} · ${fcfa(o.total)}</small></a>`)}</div>`;
}

function Suivi({ id }) {
  const { user } = useC();
  const [o, setO] = useState(undefined);
  const [wa, setWa] = useState({});
  useEffect(() => { if (!user) return; return onSnapshot(doc(db, 'commandes', id), (s) => setO(s.exists() ? { id: s.id, ...s.data() } : null), () => setO(null)); }, [id, user?.uid]);
  useEffect(() => { if (!o) return; (o.abonneIds || []).forEach((a) => getDoc(doc(db, 'boutiques', a)).then((s) => setWa((w) => ({ ...w, [a]: s.exists() ? (s.data().whatsapp || s.data().moov || '') : '' }))).catch(() => {})); }, [o?.id]);
  if (!user) return html`<${Invite} texte="Connecte-toi pour voir cette commande." />`;
  if (o === undefined) return html`<div className="plein"><div className="spin" /></div>`;
  if (!o) return html`<p className="vide">Commande introuvable.</p>`;
  const k = ETAPES.findIndex((e) => e[0] === o.statut);
  return html`<div><a className="btn mini gris-b" href="#/commandes" style=${{ textDecoration: 'none' }}>← Mes commandes</a>
    <h2 style=${{ marginTop: 10 }}>Commande #${o.id.slice(0, 6).toUpperCase()}</h2><p className="alerte ok">Suivi en direct : cette page se met à jour toute seule.</p>
    <div className="carte">${ETAPES.map((e, i) => html`<div key=${e[0]} className=${'etape' + (i <= k ? ' fait' : '')}><i /><span>${e[1]}</span></div>`)}
      ${o.livreurNom && html`<small className="gris">Livreur : ${o.livreurNom}</small>`}</div>
    ${o.preuve?.photo && html`<div className="carte"><b>📸 Preuve de livraison</b><img src=${o.preuve.photo} alt="Preuve" style=${{ width: '100%', borderRadius: 8, marginTop: 8 }} /></div>`}
    ${(o.abonneIds || []).map((a) => { const n = (o.items.find((i) => i.abonneId === a) || {}).abonneNom; const t = String(wa[a] || '').replace(/\D/g, ''); return t.length >= 8 ? html`<p key=${a}><a className="wa" target="_blank" rel="noopener" href=${'https://wa.me/' + (t.length === 8 ? '228' + t : t) + '?text=' + encodeURIComponent('Bonjour, ma commande DigiCom #' + o.id.slice(0, 6).toUpperCase())}>💬 Écrire à ${n} sur WhatsApp</a></p>` : null; })}
    ${o.statut === 'livree' && (o.abonneIds || []).map((a) => html`<${NoterProducteur} key=${a} abonneId=${a} abonneNom=${(o.items.find((i) => i.abonneId === a) || {}).abonneNom} autorise=${true} />`)}
    <div className="carte"><ul className="art" style=${{ listStyle: 'none', padding: 0 }}>${o.items.map((i, n) => html`<li key=${n} className="ligne"><span>${i.qte} × ${i.nom}</span><span>${fcfa(i.prix * i.qte)}</span></li>`)}</ul>
      ${o.remise > 0 && html`<div className="ligne"><span>Remise ${o.promo || ''}</span><span>− ${fcfa(o.remise)}</span></div>`}
      <div className="ligne"><span>Livraison</span><span>${fcfa(o.frais)}</span></div><div className="ligne total"><span>Total</span><span>${fcfa(o.total)}</span></div>
      <small className="gris">📍 ${o.adresse}</small></div></div>`;
}

function Compte() {
  const { user, profile, charger, err } = useC();
  const [ins, setIns] = useState(false);
  const [f, setF] = useState({ nom: '', tel: '', mdp: '' });
  const [m, setM] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  if (user) return html`<div className="carte"><h2>Mon compte</h2><p><b>${profile.nom}</b><br /><span className="gris">📞 ${profile.tel}</span></p>
    <button className="btn plein-l gris-b" onClick=${async () => { await signOut(auth); go('/'); }}>Me déconnecter</button></div>`;
  const envoyer = async (e) => {
    e.preventDefault(); setM('');
    const d = normTel(f.tel);
    if (d.length !== 8) return setM('Numéro invalide : saisis les 8 chiffres (ex. 90 12 34 56).');
    setBusy(true);
    try {
      if (ins) {
        window.__ins = true;
        const c = await createUserWithEmailAndPassword(auth, telMail(d), f.mdp);
        await setDoc(doc(db, 'users', c.user.uid), { nom: f.nom.trim(), tel: d, email: telMail(d), role: 'acheteur', actif: true, createdAt: serverTimestamp() });
        window.__ins = false;
        await charger();
      } else await signInWithEmailAndPassword(auth, telMail(d), f.mdp);
      go('/');
    } catch (x) { window.__ins = false; if (auth.currentUser && ins) await signOut(auth).catch(() => {}); setM(erreur(x)); }
    setBusy(false);
  };
  return html`<form className="carte" onSubmit=${envoyer}><h2>${ins ? 'Créer mon compte' : 'Connexion'}</h2>
    ${ins && html`<label>Nom complet</label><input value=${f.nom} onChange=${set('nom')} required />`}
    <label>Numéro de téléphone</label><input type="tel" inputMode="numeric" placeholder="90 12 34 56" value=${f.tel} onChange=${set('tel')} required />
    <label>Mot de passe${ins ? ' (6 caractères min.)' : ''}</label><input type="password" minLength=${ins ? 6 : undefined} value=${f.mdp} onChange=${set('mdp')} required />
    ${(m || err) && html`<p className="alerte err">${m || err}</p>`}
    <button className="btn plein-l" disabled=${busy}>${busy ? 'Patiente…' : ins ? 'Créer mon compte' : 'Se connecter'}</button>
    <button type="button" className="lien" onClick=${() => { setIns(!ins); setM(''); }}>${ins ? "J'ai déjà un compte" : 'Pas de compte ? Créer un compte'}</button>
    <p className="gris" style=${{ marginTop: 10, fontSize: 13 }}>Mot de passe oublié ? Contacte le support DigiCom pour le réinitialiser.</p></form>`;
}

createRoot(document.getElementById('root')).render(html`<${App} />`);
