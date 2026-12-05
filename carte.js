// Vue « carte » en grand (essai, décembre 2026).
// Notes : comme Google Keep, mais rangées sur une carte : une région par sujet, une zone par groupe,
//   que l'on parcourt en zoomant et en se déplaçant. Glisser une note dans une autre zone change son sujet / groupe.
// Tâches : une frise chronologique (en retard, aujourd'hui, cette semaine, ce mois-ci, plus tard, un jour),
//   une ligne par catégorie. Glisser une tâche change son horizon ou sa catégorie.
// Pour retirer l'essai : supprimer carte.html, carte.js, carte.css et le bouton « Carte » d'app.js / index.html.
import { createClient } from './vendor/supabase-js-2.45.4.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { rendreMarkdown, texteSimple, tempsDeLecture, ouvrirEcrivain, brancherImages, brancherLiens, renommerLiens, creerNoteLiee, fermerEcrivain, cleTitre, liensDe } from './editeur.js?v=4';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
brancherImages(sb);
const $ = (s) => document.querySelector(s);
// Liens entre notes [[Titre]] : dans l'éditeur, un clic ouvre la note liée (ou la crée).
brancherLiens({
  notes: () => etat.items.filter((i) => TYPES_NOTES.includes(i.type)),
  ouvrir: async (note, titre, { depuis = null } = {}) => {
    if (!note) {
      note = await creerNoteLiee(titre, trouver(depuis));
      if (!note) { toast('Impossible de créer la note « ' + titre + ' ».'); return; }
      etat.items.push(note);
    }
    await fermerEcrivain();
    ouvrirNote(note);
  },
});
const TYPES_NOTES = ['note', 'idee'];
const TYPES_TACHE = ['tache', 'course'];
const COULEURS = 8;

const etat = {
  // ?mode=notes|taches (bouton du widget Android selon l'onglet ouvert), sinon le dernier mode utilisé.
  mode: new URLSearchParams(location.search).get('mode') || lire('carte.mode') || 'notes',
  items: [],
  categories: [],
  liens: [],
  checklist: new Map(),
  recherche: '',
  vue: null, // { x, y, s } : déplacement et zoom de la carte des notes
  positions: JSON.parse(lire('carte.positions') || '{}'),
  disposition: {}, // pendant la visite : place de base de chaque région (pour ne rien chambouler en réduisant / agrandissant)
  fixe: null,
  replies: new Set(JSON.parse(lire('carte.replies') || '[]')),
  ouvertsIci: new Set(), // grosses collections ouvertes pendant cette visite (sinon elles restent réduites) // régions ('r:…') et groupes ('z:…') réduits // régions placées à la main : cle -> { x, y }
};
let ecrivainOuvert = null; // l'éditeur ouvert (pour enregistrer avant de fermer la fenêtre)
let glisse = null;

// ---------- utilitaires ----------
function lire(cle) { try { return localStorage.getItem('taches.' + cle); } catch { return null; } }
function ecrire(cle, v) { try { localStorage.setItem('taches.' + cle, v); } catch { /* navigation privée */ } }
function echap(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function aujourdhui() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()); }
function dateDe(iso) { return new Date(iso + 'T12:00:00'); }
function isoJour(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function ajouterJours(iso, n) { const d = dateDe(iso); d.setDate(d.getDate() + n); return isoJour(d); }
function joursJusqua(iso) { return Math.round((dateDe(iso) - dateDe(aujourdhui())) / 86400e3); }
function dateCourte(iso) { return dateDe(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }); }
function dateJour(iso) { return dateDe(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }); }
function cle(nom) { return (nom || '').trim().toLowerCase(); }
function libelle(i) { return i ? (i.titre || i.texte_brut || '') : ''; }
function texteDe(i) {
  if (i.details) return i.details;
  return (!i.titre || TYPES_NOTES.includes(i.type)) && i.texte_brut && i.texte_brut !== i.titre ? i.texte_brut : '';
}
function trouver(id) { return etat.items.find((i) => i.id === id); }
function categorie(id) { return etat.categories.find((c) => c.id === id); }
function couleurCat(id) { return Math.max(0, etat.categories.findIndex((c) => c.id === id)) % COULEURS; }

let minuteurToast;
function toast(texte, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${echap(texte)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.nom;
    b.onclick = () => { el.hidden = true; action.faire(); };
    el.append(b);
  }
  el.hidden = false;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => (el.hidden = true), action ? 7000 : 3500);
}

// ---------- données ----------
async function demarrer() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { $('#carte-connexion').hidden = false; return; }
  choisirMode(etat.mode, { sansDessin: true });
  await charger();
  sb.channel('carte')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, chargerBientot)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, chargerBientot)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'checklist' }, chargerBientot)
    .subscribe();
}

let minuteurCharger;
function chargerBientot() { clearTimeout(minuteurCharger); minuteurCharger = setTimeout(charger, 400); }

async function charger() {
  // Pas de redessin pendant qu'on glisse ou qu'on écrit : on recharge juste après.
  if (glisse || ecrivainOuvert) { chargerBientot(); return; }
  const [items, cats, liens, lignes] = await Promise.all([
    sb.from('items')
      .select('id, texte_brut, titre, details, type, categorie_id, horizon, etat, projet, groupe, ordre, echeance, echeance_heure, cree_le, parent_id, priorite_jour, priorite_rang, priorite_raison, special')
      .in('etat', ['a_trier', 'a_faire', 'en_cours'])
      .order('ordre', { ascending: true, nullsFirst: false })
      .order('cree_le', { ascending: true }),
    sb.from('categories').select('id, nom, ordre').order('ordre').order('nom'),
    sb.from('items').select('id, parent_id, etat, type').not('parent_id', 'is', null),
    sb.from('checklist').select('id, item_id, texte, coche, ordre, cree_le').order('ordre').order('cree_le'),
  ]);
  const err = items.error || cats.error || liens.error || lignes.error;
  if (err) { toast('Impossible de charger : ' + err.message); return; }
  etat.items = items.data.filter((i) => !i.special);
  etat.categories = cats.data;
  etat.liens = liens.data;
  etat.checklist = new Map();
  for (const l of lignes.data) {
    if (!etat.checklist.has(l.item_id)) etat.checklist.set(l.item_id, []);
    etat.checklist.get(l.item_id).push(l);
  }
  dessiner();
  const ouvert = $('#apercu').dataset.id;
  if (ouvert && !$('#apercu').hidden) { if (trouver(ouvert)) montrerApercu(trouver(ouvert)); else fermerApercu(); }
}

async function journal(item_id, action, avant, apres) {
  await sb.from('journal').insert({ item_id, action, avant, apres, par: 'jeremie' });
}

/** Change des champs d'un élément (tout de suite à l'écran, puis dans la base), avec « Annuler ». */
async function modifier(item, champs, action, message) {
  const avant = Object.fromEntries(Object.keys(champs).map((k) => [k, item[k] ?? null]));
  Object.assign(item, champs);
  dessiner();
  const { error } = await sb.from('items').update(champs).eq('id', item.id);
  if (error) { toast('Modification impossible : ' + error.message); charger(); return; }
  await journal(item.id, action, avant, champs);
  toast(message, {
    nom: 'Annuler',
    faire: async () => {
      Object.assign(item, avant);
      dessiner();
      const r = await sb.from('items').update(avant).eq('id', item.id);
      if (r.error) toast('Annulation impossible : ' + r.error.message);
      else await journal(item.id, action, champs, { ...avant, annule: true });
      charger();
    },
  });
}

function dessiner() {
  if (etat.mode === 'notes') dessinerNotes();
  else dessinerFrise();
}

function choisirMode(mode, { sansDessin = false } = {}) {
  etat.mode = mode === 'taches' ? 'taches' : 'notes';
  ecrire('carte.mode', etat.mode);
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-selected', b.dataset.mode === etat.mode));
  $('#vue-carte-notes').hidden = etat.mode !== 'notes';
  $('#vue-carte-taches').hidden = etat.mode !== 'taches';
  document.querySelectorAll('[data-pour]').forEach((b) => (b.hidden = b.dataset.pour !== etat.mode));
  document.title = etat.mode === 'notes' ? 'Carte des notes' : 'Frise des tâches';
  fermerApercu();
  if (!sansDessin) dessiner();
}
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => choisirMode(b.dataset.mode)));

