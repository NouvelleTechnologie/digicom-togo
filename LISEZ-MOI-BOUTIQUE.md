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
