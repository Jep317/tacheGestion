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
  base({ id: '00000000-0000-0000-0000-000000000001', texte_brut: 'appeler le garage', titre: 'Appeler le garage', horizon: 'maintenant', ordre: 1, categorie_id: 'c1', sous_faites: 1, sous_total: 3 }),
  base({ id: '00000000-0000-0000-0000-000000000002', texte_brut: 'impots', titre: 'Déclarer les impôts', horizon: 'bientot', ordre: 1, echeance: AUJ }),
  base({ id: '00000000-0000-0000-0000-000000000003', texte_brut: 'truc en vrac <img src=x onerror=window.__pirate=1>', etat: 'a_trier' }),
  base({ id: '00000000-0000-0000-0000-000000000004', texte_brut: 'idee', titre: 'Exercice impro', type: 'note', projet: 'Impro', details: '## Règle\nUn **exercice**.' }),
];

/** Ouvre l'appli avec une session simulée ; renvoie la page et la liste des écritures envoyées à « Supabase ». */
async function ouvrir({ connecte = true, userAgent, liste: autre = {}, retenir = false } = {}) {
  const crees = []; // retenir : les éléments créés reviennent dans la liste (comme la vraie base)
  const contexte = await navigateur.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block', ...(userAgent ? { userAgent } : {}) });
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
    if (table === 'rpc/liste_affichage') {
      const liste = { jour: AUJ, items: [...ITEMS, ...crees], courses: null, hors_liste: [], categories: [{ id: 'c1', nom: 'Maison', ordre: 1 }], checklist: [], sequences: [], ...autre };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(liste) });
    }
    if (req.method() !== 'GET') {
      ecritures.push({ methode: req.method(), table, corps: req.postDataJSON?.() ?? null, filtre: url.search });
      if (retenir && table.startsWith('items') && req.method() === 'POST') crees.push(base({ ...req.postDataJSON(), id: '00000000-0000-0000-0000-0000000000ff' }));
      const un = (req.headers().accept || '').includes('vnd.pgrst.object'); // .single() : un objet, pas un tableau
      const cree = { id: '00000000-0000-0000-0000-0000000000ff' };
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(req.method() === 'POST' ? (un ? cree : [cree]) : []) });
    }
    let corps = [];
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
  // Compteur de sous-tâches calculé par la base (liste_affichage).
  await liste.locator('li.item', { hasText: 'Appeler le garage' }).getByText('1/3').waitFor();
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