$('#carte-recherche').addEventListener('input', (e) => {
  etat.recherche = e.target.value.trim().toLowerCase();
  appliquerRecherche();
});
function correspond(i) {
  const q = etat.recherche;
  return !q || [i.titre, i.texte_brut, i.details, i.projet, i.groupe].some((t) => (t || '').toLowerCase().includes(q));
}
function appliquerRecherche() {
  document.querySelectorAll('[data-carte-id]').forEach((el) => {
    const i = trouver(el.dataset.carteId);
    el.classList.toggle('eteinte', !!etat.recherche && !!i && !correspond(i));
    el.classList.toggle('trouvee', !!etat.recherche && !!i && correspond(i));
  });
}

// =====================================================================
// NOTES : la carte
// =====================================================================
const LARGEUR_NOTE = 236;
const ECART = 14;

/** Rangement « en ligne d'horizon » : chaque rectangle va le plus haut possible, de gauche à droite.
 *  Donne un ensemble compact, comme des pays sur une carte, au lieu de colonnes. */
function empiler(rects, largeurMax, ecart) {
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

/** Les régions : « À trier » d'abord, puis un sujet par région, « Sans sujet » à la fin. */
function regionsDeNotes() {
  const notes = etat.items.filter((i) => TYPES_NOTES.includes(i.type));
  const regions = new Map();
  const ajouter = (k, nom, n, special = '') => {
    if (!regions.has(k)) regions.set(k, { cle: k, nom, special, groupes: new Map() });
    const r = regions.get(k);
    const g = n.etat === 'a_trier' ? '' : cle(n.groupe);
    if (!r.groupes.has(g)) r.groupes.set(g, { cle: g, nom: g ? n.groupe.trim() : '', notes: [] });
    r.groupes.get(g).notes.push(n);
  };
  for (const n of notes) {
    if (n.etat === 'a_trier') ajouter('§a_trier', 'À trier', n, 'a-trier');
    else if (!cle(n.projet)) ajouter('§sans', 'Sans sujet', n, 'sans');
    else ajouter('s:' + cle(n.projet), n.projet.trim(), n);
  }
  const liste = [...regions.values()];
  const rang = (r) => (r.special === 'a-trier' ? 0 : r.special === 'sans' ? 2 : 1);
  liste.sort((a, b) => rang(a) - rang(b) || a.nom.localeCompare(b.nom, 'fr'));
  let n = 0;
  for (const r of liste) r.couleur = r.special ? -1 : n++ % COULEURS;
  return liste;
}

function htmlNote(n) {
  // Comme Keep : les retours à la ligne sont gardés (sans la mise en forme Markdown ni les images).
  const extrait = texteDe(n).replace(/!\[[^\]]*\]\([^)]*\)/g, '').split('\n')
    .map((l) => texteSimple(l)).filter(Boolean).join('\n').slice(0, 320);
  const tags = [];
  if (n.type === 'idee') tags.push('<span class="tag">Idée</span>');
  if (n.parent_id) tags.push(`<span class="tag" title="Attachée à une tâche">📎 ${echap(libelle(trouver(n.parent_id)) || 'tâche')}</span>`);
  if (n.details) tags.push(`<span class="lecture">${tempsDeLecture(n.details)} min</span>`);
  return `<article class="note-carte${n.titre ? '' : ' brute'}" data-carte-id="${n.id}" tabindex="0">
    <button type="button" class="suppr-note" data-supprimer="${n.id}" title="Supprimer la note" aria-label="Supprimer la note">🗑</button>
    ${n.titre ? `<h4>${echap(n.titre)}</h4>` : ''}
    ${extrait ? `<p>${echap(extrait)}${texteDe(n).length > 320 ? '…' : ''}</p>` : n.titre ? '' : `<p>${echap(n.texte_brut || '')}</p>`}
    ${tags.length ? `<div class="meta">${tags.join('')}</div>` : ''}
  </article>`;
}

function dessinerNotes() {
  const monde = $('#monde');
  const regions = regionsDeNotes();
  if (!regions.length) { monde.innerHTML = '<div class="carte-vide">Pas encore de notes.</div>'; return; }
  const plier = (k, nom) => `<button type="button" class="plier" data-plier="${echap(k)}" aria-expanded="${!etat.replies.has(k)}"
    title="${etat.replies.has(k) ? 'Agrandir' : 'Réduire'} « ${echap(nom)} »">${etat.replies.has(k) ? '▸' : '▾'}</button>`;
  // Réduit : juste quelques titres, pour garder une carte d'ensemble lisible.
  const titres = (notes, n) => `<ul class="titres">${notes.slice(0, n).map((x) => `<li data-carte-id="${x.id}">${echap(libelle(x) || '…')}</li>`).join('')}
    ${notes.length > n ? `<li class="plus">+ ${notes.length - n}</li>` : ''}</ul>`;
  monde.innerHTML = regions.map((r) => {
    const groupes = [...r.groupes.values()].sort((a, b) => (!!a.cle - !!b.cle) || a.nom.localeCompare(b.nom, 'fr'));
    const total = groupes.reduce((s, g) => s + g.notes.length, 0);
    const kr = 'r:' + r.cle;
    reduireSiGrosse(kr, total);
    const regionReduite = etat.replies.has(kr);
    let contenu;
    if (regionReduite) {
      // Région réduite : ses groupes avec leur nombre de notes, puis quelques titres.
      contenu = `<div class="zone resume" data-zone="" data-region="${echap(r.cle)}">
        ${groupes.some((g) => g.cle) ? `<div class="groupes-resume">${groupes.filter((g) => g.cle).map((g) => `<span>${echap(g.nom)} <b>${g.notes.length}</b></span>`).join('')}</div>` : ''}
        ${titres(groupes.flatMap((g) => g.notes), 4)}
      </div>`;
    } else {
      contenu = groupes.map((g) => {
        const kz = 'z:' + r.cle + '>' + g.cle;
        if (g.cle) reduireSiGrosse(kz, g.notes.length);
        const reduite = g.cle && etat.replies.has(kz);
        return `<div class="zone${g.cle ? '' : ' libre'}${reduite ? ' reduite' : ''}" data-zone="${echap(g.cle)}" data-n="${g.notes.length}" data-nom="${echap(g.nom)}" data-region="${echap(r.cle)}">
          ${g.nom ? `<h3>${plier(kz, g.nom)}<span class="nom">${echap(g.nom)}</span> <span class="compte">${g.notes.length}</span>
            <button type="button" class="ajout-note" data-ajouter-sujet="${echap(r.special === 'sans' ? '' : r.nom)}" data-ajouter-groupe="${echap(g.nom)}" title="Nouvelle note dans « ${echap(g.nom)} »" aria-label="Nouvelle note">＋</button></h3>` : ''}
          ${reduite ? titres(g.notes, 4) : `<div class="zone-notes">${g.notes.map(htmlNote).join('')}</div>`}
        </div>`;
      }).join('');
    }
    return `<section class="region${r.special ? ' ' + r.special : ''}${regionReduite ? ' reduite' : ''}" data-region="${echap(r.cle)}" data-n="${total}" data-nom="${echap(r.nom)}"
      style="--teinte: var(${r.couleur >= 0 ? '--c' + r.couleur : '--discret'})">
      <header class="region-nom" title="Clic : réduire / agrandir · glisser : déplacer">
        ${plier(kr, r.nom)}<h2>${echap(r.nom)}</h2><span class="compte">${total}</span>
        ${r.special === 'a-trier' ? '' : `<button type="button" class="ajout-note" data-ajouter-sujet="${echap(r.special === 'sans' ? '' : r.nom)}" data-ajouter-groupe="" title="Nouvelle note dans « ${echap(r.nom)} »" aria-label="Nouvelle note">＋</button>`}
      </header>
      ${contenu}
    </section>`;
  }).join('');

  // 1. Dans chaque zone : les notes en « maçonnerie » (comme Keep), sur 1 à 4 colonnes selon leur nombre.
  for (const zone of monde.querySelectorAll('.zone')) {
    const cartes = [...zone.querySelectorAll('.note-carte')];
    const n = cartes.length;
    const cols = Math.min(n, Math.max(1, Math.round(Math.sqrt(n * 1.2))));
    const hauts = new Array(cols).fill(0);
    for (const c of cartes) c.style.width = LARGEUR_NOTE + 'px';
    for (const c of cartes) {
      const k = hauts.indexOf(Math.min(...hauts));
      c.style.left = k * (LARGEUR_NOTE + ECART) + 'px';
      c.style.top = hauts[k] + 'px';
      hauts[k] += c.offsetHeight + ECART;
    }
    const conteneur = zone.querySelector('.zone-notes');
    if (!conteneur || !n) continue;
    conteneur.style.width = cols * LARGEUR_NOTE + (cols - 1) * ECART + 'px';
    conteneur.style.height = Math.max(0, Math.max(...hauts) - ECART) + 'px';
  }
  // 2. Dans chaque région : les zones (groupes) rangées de façon compacte.
  const PAD = 22;
  const rectsRegions = [];
  for (const region of monde.querySelectorAll('.region')) {
    const tete = region.querySelector('.region-nom');
    const zones = [...region.querySelectorAll('.zone')].map((el) => ({ el, w: el.offsetWidth, h: el.offsetHeight }));
    // Vu de loin, le nom d'un groupe grossit sans déborder sur le groupe voisin.
    for (const z of zones) {
      const h3 = z.el.querySelector('h3');
      if (h3) z.el.style.setProperty('--max-nom', Math.max(1, z.w / Math.max(1, h3.scrollWidth)).toFixed(2));
    }
    const aire = zones.reduce((s, z) => s + (z.w + 24) * (z.h + 24), 0);
    // Ordre fixe (nombre de notes), pour que réduire ou agrandir un groupe ne chamboule pas les autres.
    const ordre = [...zones].sort((a, b) => (b.el.classList.contains('libre') - a.el.classList.contains('libre'))
      || b.el.dataset.n - a.el.dataset.n || (a.el.dataset.nom || '').localeCompare(b.el.dataset.nom || '', 'fr'));
    const taille = empiler(ordre, Math.sqrt(aire * 1.6), 24);
    const haut = tete.offsetHeight + 10;
    for (const z of zones) { z.el.style.left = PAD + z.x + 'px'; z.el.style.top = PAD + haut + z.y + 'px'; }
    const w = Math.max(taille.w, tete.offsetWidth) + PAD * 2;
    const h = taille.h + haut + PAD * 2;
    // Vu de loin, le nom grossit mais sans déborder de sa région.
    region.style.setProperty('--max-nom', Math.max(1, (w - PAD * 2) / Math.max(1, tete.offsetWidth)).toFixed(2));
    region.style.width = w + 'px';
    region.style.height = h + 'px';
    rectsRegions.push({ el: region, w, h, cle: region.dataset.region });
  }
  // 3. Les régions sur la carte : « À trier » en premier, les plus grandes ensuite ; celles déplacées à la main gardent leur place.
  const vue = $('#vue-carte-notes');
  const ratio = Math.max(1, vue.clientWidth / Math.max(1, vue.clientHeight));
  const aire = rectsRegions.reduce((s, r) => s + (r.w + 40) * (r.h + 40), 0);
  // Ordre fixe aussi pour les régions : « À trier », puis les sujets qui ont le plus de notes.
  const ordre = [...rectsRegions].sort((a, b) => (b.cle === '§a_trier') - (a.cle === '§a_trier')
    || b.el.dataset.n - a.el.dataset.n || a.el.dataset.nom.localeCompare(b.el.dataset.nom, 'fr'));
  empiler(ordre, Math.sqrt(aire * ratio) * 1.05, 40);
  // Après un « réduire / agrandir », chaque sujet garde sa place : on pousse seulement ce qui gêne.
  for (const r of rectsRegions) {
    const p = etat.disposition[r.cle] || etat.positions[r.cle];
    if (p) { r.x = p.x; r.y = p.y; }
  }
  if (Object.keys(etat.disposition).length) pousser(rectsRegions, etat.fixe);
  for (const r of rectsRegions) {
    r.el.style.left = r.x + 'px';
    r.el.style.top = r.y + 'px';
  }
  dessinerLiens();
  appliquerRecherche();
  majBoutonToutReduire();
  if (!etat.vue) toutVoir(); else appliquerVue();
}

