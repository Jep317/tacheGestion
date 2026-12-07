// Tests unitaires de logique.js (dates, horizons, répétitions, réordonnancement, carte, séquences).
// Lancer : node --test tests/   (voir tests/LISEZ-MOI.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  echap, aujourdhui, isoJour, dateDe, jourSemaine, ajouterJours, joursJusqua, heureCourte, minutesDe,
  horizonSelonEcheance, texteRecurrence, premiereDate, respecte, calculerDeplacement, empiler, planSequence, colonneDeDate, cleProjet, quandRappel, ligneComplete,
} from '../logique.js';
import { readFileSync } from 'node:fs';

test('echap neutralise le HTML', () => {
  assert.equal(echap('<b a="1">\'&'), '&lt;b a=&quot;1&quot;&gt;&#39;&amp;');
  assert.equal(echap(null), '');
  assert.equal(echap(42), '42');
});

test('aujourdhui donne la date de Paris, même tard le soir en UTC', () => {
  assert.equal(aujourdhui(new Date('2026-12-05T23:30:00Z')), '2026-12-06'); // 0 h 30 à Paris
  assert.equal(aujourdhui(new Date('2026-07-01T21:59:00Z')), '2026-07-01'); // 23 h 59 à Paris (heure d'été)
  assert.equal(aujourdhui(new Date('2026-07-01T22:01:00Z')), '2026-07-02');
});

test('dates : ajout de jours, fin de mois, changement d\'heure, année bissextile', () => {
  assert.equal(ajouterJours('2026-01-31', 1), '2026-02-01');
  assert.equal(ajouterJours('2026-03-28', 2), '2026-03-30'); // passage à l'heure d'été le 29
  assert.equal(ajouterJours('2026-10-24', 2), '2026-10-26'); // passage à l'heure d'hiver le 25
  assert.equal(ajouterJours('2028-02-28', 1), '2028-02-29');
  assert.equal(ajouterJours('2026-01-01', -1), '2025-12-31');
  assert.equal(isoJour(dateDe('2026-05-09')), '2026-05-09');
  assert.equal(joursJusqua('2026-12-25', '2026-12-05'), 20);
  assert.equal(joursJusqua('2026-03-30', '2026-03-28'), 2);
  assert.equal(joursJusqua('2026-12-01', '2026-12-05'), -4);
});

test('jourSemaine : 1 = lundi … 7 = dimanche (comme isodow)', () => {
  assert.equal(jourSemaine('2026-12-07'), 1); // lundi
  assert.equal(jourSemaine('2026-12-05'), 6); // samedi
  assert.equal(jourSemaine('2026-12-06'), 7); // dimanche
});

test('heures', () => {
  assert.equal(heureCourte('09:30:00'), '09 h 30');
  assert.equal(heureCourte('14:00:00'), '14 h');
  assert.equal(heureCourte(null), '');
  assert.equal(minutesDe('09:30'), 570);
  assert.equal(minutesDe(null), 540);
});

test('horizonSelonEcheance : mêmes seuils que la base (1, 7, 30 jours)', () => {
  const auj = '2026-12-05';
  const cas = { '-3': 'maintenant', 0: 'maintenant', 1: 'maintenant', 2: 'bientot', 7: 'bientot', 8: 'plus_tard', 30: 'plus_tard', 31: 'un_jour', 400: 'un_jour' };
  for (const [n, attendu] of Object.entries(cas)) assert.equal(horizonSelonEcheance(ajouterJours(auj, Number(n)), auj), attendu, `J+${n}`);
});

test('texteRecurrence', () => {
  assert.equal(texteRecurrence(null), '');
  assert.equal(texteRecurrence({ freq: 'jour' }), 'tous les jours');
  assert.equal(texteRecurrence({ freq: 'jour', intervalle: 3 }), 'tous les 3 jours');
  assert.equal(texteRecurrence({ freq: 'jour' }, true), 'chaque jour');
  assert.equal(texteRecurrence({ freq: 'semaine', jours: [4, 1] }), 'chaque lundi, jeudi');
  assert.equal(texteRecurrence({ freq: 'semaine', jours: [4, 1] }, true), 'lun, jeu');
  assert.equal(texteRecurrence({ freq: 'semaine', jours: [5] }, true), 'le vendredi');
  assert.equal(texteRecurrence({ freq: 'semaine', jours: [1], intervalle: 2 }), 'toutes les 2 semaines, le lundi');
  assert.equal(texteRecurrence({ freq: 'semaine', jours: [1], intervalle: 2 }, true), 'le lundi /2 sem.');
  assert.equal(texteRecurrence({ freq: 'mois', jour: 15 }), 'tous les mois, le 15');
  assert.equal(texteRecurrence({ freq: 'mois', jour: 15 }, true), 'le 15 du mois');
  assert.equal(texteRecurrence({ freq: 'an' }), 'tous les ans');
  assert.equal(texteRecurrence({ freq: 'jour', depuis: 'fait' }), 'tous les jours, à compter du jour où c\'est fait');
});

