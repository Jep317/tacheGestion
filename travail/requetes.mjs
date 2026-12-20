// Traduit les demandes du client local (local.js) en SQL paramétré, avec les mêmes réponses que Supabase :
// { data, error }, et pour single() une erreur si la réponse n'a pas exactement une ligne.
// Seuls des noms simples (lettres minuscules, chiffres, _) passent ; toutes les valeurs passent en paramètres.

const NOM = /^[a-z_][a-z0-9_]*$/;
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };

class ErreurDemande extends Error {}
const verifierNom = (n, quoi) => {
  if (typeof n !== 'string' || !NOM.test(n)) throw new ErreurDemande(`${quoi} invalide : ${n}`);
  return `"${n}"`;
};

function colonnes(texte) {
  const parts = String(texte || '*').split(',').map((c) => c.trim()).filter(Boolean);
  return parts.map((c) => (c === '*' ? '*' : verifierNom(c, 'Colonne'))).join(', ');
}

function clauseWhere(filtres, p) {
  const morceaux = (filtres || []).map(({ col, op, val }) => {
    const c = verifierNom(col, 'Colonne');
    if (OPS[op]) return `${c} ${OPS[op]} ${p(val)}`;
    if (op === 'in') {
      if (!Array.isArray(val)) throw new ErreurDemande('in() attend une liste');
      return val.length ? `${c} = any(${p(val)})` : 'false';
    }
    if (op === 'is' || op === 'not_is') {
      const neg = op === 'not_is' ? ' not' : '';
      if (val === null) return `${c} is${neg} null`;
      if (val === true || val === false) return `${c} is${neg} ${val}`;
      throw new ErreurDemande('is() attend null, true ou false');
    }
    throw new ErreurDemande(`Filtre inconnu : ${op}`);
  });
  return morceaux.length ? ' where ' + morceaux.join(' and ') : '';
}

function clauseOrdre(ordre) {
  if (!ordre?.length) return '';
  return ' order by ' + ordre.map(({ col, asc = true, nullsFirst }) =>
    `${verifierNom(col, 'Colonne')} ${asc ? 'asc' : 'desc'}${nullsFirst === undefined ? '' : nullsFirst ? ' nulls first' : ' nulls last'}`).join(', ');
}

/** Ne garde que les colonnes demandées dans les lignes renvoyées par « returning * ». */
function garder(lignes, texte) {
  if (!texte || texte.trim() === '*') return lignes;
  const cols = texte.split(',').map((c) => c.trim()).filter(Boolean);
  return lignes.map((l) => Object.fromEntries(cols.map((c) => [c, l[c]])));
}

/**
 * Exécute une demande { table, action, colonnes, filtres, ordre, limite, unique, valeurs, retour }.
 * tables : Set des tables publiques autorisées. Renvoie { data, error, changements: [{ table, eventType, new, old }] }.
 */
