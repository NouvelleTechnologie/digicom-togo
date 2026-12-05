export const firebaseConfig = {
  apiKey: 'AIzaSyDpzrmjg-B1w4auT3IcaqWyiyoGqSWE_8Y',
  authDomain: 'digicom-togo-6d3ea.firebaseapp.com',
  projectId: 'digicom-togo-6d3ea',
  storageBucket: 'digicom-togo-6d3ea.firebasestorage.app',
  messagingSenderId: '447351292831',
  appId: '1:447351292831:web:53afada40d4cef24f173aa',
};
export const FRAIS = 1000;
export const CATS = ['Mode', 'Électronique', 'Maison', 'Beauté', 'Alimentation', 'Enfants', 'Autres'];
export const PAY = { moov: 'Moov Money', mixx: 'Mixx by Yas', livraison: 'Paiement à la livraison' };
export const ETAPES = [['en_attente', 'Commande reçue'], ['assignee', 'Livreur assigné'], ['en_cours', 'En route vers toi'], ['livree', 'Livrée']];

// Adresse du service DigiCom (Render) qui fabrique les liens de partage avec la PHOTO du produit.
// Exemple : 'https://digicom-ai-server.onrender.com'. Laissez vide tant que ce n'est pas déployé :
// le bouton « Partager » joint alors directement la photo du produit (téléphones compatibles).
export const SHARE_BASE = '';
// Un produit est mis en avant quand « likes + 3 × commandes » atteint ce minimum.
export const POPULAIRE_MIN = 3;

// Alertes « nouveau produit » en notification (même quand l'application est fermée).
// SERVER_URL : adresse du service DigiCom sur Render. VAPID_KEY : Firebase Console > Paramètres du projet >
// Cloud Messaging > Certificats Web Push > « Paire de clés ». Tant qu'un des deux est vide, les alertes
// ne fonctionnent que lorsque la boutique est ouverte.
export const SERVER_URL = '';
export const VAPID_KEY = '';
// Publicités : durée d'affichage de chaque bannière (millisecondes).
export const PUB_DEFILEMENT_MS = 5000;

if (typeof window !== 'undefined') {
  window.firebaseConfig = firebaseConfig;
  window.FRAIS = FRAIS;
  window.CATS = CATS;
  window.PAY = PAY;
  window.ETAPES = ETAPES;
  window.SHARE_BASE = SHARE_BASE;
}