test('premiereDate : prochain jour de la semaine voulu', () => {
  assert.equal(premiereDate({ freq: 'semaine', jours: [1] }, '2026-12-05'), '2026-12-07'); // samedi -> lundi
  assert.equal(premiereDate({ freq: 'semaine', jours: [6] }, '2026-12-05'), '2026-12-05'); // déjà samedi
  assert.equal(premiereDate({ freq: 'jour' }, '2026-12-05'), '2026-12-05');
});

test('premiereDate : jour du mois, y compris le 31 des mois courts', () => {
  assert.equal(premiereDate({ freq: 'mois', jour: 10 }, '2026-12-05'), '2026-12-10');
  assert.equal(premiereDate({ freq: 'mois', jour: 3 }, '2026-12-05'), '2027-01-03');
  assert.equal(premiereDate({ freq: 'mois', jour: 31 }, '2027-02-10'), '2027-02-28');
  assert.equal(premiereDate({ freq: 'mois', jour: 31 }, '2028-02-10'), '2028-02-29');
});

test('respecte', () => {
  assert.equal(respecte({ freq: 'semaine', jours: [1, 3] }, '2026-12-07'), true);
  assert.equal(respecte({ freq: 'semaine', jours: [1, 3] }, '2026-12-08'), false);
  assert.equal(respecte({ freq: 'mois', jour: 15 }, '2026-12-15'), true);
  assert.equal(respecte({ freq: 'mois', jour: 31 }, '2027-02-28'), true); // dernier jour d'un mois court
  // Correction : un 31 ne « respecte » pas une répétition le 15 (avant : toute fin de mois passait).
  assert.equal(respecte({ freq: 'mois', jour: 15 }, '2026-12-31'), false);
  assert.equal(respecte({ freq: 'jour' }, '2026-12-31'), true);
});

test('calculerDeplacement : en tête, renumérotation sans trou, changement d\'horizon', () => {
  const a = { id: 'a', horizon: 'maintenant', ordre: 1 };
  const b = { id: 'b', horizon: 'maintenant', ordre: 2 };
  const c = { id: 'c', horizon: 'maintenant', ordre: 5 };
  const x = { id: 'x', horizon: 'bientot', ordre: 1 };
  const ch = calculerDeplacement([a, b, c], x, 'maintenant', 0);
  const vu = Object.fromEntries(ch.map((k) => [k.i.id, k.champs]));
  assert.deepEqual(vu, { x: { horizon: 'maintenant' }, a: { ordre: 2 }, b: { ordre: 3 }, c: { ordre: 4 } });
  assert.deepEqual(ch.find((k) => k.i === x).ancien, { horizon: 'bientot', ordre: 1 });
});

test('calculerDeplacement : position inconnue = à la fin ; rien à changer = aucun changement', () => {
  const a = { id: 'a', horizon: 'maintenant', ordre: 1 };
  const b = { id: 'b', horizon: 'maintenant', ordre: 2 };
  assert.deepEqual(calculerDeplacement([a], b, 'maintenant', -1), []);
  assert.deepEqual(calculerDeplacement([a, b], b, 'maintenant', 99), []); // l'élément lui-même est ignoré dans les voisins
  const ch = calculerDeplacement([a], b, 'maintenant', 0);
  assert.deepEqual(ch.map((k) => [k.i.id, k.champs.ordre]), [['b', 1], ['a', 2]]);
});

