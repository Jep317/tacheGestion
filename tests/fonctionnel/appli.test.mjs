// Tests fonctionnels de l'appli web (aussi chargée par le panneau Windows) dans un vrai navigateur (Chromium).
// Supabase est simulé : aucune donnée réelle n'est lue ni écrite.
// Lancer : node --test tests/fonctionnel/   (il faut le paquet « playwright » et Chromium, voir tests/LISEZ-MOI.md)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* pas de navigateur : tests sautés */ }

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
let serveur, adresse, navigateur;

before(async () => {
  if (!chromium) return;
  serveur = createServer(async (req, res) => {
    const chemin = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    try {
      const corps = await readFile(join(RACINE, chemin || 'index.html'));
      res.writeHead(200, { 'content-type': TYPES[extname(chemin)] || 'application/octet-stream' });
      res.end(corps);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  adresse = `http://127.0.0.1:${serveur.address().port}/`;
  navigateur = await chromium.launch();
});
after(async () => { await navigateur?.close(); serveur?.close(); });

const AUJ = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const base = (champs) => ({
  texte_brut: '', titre: null, details: null, type: 'tache', categorie_id: null, horizon: null, etat: 'a_faire', theme: null, projet: null, groupe: null,
  ordre: null, echeance: null, echeance_heure: null, recurrence: null, cree_le: '2026-12-01T10:00:00Z', parent_id: null, priorite_jour: null,
  priorite_rang: null, priorite_raison: null, special: null, agenda: false, sequence_id: null, sequence_rang: null, sequence_jour: null, ...champs,
});
const ITEMS = [
  base({ id: '00000000-0000-0000-0000-000000000001', texte_brut: 'appeler le garage', titre: 'Appeler le garage', horizon: 'maintenant', ordre: 1, categorie_id: 'c1' }),
  base({ id: '00000000-0000-0000-0000-000000000002', texte_brut: 'impots', titre: 'Déclarer les impôts', horizon: 'bientot', ordre: 1, echeance: AUJ }),
  base({ id: '00000000-0000-0000-0000-000000000003', texte_brut: 'truc en vrac <img src=x onerror=window.__pirate=1>', etat: 'a_trier' }),
  base({ id: '00000000-0000-0000-0000-000000000004', texte_brut: 'idee', titre: 'Exercice impro', type: 'note', projet: 'Impro', details: '## Règle\nUn **exercice**.' }),
];

/** Ouvre l'appli avec une session simulée ; renvoie la page et la liste des écritures envoyées à « Supabase ». */
async function ouvrir({ connecte = true } = {}) {
  const contexte = await navigateur.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block' });
  const ecritures = [];
  const erreurs = [];
  if (connecte) {
    await contexte.addInitScript(() => {
      const fin = Math.floor(Date.now() / 1000) + 3600;
      localStorage.setItem('sb-rxkcnajehfzckwfuxdqp-auth-token', JSON.stringify({
        access_token: 'faux.jeton.test', token_type: 'bearer', expires_in: 3600, expires_at: fin, refresh_token: 'faux',
        user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'test@exemple.org' },
      }));
    });
  }
  await contexte.route('https://rxkcnajehfzckwfuxdqp.supabase.co/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const table = url.pathname.split('/rest/v1/')[1];
    if (req.method() !== 'GET') {
      ecritures.push({ methode: req.method(), table, corps: req.postDataJSON?.() ?? null, filtre: url.search });
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(req.method() === 'POST' ? [{ id: '00000000-0000-0000-0000-0000000000ff' }] : []) });
    }
    let corps = [];
    if (table === 'items' && url.searchParams.get('etat')?.startsWith('in.')) corps = ITEMS;
    else if (table === 'categories') corps = [{ id: 'c1', nom: 'Maison', ordre: 1 }];
    const objet = (req.headers().accept || '').includes('vnd.pgrst.object');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(objet ? null : corps) });
  });
  await contexte.routeWebSocket(/supabase\.co/, () => { /* temps réel coupé */ });
  const page = await contexte.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => erreurs.push(e.message));
  await page.goto(adresse + 'index.html');
  return { page, ecritures, erreurs, fermer: () => contexte.close() };
}

test('sans session : l\'écran de connexion s\'affiche', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, erreurs, fermer } = await ouvrir({ connecte: false });
  await page.locator('#ecran-connexion').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#ecran-appli').isHidden(), true);
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('la liste s\'affiche par horizon, sans exécuter le HTML saisi', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, erreurs, fermer } = await ouvrir();
  const liste = page.locator('#vue-liste');
  await liste.getByText('Appeler le garage').waitFor();
  await liste.getByText('Déclarer les impôts').waitFor();
  await liste.getByText(/truc en vrac/).waitFor();
  assert.equal(await page.evaluate(() => window.__pirate), undefined, 'le HTML d\'une tâche ne doit pas s\'exécuter');
  // Les notes ne sont pas dans la liste des tâches.
  assert.equal(await liste.getByText('Exercice impro').count(), 0);
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('ajouter une tâche en vrac l\'envoie « à trier » et l\'inscrit au journal', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir();
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  await page.locator('#saisie').fill('  acheter des piles  ');
  await page.locator('#saisie').press('Enter');
  await page.waitForFunction(() => document.body.innerText.includes('Claude le rangera'));
  const ajout = ecritures.find((e) => e.table === 'items' && e.methode === 'POST');
  assert.deepEqual(ajout.corps, { texte_brut: 'acheter des piles', source: 'app' });
  const j = ecritures.find((e) => e.table === 'journal');
  assert.equal(j.corps.action, 'cree');
  assert.equal(j.corps.par, 'appli');
  assert.equal(await page.locator('#saisie').inputValue(), '');
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('cocher une tâche la passe en « fait » après confirmation', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir();
  const ligne = page.locator('#vue-liste li.item', { hasText: 'Appeler le garage' }).first();
  await ligne.locator('button.case').click();
  await page.getByRole('button', { name: 'Terminer' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('Fait : Appeler le garage'));
  const maj = ecritures.find((e) => e.table === 'items' && e.methode === 'PATCH');
  assert.equal(maj.corps.etat, 'fait');
  assert.ok(maj.corps.fait_le);
  assert.match(maj.filtre, /id=eq\.00000000-0000-0000-0000-000000000001/);
  assert.equal(ecritures.find((e) => e.table === 'journal').corps.action, 'termine');
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('onglet Notes : la note s\'affiche avec son sujet', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, erreurs, fermer } = await ouvrir();
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  await page.getByRole('tab', { name: 'Notes' }).click();
  await page.locator('#vue-notes').getByText('Impro').first().waitFor();
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('la Carte se charge sans erreur', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, erreurs, fermer } = await ouvrir();
  await page.goto(adresse + 'carte.html');
  await page.getByText('Exercice impro').first().waitFor();
  assert.deepEqual(erreurs, []);
  await fermer();
});
