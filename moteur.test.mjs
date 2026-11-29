// Test sans dépendance : node test/moteur.test.mjs
import assert from 'node:assert/strict';
import { creerMoteur, estTemporaire, nettoyerEnv, reponseErreur } from '../ia-moteur.js';

const silence = { log() {}, error() {} };
const e = (status, message = 'erreur') => Object.assign(new Error(message), { status });
const reponseJson = (status, data) => ({ ok: status < 400, status, text: async () => JSON.stringify(data) });

let reussis = 0;
async function cas(nom, fn) {
  await fn();
  reussis += 1;
  console.log(`OK  ${nom}`);
}

const prompt = 'test';

await cas('Gemini répond : aucun secours utilisé', async () => {
  const gemini = { models: { generateContent: async () => ({ text: ' Bonjour ' }) } };
  const m = creerMoteur({ gemini, env: {}, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt);
  assert.equal(r.texte, 'Bonjour');
  assert.equal(r.fournisseur, 'gemini');
});

await cas('Modèle principal saturé : bascule sur le modèle Gemini suivant', async () => {
  const gemini = {
    models: {
      generateContent: async ({ model }) => {
        if (model === 'gemini-3.8-flash') throw e(503);
        return { text: `ok ${model}` };
      }
    }
  };
  const env = { GEMINI_TEXT_MODEL: 'gemini-3.8-flash' };
  const m = creerMoteur({ gemini, env, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt);
  assert.equal(r.modele, 'gemini-3.5-flash-lite');
});

await cas('Gemini saturé partout : bascule sur Claude', async () => {
  const gemini = { models: { generateContent: async () => { throw e(503); } } };
  const fetchImpl = async (url) => {
    assert.match(url, /anthropic/);
    return reponseJson(200, { content: [{ type: 'text', text: 'Réponse Claude' }] });
  };
  const m = creerMoteur({ gemini, env: { ANTHROPIC_API_KEY: 'x' }, fetchImpl, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt);
  assert.equal(r.fournisseur, 'anthropic');
  assert.equal(r.texte, 'Réponse Claude');
});

await cas('Clé Gemini refusée (400) : bascule sur service compatible OpenAI', async () => {
  const gemini = { models: { generateContent: async () => { throw e(400, 'API key not valid'); } } };
  const fetchImpl = async (url) => {
    assert.match(url, /chat\/completions$/);
    return reponseJson(200, { choices: [{ message: { content: 'Réponse compatible' } }] });
  };
  const env = { OPENAI_COMPAT_API_KEY: 'k', OPENAI_COMPAT_MODEL: 'mod', OPENAI_COMPAT_BASE_URL: 'https://exemple.test/v1/' };
  const m = creerMoteur({ gemini, env, fetchImpl, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt);
  assert.equal(r.fournisseur, 'openai');
});

await cas('Tout est saturé : erreur temporaire -> 503 avec retryable', async () => {
  const gemini = { models: { generateContent: async () => { throw e(503); } } };
  const fetchImpl = async () => reponseJson(529, { error: { message: 'overloaded' } });
  const m = creerMoteur({ gemini, env: { ANTHROPIC_API_KEY: 'x' }, fetchImpl, journal: silence, delaiReessaiMs: 1 });
  let erreur;
  try { await m.genererTexte(prompt); } catch (x) { erreur = x; }
  assert.ok(estTemporaire(erreur));
  const rep = reponseErreur(erreur, 'description');
  assert.equal(rep.http, 503);
  assert.equal(rep.retryable, true);
});

await cas('Clé refusée sans secours : message clair (pas de saturation)', async () => {
  const gemini = { models: { generateContent: async () => { throw e(400, 'API key not valid'); } } };
  const m = creerMoteur({ gemini, env: {}, journal: silence, delaiReessaiMs: 1 });
  let erreur;
  try { await m.genererTexte(prompt); } catch (x) { erreur = x; }
  const rep = reponseErreur(erreur, 'description');
  assert.equal(rep.http, 502);
  assert.match(rep.error, /Clé API/);
});

await cas('Aucun fournisseur configuré : erreur de configuration', async () => {
  const m = creerMoteur({ gemini: null, env: {}, journal: silence });
  let erreur;
  try { await m.genererTexte(prompt); } catch (x) { erreur = x; }
  assert.equal(reponseErreur(erreur, 'description').http, 503);
  assert.equal(reponseErreur(erreur, 'description').retryable, false);
});

await cas('Réponse vide : réessai puis succès', async () => {
  let n = 0;
  const gemini = { models: { generateContent: async () => ({ text: ++n === 1 ? '' : 'Texte final' }) } };
  const m = creerMoteur({ gemini, env: {}, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt);
  assert.equal(r.texte, 'Texte final');
});

await cas('Délai dépassé : passage au fournisseur suivant', async () => {
  const gemini = { models: { generateContent: () => new Promise(() => {}) } };
  const fetchImpl = async () => reponseJson(200, { content: [{ type: 'text', text: 'Secours' }] });
  const m = creerMoteur({ gemini, env: { ANTHROPIC_API_KEY: 'x' }, fetchImpl, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt, { timeoutMs: 30, delaiGlobalMs: 5000 });
  assert.equal(r.fournisseur, 'anthropic');
});

await cas('Image : succès', async () => {
  const gemini = {
    models: {
      generateContent: async () => ({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } }]
      })
    }
  };
  const m = creerMoteur({ gemini, env: {}, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererImage({ mimeType: 'image/png', base64: 'AAAA', instruction: 'x' });
  assert.equal(r.imageDataUrl, 'data:image/png;base64,AAAA');
});

await cas('Image : aucune image retournée -> 422 sans réessai inutile', async () => {
  let n = 0;
  const gemini = { models: { generateContent: async () => { n += 1; return { candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: 'non' }] } }] }; } } };
  const m = creerMoteur({ gemini, env: {}, journal: silence, delaiReessaiMs: 1 });
  let erreur;
  try { await m.genererImage({ mimeType: 'image/png', base64: 'AAAA', instruction: 'x' }); } catch (x) { erreur = x; }
  assert.equal(reponseErreur(erreur, 'photo').http, 422);
  assert.equal(n, 1);
});