test('empiler : aucun chevauchement, largeur respectée, rangement compact', () => {
  const rects = [{ w: 100, h: 50 }, { w: 100, h: 80 }, { w: 100, h: 30 }, { w: 220, h: 40 }, { w: 60, h: 60 }];
  const taille = empiler(rects, 320, 10);
  for (const r of rects) { assert.ok(r.x >= 0 && r.y >= 0); assert.ok(r.x + r.w <= 330, 'dans la largeur'); }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const p = rects[i], q = rects[j];
    const disjoints = p.x + p.w + 10 <= q.x || q.x + q.w + 10 <= p.x || p.y + p.h + 10 <= q.y || q.y + q.h + 10 <= p.y;
    assert.ok(disjoints, `rectangles ${i} et ${j} séparés par l'écart`);
  }
  assert.deepEqual([rects[0].x, rects[0].y], [0, 0]);
  assert.equal(rects[1].y, 0); // la première rangée se remplit d'abord
  assert.ok(taille.w <= 330 && taille.h > 0);
  assert.deepEqual(empiler([], 100, 10), { w: 0, h: 0 });
});

test('empiler : un rectangle plus large que la largeur voulue tient quand même', () => {
  const r = [{ w: 500, h: 10 }];
  empiler(r, 100, 10);
  assert.deepEqual([r[0].x, r[0].y], [0, 0]);
});

test('planSequence : tâches du jour aujourd\'hui, puis N par jour travaillé', () => {
  const auj = '2026-12-04'; // vendredi
  const s = { par_jour: 2, jours: [1, 2, 3, 4, 5] };
  const t = (id, jour = null) => ({ id, sequence_jour: jour });
  const plan = planSequence(s, [t('a', auj), t('b'), t('c'), t('d'), t('e'), t('f')], auj);
  assert.equal(plan.get('a'), auj);
  assert.equal(plan.get('b'), '2026-12-07'); // lundi (week-end sauté)
  assert.equal(plan.get('c'), '2026-12-07');
  assert.equal(plan.get('d'), '2026-12-08');
  assert.equal(plan.get('f'), '2026-12-09');
});

test('planSequence : en pause ou sans jour = pas de date ; par_jour 0 ne bloque pas', () => {
  const taches = [{ id: 'a' }, { id: 'b', sequence_jour: '2026-12-04' }];
  assert.deepEqual([...planSequence({ par_jour: 1, jours: [1], en_pause: true }, taches, '2026-12-04')], [['b', '2026-12-04'], ['a', null]]);
  assert.equal(planSequence({ par_jour: 1, jours: [] }, taches, '2026-12-04').get('a'), null);
  assert.equal(planSequence({ par_jour: 0, jours: [1] }, taches, '2026-12-04').get('a'), '2026-12-07');
});

test('colonneDeDate', () => {
  const auj = '2026-12-05';
  assert.equal(colonneDeDate(null, auj), 'un_jour');
  assert.equal(colonneDeDate('2026-12-01', auj), 'auj');
  assert.equal(colonneDeDate(auj, auj), 'auj');
  assert.equal(colonneDeDate('2026-12-12', auj), 'semaine');
  assert.equal(colonneDeDate('2027-01-05', auj), 'mois');
  assert.equal(colonneDeDate('2027-01-06', auj), 'plus_tard');
});

test('memeContenu : écho de ses propres écritures en temps réel', async () => {
  const { memeContenu } = await import('../logique.js');
  const local = { id: 'a', titre: 'T', ordre: 2, horizon: 'maintenant', sous_total: 3, modifie_le: '2026-12-01' };
  assert.equal(memeContenu(local, { id: 'a', titre: 'T', ordre: 2, horizon: 'maintenant', modifie_le: '2026-12-06', agenda_empreinte: 'x' }), true);
  assert.equal(memeContenu(local, { id: 'a', titre: 'T', ordre: 3, horizon: 'maintenant' }), false);
  assert.equal(memeContenu(local, { id: 'a', titre: null }), false);
  assert.equal(memeContenu({ id: 'a', echeance: null }, { id: 'a', echeance: null }), true);
  assert.equal(memeContenu({ id: 'a', recurrence: { freq: 'jour' } }, { id: 'a', recurrence: { freq: 'jour' } }), true);
  assert.equal(memeContenu(null, { id: 'a' }), false);
});

