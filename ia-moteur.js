// ia-moteur.js
// Appels IA résilients : délai maximal, réessai, modèles de secours, autres fournisseurs.
// Aucune dépendance externe : le client Gemini et fetch sont fournis par server.js (ou par les tests).

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function listeModeles(principal, secours, parDefaut = '') {
  const liste = [principal, ...String(secours || parDefaut).split(',')]
    .map((m) => String(m || '').trim())
    .filter(Boolean);
  return [...new Set(liste)];
}

export function statutHttp(error) {
  const direct = Number(error?.status ?? error?.code);
  if (Number.isInteger(direct) && direct >= 400 && direct < 600) return direct;
  const m = String(error?.message || '').match(/"code"\s*:\s*(\d{3})/);
  return m ? Number(m[1]) : 0;
}

export function estTemporaire(error) {
  const statut = statutHttp(error);
  if ([408, 429, 500, 502, 503, 504, 529].includes(statut)) return true;
  if (statut === 0) {
    const texte = `${error?.message || ''} ${error?.cause?.code || ''}`;
    return /UNAVAILABLE|overloaded|high demand|ECONNRESET|ETIMEDOUT|fetch failed|timeout|délai/i.test(texte);
  }
  return false;
}

export function reponseErreur(error, contexte) {
  const statut = statutHttp(error);
  const message = String(error?.message || '');
  if (error?.configuration) {
    return { http: 503, retryable: false, error: 'Service IA non configuré sur le serveur (clé API manquante).' };
  }
  if (error?.contenu) {
    return {
      http: 422,
      retryable: false,
      error: 'L’IA n’a pas pu traiter cette photo (image refusée ou illisible). Essayez une autre photo.'
    };
  }
  if (statut === 429) {
    return { http: 429, retryable: true, error: 'Quota IA atteint pour le moment. Réessayez dans quelques minutes.' };
  }
  if (estTemporaire(error)) {
    return {
      http: 503,
      retryable: true,
      error: 'Le service IA est momentanément saturé. Réessayez dans quelques instants.'
    };
  }
  if (statut === 401 || statut === 403 || /API key/i.test(message)) {
    return { http: 502, retryable: false, error: 'Clé API IA refusée. Vérifiez les clés sur Render.' };
  }
  if (statut === 404) {
    return {
      http: 502,
      retryable: false,
      error: `Modèle IA introuvable (${contexte}). Vérifiez GEMINI_TEXT_MODEL et GEMINI_TEXT_FALLBACK_MODELS sur Render (voir les logs).`
    };
  }
  return { http: 502, retryable: false, error: `L’IA n’a pas pu traiter la demande (${contexte}).` };
}

function erreurHttp(statut, message) {
  return Object.assign(new Error(message || `Erreur HTTP ${statut}`), { status: statut });
}

async function lireJson(reponse) {
  const brut = await reponse.text();
  try {
    return brut ? JSON.parse(brut) : {};
  } catch {
    return { raw: brut.slice(0, 300) };
  }
}

function avecDelai(executer, modele, ms) {
  const controller = new AbortController();
  let minuteur;
  const delai = new Promise((_, rejeter) => {
    minuteur = setTimeout(() => {
      controller.abort();
      rejeter(erreurHttp(504, 'Délai dépassé'));
    }, ms);
  });
  return Promise.race([executer(modele, controller.signal), delai]).finally(() => clearTimeout(minuteur));
}

// Render propose un bouton « Generate » qui remplit une variable avec 32 caractères hexadécimaux aléatoires.
// Ces valeurs ne sont jamais de vraies clés ni de vrais noms de modèles : on les ignore et on le signale.
const PREFIXES_IA = ['GEMINI_', 'ANTHROPIC_', 'OPENAI_COMPAT_', 'TEXT_PROVIDER'];