// ---------- liens entre notes : de fins traits entre les notes qui se citent ([[Titre]]) ----------
// Sans aucun lien, rien n'est dessiné. Une note cachée dans un sujet ou un groupe réduit est reliée à son nom
// (trait en pointillés) ; plusieurs liens qui tombent au même endroit ne font qu'un trait, un peu plus épais.
function pairesDeLiens() {
  const notes = etat.items.filter((i) => TYPES_NOTES.includes(i.type));
  const parTitre = new Map();
  for (const n of notes) { const k = cleTitre(n.titre); if (k && !parTitre.has(k)) parTitre.set(k, n); }
  const paires = new Map();
  for (const n of notes) {
    for (const k of liensDe(n.details || n.texte_brut)) {
      const c = parTitre.get(k);
      if (!c || c.id === n.id) continue;
      const cleP = [n.id, c.id].sort().join('|');
      if (!paires.has(cleP)) paires.set(cleP, { a: n.id, b: c.id });
    }
  }
  return [...paires.values()];
}
/** Où relier une note sur la carte : sa carte, son titre dans un résumé, ou le nom du groupe / sujet réduit. */
function ancreDe(id) {
  const monde = $('#monde');
  let el = monde.querySelector(`.note-carte[data-carte-id="${id}"], .titres li[data-carte-id="${id}"]`);
  let cachee = !el || el.tagName === 'LI';
  if (!el) {
    const n = trouver(id);
    if (!n) return null;
    const rk = n.etat === 'a_trier' ? '§a_trier' : !cle(n.projet) ? '§sans' : 's:' + cle(n.projet);
    const region = monde.querySelector(`.region[data-region="${CSS.escape(rk)}"]`);
    if (!region) return null;
    const zone = region.classList.contains('reduite') ? null
      : region.querySelector(`.zone[data-zone="${CSS.escape(n.etat === 'a_trier' ? '' : cle(n.groupe))}"]`);
    el = zone?.querySelector('h3 .nom') || region.querySelector('.region-nom h2');
  }
  let x = 0; let y = 0;
  for (let e = el; e && e !== monde; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
  return { el, cachee, x, y, w: el.offsetWidth, h: el.offsetHeight };
}
/** Point du bord d'une boîte, dans la direction d'un autre point. */
function bord(b, vers) {
  const cx = b.x + b.w / 2; const cy = b.y + b.h / 2;
  const dx = vers.x - cx; const dy = vers.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const k = Math.min(dx ? (b.w / 2 + 4) / Math.abs(dx) : Infinity, dy ? (b.h / 2 + 4) / Math.abs(dy) : Infinity);
  return { x: cx + dx * k, y: cy + dy * k };
}
function dessinerLiens() {
  const monde = $('#monde');
  monde.querySelector('.liens-notes')?.remove();
  if (etat.mode !== 'notes') return;
  const traits = new Map();
  for (const p of pairesDeLiens()) {
    const a = ancreDe(p.a); const b = ancreDe(p.b);
    if (!a || !b || a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const k = [a, b].map((x) => x.x + ',' + x.y).sort().join('|');
    const t = traits.get(k);
    if (t) { t.n++; t.ids.push(p.a, p.b); } else traits.set(k, { a, b, n: 1, ids: [p.a, p.b] });
  }
  if (!traits.size) return;
  const chemins = [...traits.values()].map(({ a, b, n, ids }) => {
    const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }; const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const p = bord(a, cb); const q = bord(b, ca);
    // Une légère courbe, plus douce qu'un trait droit.
    const mx = (p.x + q.x) / 2; const my = (p.y + q.y) / 2;
    const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const c = { x: mx - ((q.y - p.y) / d) * d * 0.12, y: my + ((q.x - p.x) / d) * d * 0.12 };
    return `<path d="M${p.x.toFixed(1)},${p.y.toFixed(1)} Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${q.x.toFixed(1)},${q.y.toFixed(1)}"
      class="${a.cachee || b.cachee ? 'vers-reduit' : ''}" style="--epaisseur:${Math.min(3, 1.2 + (n - 1) * 0.5)}" data-ids="${[...new Set(ids)].join(' ')}"/>`;
  }).join('');
  monde.insertAdjacentHTML('beforeend', `<svg class="liens-notes" aria-hidden="true">${chemins}</svg>`);
}
// Au survol d'une note, ses liens ressortent.
$('#monde').addEventListener('pointerover', (e) => {
  const svg = $('#monde .liens-notes');
  if (!svg) return;
  const id = e.target.closest?.('[data-carte-id]')?.dataset.carteId;
  if (id === svg.dataset.survol) return;
  svg.dataset.survol = id || '';
  let un = false;
  for (const p of svg.querySelectorAll('path')) {
    const lie = !!id && p.dataset.ids.split(' ').includes(id);
    p.classList.toggle('eclaire', lie);
    un ||= lie;
  }
  svg.classList.toggle('survol', un);
});

/** Écarte les régions qui se chevauchent : celle qu'on vient de changer ne bouge pas,
 *  les autres se décalent juste assez (à droite ou en bas) pour lui laisser la place. */
function pousser(rects, fixe) {
  const ECART_R = 40;
  const touche = (a, b) => a.x < b.x + b.w + ECART_R && b.x < a.x + a.w + ECART_R && a.y < b.y + b.h + ECART_R && b.y < a.y + a.h + ECART_R;
  const places = rects.filter((r) => r.cle === fixe);
  const autres = rects.filter((r) => r.cle !== fixe).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const r of autres) {
    let bouge = true;
    for (let n = 0; bouge && n < 50; n++) {
      bouge = false;
      for (const p of places) {
        if (!touche(r, p)) continue;
        // Le plus petit décalage : vers la droite (si elle est à droite) ou vers le bas.
        const dx = r.x >= p.x ? p.x + p.w + ECART_R - r.x : Infinity;
        const dy = p.y + p.h + ECART_R - r.y;
        if (dx <= dy) r.x += dx; else r.y += dy;
        bouge = true;
      }
    }
    places.push(r);
  }
}

