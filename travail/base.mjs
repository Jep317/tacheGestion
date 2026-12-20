// Base locale de la version travail : un vrai PostgreSQL embarqué (PGlite), rangé dans un dossier du PC.
// Au démarrage, on rejoue dans l'ordre les fichiers SQL pas encore appliqués :
//   1. travail/sql/00_compat.sql (ce que Supabase fournit d'office), une seule fois ;
//   2. supabase/NN_*.sql, les mêmes fichiers que la base de la maison ;
//   3. travail/sql/NN_*.sql (01 et suivants), propres au travail.
// Une amélioration de la base à la maison (nouveau fichier supabase/18_….sql) arrive donc ici toute seule.
import { PGlite, types } from '@electric-sql/pglite';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = join(ICI, '..');

// Mêmes formats que Supabase dans les réponses : dates « 2026-12-20 », horodatages ISO, nombres entiers JS.
const horodatage = (v) => v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
const PARSEURS = {
  [types.DATE]: (v) => v,
  [types.TIMESTAMPTZ]: horodatage,
  [types.TIMESTAMP]: (v) => v.replace(' ', 'T'),
  [types.INT8]: (v) => Number(v),
  [types.NUMERIC]: (v) => Number(v),
};

/** Fichiers à appliquer, dans l'ordre, sous la forme { cle, chemin }. */
export function fichiersMigration() {
  const numerotes = (dossier) => readdirSync(dossier).filter((f) => /^\d\d_.*\.sql$/.test(f)).sort();
  return [
    { cle: 'travail/00_compat.sql', chemin: join(ICI, 'sql', '00_compat.sql') },
    ...numerotes(join(RACINE, 'supabase')).map((f) => ({ cle: 'supabase/' + f, chemin: join(RACINE, 'supabase', f) })),
    ...numerotes(join(ICI, 'sql')).filter((f) => f !== '00_compat.sql').map((f) => ({ cle: 'travail/' + f, chemin: join(ICI, 'sql', f) })),
  ];
}

// pg_cron n'existe pas ici : le serveur lance lui-même les tâches planifiées.
const adapter = (sql) => sql.replace(/create extension if not exists pg_cron[^;]*;/gi, '');

/**
 * Ouvre (ou crée) la base. dossier = null : base en mémoire (tests).
 * Renvoie { db, appliques: [clés appliquées à ce démarrage] }.
 */
export async function ouvrirBase(dossier, journaliser = () => {}) {
  if (dossier) mkdirSync(dossier, { recursive: true });
  const db = await PGlite.create(dossier || undefined, { parsers: PARSEURS });
  await db.exec(`set timezone to 'UTC';
    create schema if not exists travail;
    create table if not exists travail.migrations (fichier text primary key, applique_le timestamptz not null default now());`);
  const faits = new Set((await db.query('select fichier from travail.migrations')).rows.map((r) => r.fichier));
  const appliques = [];
  for (const { cle, chemin } of fichiersMigration()) {
    if (faits.has(cle)) continue;
    try {
      await db.transaction(async (tx) => {
        await tx.exec(adapter(readFileSync(chemin, 'utf8')));
        await tx.query('insert into travail.migrations (fichier) values ($1)', [cle]);
      });
    } catch (e) {
      throw new Error(`La mise à jour de la base a échoué sur ${cle} : ${e.message}`);
    }
    appliques.push(cle);
  }
  if (appliques.length) journaliser(`Base mise à jour : ${appliques.join(', ')}`);
  // La seule « personne » de la base locale : est_autorise() doit lui répondre oui.
  await db.query(`insert into public.autorises (email) values ('travail@local') on conflict do nothing`);
  return { db, appliques };
}
