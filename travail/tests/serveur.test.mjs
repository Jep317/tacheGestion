// Serveur local de la version travail : base en mémoire, rien n'est écrit sur le disque (sauf le test du dossier).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demarrer } from '../serveur.mjs';
import { creerClientLocal } from '../../local.js';

let s, sb;
before(async () => {
  s = await demarrer({ port: 0, dossier: null, journaliser: () => {} });
  sb = creerClientLocal(s.url.slice(0, -1));
});
after(async () => { await s.fermer(); });

/** Requête brute, pour choisir les en-têtes (Host, Origin) qu'un navigateur ne laisse pas choisir. */
function brut(chemin, { methode = 'GET', entetes = {}, corps } = {}) {
  return new Promise((ok, ko) => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path: chemin, method: methode, headers: entetes }, (rep) => {
      let t = '';
      rep.on('data', (m) => (t += m));
      rep.on('end', () => ok({ code: rep.statusCode, entetes: rep.headers, texte: t }));
    });
    req.on('error', ko);
    if (corps) req.write(corps);
    req.end();
  });
}

test('toutes les migrations passent et la base répond comme Supabase', async () => {
  const { data, error } = await sb.rpc('liste_affichage');
  assert.equal(error, null);
  assert.ok(Array.isArray(data.items));
  assert.match(data.jour, /^\d{4}-\d{2}-\d{2}$/);
});

test('ajouter, lire, filtrer, trier, modifier, supprimer', async () => {
  const a = await sb.from('items').insert({ texte_brut: 'Relire la spec', titre: 'Relire la spec', etat: 'a_faire', horizon: 'maintenant' }).select('id').single();
  assert.equal(a.error, null);
  assert.deepEqual(Object.keys(a.data), ['id']);
  const b = await sb.from('items').insert([{ texte_brut: 'B', titre: 'B', etat: 'a_faire', horizon: 'bientot', echeance: '2026-12-24' }]).select('id, echeance');
  assert.equal(b.data[0].echeance, '2026-12-24');

  const lus = await sb.from('items').select('id, titre, cree_le').in('id', [a.data.id, b.data[0].id]).order('titre');
  assert.deepEqual(lus.data.map((i) => i.titre), ['B', 'Relire la spec']);
  assert.match(lus.data[0].cree_le, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?\+00:00$/);

  assert.equal((await sb.from('items').select('id').eq('id', a.data.id).is('echeance', null)).data.length, 1);
  assert.equal((await sb.from('items').select('id').eq('id', b.data[0].id).not('echeance', 'is', null)).data.length, 1);
  assert.equal((await sb.from('items').select('id').gte('echeance', '2026-12-25')).data.length, 0);
  assert.deepEqual((await sb.from('items').select('id').in('id', [])).data, []);

  const maj = await sb.from('items').update({ titre: 'Relire la spec v2', recurrence: null }).eq('id', a.data.id);
  assert.equal(maj.error, null);
  assert.equal(maj.data, null);
  const un = await sb.from('items').select('titre').eq('id', a.data.id).single();
  assert.equal(un.data.titre, 'Relire la spec v2');

  const depl = await sb.rpc('deplacer_item', { p_id: a.data.id, p_horizon: 'bientot', p_position: 0 });
  assert.equal(depl.error, null);
  const liste = (await sb.rpc('liste_affichage')).data.items;
  assert.equal(liste.find((i) => i.id === a.data.id).horizon, 'bientot');

  assert.equal((await sb.from('items').delete().eq('id', b.data[0].id)).error, null);
  assert.equal((await sb.from('items').select('id').eq('id', b.data[0].id).maybeSingle()).data, null);
});

test('les garde-fous : pas de mise à jour ni de suppression sans filtre, noms vérifiés', async () => {
  assert.match((await sb.from('items').update({ titre: 'x' })).error.message, /sans filtre/);
  assert.match((await sb.from('items').delete()).error.message, /sans filtre/);
  assert.match((await sb.from('pg_shadow').select('*')).error.message, /Table inconnue/);
  assert.match((await sb.from('items').select('id; drop table items')).error.message, /Colonne invalide/);
  assert.match((await sb.from('items').select('id').eq('id) or (1=1', 'x')).error.message, /Colonne invalide/);
  assert.match((await sb.rpc('pg_sleep', { seconds: 1 })).error.message, /Fonction inconnue/);
  assert.equal((await sb.from('items').select('id').eq('id', '00000000-0000-0000-0000-000000000000').single()).error.code, 'PGRST116');
});