function boiteDuMonde() {
  const regions = [...document.querySelectorAll('#monde .region')];
  if (!regions.length) return { x: 0, y: 0, w: 1, h: 1 };
  const x0 = Math.min(...regions.map((r) => r.offsetLeft));
  const y0 = Math.min(...regions.map((r) => r.offsetTop));
  const x1 = Math.max(...regions.map((r) => r.offsetLeft + r.offsetWidth));
  const y1 = Math.max(...regions.map((r) => r.offsetTop + r.offsetHeight));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function cadrer(b, max = 1.1) {
  const vue = $('#vue-carte-notes');
  const marge = 40;
  const s = Math.min(max, Math.max(0.08, Math.min((vue.clientWidth - marge * 2) / b.w, (vue.clientHeight - marge * 2) / b.h)));
  etat.vue = { s, x: (vue.clientWidth - b.w * s) / 2 - b.x * s, y: (vue.clientHeight - b.h * s) / 2 - b.y * s };
  appliquerVue(true);
}
function toutVoir() { cadrer(boiteDuMonde()); }
function appliquerVue(anime = false) {
  const monde = $('#monde');
  const { x, y, s } = etat.vue;
  monde.classList.toggle('anime', anime);
  monde.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  monde.style.setProperty('--s', s);
  // Vu de loin, on ne lit plus les notes : les noms des régions et des groupes grossissent, comme sur une carte.
  monde.classList.toggle('loin', s < 0.6);
  monde.classList.toggle('tres-loin', s < 0.3);
  if (anime) setTimeout(() => monde.classList.remove('anime'), 350);
}
function zoomer(facteur, cx, cy) {
  const vue = $('#vue-carte-notes');
  if (cx == null) { cx = vue.clientWidth / 2; cy = vue.clientHeight / 2; }
  const v = etat.vue;
  const s = Math.min(2, Math.max(0.08, v.s * facteur));
  const k = s / v.s;
  etat.vue = { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
  appliquerVue();
}

$('#vue-carte-notes').addEventListener('wheel', (e) => {
  if (!etat.vue) return;
  e.preventDefault();
  const r = e.currentTarget.getBoundingClientRect();
  // Pavé tactile (défilement à deux doigts, sans Ctrl) : on se déplace ; molette ou pincement : on zoome.
  if (!e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaX) > 0) {
    etat.vue.x -= e.deltaX; etat.vue.y -= e.deltaY; appliquerVue(); return;
  }
  zoomer(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
$('#btn-tout-voir').addEventListener('click', toutVoir);
// Double-clic dans le vide de la carte : on recentre la vue sur ce point.
$('#vue-carte-notes').addEventListener('dblclick', (e) => {
  if (!etat.vue || e.target.closest('.note-carte, .region-nom, .zone h3, .titres li, button')) return;
  const r = e.currentTarget.getBoundingClientRect();
  etat.vue.x += r.width / 2 - (e.clientX - r.left);
  etat.vue.y += r.height / 2 - (e.clientY - r.top);
  getSelection()?.removeAllRanges();
  appliquerVue(true);
});
$('#btn-zoom-plus').addEventListener('click', () => zoomer(1.3));
$('#btn-zoom-moins').addEventListener('click', () => zoomer(1 / 1.3));
// Réduire / agrandir une région ou un groupe (mémorisé), ou toutes les régions d'un coup.
/** Plus de 10 notes : sujet ou groupe réduit par défaut, à chaque ouverture de la carte. */
const GROSSE = 10;
function reduireSiGrosse(k, n) { if (n > GROSSE && !etat.ouvertsIci.has(k)) etat.replies.add(k); }
function enregistrerReplies() { ecrire('carte.replies', JSON.stringify([...etat.replies])); }
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-plier]');
  if (!b) return;
  e.stopPropagation();
  basculer(b.dataset.plier, b.closest('.zone:not(.resume)') || b.closest('.region'));
});
/** Réduit ou agrandit, sans perdre de vue ce qu'on vient d'ouvrir : l'élément cliqué garde sa place à l'écran,
 *  et s'il ne tient plus dans l'écran une fois agrandi, la carte se recadre dessus (sans zoomer plus qu'avant). */
function basculer(k, el) {
  const avant = el?.getBoundingClientRect();
  // On fige la place actuelle de chaque sujet : seul ce qui gêne sera poussé.
  // La place « de base » de chaque sujet est retenue une fois : un sujet poussé pour en laisser agrandir un autre
  // y revient quand l'autre est réduit.
  for (const r of document.querySelectorAll('#monde .region')) etat.disposition[r.dataset.region] ??= { x: r.offsetLeft, y: r.offsetTop };
  etat.fixe = k.startsWith('r:') ? k.slice(2) : k.slice(2).split('>')[0];
  const agrandir = etat.replies.has(k);
  agrandir ? etat.replies.delete(k) : etat.replies.add(k);
  agrandir ? etat.ouvertsIci.add(k) : etat.ouvertsIci.delete(k);
  enregistrerReplies();
  dessinerNotes();
  majBoutonToutReduire();
  if (!avant || !etat.vue) return;
  const region = k.startsWith('r:') ? k.slice(2) : k.slice(2).split('>')[0];
  const zone = k.startsWith('z:') ? k.slice(k.indexOf('>') + 1) : null;
  const sel = `.region[data-region="${CSS.escape(region)}"]` + (zone !== null ? ` .zone[data-zone="${CSS.escape(zone)}"]` : '');
  const nouveau = document.querySelector('#monde ' + sel);
  if (!nouveau) return;
  const apres = nouveau.getBoundingClientRect();
  etat.vue.x += avant.left - apres.left;
  etat.vue.y += avant.top - apres.top;
  appliquerVue();
  if (!agrandir) return;
  const vue = $('#vue-carte-notes').getBoundingClientRect();
  const r = nouveau.getBoundingClientRect();
  if (r.right > vue.right || r.bottom > vue.bottom || r.left < vue.left || r.top < vue.top) {
    const s = etat.vue.s;
    const cadreRegion = nouveau.closest('.region');
    const x = cadreRegion.offsetLeft + (nouveau === cadreRegion ? 0 : nouveau.offsetLeft);
    const y = cadreRegion.offsetTop + (nouveau === cadreRegion ? 0 : nouveau.offsetTop);
    cadrer({ x, y, w: nouveau.offsetWidth, h: nouveau.offsetHeight }, s);
  }
}
function regionsReduites() { return [...document.querySelectorAll('#monde .region')].every((r) => etat.replies.has('r:' + r.dataset.region)); }
function majBoutonToutReduire() { $('#btn-tout-reduire').textContent = regionsReduites() ? 'Tout agrandir' : 'Tout réduire'; }
$('#btn-tout-reduire').addEventListener('click', () => {
  etat.disposition = {}; // tout change de taille : on refait un rangement complet
  const reduire = !regionsReduites();
  for (const r of document.querySelectorAll('#monde .region')) {
    const k = 'r:' + r.dataset.region;
    if (reduire) { etat.replies.add(k); etat.ouvertsIci.delete(k); } else { etat.replies.delete(k); etat.ouvertsIci.add(k); }
  }
  enregistrerReplies();
  dessinerNotes();
  toutVoir();
  majBoutonToutReduire();
});
$('#btn-reorganiser').addEventListener('click', () => {
  etat.positions = {};
  etat.disposition = {};
  ecrire('carte.positions', '{}');
  dessinerNotes();
  toutVoir();
});
document.addEventListener('keydown', (e) => {
  if (ecrivainOuvert || etat.mode !== 'notes' || e.target.closest('input, textarea, [contenteditable]')) return;
  if (e.key === '0') toutVoir();
  else if (e.key === '+' || e.key === '=') zoomer(1.3);
  else if (e.key === '-') zoomer(1 / 1.3);
  else if (e.key === 'Enter' && e.target.matches('.note-carte')) ouvrirNote(trouver(e.target.dataset.carteId));
});
addEventListener('resize', () => { if (etat.mode === 'notes' && etat.vue) appliquerVue(); });

// ---------- glisser : le fond (se déplacer), une note (la ranger ailleurs), le nom d'une région (la déplacer) ----------
// ---------- au doigt : pincer pour zoomer, appui long pour glisser une note, une tâche ou un sujet ----------
const doigts = new Map(); // pointerId -> { x, y }
let pince = null; // { d, cx, cy, vue }
const APPUI_LONG = 420;
function centreEtEcart() {
  const [a, b] = [...doigts.values()];
  return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
}
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || etat.mode !== 'notes' || ecrivainOuvert || !e.target.closest('#vue-carte-notes')) return;
  doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (doigts.size === 2 && etat.vue) {
    // Deuxième doigt : on abandonne le glisser en cours et on pince.
    if (glisse) { clearTimeout(glisse.minuteur); if (glisse.actif) finirGlisse(null, true); glisse = null; }
    const c = centreEtEcart();
    pince = { ...c, vue: { ...etat.vue } };
  }
}, true);
document.addEventListener('pointermove', (e) => {
  if (!doigts.has(e.pointerId)) return;
  doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!pince || doigts.size < 2) return;
  const c = centreEtEcart();
  const r = $('#vue-carte-notes').getBoundingClientRect();
  const s = Math.min(2, Math.max(0.08, pince.vue.s * (c.d / pince.d)));
  const k = s / pince.vue.s;
  const ox = pince.cx - r.left;
  const oy = pince.cy - r.top;
  etat.vue = { s, x: ox - (ox - pince.vue.x) * k + (c.cx - pince.cx), y: oy - (oy - pince.vue.y) * k + (c.cy - pince.cy) };
  appliquerVue();
}, true);
const leverDoigt = (e) => { doigts.delete(e.pointerId); if (doigts.size < 2) pince = null; };
document.addEventListener('pointerup', leverDoigt, true);
document.addEventListener('pointercancel', leverDoigt, true);
// Pendant qu'on glisse une tâche au doigt, la frise ne défile pas sous le doigt.
document.addEventListener('touchmove', (e) => { if (glisse?.actif && glisse.type === 'tache') e.preventDefault(); }, { passive: false });