export function nettoyerEnv(env, journal = console) {
  const propre = { ...env };
  for (const [nom, valeur] of Object.entries(env)) {
    if (!PREFIXES_IA.some((prefixe) => nom.startsWith(prefixe))) continue;
    if (/^[0-9a-f]{32}$/i.test(String(valeur || '').trim())) {
      journal.error(`${nom} : valeur aléatoire générée par Render (bouton « Generate »), ignorée. Saisissez la vraie valeur ou supprimez cette variable.`);
      propre[nom] = '';
    }
  }
  return propre;
}

const urlValide = (valeur) => /^https?:\/\/[^\s/]+/i.test(String(valeur || ''));
const EXCLUS_TEXTE = /image|tts|live|audio|embedding|robotics|computer|exp|vision|imagen/i;
const estTexteFlash = (nom) => nom.startsWith('gemini-') && nom.includes('flash') && !EXCLUS_TEXTE.test(nom);
const estImageGemini = (nom) => nom.startsWith('gemini-') && /image/i.test(nom) && !/tts|live|audio|embedding|imagen/i.test(nom);
const rangModele = (nom) => (nom.includes('lite') ? 0 : nom.includes('flash') ? 2 : 1);

export function creerMoteur({
  gemini = null,
  env: envBrut = process.env,
  fetchImpl = globalThis.fetch,
  journal = console,
  delaiReessaiMs = 1200
} = {}) {
  const env = nettoyerEnv(envBrut, journal);
  if (env.OPENAI_COMPAT_BASE_URL && !urlValide(env.OPENAI_COMPAT_BASE_URL)) {
    journal.error('OPENAI_COMPAT_BASE_URL invalide (doit commencer par https://) : fournisseur de secours compatible OpenAI désactivé.');
  }
  // Erreur à retenir quand plusieurs modèles ont échoué : une saturation (réessayable) prime sur un
  // « modèle introuvable », sinon un modèle de secours périmé masquerait le vrai problème.
  const choisirErreur = (erreurs) => erreurs.find(estTemporaire) || erreurs[erreurs.length - 1] || null;

  async function essayerModeles({ label, modeles, executer, essais = 2, echeance, timeoutMs }) {
    const erreurs = [];
    for (const modele of modeles) {
      for (let essai = 1; essai <= essais; essai += 1) {
        const reste = echeance - Date.now();
        if (reste < 1000) throw choisirErreur(erreurs) || erreurHttp(504, 'Délai dépassé');
        try {
          const resultat = await avecDelai(executer, modele, Math.min(timeoutMs, reste));
          return { resultat, modele };
        } catch (error) {
          erreurs.push(error);
          const statut = statutHttp(error);
          journal.error(`${label} [${modele}] essai ${essai}/${essais} :`, statut || '', error?.message || error);
          // Problème qui concerne tous les modèles (clé refusée, photo refusée) : inutile de continuer.
          if (error?.contenu || statut === 401 || statut === 403 || /API key/i.test(String(error?.message || ''))) {
            throw error;
          }
          // Quota atteint, modèle introuvable ou requête refusée pour ce modèle : modèle suivant.
          if (statut === 429 || statut === 404 || !estTemporaire(error)) break;
          if (essai < essais) await pause(delaiReessaiMs * essai);
        }
      }
    }
    throw choisirErreur(erreurs) || erreurHttp(404, 'Aucun modèle configuré');
  }

  // ---- Modèles Gemini réellement disponibles pour la clé ----------------------
  // Les noms de modèles changent et sont retirés avec le temps : on interroge Google (liste mise en cache)
  // pour ignorer les noms périmés et, si aucun modèle configuré n'existe, en choisir automatiquement.
  let cacheModeles = null;
  let cacheDepuis = 0;
  let pauseJusque = 0;
  const avertis = new Set();

  async function modelesGeminiDisponibles() {
    if (!gemini || typeof gemini.models?.list !== 'function') return null;
    const maintenant = Date.now();
    if (cacheModeles && maintenant - cacheDepuis < 3600000) return cacheModeles;
    if (maintenant < pauseJusque) return cacheModeles;
    try {
      const noms = await avecDelai(async () => {
        const trouves = new Set();
        const pager = await gemini.models.list();
        for await (const m of pager) {
          const actions = m.supportedActions || m.supported_actions || [];
          if (actions.length && !actions.includes('generateContent')) continue;
          const nom = String(m.name || '').replace(/^models\//, '');
          if (nom) trouves.add(nom);
        }
        return trouves;
      }, null, 8000);
      if (noms.size) {
        cacheModeles = noms;
        cacheDepuis = maintenant;
      } else {
        pauseJusque = maintenant + 300000;
      }
    } catch (error) {
      journal.error('Liste des modèles Gemini indisponible (non bloquant) :', error?.message || error);
      pauseJusque = maintenant + 300000;
    }
    return cacheModeles;
  }

  const versionModele = (nom) => {
    const m = String(nom).match(/^gemini-(\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) : 0;
  };

  async function filtrerGemini(configures, motifAuto, libelle) {
    const dispo = await modelesGeminiDisponibles();
    if (!dispo) return configures;
    const valides = configures.filter((m) => dispo.has(m));
    const absents = configures.filter((m) => !dispo.has(m));
    if (absents.length && !avertis.has(`${libelle}:${absents.join()}`)) {
      avertis.add(`${libelle}:${absents.join()}`);
      journal.error(`Modèles Gemini (${libelle}) introuvables pour cette clé, ignorés :`, absents.join(', '));
    }
    if (valides.length) return valides;
    const auto = [...dispo]
      .filter(motifAuto)
      .sort((a, b) => versionModele(b) - versionModele(a) || rangModele(b) - rangModele(a))
      .slice(0, 3);
    if (auto.length) {
      if (!avertis.has(`${libelle}:auto:${auto.join()}`)) {
        avertis.add(`${libelle}:auto:${auto.join()}`);
        journal.log(`Modèles Gemini (${libelle}) choisis automatiquement :`, auto.join(', '));
      }
      return auto;
    }
    return configures;
  }

  async function diagnostiquer() {
    const dispo = await modelesGeminiDisponibles();
    return dispo ? [...dispo].filter((n) => n.startsWith('gemini-')).sort() : null;
  }

  // ---- Fournisseurs de texte -------------------------------------------------
  const definitions = {
    gemini: {
      actif: () => Boolean(gemini),
      filtrer: (configures) => filtrerGemini(configures, estTexteFlash, 'texte'),
      modeles: listeModeles(
        env.GEMINI_TEXT_MODEL || 'gemini-3.8-flash',
        env.GEMINI_TEXT_FALLBACK_MODELS,
        'gemini-3.5-flash-lite'
      ),
      appeler: async (model, prompt) => {
        const r = await gemini.models.generateContent({ model, contents: prompt });
        return String(r.text || '').trim();
      }
    },
    anthropic: {
      actif: () => Boolean(env.ANTHROPIC_API_KEY),
      modeles: listeModeles(env.ANTHROPIC_MODEL || 'claude-haiku-5-5', env.ANTHROPIC_FALLBACK_MODELS),
      appeler: async (model, prompt, signal) => {
        const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': env.ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify({ model, max_tokens: 500, messages: [{ role: 'user', content: prompt }] }),
          signal
        });
        const data = await lireJson(r);
        if (!r.ok) throw erreurHttp(r.status, data?.error?.message || data.raw);
        return (data.content || [])
          .filter((bloc) => bloc.type === 'text')
          .map((bloc) => bloc.text)
          .join('')
          .trim();
      }
    },
    openai: {
      // Tout service compatible OpenAI : Groq, OpenRouter, OpenAI, etc.
      actif: () => Boolean(env.OPENAI_COMPAT_API_KEY && env.OPENAI_COMPAT_MODEL)
        && urlValide(env.OPENAI_COMPAT_BASE_URL || 'https://api.openai.com/v1'),
      modeles: listeModeles(env.OPENAI_COMPAT_MODEL, env.OPENAI_COMPAT_FALLBACK_MODELS),
      appeler: async (model, prompt, signal) => {
        const base = String(env.OPENAI_COMPAT_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
        const r = await fetchImpl(`${base}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${env.OPENAI_COMPAT_API_KEY}`
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.6,
            max_tokens: 500
          }),
          signal
        });
        const data = await lireJson(r);
        if (!r.ok) throw erreurHttp(r.status, data?.error?.message || data.raw);
        return String(data?.choices?.[0]?.message?.content || '').trim();
      }
    }
  };

  const ordre = String(env.TEXT_PROVIDER_ORDER || 'gemini,anthropic,openai')
    .split(',')
    .map((n) => n.trim())
    .filter((n) => definitions[n]);

  function fournisseursTexte() {
    return ordre
      .filter((nom) => definitions[nom].actif())
      .map((nom) => ({ nom, modeles: definitions[nom].modeles }));
  }

  async function genererTexte(prompt, { delaiGlobalMs = 45000, timeoutMs = 20000 } = {}) {
    const actifs = ordre.filter((nom) => definitions[nom].actif() && definitions[nom].modeles.length);
    if (!actifs.length) {
      throw Object.assign(new Error('Aucun fournisseur IA configuré'), { configuration: true, status: 503 });
    }

    const echeance = Date.now() + delaiGlobalMs;
    const erreurs = [];

    for (const nom of actifs) {
      const fournisseur = definitions[nom];
      try {
        const modeles = fournisseur.filtrer ? await fournisseur.filtrer(fournisseur.modeles) : fournisseur.modeles;
        const { resultat, modele } = await essayerModeles({
          label: `texte/${nom}`,
          modeles,
          executer: async (m, signal) => {
            const texte = await fournisseur.appeler(m, prompt, signal);
            if (!texte) throw erreurHttp(502, 'Réponse vide');
            return texte;
          },
          echeance,
          timeoutMs
        });
        if (nom !== actifs[0]) journal.log(`texte : fournisseur de secours utilisé (${nom}/${modele}).`);
        return { texte: resultat, fournisseur: nom, modele };
      } catch (error) {
        erreurs.push(error);
        journal.error(`texte/${nom} abandonné :`, error?.message || error);
      }
    }
    throw erreurs.find(estTemporaire) || erreurs[erreurs.length - 1];
  }

  // ---- Image (Gemini uniquement) ---------------------------------------------
  const modelesImage = listeModeles(
    env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image',
    env.GEMINI_IMAGE_FALLBACK_MODELS
  );

  async function genererImage({ mimeType, base64, instruction }, { delaiGlobalMs = 80000, timeoutMs = 60000 } = {}) {
    if (!gemini) {
      throw Object.assign(new Error('Gemini non configuré'), { configuration: true, status: 503 });
    }
    const modeles = await filtrerGemini(modelesImage, estImageGemini, 'image');
    const { resultat, modele } = await essayerModeles({
      label: 'image/gemini',
      modeles,
      executer: async (model) => {
        const r = await gemini.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType, data: base64 } },
                { text: instruction },
                {
                  text: 'Retourne une image modifiée du même produit. Si tu ne peux pas préserver fidèlement le produit, ne fabrique pas de remplacement.'
                }
              ]
            }
          ]
        });
        const parts = r.candidates?.[0]?.content?.parts || [];
        const image = parts.find((p) => p.inlineData?.data);
        if (!image) {
          const raison = r.promptFeedback?.blockReason || r.candidates?.[0]?.finishReason || 'aucune image';
          throw Object.assign(new Error(`Aucune image retournée (${raison})`), { contenu: true, status: 422 });
        }
        return {
          mime: image.inlineData.mimeType || 'image/png',
          data: image.inlineData.data
        };
      },
      echeance: Date.now() + delaiGlobalMs,
      timeoutMs
    });
    return { imageDataUrl: `data:${resultat.mime};base64,${resultat.data}`, fournisseur: 'gemini', modele };
  }

  return { fournisseursTexte, genererTexte, genererImage, diagnostiquer };
}