await cas('Principal saturé + secours périmés (404) : l’erreur retenue reste « saturé » (503), pas « modèle introuvable »', async () => {
  const gemini = {
    models: {
      generateContent: async ({ model }) => { throw model === 'gemini-3.8-flash' ? e(503) : e(404, 'model not found'); }
    }
  };
  const m = creerMoteur({ gemini, env: { GEMINI_TEXT_MODEL: 'gemini-3.8-flash' }, journal: silence, delaiReessaiMs: 1 });
  let erreur;
  try { await m.genererTexte(prompt); } catch (x) { erreur = x; }
  assert.equal(reponseErreur(erreur, 'description').http, 503);
});

const liste = (...noms) => async () => (async function* () {
  for (const name of noms) yield { name: `models/${name}`, supportedActions: ['generateContent'] };
})();

await cas('Découverte : les modèles inexistants sont ignorés', async () => {
  const appeles = [];
  const gemini = { models: { list: liste('gemini-3.8-flash', 'gemini-4-flash'), generateContent: async ({ model }) => { appeles.push(model); return { text: 'ok' }; } } };
  const m = creerMoteur({ gemini, env: { GEMINI_TEXT_MODEL: 'gemini-3.8-flash' }, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt);
  assert.equal(r.modele, 'gemini-3.8-flash');
  assert.deepEqual(appeles, ['gemini-3.8-flash']);
});

await cas('Découverte : aucun modèle configuré n’existe -> choix automatique du plus récent', async () => {
  const appeles = [];
  const gemini = {
    models: {
      list: liste('gemini-2-flash', 'gemini-4-flash', 'gemini-4-flash-lite', 'gemini-4-flash-image', 'gemini-4-pro'),
      generateContent: async ({ model }) => { appeles.push(model); return { text: 'ok' }; }
    }
  };
  const m = creerMoteur({ gemini, env: { GEMINI_TEXT_MODEL: 'ancien-modele' }, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt);
  assert.equal(r.modele, 'gemini-4-flash');
  assert.deepEqual(await m.diagnostiquer(), ['gemini-2-flash', 'gemini-4-flash', 'gemini-4-flash-image', 'gemini-4-flash-lite', 'gemini-4-pro']);
});

await cas('Découverte impossible : on garde les modèles configurés (non bloquant)', async () => {
  const gemini = { models: { list: async () => { throw e(500, 'liste KO'); }, generateContent: async () => ({ text: 'ok' }) } };
  const m = creerMoteur({ gemini, env: {}, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererTexte(prompt);
  assert.equal(r.fournisseur, 'gemini');
});

await cas('Image : modèle configuré inexistant -> modèle image disponible choisi automatiquement', async () => {
  const gemini = {
    models: {
      list: liste('gemini-4-flash', 'gemini-4-flash-image'),
      generateContent: async ({ model }) => {
        assert.equal(model, 'gemini-4-flash-image');
        return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'BBBB' } }] } }] };
      }
    }
  };
  const m = creerMoteur({ gemini, env: { GEMINI_IMAGE_MODEL: 'image-retire' }, journal: silence, delaiReessaiMs: 1 });
  const r = await m.genererImage({ mimeType: 'image/png', base64: 'AAAA', instruction: 'x' });
  assert.equal(r.modele, 'gemini-4-flash-image');
});