document.addEventListener('pointerdown', (e) => {
  if (glisse || pince || ecrivainOuvert || (e.pointerType === 'mouse' && e.button !== 0)) return;
  if (e.target.closest('.carte-haut, .apercu, .toast, button, input, a')) return;
  const base = { x0: e.clientX, y0: e.clientY, actif: false, id: e.pointerId };
  if (etat.mode === 'notes') {
    if (!e.target.closest('#vue-carte-notes')) return;
    const note = e.target.closest('.note-carte');
    const tete = e.target.closest('.region-nom');
    if (note) glisse = { ...base, type: 'note', el: note, item: trouver(note.dataset.carteId), fixe: note.closest('.a-trier') };
    else if (tete) {
      const region = tete.closest('.region');
      glisse = { ...base, type: 'region', el: region, x: region.offsetLeft, y: region.offsetTop };
    } else glisse = { ...base, type: 'fond', vx: etat.vue.x, vy: etat.vue.y, titre: e.target.closest('.zone h3') };
  } else {
    const t = e.target.closest('.tache-carte');
    if (!t || e.target.closest('.case, .sous')) return;
    glisse = { ...base, type: 'tache', el: t, item: trouver(t.dataset.carteId) };
  }
  if (glisse.type === 'fond') { e.preventDefault(); $('#vue-carte-notes').classList.add('saisie'); }
  // Au doigt, une note, une tâche ou un sujet ne se soulève qu'après un appui long ; avant, glisser déplace la carte.
  if (e.pointerType !== 'mouse' && glisse.type !== 'fond') {
    const g = glisse;
    g.attente = true;
    g.minuteur = setTimeout(() => {
      if (glisse !== g) return;
      g.attente = false;
      navigator.vibrate?.(15);
      g.actif = true;
      if (g.fixe) { glisse = null; toast('Claude range cette note au prochain tri : ouvre-la pour la lire.'); return; }
      if (g.type === 'note' || g.type === 'tache') commencerFantome(g, { clientX: g.x0, clientY: g.y0 });
      if (g.type === 'region') g.el.classList.add('deplacee');
    }, APPUI_LONG);
  }
});

document.addEventListener('pointermove', (e) => {
  const g = glisse;
  if (!g || e.pointerId !== g.id) return;
  const dx = e.clientX - g.x0;
  const dy = e.clientY - g.y0;
  if (g.attente) {
    if (Math.hypot(dx, dy) < 8) return;
    // Le doigt a bougé avant l'appui long : c'est la carte qu'on déplace (ou la frise qui défile).
    clearTimeout(g.minuteur);
    if (etat.mode !== 'notes') { glisse = null; return; }
    Object.assign(g, { type: 'fond', attente: false, vx: etat.vue.x, vy: etat.vue.y, el: null, titre: null });
  }
  if (!g.actif) {
    if (Math.hypot(dx, dy) < 5) return;
    g.actif = true;
    if (g.fixe) { glisse = null; toast('Claude range cette note au prochain tri : ouvre-la pour la lire.'); return; }
    if (g.type === 'note' || g.type === 'tache') commencerFantome(g, e);
    if (g.type === 'region') g.el.classList.add('deplacee');
  }
  if (g.type === 'fond') { etat.vue.x = g.vx + dx; etat.vue.y = g.vy + dy; appliquerVue(); }
  else if (g.type === 'region') {
    g.el.style.left = g.x + dx / etat.vue.s + 'px';
    g.el.style.top = g.y + dy / etat.vue.s + 'px';
    dessinerLiens();
  } else {
    g.fantome.style.transform = `translate(${e.clientX - g.dx}px, ${e.clientY - g.dy}px) rotate(1.5deg)`;
    marquerCible(g, e);
    defilerFrise(e);
  }
});

function commencerFantome(g, e) {
  const r = g.el.getBoundingClientRect();
  const f = g.el.cloneNode(true);
  f.classList.add('fantome');
  f.removeAttribute('data-carte-id');
  // Le fantôme a la taille réelle de la carte (même quand la carte des notes est dézoomée).
  const k = r.width / g.el.offsetWidth || 1;
  f.style.cssText = `position:fixed;left:0;top:0;width:${g.el.offsetWidth}px;margin:0;z-index:60;pointer-events:none;`;
  g.dx = Math.min(g.el.offsetWidth - 12, (e.clientX - r.left) / k);
  g.dy = Math.min(40, (e.clientY - r.top) / k);
  f.style.transform = `translate(${r.left}px, ${r.top}px)`;
  document.body.append(f);
  g.fantome = f;
  g.el.classList.add('soulevee');
  document.body.classList.add('glisse-en-cours');
}