test('glisser une tâche au-dessus d\'une autre appelle deplacer_item (même fonction que le widget)', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir();
  const liste = page.locator('#vue-liste');
  const source = liste.locator('li.item', { hasText: 'Déclarer les impôts' }).first().locator('.titre');
  const cible = liste.locator('li.item', { hasText: 'Appeler le garage' }).first();
  await source.waitFor();
  const a = await source.boundingBox();
  const b = await cible.boundingBox();
  await page.mouse.move(a.x + 20, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 20, a.y + a.height / 2 - 20, { steps: 4 });
  await page.mouse.move(b.x + 20, b.y + 4, { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction(() => document.body.innerText.includes('Déplacée dans « Maintenant »'));
  const appel = ecritures.find((e) => e.table === 'rpc/deplacer_item');
  assert.deepEqual(appel.corps, { p_id: '00000000-0000-0000-0000-000000000002', p_horizon: 'maintenant', p_position: 0 });
  assert.equal(ecritures.filter((e) => e.table === 'items').length, 0, 'plus de mise à jour tâche par tâche');
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('fenêtre Catégories : la liste s\'affiche et un ajout passe par la table et le journal', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir();
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  await page.locator('#filtres [data-gerer]').click();
  await page.locator('#liste-categories [data-renommer]').first().waitFor();
  assert.equal(await page.locator('#liste-categories [data-renommer]').first().inputValue(), 'Maison');
  await page.locator('#nouvelle-categorie').fill('Jardin');
  await page.locator('#nouvelle-categorie').press('Enter');
  await page.waitForFunction(() => document.querySelector('#nouvelle-categorie').value === '');
  const ajout = ecritures.find((e) => e.table === 'categories' && e.methode === 'POST');
  assert.deepEqual(ajout.corps, { nom: 'Jardin', ordre: 2 });
  const j = ecritures.find((e) => e.table === 'journal');
  assert.equal(j.corps.action, 'categorie_creee');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#dlg-categories').isHidden(), true);
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('courses : ajouter plusieurs articles sans doublon, puis modifier un article', { skip: !chromium && 'playwright absent' }, async () => {
  const courses = { id: 'k1', type: 'tache', special: 'courses', titre: '🛒 Courses', etat: 'a_faire' };
  const checklist = [{ id: 'l1', item_id: 'k1', texte: 'Beurre', coche: false, ordre: 1 }];
  const { page, ecritures, erreurs, fermer } = await ouvrir({ liste: { courses, checklist } });
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  await page.locator('[data-vue="courses"]').click();
  await page.locator('#liste-courses').getByText('Beurre').waitFor();
  assert.match(await page.locator('[data-vue="courses"]').innerText(), /Courses 1/);
  await page.locator('#saisie').fill('lait, pain, beurre');
  await page.locator('#saisie').press('Enter');
  await page.waitForFunction(() => document.querySelector('#saisie').value === '');
  const ajout = ecritures.find((e) => e.table === 'checklist' && e.methode === 'POST');
  assert.deepEqual(ajout.corps.map((l) => [l.texte, l.ordre]), [['lait', 2], ['pain', 3]]); // « beurre » est déjà dans la liste
  await page.locator('[data-article-modifier="l1"]').click({ force: true });
  await page.locator('[data-article-champ="l1"]').fill('Beurre doux');
  await page.locator('[data-article-champ="l1"]').press('Enter');
  await page.waitForFunction(() => document.body.innerText.includes('Beurre doux'));
  let modif;
  for (let n = 0; n < 50 && !modif; n++) { modif = ecritures.find((e) => e.table === 'checklist' && e.methode === 'PATCH'); await page.waitForTimeout(100); }
  assert.deepEqual(modif.corps, { texte: 'Beurre doux' });
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('fenêtre Sujets : renommer un sujet change ses éléments et l\'inscrit au journal', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir();
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  await page.getByRole('tab', { name: 'Notes' }).click();
  await page.locator('#projets [data-gerer-projets]').click();
  const champ = page.locator('#liste-projets [data-renommer-projet="impro"]');
  assert.equal(await champ.inputValue(), 'Impro');
  await champ.fill('Théâtre');
  await champ.press('Enter');
  let j;
  for (let n = 0; n < 50 && !j; n++) { j = ecritures.find((e) => e.table === 'journal'); await page.waitForTimeout(100); }
  const modif = ecritures.find((e) => e.table === 'items' && e.methode === 'PATCH');
  assert.deepEqual(modif.corps, { projet: 'Théâtre' });
  assert.match(decodeURIComponent(modif.filtre), /id=in\.\("?00000000-0000-0000-0000-000000000004"?\)/);
  assert.equal(j.corps[0].action, 'projet_renomme');
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('fiche : échéance « Aujourd\'hui », rappel « Dans 1 h » et répétition hebdomadaire', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir();
  const id = '00000000-0000-0000-0000-000000000001'; // sans échéance : rappels « Dans 1 h », « Ce soir »…
  await page.locator('#vue-liste').getByText('Déclarer les impôts').waitFor();
  assert.match(await page.locator('#vue-liste .tag.echeance.du-jour').first().innerText(), /Aujourd'hui/);
  await page.locator('#vue-liste').getByText('Appeler le garage').first().click();
  await page.locator(`[data-reglages]`).first().click();
  const avant = Date.now();
  await page.locator(`[data-rappel-de="${id}"]`).selectOption('dans1h');
  let rappel;
  for (let n = 0; n < 50 && !rappel; n++) { rappel = ecritures.find((e) => e.table === 'rappels'); await page.waitForTimeout(100); }
  assert.equal(rappel.corps.item_id, id);
  const ecart = new Date(rappel.corps.quand).getTime() - avant;
  assert.ok(ecart > 3500e3 && ecart < 3700e3, 'environ une heure plus tard');
  await page.locator(`[data-repeter-de="${id}"]`).selectOption('semaine');
  let rep;
  for (let n = 0; n < 50 && !rep; n++) { rep = ecritures.find((e) => e.table === 'items' && e.methode === 'PATCH' && e.corps.recurrence); await page.waitForTimeout(100); }
  assert.equal(rep.corps.recurrence.freq, 'semaine');
  assert.equal(rep.corps.recurrence.jours.length, 1);
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('dans le panneau Windows : boutons masquer, verrouiller, réduire', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, erreurs, fermer } = await ouvrir({ userAgent: 'Mozilla/5.0 TachesPanneau/3' });
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  assert.equal(await page.locator('.btn-masquer').textContent(), '✕');
  assert.equal(await page.locator('.btn-verrou').count(), 1);
  assert.equal(await page.locator('.btn-reduire').count(), 1);
  assert.equal(await page.locator('.barre-reduite').count(), 1);
  assert.ok(await page.evaluate(() => document.body.classList.contains('panneau3')));
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('dans un navigateur ordinaire : pas de boutons du panneau', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, fermer } = await ouvrir();
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  assert.equal(await page.locator('.btn-masquer').count(), 0);
  await fermer();
});

test('« Compléter » une tâche : créée rangée, sa fiche s\'ouvre avec les réglages', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir({ retenir: true });
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  await page.locator('#saisie').fill('Réparer le portail\nla charnière du bas');
  await page.locator('#btn-completer').click();
  const fiche = page.locator('#vue-liste li.item.ouvert', { hasText: 'Réparer le portail' });
  await fiche.waitFor();
  await fiche.locator('select[data-categorie-de]').waitFor();
  const ajout = ecritures.find((e) => e.table.startsWith('items') && e.methode === 'POST');
  assert.equal(ajout.corps.titre, 'Réparer le portail');
  assert.equal(ajout.corps.details, 'la charnière du bas');
  assert.equal(ajout.corps.etat, 'a_faire');
  assert.equal(ajout.corps.horizon, 'maintenant');
  assert.ok(ajout.corps.trie_le);
  const j = ecritures.find((e) => e.table === 'journal');
  assert.equal(j.corps.par, 'jeremie');
  assert.equal(j.corps.apres.complete, true);
  assert.equal(await page.locator('#saisie').inputValue(), '');
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('« Compléter » une note (Ctrl + Entrée) : l\'écriture plein écran s\'ouvre', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir({ retenir: true });
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  await page.locator('[data-vue="notes"]').click();
  await page.locator('#saisie').fill('Idée de spectacle');
  await page.locator('#saisie').press('Control+Enter');
  await page.locator('.ecrivain').waitFor();
  const ajout = ecritures.find((e) => e.table.startsWith('items') && e.methode === 'POST');
  assert.equal(ajout.corps.type, 'note');
  assert.equal(ajout.corps.titre, 'Idée de spectacle');
  assert.equal(ajout.corps.etat, 'a_faire');
  assert.equal(ajout.corps.horizon, undefined);
  assert.deepEqual(erreurs, []);
  await fermer();
});

test('« Compléter » est caché dans la liste de courses', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, fermer } = await ouvrir();
  await page.locator('#vue-liste').getByText('Appeler le garage').waitFor();
  assert.equal(await page.locator('#btn-completer').isVisible(), true);
  await page.locator('[data-vue="courses"]').click();
  assert.equal(await page.locator('#btn-completer').isVisible(), false);
  await fermer();
});

test('Carte : « ＋ Tâche » puis « Compléter » crée la tâche rangée et ouvre sa fiche', { skip: !chromium && 'playwright absent' }, async () => {
  const { page, ecritures, erreurs, fermer } = await ouvrir({ retenir: true });
  await page.goto(adresse + 'carte.html');
  await page.getByText('Exercice impro').first().waitFor();
  await page.locator('[data-mode="taches"]').click();
  await page.locator('#btn-nouvelle-tache').click();
  await page.locator('#nouvelle-tache input[name="texte"]').fill('Tailler la haie');
  await page.locator('#nouvelle-tache [data-completer-tache]').click();
  await page.locator('#apercu:not([hidden])').waitFor();
  const ajout = ecritures.find((e) => e.table.startsWith('items') && e.methode === 'POST');
  assert.equal(ajout.corps.titre, 'Tailler la haie');
  assert.equal(ajout.corps.etat, 'a_faire');
  assert.equal(ajout.corps.horizon, 'maintenant');
  assert.equal(await page.locator('#nouvelle-tache').isHidden(), true);
  assert.deepEqual(erreurs, []);
  await fermer();
});