export async function executerRequete(db, q, tables) {
  try {
    if (!tables.has(q?.table)) throw new ErreurDemande(`Table inconnue : ${q?.table}`);
    const t = `public.${verifierNom(q.table, 'Table')}`;
    const params = [];
    const p = (v) => { params.push(v); return '$' + params.length; };
    let sql;
    let changement = null;
    switch (q.action) {
      case 'select':
        sql = `select ${colonnes(q.colonnes)} from ${t}${clauseWhere(q.filtres, p)}${clauseOrdre(q.ordre)}`;
        if (q.limite != null) sql += ` limit ${Math.max(0, Math.floor(Number(q.limite)) || 0)}`;
        break;
      case 'insert': {
        const lignes = Array.isArray(q.valeurs) ? q.valeurs : [q.valeurs];
        if (!lignes.length || lignes.some((l) => !l || typeof l !== 'object')) throw new ErreurDemande('insert() sans valeurs');
        const cols = [...new Set(lignes.flatMap((l) => Object.keys(l)))];
        cols.forEach((c) => verifierNom(c, 'Colonne'));
        // Une colonne absente d'une ligne prend sa valeur par défaut, comme avec Supabase.
        const valeurs = lignes.map((l) => `(${cols.map((c) => (c in l ? p(l[c]) : 'default')).join(', ')})`);
        sql = `insert into ${t} (${cols.map((c) => `"${c}"`).join(', ')}) values ${valeurs.join(', ')} returning *`;
        changement = 'INSERT';
        break;
      }
      case 'update': {
        const cols = Object.keys(q.valeurs || {});
        if (!cols.length) throw new ErreurDemande('update() sans valeurs');
        if (!q.filtres?.length) throw new ErreurDemande('update() sans filtre refusé (il toucherait toute la table)');
        const set = cols.map((c) => `${verifierNom(c, 'Colonne')} = ${p(q.valeurs[c])}`).join(', ');
        sql = `update ${t} set ${set}${clauseWhere(q.filtres, p)} returning *`;
        changement = 'UPDATE';
        break;
      }
      case 'delete':
        if (!q.filtres?.length) throw new ErreurDemande('delete() sans filtre refusé (il viderait toute la table)');
        sql = `delete from ${t}${clauseWhere(q.filtres, p)} returning *`;
        changement = 'DELETE';
        break;
      default:
        throw new ErreurDemande(`Action inconnue : ${q.action}`);
    }
    const { rows } = await db.query(sql, params);
    let data = q.action === 'select' ? rows : q.retour != null ? garder(rows, q.retour) : null;
    if (q.unique) {
      const liste = data || [];
      if (liste.length > 1 || (q.unique === 'un' && liste.length === 0)) {
        return { data: null, error: { code: 'PGRST116', message: `Une seule ligne attendue, ${liste.length} trouvée(s)` }, changements: annoncer(q.table, changement, rows) };
      }
      data = liste[0] ?? null;
    }
    return { data, error: null, changements: annoncer(q.table, changement, rows) };
  } catch (e) {
    return { data: null, error: { message: e.message, code: e.code }, changements: [] };
  }
}

/** Les changements à annoncer aux pages ouvertes (même forme que le temps réel de Supabase). */
function annoncer(table, eventType, lignes) {
  if (!eventType || !lignes.length) return [];
  if (lignes.length > 50) return [{ table, eventType, new: null, old: null }];
  return lignes.map((l) => (eventType === 'DELETE' ? { table, eventType, new: null, old: l } : { table, eventType, new: l, old: null }));
}

/** Fonctions publiques : { nom -> { ensemble, type } } pour savoir quelle forme de réponse renvoyer. */
export async function lireFonctions(db) {
  const { rows } = await db.query(`
    select p.proname as nom, p.proretset as ensemble, p.provolatile as volatile, t.typname as retour, t.typtype as genre
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype
    where n.nspname = 'public' and p.prokind = 'f' and t.typname <> 'trigger'`);
  return new Map(rows.map((r) => [r.nom, r]));
}

/** Appelle une fonction de la base avec des arguments nommés, comme sb.rpc(nom, { p_id: … }). */
export async function executerRpc(db, nom, args, fonctions) {
  try {
    const f = fonctions.get(nom);
    if (!f) throw new ErreurDemande(`Fonction inconnue : ${nom}`);
    const params = [];
    const liste = Object.entries(args || {}).map(([k, v]) => {
      verifierNom(k, 'Argument');
      params.push(v);
      return `"${k}" => $${params.length}`;
    }).join(', ');
    const appel = `public.${verifierNom(nom, 'Fonction')}(${liste})`;
    let data;
    if (f.ensemble || f.genre === 'c') {
      const { rows } = await db.query(`select * from ${appel}`, params);
      data = f.ensemble ? rows : rows[0] ?? null;
    } else {
      const { rows } = await db.query(`select ${appel} as v`, params);
      data = f.retour === 'void' ? null : rows[0]?.v ?? null;
    }
    return { data, error: null };
  } catch (e) {
    return { data: null, error: { message: e.message, code: e.code } };
  }
}