await cas('Valeurs aléatoires du bouton Generate de Render : ignorées, secours désactivés', async () => {
  const env = nettoyerEnv({
    ANTHROPIC_API_KEY: '7a39f736cbfb00e4de8ed8b5f9f16f08',
    OPENAI_COMPAT_API_KEY: 'sk-vraie-cle',
    OPENAI_COMPAT_BASE_URL: '7a39f736cbfb00e4de8ed8b5f9f16f08',
    OPENAI_COMPAT_MODEL: 'e11c057416f9ac43551b047093ade41c',
    AUTRE: '7a39f736cbfb00e4de8ed8b5f9f16f08'
  }, silence);
  assert.equal(env.ANTHROPIC_API_KEY, '');
  assert.equal(env.OPENAI_COMPAT_BASE_URL, '');
  assert.equal(env.OPENAI_COMPAT_MODEL, '');
  assert.equal(env.OPENAI_COMPAT_API_KEY, 'sk-vraie-cle');
  assert.equal(env.AUTRE, '7a39f736cbfb00e4de8ed8b5f9f16f08'); // hors préfixes IA : intact
  const gemini = { models: { generateContent: async () => ({ text: 'ok' }) } };
  const m = creerMoteur({ gemini, env: { ANTHROPIC_API_KEY: '7a39f736cbfb00e4de8ed8b5f9f16f08' }, journal: silence });
  assert.deepEqual(m.fournisseursTexte().map((f) => f.nom), ['gemini']);
});

await cas('URL de base invalide : fournisseur compatible OpenAI désactivé', async () => {
  const gemini = { models: { generateContent: async () => ({ text: 'ok' }) } };
  const env = { OPENAI_COMPAT_API_KEY: 'k', OPENAI_COMPAT_MODEL: 'm', OPENAI_COMPAT_BASE_URL: 'pas-une-url' };
  const m = creerMoteur({ gemini, env, journal: silence });
  assert.deepEqual(m.fournisseursTexte().map((f) => f.nom), ['gemini']);
});

await cas('Image : choix automatique d’un modèle image même sans suffixe « flash-image »', async () => {
  const gemini = {
    models: {
      list: liste('gemini-3.8-flash', 'gemini-3.5-pro-image-preview'),
      generateContent: async ({ model }) => {
        assert.equal(model, 'gemini-3.5-pro-image-preview');
        return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'CCCC' } }] } }] };
      }
    }
  };
  const m = creerMoteur({ gemini, env: { GEMINI_IMAGE_MODEL: 'gemini-3.8-flash-image' }, journal: silence });
  const r = await m.genererImage({ mimeType: 'image/png', base64: 'AAAA', instruction: 'x' });
  assert.equal(r.modele, 'gemini-3.5-pro-image-preview');
});

console.log(`\n${reussis} tests réussis.`);
