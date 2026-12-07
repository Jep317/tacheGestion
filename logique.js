// Logique pure partagée par l'appli (app.js) et la Carte (carte.js) : dates, horizons, répétitions,
// réordonnancement, rangement de la carte, plan des séquences.
// Aucune dépendance au navigateur ni à Supabase : testée par « node --test » (dossier tests/).

/** Texte sûr pour du HTML. */
export function echap(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- dates (AAAA-MM-JJ) ----------
/** Date du jour à Paris (AAAA-MM-JJ), celle qu'utilisent Claude et la base. */
export function aujourdhui(maintenant = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(maintenant);
}
/** Date locale -> 'AAAA-MM-JJ'. */
export function isoJour(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** 'AAAA-MM-JJ' -> Date à midi (à l'abri des changements d'heure). */
export function dateDe(iso) { return new Date(iso + 'T12:00:00'); }
/** 1 = lundi … 7 = dimanche (comme isodow dans la base). */
export function jourSemaine(iso) { return ((dateDe(iso).getDay() + 6) % 7) + 1; }
export function ajouterJours(iso, n) { const d = dateDe(iso); d.setDate(d.getDate() + n); return isoJour(d); }
/** Nombre de jours de « depuis » à « iso » (négatif si passé). */
export function joursJusqua(iso, depuis = aujourdhui()) { return Math.round((dateDe(iso) - dateDe(depuis)) / 86400e3); }
/** '09:30:00' -> '9 h 30', '14:00' -> '14 h'. */
export function heureCourte(h) { return h ? h.slice(0, 5).replace(':', ' h ').replace(/ h 00$/, ' h') : ''; }
/** '09:30' -> 570 (minutes depuis minuit), 9 h par défaut. */
export function minutesDe(h) { const [a, b] = (h || '09:00').split(':').map(Number); return a * 60 + b; }

// ---------- horizons ----------
export const RANGS_HORIZON = { maintenant: 0, bientot: 1, plus_tard: 2, un_jour: 3 };
/** Horizon qui correspond à une échéance (mêmes seuils que public.horizon_selon_echeance dans la base). */
export function horizonSelonEcheance(echeance, auj = aujourdhui()) {
  const jours = joursJusqua(echeance, auj);
  return jours <= 1 ? 'maintenant' : jours <= 7 ? 'bientot' : jours <= 30 ? 'plus_tard' : 'un_jour';
}

// ---------- répétitions ----------
const NOMS_JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export const UNITES = { jour: ['jour', 'jours'], semaine: ['semaine', 'semaines'], mois: ['mois', 'mois'], an: ['an', 'ans'] };

/** Description d'une répétition { freq, intervalle, jours, jour, depuis } : « tous les lundi, jeudi »… */
export function texteRecurrence(r, court = false) {
  if (!r?.freq) return '';
  const n = Math.max(1, r.intervalle || 1);
  let t;
  if (r.freq === 'semaine' && r.jours?.length) {
    const jours = [...r.jours].sort().map((j) => NOMS_JOURS[j - 1]);
    if (court) t = jours.length === 1 ? `le ${jours[0]}` : jours.map((j) => j.slice(0, 3)).join(', ');
    else t = (n === 1 ? 'chaque ' : `toutes les ${n} semaines, le `) + jours.join(', ');
    if (court && n > 1) t += ` /${n} sem.`;
  } else if (r.freq === 'mois' && r.jour) {
    t = (n === 1 ? 'tous les mois' : `tous les ${n} mois`) + `, le ${r.jour}`;
    if (court) t = `le ${r.jour}${n > 1 ? ` /${n} mois` : ' du mois'}`;
  } else {
    const plusieurs = UNITES[r.freq]?.[1] || '';
    if (court) t = n === 1 ? ({ jour: 'chaque jour', semaine: 'chaque semaine', mois: 'chaque mois', an: 'chaque année' }[r.freq]) : `${n} ${plusieurs}`;
    else t = n === 1 ? ({ jour: 'tous les jours', semaine: 'toutes les semaines', mois: 'tous les mois', an: 'tous les ans' }[r.freq]) : `tous les ${n} ${plusieurs}`;
  }
  if (r.depuis === 'fait' && !court) t += ', à compter du jour où c\'est fait';
  return t;
}

function dernierJourDuMois(iso) { const d = dateDe(iso); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); }

/** Première date à partir de « depuis » qui respecte la répétition (pour poser l'échéance de départ). */
export function premiereDate(r, depuis = aujourdhui()) {
  if (r.freq === 'semaine' && r.jours?.length) {
    let d = depuis;
    for (let k = 0; k < 7 && !r.jours.includes(jourSemaine(d)); k++) d = ajouterJours(d, 1);
    return d;
  }
  if (r.freq === 'mois' && r.jour) {
    const x = dateDe(depuis);
    for (let k = 0; k < 2; k++) {
      const fin = new Date(x.getFullYear(), x.getMonth() + 1 + k, 0).getDate();
      const d = isoJour(new Date(x.getFullYear(), x.getMonth() + k, Math.min(r.jour, fin)));
      if (d >= depuis) return d;
    }
  }
  return depuis;
}

/** L'échéance « iso » tombe-t-elle sur un jour de la répétition ? (le 31 d'une répétition mensuelle = dernier jour des mois courts) */
export function respecte(r, iso) {
  if (r.freq === 'semaine' && r.jours?.length) return r.jours.includes(jourSemaine(iso));
  if (r.freq === 'mois' && r.jour) return dateDe(iso).getDate() === Math.min(r.jour, dernierJourDuMois(iso));
  return true;
}

// ---------- réordonner une liste (glisser-déposer) ----------
/**
 * Place « item » dans « horizon », à la position « pos » parmi « voisins » (les autres éléments de cet horizon, dans l'ordre).
 * Renvoie les changements à écrire : [{ i, champs, ancien }], ordre renuméroté 1, 2, 3… sans trou.
 */
export function calculerDeplacement(voisins, item, horizon, pos) {
  const liste = voisins.filter((i) => i !== item && i.id !== item.id);
  if (pos == null || pos < 0 || pos > liste.length) pos = liste.length;
  liste.splice(pos, 0, item);
  const changes = [];
  liste.forEach((i, k) => {
    const champs = {};
    if (i.ordre !== k + 1) champs.ordre = k + 1;
    if (i === item && i.horizon !== horizon) champs.horizon = horizon;
    if (Object.keys(champs).length) changes.push({ i, champs, ancien: { horizon: i.horizon, ordre: i.ordre ?? null } });
  });
  return changes;
}

// ---------- carte : rangement des rectangles ----------
/** Rangement « en ligne d'horizon » : chaque rectangle va le plus haut possible, de gauche à droite.
 *  Donne un ensemble compact, comme des pays sur une carte, au lieu de colonnes. Écrit x et y dans chaque rectangle. */
export function empiler(rects, largeurMax, ecart) {
  const W = Math.max(largeurMax, ...rects.map((r) => r.w)) + ecart;
  let ciel = [{ x: 0, w: W, y: 0 }];
  for (const r of rects) {
    const w = r.w + ecart;
    const h = r.h + ecart;
    let mieux = null;
    for (let i = 0; i < ciel.length; i++) {
      const x = ciel[i].x;
      if (x + w > W) break;
      let y = 0;
      let reste = w;
      for (let j = i; reste > 0 && j < ciel.length; j++) { y = Math.max(y, ciel[j].y); reste -= ciel[j].w; }
      if (reste > 0) continue;
      if (!mieux || y < mieux.y - 0.5 || (Math.abs(y - mieux.y) <= 0.5 && x < mieux.x)) mieux = { x, y };
    }
    if (!mieux) mieux = { x: 0, y: Math.max(...ciel.map((s) => s.y)) };
    r.x = mieux.x;
    r.y = mieux.y;
    const fin = mieux.x + w;
    const nouveau = [];
    for (const s of ciel) {
      const sf = s.x + s.w;
      if (sf <= mieux.x || s.x >= fin) { nouveau.push(s); continue; }
      if (s.x < mieux.x) nouveau.push({ x: s.x, w: mieux.x - s.x, y: s.y });
      if (sf > fin) nouveau.push({ x: fin, w: sf - fin, y: s.y });
    }
    nouveau.push({ x: mieux.x, w, y: mieux.y + h });
    nouveau.sort((a, b) => a.x - b.x);
    ciel = nouveau.reduce((acc, s) => {
      const d = acc[acc.length - 1];
      if (d && Math.abs(d.y - s.y) < 0.5 && Math.abs(d.x + d.w - s.x) < 0.5) d.w += s.w; else acc.push({ ...s });
      return acc;
    }, []);
  }
  return {
    w: Math.max(0, ...rects.map((r) => r.x + r.w)),
    h: Math.max(0, ...rects.map((r) => r.y + r.h)),
  };
}

// ---------- séquences ----------
/**
 * Date prévue de chaque tâche d'une séquence : celles « du jour » aujourd'hui, puis « par_jour » tâches
 * par jour travaillé à partir de demain. « taches » : les tâches ouvertes de la séquence, dans l'ordre.
 * Renvoie Map(id -> 'AAAA-MM-JJ' ou null si en pause / sans jour).
 */
export function planSequence(s, taches, auj = aujourdhui()) {
  const plan = new Map();
  const reste = [];
  for (const t of taches) { if (t.sequence_jour) plan.set(t.id, auj); else reste.push(t); }
  const parJour = Math.max(1, s.par_jour || 1); // la base l'impose entre 1 et 20 ; 0 bouclerait sans fin
  if (s.en_pause || !s.jours?.length) { for (const t of reste) plan.set(t.id, null); return plan; }
  let d = auj;
  let k = 0;
  while (k < reste.length) {
    d = ajouterJours(d, 1);
    if (!s.jours.includes(jourSemaine(d))) continue;
    for (let n = 0; n < parJour && k < reste.length; n++) plan.set(reste[k++].id, d);
  }
  return plan;
}

/** Colonne de la frise pour une date prévue. */
export function colonneDeDate(d, auj = aujourdhui()) {
  if (!d) return 'un_jour';
  const j = joursJusqua(d, auj);
  return j <= 0 ? 'auj' : j <= 7 ? 'semaine' : j <= 31 ? 'mois' : 'plus_tard';
}

// ---------- temps réel ----------
/**
 * La ligne reçue de la base (« nouveau ») est-elle déjà ce que l'appli affiche (« local ») ?
 * Sert à ignorer l'écho de ses propres écritures. Seuls les champs que l'appli connaît comptent ;
 * les dates tenues par la base (modifie_le, trie_le) sont ignorées.
 */
export function memeContenu(local, nouveau, ignores = ['modifie_le', 'trie_le']) {
  if (!local || !nouveau) return false;
  return Object.keys(nouveau).every((k) => !(k in local) || ignores.includes(k)
    || JSON.stringify(local[k] ?? null) === JSON.stringify(nouveau[k] ?? null));
}
/** Écho à ignorer : même contenu, et toujours ouvert (une tâche faite ou abandonnée doit quitter la liste au rechargement). */
export function echoInutile(local, nouveau) {
  return ['a_trier', 'a_faire', 'en_cours'].includes(nouveau?.etat) && memeContenu(local, nouveau);
}

// ---------- rappels ----------
/**
 * Rappels à programmer : ceux des prochaines 24 h (ou passés depuis moins d'une heure), pas encore montrés
 * (« vus » : clé -> date), et dont l'élément est encore ouvert. Renvoie [{ r, item, cle, delai (ms, ≥ 0) }].
 */
export function rappelsAProgrammer(items, rappels, vus, maintenant) {
  const ouverts = new Map(items.map((i) => [i.id, i]));
  const res = [];
  for (const r of rappels || []) {
    const cle = r.id + '|' + r.quand;
    if (vus[cle]) continue;
    const item = r.item_id ? ouverts.get(r.item_id) : null;
    if (r.item_id && !item) continue; // élément fait ou supprimé
    const delai = new Date(r.quand) - maintenant;
    if (delai < -3600e3 || delai > 24 * 3600e3) continue;
    res.push({ r, item, cle, delai: Math.max(0, delai) });
  }
  return res;
}

// ---------- dictée ----------
/** Met bout à bout deux morceaux dictés : point entre les phrases, majuscule au début de chacune. */
/** Quand sonne un rappel choisi dans la fiche. `choix` : 'heure' | '1h' | 'veille' | 'matin' (relatifs à
 *  l'échéance, gardés en minutes depuis minuit du jour d'échéance pour que la base suive si elle bouge)
 *  ou 'dans1h' | 'soir' | 'demain' | 'libre' (absolus, depuis `maintenant`). Renvoie { quand, relatif_min? }
 *  ou null (heure libre vide). */
export function quandRappel(choix, item, maintenant = new Date(), libre = '') {
  const h = minutesDe(item.echeance_heure);
  const relatifs = { heure: h, '1h': h - 60, veille: -360, matin: 480 };
  if (choix in relatifs) {
    const d = dateDe(item.echeance);
    d.setHours(0, 0, 0, 0);
    return { relatif_min: relatifs[choix], quand: new Date(d.getTime() + relatifs[choix] * 60e3).toISOString() };
  }
  const d = new Date(maintenant);
  if (choix === 'dans1h') d.setTime(d.getTime() + 3600e3);
  else if (choix === 'soir') d.setHours(18, 0, 0, 0);
  else if (choix === 'demain') { d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); }
  else if (choix === 'libre') { if (!libre) return null; d.setTime(new Date(libre).getTime()); }
  return { quand: d.toISOString() };
}

