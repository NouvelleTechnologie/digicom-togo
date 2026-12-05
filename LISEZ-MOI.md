# DigiCom IA — serveur (Node.js / Express)

Service qui reçoit les demandes de l'assistant IA du frontend DigiCom et appelle Gemini
(avec secours Claude / service compatible OpenAI pour le texte).

## Fichiers
- `partage.js` : page de partage d'un produit (balises Open Graph avec la photo). Variable facultative `SHOP_URL`.
- `notifications.js` : alertes « nouveau produit » (notifications push FCM) et route d'abonnement des appareils.
- `server.js` : API Express (routes, authentification Firebase, abonnement, quotas, CORS).
- `ia-moteur.js` : appels IA résilients (délai maximal, réessai, modèles et fournisseurs de secours).
- `package.json`, `render.yaml`, `test/moteur.test.mjs`.
- `env-exemple.txt` : liste des variables d'environnement (même contenu que `.env.example`, dont le nom commençant
  par un point est masqué ou refusé par certains téléphones et ordinateurs).

## Routes
| Route | Rôle |
|---|---|
| `GET /api/health` | État du service (fournisseurs actifs, Firebase). Sert aussi à réveiller Render. |
| `GET /partage/:id` | Lien de partage d'un produit : l'aperçu (WhatsApp, Facebook…) affiche la photo, le nom et le prix ; les personnes sont redirigées vers la boutique. Public, sans clé. |
| `POST /api/notifications/subscribe` | Abonne un appareil (jeton FCM de la boutique) aux alertes « nouveau produit ». Public, limité à 30 par heure et par adresse. |
| `POST /api/generate-description` | Description produit. Réponse : `{ description, fournisseur, modele }`. |
| `POST /api/improve-image` | Amélioration de photo (Gemini). Réponse : `{ imageDataUrl, fournisseur, modele }`. |

Les deux routes POST exigent `Authorization: Bearer <jeton Firebase>` d'un vendeur `abonne` actif avec abonnement
non expiré. Erreur : `{ error, retryable }`.

## Déploiement sur Render
1. Mettez ce dossier dans un dépôt GitHub (ne publiez jamais de fichier `.env` avec des clés).
2. Render > New > Web Service > choisissez le dépôt. Build : `npm install`. Start : `npm start`.
   (`render.yaml` fournit ces réglages si vous utilisez un « Blueprint ».)
3. Variables d'environnement : saisissez-les dans Render > Environment (inutile de créer un fichier `.env` sur Render ; voir `env-exemple.txt`) :
   - `GEMINI_API_KEY` : clé Gemini.
   - `FIREBASE_SERVICE_ACCOUNT_JSON` : contenu complet du JSON du compte de service (projet `digicom-togo-6d3ea`).
   - `FRONTEND_ORIGIN` : adresse exacte du site, ex. `https://nouvelletechnologie.github.io`
     (plusieurs adresses possibles, séparées par des virgules).
   - `FIRESTORE_DATABASE_ID` : `default` (même base que le frontend).
   - Facultatif, secours du texte : `ANTHROPIC_API_KEY` (+ `ANTHROPIC_MODEL`), ou `OPENAI_COMPAT_API_KEY`,
     `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_MODEL`.
   - Si vous aviez `GEMINI_TEXT_MODEL=gemini-3.8-flash`, vous pouvez le garder : les modèles de
     `GEMINI_TEXT_FALLBACK_MODELS` prennent le relais en cas de saturation.
4. Ouvrez `https://VOTRE-SERVICE.onrender.com/api/health` : `fournisseursTexte` doit lister vos fournisseurs
   et `configured` doit valoir `true`.
5. Copiez l'URL du service dans `index.html` du frontend (`window.DIGICOM_AI_API_URL`).

## Alertes « nouveau produit »
Le serveur surveille `produits` et envoie une notification push par lot de nouveaux produits (voir `LISEZ-MOI-BOUTIQUE.md`).
Actives dès que `FIREBASE_SERVICE_ACCOUNT_JSON` est renseigné (compte de service : il doit pouvoir envoyer des messages
Firebase Cloud Messaging). `GET /api/health` indique `alertesNouveauxProduits: true`. Variables facultatives :
`ALERTES_NOUVEAUX_PRODUITS=non`, `ALERTES_AGE_MAX_HEURES` (24), `ALERTES_DELAI_SECONDES` (20).

## Noms de modèles Gemini (retirés ou renommés avec le temps)
Au démarrage, le serveur interroge Google et écrit dans les logs Render :
`Modèles Gemini disponibles pour cette clé : ...`
- Les modèles configurés qui n'existent pas pour votre clé sont ignorés (ligne « introuvables pour cette clé, ignorés »).
- Si aucun modèle configuré n'existe, le serveur choisit automatiquement les modèles « flash » les plus récents
  (ligne « choisis automatiquement »).
- Si la liste est indisponible, le serveur garde simplement vos réglages (non bloquant).
- Pour fixer vous-même les modèles, copiez des noms de cette liste dans `GEMINI_TEXT_MODEL`,
  `GEMINI_TEXT_FALLBACK_MODELS` et `GEMINI_IMAGE_MODEL`.
- Quand le modèle principal est saturé et qu'un modèle de secours est introuvable, le vendeur voit
  « momentanément saturé » (le vrai problème), et non « modèle introuvable ».

## Pièges Render à éviter
- N'utilisez jamais le bouton **Generate** : il remplit la variable avec 32 caractères aléatoires. Pas de clé : supprimez la ligne.
  Le serveur ignore ces valeurs et l'écrit dans les logs (« valeur aléatoire générée par Render »).
- `GEMINI_IMAGE_MODEL` : supprimez la variable si vous ne connaissez pas le nom exact, le serveur choisit un modèle image disponible.
- Modèles de texte confirmés par Google dans vos logs : `gemini-3.8-flash` (principal) et `gemini-3.5-flash-lite` (secours).
  Les modèles `gemini-2.5-*` ne sont plus disponibles.

## Test du moteur (sans clé, sans réseau)
```
npm install      # une seule fois
npm test
```

## Limites
- La photo est traitée par Gemini uniquement ; le texte peut basculer sur un autre fournisseur.
- Limitation de débit en mémoire : elle repart de zéro à chaque redémarrage de l'instance.
- L'instance gratuite de Render s'endort (premier appel jusqu'à ~50 s). Un ping régulier sur `/api/health`
  avec un service de supervision gratuit la garde éveillée.
- Fournisseurs de secours : vérifiez leurs tarifs avant de les activer.
