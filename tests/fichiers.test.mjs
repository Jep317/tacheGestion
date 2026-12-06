// Versions des fichiers de l'appli web : chaque module est importé avec « ?v=N » pour que les navigateurs
// (et le panneau Windows) prennent la nouvelle version. Ces tests attrapent les oublis :
//  * un même fichier importé avec deux numéros différents (il serait chargé deux fois, avec deux états) ;
//  * un module absent de la liste du service worker (l'appli hors ligne casserait).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..');
const modules = readdirSync(racine).filter((f) => f.endsWith('.js') && f !== 'sw.js');
const imports = modules.flatMap((f) => [...readFileSync(join(racine, f), 'utf8').matchAll(/from '\.\/([\w-]+\.js)(?:\?v=(\d+))?'/g)]
  .map((m) => ({ dans: f, fichier: m[1], v: m[2] ?? null })));

test('chaque module est importé partout avec le même numéro de version', () => {
  const vus = new Map();
  for (const i of imports) {
    if (!vus.has(i.fichier)) vus.set(i.fichier, new Map());
    vus.get(i.fichier).set(i.v, [...(vus.get(i.fichier).get(i.v) || []), i.dans]);
  }
  const conflits = [...vus].filter(([, v]) => v.size > 1).map(([f, v]) => `${f} : ${[...v].map(([n, d]) => `v=${n} dans ${d.join(', ')}`).join(' / ')}`);
  assert.deepEqual(conflits, []);
});

test('chaque module importé est dans la liste du service worker (hors ligne)', () => {
  const sw = readFileSync(join(racine, 'sw.js'), 'utf8');
  const liste = sw.slice(sw.indexOf('const FICHIERS'), sw.indexOf('];', sw.indexOf('const FICHIERS')));
  const importes = new Set(['app.js', ...imports.map((i) => i.fichier)].filter((f) => !f.startsWith('vendor')));
  const absents = [...importes].filter((f) => f !== 'carte.js' && !liste.includes(`'./${f}'`));
  assert.deepEqual(absents, []);
});

test('chaque module importé existe', () => {
  const absents = imports.filter((i) => !modules.includes(i.fichier)).map((i) => `${i.fichier} (dans ${i.dans})`);
  assert.deepEqual(absents, []);
});