function marquerCible(g, e) {
  const sous = document.elementFromPoint(e.clientX, e.clientY);
  let cible = null;
  if (g.type === 'note') {
    const zone = sous?.closest('.zone');
    const region = sous?.closest('.region');
    if (zone && zone.dataset.region !== '§a_trier') cible = zone;
    else if (region && region.dataset.region !== '§a_trier') cible = region;
  } else cible = sous?.closest('.case-frise') || null;
  // Note : on vise aussi une place précise dans le groupe (avant ou après la note survolée).
  if (g.type === 'note') {
    const voisine = sous?.closest('.note-carte, .titres li[data-carte-id]');
    let place = null;
    if (voisine && cible?.contains(voisine) && voisine.dataset.carteId !== g.item?.id) {
      const r = voisine.getBoundingClientRect();
      place = { id: voisine.dataset.carteId, apres: e.clientY > r.top + r.height / 2, el: voisine };
    }
    if (g.place?.el !== place?.el || g.place?.apres !== place?.apres) {
      g.place?.el.classList.remove('inserer-avant', 'inserer-apres');
      place?.el.classList.add(place.apres ? 'inserer-apres' : 'inserer-avant');
    }
    g.place = place;
  }
  if (cible !== g.cible) {
    g.cible?.classList.remove('cible');
    cible?.classList.add('cible');
    g.cible = cible;
  }
}

let minuteurDefile = null;
function defilerFrise(e) {
  if (etat.mode !== 'taches') return;
  const f = $('#vue-carte-taches');
  const r = f.getBoundingClientRect();
  const bord = 60;
  const vx = e.clientX < r.left + bord ? -1 : e.clientX > r.right - bord ? 1 : 0;
  const vy = e.clientY < r.top + bord ? -1 : e.clientY > r.bottom - bord ? 1 : 0;
  cancelAnimationFrame(minuteurDefile);
  if (vx || vy) {
    const pas = () => { f.scrollBy(vx * 14, vy * 14); if (glisse) minuteurDefile = requestAnimationFrame(pas); };
    minuteurDefile = requestAnimationFrame(pas);
  }
}

function finirGlisse(e, annule = false) {
  const g = glisse;
  if (!g || (e && e.pointerId !== g.id)) return;
  glisse = null;
  clearTimeout(g.minuteur);
  cancelAnimationFrame(minuteurDefile);
  $('#vue-carte-notes').classList.remove('saisie');
  document.body.classList.remove('glisse-en-cours');
  g.fantome?.remove();
  g.el?.classList.remove('soulevee', 'deplacee');
  g.cible?.classList.remove('cible');
  g.place?.el.classList.remove('inserer-avant', 'inserer-apres');
  if (!g.actif) {
    if (annule) return;
    // Un simple clic.
    if (g.type === 'note' && g.item) ouvrirNote(g.item);
    else if (g.type === 'tache' && g.item) montrerApercu(g.item);
    // Clic sur le nom d'un sujet ou d'un groupe : réduire / agrandir (comme les rubriques du widget).
    else if (g.type === 'region') basculer('r:' + g.el.dataset.region, g.el);
    else if (g.type === 'fond' && g.titre) {
      const z = g.titre.closest('.zone');
      basculer('z:' + z.dataset.region + '>' + z.dataset.zone, z);
    }
    return;
  }
  if (annule) { dessiner(); return; }
  if (g.type === 'region') {
    etat.positions[g.el.dataset.region] = { x: g.el.offsetLeft, y: g.el.offsetTop };
    if (Object.keys(etat.disposition).length) etat.disposition[g.el.dataset.region] = etat.positions[g.el.dataset.region];
    ecrire('carte.positions', JSON.stringify(etat.positions));
  } else if (g.type === 'note' && g.cible && g.item) rangerNote(g.item, g.cible, g.place);
  else if (g.type === 'tache' && g.cible && g.item) deplacerTache(g.item, g.cible);
}
document.addEventListener('pointerup', (e) => finirGlisse(e));
document.addEventListener('pointercancel', (e) => finirGlisse(e, true));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && glisse) finirGlisse(null, true); });

/** Note lâchée sur une zone (groupe) ou sur une région (sujet, sans groupe). */
function rangerNote(item, cible, place) {
  const regionCle = cible.dataset.region;
  const regionEl = cible.closest('.region') || cible;
  const nomSujet = regionCle === '§sans' ? null : regionEl.dataset.nom;
  const zoneCle = cible.classList.contains('zone') ? cible.dataset.zone : '';
  const nomGroupe = zoneCle ? cible.dataset.nom : null;
  const champs = {};
  if (cle(item.projet) !== cle(nomSujet) || item.etat === 'a_trier') champs.projet = nomSujet;
  if (cle(item.groupe) !== cle(nomGroupe) || 'projet' in champs) champs.groupe = nomGroupe;
  const changeDeGroupe = Object.keys(champs).length > 0;
  // Nouvel ordre des notes du groupe d'arrivée (items.ordre, de 1 à n) : la note va à la place visée, sinon à la fin.
  const memeGroupe = (n) => n.id !== item.id && TYPES_NOTES.includes(n.type) && n.etat !== 'a_trier'
    && (regionCle === '§sans' ? !cle(n.projet) : cle(n.projet) === cle(nomSujet)) && cle(n.groupe) === cle(nomGroupe);
  const liste = etat.items.filter(memeGroupe);
  let pos = liste.length;
  if (place) { const k = liste.findIndex((n) => n.id === place.id); if (k >= 0) pos = k + (place.apres ? 1 : 0); }
  if (!changeDeGroupe && !place) return;
  liste.splice(pos, 0, item);
  const changes = [];
  liste.forEach((n, k) => {
    const c = n === item ? { ...champs } : {};
    if (n.ordre !== k + 1) c.ordre = k + 1;
    if (Object.keys(c).length) changes.push({ n, c, avant: Object.fromEntries(Object.keys(c).map((x) => [x, n[x] ?? null])) });
  });
  if (!changes.length) return;
  const message = !changeDeGroupe ? 'Ordre modifié.'
    : nomGroupe ? `Rangée dans « ${nomSujet} › ${nomGroupe} ».` : nomSujet ? `Rangée dans « ${nomSujet} ».` : 'Retirée de son sujet.';
  appliquerChanges(changes, 'c', item, changeDeGroupe ? ('projet' in champs ? 'projet_change' : 'groupe_change') : 'deplace', message);
}

/** Applique plusieurs changements (tout de suite à l'écran, puis dans la base), avec « Annuler ». */
async function appliquerChanges(changes, champ, item, action, message) {
  const trier = () => etat.items.sort((a, b) => (a.ordre ?? 1e9) - (b.ordre ?? 1e9) || (a.cree_le || '').localeCompare(b.cree_le || ''));
  for (const x of changes) Object.assign(x.n, x[champ]);
  trier();
  dessiner();
  const res = await Promise.all(changes.map((x) => sb.from('items').update(x[champ]).eq('id', x.n.id)));
  const err = res.find((r) => r.error);
  if (err) { toast('Modification impossible : ' + err.error.message); charger(); return; }
  const principal = changes.find((x) => x.n === item);
  if (champ === 'c') await journal(item.id, action, principal?.avant || {}, principal?.c || {});
  if (champ === 'avant') return;
  toast(message, {
    nom: 'Annuler',
    faire: async () => {
      await appliquerChanges(changes, 'avant', item);
      await journal(item.id, action, principal?.c || {}, { ...(principal?.avant || {}), annule: true });
      charger();
    },
  });
}

// ---------- ouvrir une note : l'éditeur plein écran de l'appli ----------
function ouvrirNote(item) {
  if (!item) return;
  const titreAvant = document.title;
  document.title = 'Carte · écriture';
  ecrivainOuvert = ouvrirEcrivain({
    libelleFin: 'Fermer',
    id: item.id,
    titre: item.titre || '',
    details: texteDe(item),
    noteId: item.id,
    restaure: (v) => Object.assign(item, { titre: v.titre, details: v.details }),
    fermer: () => { ecrivainOuvert = null; document.title = titreAvant; charger(); },
    enregistrer: async (v, avant) => {
      const champs = {};
      if (v.titre && v.titre !== avant.titre) champs.titre = v.titre;
      if (v.details !== avant.details || (champs.titre && !item.titre && !item.details)) champs.details = v.details || null;
      if (!Object.keys(champs).length) return true;
      const ancien = Object.fromEntries(Object.keys(champs).map((k) => [k, item[k] ?? null]));
      Object.assign(item, champs);
      const { error } = await sb.from('items').update(champs).eq('id', item.id);
      if (error) { toast('Enregistrement impossible : ' + error.message); return false; }
      await sb.from('journal').insert({ item_id: item.id, action: 'modifie', avant: ancien, apres: champs, par: 'appli' });
      // Nouveau titre : les liens [[…]] des autres notes le suivent.
      if (champs.titre && ancien.titre) {
        const n = await renommerLiens(ancien.titre, champs.titre, item.id);
        if (n) toast(n > 1 ? `Liens mis à jour dans ${n} notes.` : 'Lien mis à jour dans 1 note.');
      }
      return true;
    },
  });
}