/** Clé d'un sujet ou d'un groupe : sans espaces autour, sans majuscules (« Impro » = « impro  »). */
export function cleProjet(nom) { return (nom || '').trim().toLowerCase(); }

export function joindre(a, b) {
  a = a.trimEnd(); b = b.trim();
  if (!b) return a;
  if (!a) return b.charAt(0).toUpperCase() + b.slice(1);
  return a + (/[.!?…]$/.test(a) ? ' ' : '. ') + b.charAt(0).toUpperCase() + b.slice(1);
}

/** « Compléter » à la saisie : l'élément est créé déjà rangé (1re ligne = titre, la suite = texte), pour s'ouvrir
 *  tout de suite en entier. Une tâche arrive dans « Maintenant ». Claude ne fait ensuite que compléter ce qui
 *  manque (catégorie, sujet d'une note), sans renommer ni réécrire. */
export function ligneComplete(texte, type = 'tache', source = 'app', maintenant = new Date().toISOString()) {
  texte = String(texte || '').trim();
  const lignes = texte.split('\n');
  const premiere = lignes[0].trim();
  const long = premiere.length > 120;
  const titre = long ? premiere.slice(0, 117).trimEnd() + '…' : premiere;
  const details = long ? texte : lignes.slice(1).join('\n').trim() || null;
  const ligne = { texte_brut: texte, titre, details, type, source, etat: 'a_faire', trie_le: maintenant };
  if (type === 'tache' || type === 'course') ligne.horizon = 'maintenant';
  return ligne;
}