test('un autre site ne peut pas parler à la base', async () => {
  const corps = JSON.stringify({ table: 'items', action: 'select' });
  const sansEntete = await brut('/api/requete', { methode: 'POST', entetes: { 'Content-Type': 'application/json' }, corps });
  assert.equal(sansEntete.code, 403);
  const autreOrigine = await brut('/api/requete', { methode: 'POST', entetes: { 'X-Taches': 'travail', Origin: 'https://exemple.com' }, corps });
  assert.equal(autreOrigine.code, 403);
  const autreHote = await brut('/api/requete', { methode: 'POST', entetes: { 'X-Taches': 'travail', Host: 'pirate.exemple.com' }, corps });
  assert.equal(autreHote.code, 403);
  const flux = await brut('/api/flux', { entetes: { Origin: 'https://exemple.com' } });
  assert.equal(flux.code, 403);
});

test("l'appli web de la maison peut seulement savoir si la version travail tourne", async () => {
  const pre = await brut('/api/etat', { methode: 'OPTIONS', entetes: { Origin: 'https://jep317.github.io' } });
  assert.equal(pre.code, 204);
  assert.equal(pre.entetes['access-control-allow-private-network'], 'true');
  const etat = await brut('/api/etat', { entetes: { Origin: 'https://jep317.github.io' } });
  assert.equal(etat.entetes['access-control-allow-origin'], 'https://jep317.github.io');
  assert.equal(JSON.parse(etat.texte).travail, true);
  const autre = await brut('/api/etat', { entetes: { Origin: 'https://exemple.com' } });
  assert.equal(autre.entetes['access-control-allow-origin'], undefined);
  const infos = await brut('/api/infos', { entetes: { Origin: 'https://jep317.github.io' } });
  assert.equal(infos.code, 403);
});

test('fichiers servis : l’appli oui, le reste du dépôt non ; config.js dit « travail »', async () => {
  const config = await brut('/config.js');
  assert.match(config.texte, /export const MODE = 'travail';/);
  assert.equal((await brut('/')).code, 200);
  assert.equal((await brut('/carte.html')).code, 200);
  assert.equal((await brut('/vendor/supabase-js-2.45.4.js')).code, 200);
  assert.equal((await brut('/travail/')).code, 200);
  assert.equal((await brut('/travail/accueil.js')).code, 200);
  for (const interdit of ['/supabase/01_schema.sql', '/travail/serveur.mjs', '/travail/package.json', '/../package.json', '/%2e%2e/README.md',
    '/android/build.gradle', '/.git/config', '/tests/package.json', '/travail/sql/00_compat.sql']) {
    assert.equal((await brut(interdit)).code, 404, interdit);
  }
});

test('les changements sont annoncés aux pages ouvertes', async () => {
  const ctrl = new AbortController();
  const rep = await fetch(s.url + 'api/flux', { signal: ctrl.signal });
  const lecteur = rep.body.getReader();
  const recu = (async () => {
    let t = '';
    while (!t.includes('data:')) t += new TextDecoder().decode((await lecteur.read()).value);
    return JSON.parse(t.slice(t.indexOf('data:') + 5).split('\n')[0]);
  })();
  await new Promise((r) => setTimeout(r, 50));
  const a = await sb.from('categories').insert({ nom: 'Projet X' }).select('id').single();
  const e = await recu;
  ctrl.abort();
  assert.equal(e.table, 'categories');
  assert.equal(e.eventType, 'INSERT');
  assert.equal(e.new.id, a.data.id);
});

test('base dans un dossier : rien n’est rejoué au 2e démarrage, sauvegarde du jour créée', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'taches-travail-'));
  try {
    const premier = await demarrer({ port: 0, dossier, journaliser: () => {} });
    await premier.fermer();
    const messages = [];
    const second = await demarrer({ port: 0, dossier, journaliser: (m) => messages.push(m) });
    await second.fermer();
    assert.deepEqual(messages.filter((m) => m.startsWith('Base mise à jour')), []);
    assert.equal(readdirSync(join(dossier, 'sauvegardes')).length, 1);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});
