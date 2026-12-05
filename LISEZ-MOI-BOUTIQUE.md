# Boutique DigiCom Togo — mise à jour

## Ce qui change
1. **Partage avec la photo du produit**
   - Bouton « 📤 Partager » : sur téléphone, la photo du produit est jointe au message (WhatsApp, Facebook…).
   - Si vous renseignez `SHARE_BASE` dans `config.js` (adresse du serveur Render), le lien partagé affiche aussi
     la photo, le nom et le prix dans l'aperçu au lieu du logo (route `/partage/…` du serveur v2.3, archive serveur).
2. **Au moins 4 produits visibles selon l'écran**
   - Téléphone : 2 colonnes, cartes plus compactes (et plus encore sur les écrans peu hauts).
   - Tablette / ordinateur : 4 colonnes dès ~640 px, jusqu'à 5-6 sur grand écran, largeur limitée à 1280 px.
3. **Application de bureau installée**
   - Menu en haut (au lieu de la barre du bas), fiche produit en deux colonnes, cartes avec survol.
   - Bandeau d'installation discret : une ligne sur téléphone, carte en bas à droite sur ordinateur, mémorisé 7 jours
     après fermeture, avec le mode d'emploi adapté (ordinateur, Android, iPhone).
   - `manifest.json` : orientation libre (elle était bloquée en portrait), raccourcis Panier / Commandes / Favoris,
     icône « maskable » ajoutée (elle manquait).
4. **Mise en avant**
   - Score = likes + 3 × commandes. Rangée « ⭐ Les plus populaires » en haut de l'accueil (score ≥ `POPULAIRE_MIN`,
     3 par défaut, dans `config.js`), badge « 🔥 Populaire », compteurs ♥ et 🛒 sur les cartes et la fiche.
   - La boutique d'un producteur classe ses produits par score.
5. **Note du producteur**
   - Étoiles de 1 à 5 + commentaire facultatif, proposées après une commande **livrée** (page de suivi et page boutique).
   - Moyenne ★ affichée sur les cartes, la fiche produit et la page boutique ; avis récents sur la page boutique.

## À faire pour que tout fonctionne
1. **Règles Firestore** : ajoutez celles de `firestore-regles-ajout.txt` (notes + compteur de likes). Sans elles,
   les notes et le compteur de likes ne s'enregistrent pas (le reste marche).
2. **Aperçu du lien avec photo (facultatif)** : déployez l'archive serveur v2.5, puis mettez son adresse dans
   `SHARE_BASE` (`config.js`), par exemple `'https://VOTRE-SERVICE.onrender.com'`.
3. Publiez les fichiers sur GitHub Pages. Le cache est renouvelé automatiquement (`digicom-acheteurs-v3`).

## Notes
- Les likes déjà donnés avant cette mise à jour ne sont pas comptés ; seuls les nouveaux le sont.
- Le premier partage via le serveur gratuit Render peut être lent s'il dormait : l'aperçu apparaît au partage suivant.
- Le fichier `digicom-togo.html` (page de test avec un bandeau d'installation) n'est pas utilisé ; vous pouvez le supprimer.

---

# Mise à jour : publicités (« ads ») et alertes de nouveaux produits

## 1. Publicités
Une bannière défilante « Publicité » apparaît en haut de l'accueil (étiquette toujours visible, pause au survol,
points pour changer de bannière). Les publicités se gèrent dans **Firebase Console > Firestore > collection `ads`**
(un document par publicité, identifiant automatique) :

| Champ | Type | Rôle |
|---|---|---|
| `image` | texte | **Obligatoire.** Adresse `https://…` de l'image (idéal : 1200 × 450 px, format large). |
| `titre` | texte | Facultatif. Affiché en gras sur l'image. |
| `texte` | texte | Facultatif. Courte phrase sous le titre. |
| `lien` | texte | Facultatif. `https://…` (s'ouvre dans un nouvel onglet) ou lien interne : `#/p/IDENTIFIANT_PRODUIT`, `#/b/IDENTIFIANT_PRODUCTEUR`. |
| `actif` | booléen | `false` pour masquer sans supprimer. |
| `ordre` | nombre | Plus petit = affiché en premier. |
| `debut`, `fin` | date | Facultatifs : la publicité n'apparaît qu'entre ces deux dates. |

Ajoutez les règles Firestore du point 3 de `firestore-regles-ajout.txt` (lecture publique de `ads`, écriture refusée aux
applications : seule la console peut créer ou modifier une publicité). Pour gérer les publicités depuis DigiCom Pro,
il faudra ajouter un écran dans l'application Pro (non incluse dans cette archive).

## 2. Alertes « nouveau produit »
Deux niveaux, qui se complètent :

**A. Dans la boutique (sans réglage)**
- Bandeau « 🆕 N nouveaux produits en ligne » à l'accueil depuis la dernière visite, badge « 🆕 Nouveau » sur les cartes,
  bouton « Marquer comme vu ». La toute première visite sert de point de départ (rien n'est signalé).
- Boutique ouverte : message en haut de l'écran dès qu'un produit apparaît, et notification du système si l'onglet est
  en arrière-plan.
- Une carte « 🔔 Reçois une alerte… » propose d'activer les notifications (jamais de demande automatique ; si la personne
  ferme la carte, elle ne revient pas avant 14 jours).

**B. Notifications push, boutique fermée (réglages à faire une fois)**
1. Firebase Console > Paramètres du projet > **Cloud Messaging** > « Certificats Web Push » > **Générer une paire de clés**.
   Copiez la clé publique dans `VAPID_KEY` (`config.js`).
2. Déployez le serveur (cette archive contient `notifications.js`, `server.js` mis à jour) et mettez son adresse
   dans `SERVER_URL` (`config.js`), par exemple `'https://VOTRE-SERVICE.onrender.com'`.
3. Dans Google Cloud (projet `digicom-togo-6d3ea`), vérifiez que l'API **Firebase Cloud Messaging API** est activée.
4. Publiez les fichiers sur GitHub Pages. Les visiteurs qui activent les alertes sont abonnés automatiquement.

Fonctionnement : le serveur surveille la collection `produits`. Quand un produit visible (actif, validé, abonnement
valide, en stock) a été créé depuis moins de 24 h, il envoie UNE notification (les produits mis en ligne à moins de
20 secondes d'écart sont groupés). Chaque produit annoncé est noté dans `alertes_envoyees` : jamais de doublon, même après
un redémarrage. Au tout premier démarrage du serveur, les produits déjà en ligne sont marqués sans notification.

Limites à connaître :
- Le serveur gratuit de Render s'endort : il ne surveille que lorsqu'il est éveillé. Un ping régulier sur `/api/health`
  (service de supervision gratuit) le garde éveillé ; sinon, l'alerte part au réveil suivant (produits de moins de 24 h).
- Un produit validé plus de 24 h après sa création n'est pas annoncé (réglable avec `ALERTES_AGE_MAX_HEURES`).
- iPhone/iPad : les notifications push exigent que la boutique soit **installée sur l'écran d'accueil** (iOS 16.4 ou plus).
- Navigateurs qui refusent les notifications ou mode privé : seules les alertes dans la boutique fonctionnent.
