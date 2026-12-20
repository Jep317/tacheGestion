// L'appli parle à la base par le client Supabase (maison) ou par local.js (travail).
// Si une page se met à utiliser une méthode Supabase que local.js ne connaît pas, la version travail casserait :
// ce test l'attrape au moment de la demande de fusion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creerClientLocal } from '../../local.js';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Méthodes des requêtes Supabase dont le nom ne se confond pas avec du JavaScript courant
// (filter, match, contains… servent aussi aux listes, aux textes et aux classes CSS : laissés de côté).
const SUPABASE = ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in',
  'not', 'or', 'order', 'limit', 'range', 'single', 'maybeSingle', 'textSearch', 'overlaps', 'containedBy', 'csv', 'returns', 'abortSignal'];

test('chaque méthode Supabase utilisée par l’appli existe dans local.js', () => {
  const code = readdirSync(racine).filter((f) => f.endsWith('.js') && !['local.js', 'sw.js'].includes(f))
    .map((f) => readFileSync(join(racine, f), 'utf8')).join('\n');
  const requete = creerClientLocal('').from('items');
  const manquantes = SUPABASE.filter((m) => new RegExp(`\\.${m}\\(`).test(code) && typeof requete[m] !== 'function');
  assert.deepEqual(manquantes, []);
});