// ---------- ajouter une note (dans un sujet / groupe, ou à trier) ----------
// La note n'est créée qu'au premier mot écrit. Rangée dans un sujet et titrée : prête (« a_faire ») ;
// sinon « à trier », et Claude lui donnera titre et sujet au prochain tri.
function nouvelleNote(projet, groupe) {
  let item = null;
  const titreAvant = document.title;
  document.title = 'Carte · écriture';
  ecrivainOuvert = ouvrirEcrivain({
    libelleFin: 'Fermer',
    titre: '',
    details: '',
    fermer: () => { ecrivainOuvert = null; document.title = titreAvant; charger(); },
    enregistrer: async (v) => {
      const titre = (v.titre || '').trim() || null;
      const details = v.details || null;
      if (!item) {
        if (!titre && !details) return true;
        const ligne = { texte_brut: titre || texteSimple(details).slice(0, 200), titre, details, type: 'note', source: 'app', projet: projet || null, groupe: groupe || null };
        if (projet && titre) ligne.etat = 'a_faire';
        const { data, error } = await sb.from('items').insert(ligne).select('id').single();
        if (error) { toast('Ajout impossible : ' + error.message); return false; }
        item = { ...ligne, id: data.id };
        await sb.from('journal').insert({ item_id: item.id, action: 'cree', avant: null, apres: { projet: ligne.projet, groupe: ligne.groupe }, par: 'jeremie' });
        return true;
      }
      const champs = { titre, details };
      if (projet && titre && item.etat !== 'a_faire') champs.etat = 'a_faire';
      Object.assign(item, champs);
      const { error } = await sb.from('items').update(champs).eq('id', item.id);
      if (error) { toast('Enregistrement impossible : ' + error.message); return false; }
      return true;
    },
  });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ajouter-sujet]');
  if (!b) return;
  e.stopPropagation();
  nouvelleNote(b.dataset.ajouterSujet, b.dataset.ajouterGroupe);
}, true);
$('#btn-nouvelle-note').addEventListener('click', () => nouvelleNote('', ''));

// ---------- supprimer une note (comme dans l'appli : elle passe « abandonnée », avec Annuler) ----------
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-supprimer]');
  if (!b) return;
  e.stopPropagation();
  const item = trouver(b.dataset.supprimer);
  if (!item) return;
  const avant = item.etat;
  etat.items = etat.items.filter((i) => i !== item);
  dessiner();
  const { error } = await sb.from('items').update({ etat: 'abandonne' }).eq('id', item.id);
  if (error) { toast('Suppression impossible : ' + error.message); charger(); return; }
  await sb.from('journal').insert({ item_id: item.id, action: 'supprime', avant: { etat: avant }, apres: { etat: 'abandonne' }, par: 'jeremie' });
  toast('Note supprimée : ' + (libelle(item) || 'sans titre'), {
    nom: 'Annuler',
    faire: async () => {
      await sb.from('items').update({ etat: avant }).eq('id', item.id);
      await sb.from('journal').insert({ item_id: item.id, action: 'supprime', avant: { etat: 'abandonne' }, apres: { etat: avant, annule: true }, par: 'jeremie' });
      charger();
    },
  });
}, true);

// =====================================================================
// TÂCHES : la frise
// =====================================================================
const RANG_COLONNE = { retard: 0, auj: 1, semaine: 2, mois: 3, plus_tard: 4, un_jour: 5 };
const HORIZON_DE_COLONNE = { auj: 'maintenant', semaine: 'maintenant', mois: 'bientot', plus_tard: 'plus_tard', un_jour: 'un_jour' };

function colonnes() {
  const auj = aujourdhui();
  const cols = [
    { cle: 'retard', nom: 'En retard', sous: 'échéance passée' },
    { cle: 'auj', nom: 'Aujourd\'hui', sous: dateJour(auj) },
    { cle: 'semaine', nom: 'Cette semaine', sous: `jusqu'au ${dateCourte(ajouterJours(auj, 7))}` },
    { cle: 'mois', nom: 'Ce mois-ci', sous: `jusqu'au ${dateCourte(ajouterJours(auj, 31))}` },
    { cle: 'plus_tard', nom: 'Plus tard', sous: `après le ${dateCourte(ajouterJours(auj, 31))}` },
    { cle: 'un_jour', nom: 'Un jour', sous: 'sans date' },
  ];
  if (etat.items.some((i) => TYPES_TACHE.includes(i.type) && i.etat === 'a_trier')) cols.unshift({ cle: 'a_trier', nom: 'À trier', sous: 'Claude va les ranger' });
  return cols;
}

/** Où tombe une tâche sur la frise : d'après son échéance si elle en a une, sinon d'après son horizon. */
function colonneDe(i) {
  if (i.etat === 'a_trier') return 'a_trier';
  const auj = aujourdhui();
  if (i.priorite_jour === auj) return 'auj';
  if (i.echeance) {
    const j = joursJusqua(i.echeance);
    return j < 0 ? 'retard' : j === 0 ? 'auj' : j <= 7 ? 'semaine' : j <= 31 ? 'mois' : 'plus_tard';
  }
  return { maintenant: 'semaine', bientot: 'mois', plus_tard: 'plus_tard', un_jour: 'un_jour' }[i.horizon] || 'un_jour';
}

function sousTachesDe(id) { return etat.items.filter((i) => i.parent_id === id && TYPES_TACHE.includes(i.type)); }
function progression(id) {
  const enfants = etat.liens.filter((l) => l.parent_id === id && TYPES_TACHE.includes(l.type) && l.etat !== 'abandonne');
  return { faits: enfants.filter((l) => l.etat === 'fait').length, total: enfants.length };
}

function htmlTache(t, col) {
  const auj = aujourdhui();
  const parent = t.parent_id && trouver(t.parent_id);
  const tags = [];
  if (t.echeance) {
    const j = joursJusqua(t.echeance);
    const jour = j === 0 ? 'Aujourd\'hui' : j === 1 ? 'Demain' : dateJour(t.echeance);
    tags.push(`<span class="tag echeance${j < 0 ? ' retard' : j === 0 ? ' du-jour' : ''}">${jour}${t.echeance_heure ? ' ' + t.echeance_heure.slice(0, 5).replace(':', ' h ') : ''}</span>`);
  }
  if (t.etat === 'en_cours') tags.push('<span class="tag">En cours</span>');
  if (t.type === 'course') tags.push('<span class="tag">Course</span>');
  if (cle(t.projet)) tags.push(`<span class="tag sujet">${echap(t.projet)}</span>`);
  const prog = progression(t.id);
  if (prog.total) tags.push(`<span class="tag">${prog.faits}/${prog.total}<span class="barre"><i style="width:${Math.round((100 * prog.faits) / prog.total)}%"></i></span></span>`);
  // Sous-tâches et checklist directement sur la carte, comme une liste Keep.
  const enfants = sousTachesDe(t.id).filter((c) => RANG_COLONNE[colonneDe(c)] >= RANG_COLONNE[col]);
  const lignes = etat.checklist.get(t.id) || [];
  const liste = [
    ...enfants.slice(0, 6).map((c) => `<li class="sous" data-sous="${c.id}"><button type="button" class="case petite" data-fait="${c.id}" title="Fait"></button>${echap(libelle(c))}</li>`),
    ...lignes.slice(0, 6).map((l) => `<li class="${l.coche ? 'coche' : ''}"><span class="puce">${l.coche ? '☑' : '☐'}</span>${echap(l.texte)}</li>`),
  ];
  const plus = enfants.length + lignes.length - liste.length;
  const extrait = !liste.length && texteDe(t) ? texteSimple(texteDe(t)).slice(0, 160) : '';
  return `<article class="tache-carte${t.etat === 'a_trier' ? ' brute' : ''}${t.priorite_jour === auj ? ' prioritaire' : ''}" data-carte-id="${t.id}" tabindex="0">
    <div class="ligne-titre">
      ${t.etat === 'a_trier' ? '' : `<button type="button" class="case" data-fait="${t.id}" aria-label="Marquer comme fait" title="Fait"></button>`}
      <h4>${parent ? `<span class="contexte">${echap(libelle(parent))} ›</span> ` : ''}${echap(libelle(t))}</h4>
    </div>
    ${t.priorite_jour === auj && t.priorite_raison ? `<p class="raison">${echap(t.priorite_raison)}</p>` : ''}
    ${extrait ? `<p class="extrait">${echap(extrait)}</p>` : ''}
    ${liste.length ? `<ul class="liste-carte">${liste.join('')}${plus > 0 ? `<li class="plus">+ ${plus}</li>` : ''}</ul>` : ''}
    ${tags.length ? `<div class="meta">${tags.join('')}</div>` : ''}
  </article>`;
}