test('echoInutile : une tâche faite n\'est jamais un écho à ignorer', async () => {
  const { echoInutile } = await import('../logique.js');
  const local = { id: 'a', etat: 'fait', titre: 'T' };
  assert.equal(echoInutile(local, { id: 'a', etat: 'fait', titre: 'T' }), false);
  assert.equal(echoInutile({ id: 'a', etat: 'a_faire' }, { id: 'a', etat: 'a_faire' }), true);
});

test('rappelsAProgrammer : prochaines 24 h, éléments ouverts, jamais deux fois', async () => {
  const { rappelsAProgrammer } = await import('../logique.js');
  const t0 = Date.parse('2026-12-06T08:00:00Z');
  const items = [{ id: 'a' }];
  const r = (id, item_id, h) => ({ id, item_id, quand: new Date(t0 + h * 3600e3).toISOString() });
  const res = rappelsAProgrammer(items, [r(1, 'a', 2), r(2, 'b', 2), r(3, null, 1), r(4, 'a', 30), r(5, 'a', -2), r(6, 'a', -0.5), r(7, 'a', 3)],
    { ['7|' + new Date(t0 + 3 * 3600e3).toISOString()]: 1 }, t0);
  assert.deepEqual(res.map((x) => x.r.id), [1, 3, 6]);
  assert.equal(res[0].delai, 2 * 3600e3);
  assert.equal(res[2].delai, 0); // passé depuis 30 min : tout de suite
  assert.equal(res[1].item, null);
});

test('joindre : morceaux de dictée mis bout à bout', async () => {
  const { joindre } = await import('../logique.js');
  assert.equal(joindre('', 'acheter du pain'), 'Acheter du pain');
  assert.equal(joindre('Acheter du pain', 'appeler maman'), 'Acheter du pain. Appeler maman');
  assert.equal(joindre('Fini ?', 'oui'), 'Fini ? Oui');
  assert.equal(joindre('Texte  ', '   '), 'Texte');
});

test('cleProjet : même sujet malgré la casse et les espaces', () => {
  assert.equal(cleProjet('  Impro '), 'impro');
  assert.equal(cleProjet(null), '');
});

test('quandRappel : relatif à l\'échéance (heure de Paris) ou absolu depuis maintenant', () => {
  const item = { echeance: '2026-12-10', echeance_heure: '14:30' };
  assert.deepEqual(quandRappel('heure', item), { relatif_min: 870, quand: new Date('2026-12-10T14:30:00+01:00').toISOString() });
  assert.equal(quandRappel('1h', item).relatif_min, 810);
  assert.equal(quandRappel('veille', item).quand, new Date('2026-12-09T18:00:00+01:00').toISOString());
  assert.equal(quandRappel('matin', { echeance: '2026-12-10' }).relatif_min, 480);
  assert.equal(quandRappel('heure', { echeance: '2026-12-10' }).relatif_min, 540); // sans heure : 9 h
  const maintenant = new Date('2026-12-06T10:15:00+01:00');
  assert.equal(quandRappel('dans1h', {}, maintenant).quand, new Date('2026-12-06T11:15:00+01:00').toISOString());
  assert.equal(quandRappel('soir', {}, maintenant).quand, new Date('2026-12-06T18:00:00+01:00').toISOString());
  assert.equal(quandRappel('demain', {}, maintenant).quand, new Date('2026-12-07T08:00:00+01:00').toISOString());
  assert.equal(quandRappel('libre', {}, maintenant, ''), null);
  assert.equal(quandRappel('libre', {}, maintenant, '2026-12-08T07:45').quand, new Date('2026-12-08T07:45:00+01:00').toISOString());
  assert.equal(quandRappel('dans1h', {}, maintenant).relatif_min, undefined);
});

test('ligneComplete : créé déjà rangé, 1re ligne en titre (cas communs avec Android)', () => {
  const { cas } = JSON.parse(readFileSync(new URL('./cas-communs/completer.json', import.meta.url), 'utf8'));
  for (const c of cas) {
    const l = ligneComplete(c.texte, c.type || undefined, 'app', '2026-12-07T18:00:00Z');
    assert.equal(l.titre, c.titre);
    assert.equal(l.details, c.details);
    assert.equal(l.horizon, c.horizon || undefined);
    assert.equal(l.etat, 'a_faire');
    assert.equal(l.trie_le, '2026-12-07T18:00:00Z');
    assert.equal(l.texte_brut, c.texte.trim());
  }
});