function dessinerFrise() {
  const cols = colonnes();
  const taches = etat.items.filter((i) => TYPES_TACHE.includes(i.type));
  // Une sous-tâche n'a sa propre carte que si elle est plus urgente que sa tâche (sinon elle est dans la carte de sa tâche).
  const visibles = taches.filter((t) => {
    const p = t.parent_id && trouver(t.parent_id);
    if (!p || !TYPES_TACHE.includes(p.type)) return true;
    return RANG_COLONNE[colonneDe(t)] < RANG_COLONNE[colonneDe(p)];
  });
  const auj = aujourdhui();
  const tri = (a, b) => (a.priorite_jour === auj ? a.priorite_rang ?? 5 : 9) - (b.priorite_jour === auj ? b.priorite_rang ?? 5 : 9)
    || (a.echeance || '9999').localeCompare(b.echeance || '9999') || (a.ordre ?? 1e9) - (b.ordre ?? 1e9);
  const lignes = [
    ...etat.categories.map((c) => ({ cle: c.id, nom: c.nom, couleur: couleurCat(c.id) })),
    { cle: '', nom: 'Sans catégorie', couleur: -1 },
  ].filter((l) => visibles.some((t) => (t.categorie_id || '') === l.cle) || l.cle === '');
  const colsAffichees = cols.filter((c) => c.cle !== 'retard' || visibles.some((t) => colonneDe(t) === 'retard'));
  // La ligne « Sans catégorie » n'apparaît que s'il y a des tâches sans catégorie.
  const lignesAffichees = lignes.filter((l) => l.cle || visibles.some((t) => !t.categorie_id));
  const frise = $('#frise');
  frise.style.setProperty('--cols', colsAffichees.length);
  let html = '<div class="coin"></div>';
  html += colsAffichees.map((c) => `<div class="tete-col col-${c.cle}"><strong>${c.nom}</strong><span>${echap(c.sous)}</span>
    <span class="compte">${visibles.filter((t) => colonneDe(t) === c.cle).length || ''}</span></div>`).join('');
  for (const l of lignesAffichees) {
    const dans = visibles.filter((t) => (t.categorie_id || '') === l.cle);
    html += `<div class="tete-ligne" style="--teinte: var(${l.couleur >= 0 ? '--c' + l.couleur : '--discret'})"><span>${echap(l.nom)}</span><span class="compte">${dans.length || ''}</span></div>`;
    html += colsAffichees.map((c) => {
      const ici = dans.filter((t) => colonneDe(t) === c.cle).sort(tri);
      return `<div class="case-frise col-${c.cle}" data-col="${c.cle}" data-cat="${l.cle}">${ici.map((t) => htmlTache(t, c.cle)).join('')}</div>`;
    }).join('');
  }
  if (!taches.length) html = '<div class="carte-vide">Aucune tâche en cours.</div>';
  frise.innerHTML = html;
  appliquerRecherche();
}

/** Tâche lâchée dans une autre case : autre colonne (horizon) et/ou autre ligne (catégorie). */
function deplacerTache(item, cible) {
  const col = cible.dataset.col;
  const cat = cible.dataset.cat || null;
  const champs = {};
  const messages = [];
  if ((item.categorie_id || null) !== cat) {
    champs.categorie_id = cat;
    messages.push(cat ? `Catégorie « ${categorie(cat)?.nom} »` : 'Sans catégorie');
  }
  const avantCol = colonneDe(item);
  if (col !== avantCol) {
    if (col === 'a_trier' || col === 'retard') { toast('Impossible de la mettre là.'); return; }
    if (item.etat === 'a_trier') { toast('Claude n\'a pas encore rangé cette tâche : attends le prochain tri.'); return; }
    if (item.echeance && col !== 'auj') {
      toast(`Elle a une échéance (${dateCourte(item.echeance)}) : change l'échéance dans l'appli pour la déplacer.`);
      if (!('categorie_id' in champs)) return;
    } else if (col === 'auj') {
      if (item.echeance !== aujourdhui()) { champs.echeance = aujourdhui(); champs.horizon = 'maintenant'; messages.push('échéance aujourd\'hui'); }
    } else {
      champs.horizon = HORIZON_DE_COLONNE[col];
      // Sortie de la colonne « Aujourd'hui » : ce n'est plus une priorité du jour.
      if (item.priorite_jour === aujourdhui()) champs.priorite_jour = null;
      messages.push(`« ${colonnes().find((c) => c.cle === col).nom} »`);
    }
  }
  if (!Object.keys(champs).length) return;
  const action = 'horizon' in champs || 'echeance' in champs ? 'deplace' : 'modifie';
  modifier(item, champs, action, 'Déplacée : ' + messages.join(', ') + '.');
}

async function terminer(item) {
  if (sousTachesDe(item.id).length) { toast('Elle a encore des sous-tâches : coche-les d\'abord.'); return; }
  modifier(item, { etat: 'fait', fait_le: new Date().toISOString() }, 'termine', 'Fait : ' + libelle(item));
}

document.addEventListener('click', (e) => {
  const f = e.target.closest('[data-fait]');
  if (!f) return;
  e.stopPropagation();
  const item = trouver(f.dataset.fait);
  if (item) terminer(item);
}, true);

// ---------- aperçu d'une tâche (volet à droite) ----------
function montrerApercu(t) {
  const a = $('#apercu');
  const cat = categorie(t.categorie_id);
  const texte = texteDe(t);
  const lignes = etat.checklist.get(t.id) || [];
  const enfants = sousTachesDe(t.id);
  a.dataset.id = t.id;
  a.innerHTML = `
    <button type="button" class="fermer-apercu" aria-label="Fermer" title="Fermer (Échap)">✕</button>
    <p class="surtitre">${[cat?.nom, t.projet, t.echeance ? 'échéance ' + dateJour(t.echeance) : ''].filter(Boolean).map(echap).join(' · ')}</p>
    <h2>${echap(libelle(t))}</h2>
    ${texte ? `<div class="article">${rendreMarkdown(texte)}</div>` : ''}
    ${enfants.length ? `<h3>Sous-tâches</h3><ul class="liste-carte">${enfants.map((c) => `<li class="sous"><button type="button" class="case petite" data-fait="${c.id}" title="Fait"></button>${echap(libelle(c))}</li>`).join('')}</ul>` : ''}
    ${lignes.length ? `<h3>Checklist</h3><ul class="liste-carte">${lignes.map((l) => `<li class="${l.coche ? 'coche' : ''}"><span class="puce">${l.coche ? '☑' : '☐'}</span>${echap(l.texte)}</li>`).join('')}</ul>` : ''}
    <p class="fin"><button type="button" class="lien" data-ecrire="${t.id}">✏️ Modifier le texte</button>
    ${t.etat !== 'a_trier' ? `<button type="button" class="principal" data-fait="${t.id}">Fait</button>` : ''}</p>`;
  a.hidden = false;
}
function fermerApercu() { const a = $('#apercu'); a.hidden = true; delete a.dataset.id; }
document.addEventListener('click', (e) => {
  if (e.target.closest('.fermer-apercu')) fermerApercu();
  const ec = e.target.closest('[data-ecrire]');
  if (ec) { fermerApercu(); ouvrirNote(trouver(ec.dataset.ecrire)); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !ecrivainOuvert && !$('#apercu').hidden) fermerApercu();
  if (e.key === 'Enter' && etat.mode === 'taches' && e.target.matches?.('.tache-carte')) montrerApercu(trouver(e.target.dataset.carteId));
});

// Le panneau Windows demande avant de fermer la fenêtre si tout est enregistré.
window.__avantFermeture = () => (ecrivainOuvert ? ecrivainOuvert.sauver().then(() => true) : true);

demarrer();
