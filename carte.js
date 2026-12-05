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
  liensNotes: [], // liens dessinés à la main entre notes (table liens)
  typesLiens: [], // leurs types (table types_liens), « Mentionne » compris pour les [[…]]
  selection: null, // note choisie (clic) : ses ronds de connexion apparaissent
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
// Zoom de la frise des tâches (mémorisé).
let zoomFrise = Math.min(1.6, Math.max(0.35, Number(lire('carte.zoomFrise')) || 1));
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
    .on('postgres_changes', { event: '*', schema: 'public', table: 'liens' }, chargerBientot)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'types_liens' }, chargerBientot)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sequences' }, chargerBientot)
    .subscribe();
  // Clic sur le titre d'une séquence dans la liste, le panneau ou le widget : on ouvre son réglage ici.
  const demandee = lire('carte.sequence') || new URLSearchParams(location.search).get('sequence');
  if (demandee) { try { localStorage.removeItem('taches.carte.sequence'); } catch { /* rien */ } ouvrirSequences(demandee); }
}

let minuteurCharger;
function chargerBientot() { clearTimeout(minuteurCharger); minuteurCharger = setTimeout(charger, 400); }

async function charger() {
  // Pas de redessin pendant qu'on glisse ou qu'on écrit : on recharge juste après.
  if (glisse || ecrivainOuvert || popOuvert()) { chargerBientot(); return; }
  const [items, cats, liens, lignes, liensNotes, typesLiens, seqs, seqFaites] = await Promise.all([
    sb.from('items')
      .select('id, texte_brut, titre, details, type, categorie_id, horizon, etat, projet, groupe, ordre, echeance, echeance_heure, cree_le, parent_id, priorite_jour, priorite_rang, priorite_raison, special, sequence_id, sequence_rang, sequence_jour')
      .in('etat', ['a_trier', 'a_faire', 'en_cours'])
      .order('ordre', { ascending: true, nullsFirst: false })
      .order('cree_le', { ascending: true }),
    sb.from('categories').select('id, nom, ordre').order('ordre').order('nom'),
    sb.from('items').select('id, parent_id, etat, type').not('parent_id', 'is', null),
    sb.from('checklist').select('id, item_id, texte, coche, ordre, cree_le').order('ordre').order('cree_le'),
    sb.from('liens').select('id, de, vers, cote_de, cote_vers, type_id, libelle, cree_le').order('cree_le'),
    sb.from('types_liens').select('id, code, nom, libelle, trait, fleche, couleur, epaisseur, predefini, ordre').order('ordre').order('cree_le'),
    sb.from('sequences').select('*').eq('archivee', false).order('ordre').order('cree_le'),
    sb.from('items').select('id, titre, texte_brut, sequence_id, sequence_rang, sequence_jour, fait_le').not('sequence_id', 'is', null).eq('etat', 'fait').order('fait_le'),
  ]);
  const err = items.error || cats.error || liens.error || lignes.error;
  if (err) { toast('Impossible de charger : ' + err.message); return; }
  etat.items = items.data.filter((i) => !i.special);
  etat.categories = cats.data;
  etat.liens = liens.data;
  // Liens dessinés : une erreur ici n'empêche pas d'afficher la carte.
  etat.liensNotes = liensNotes.data || [];
  etat.typesLiens = typesLiens.data || [];
  etat.sequences = seqs.data || [];
  etat.sequencesFaites = seqFaites.data || [];
  etat.checklist = new Map();
  for (const l of lignes.data) {
    if (!etat.checklist.has(l.item_id)) etat.checklist.set(l.item_id, []);
    etat.checklist.get(l.item_id).push(l);
  }
  dessiner();
  dessinerSequences();
  const ouvert = $('#apercu').dataset.id;
  if (ouvert && !$('#apercu').hidden && !trouver(ouvert)) fermerApercu();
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
  document.querySelectorAll('[data-pour]').forEach((b) => (b.hidden = !b.dataset.pour.split(' ').includes(etat.mode)));
  if (etat.mode === 'taches') appliquerZoomFrise();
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
  return `<article class="note-carte${n.titre ? '' : ' brute'}${etat.selection === n.id ? ' choisie' : ''}" data-carte-id="${n.id}" tabindex="0">
    ${COTES.map((c) => `<span class="connecteur" data-cote="${c}" title="Glisser vers une autre note pour les relier"></span>`).join('')}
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

  // 1. Dans chaque zone : les notes reliées en graphe (dans le sens des flèches), les autres en « maçonnerie »
  //    (comme Keep), dessous, sur 1 à 4 colonnes selon leur nombre.
  const mentions = pairesDeLiens();
  for (const zone of monde.querySelectorAll('.zone')) {
    const toutes = [...zone.querySelectorAll('.note-carte')];
    for (const c of toutes) c.style.width = LARGEUR_NOTE + 'px';
    const graphe = toutes.length > 1 ? disposerGraphes(toutes, mentions) : null;
    const cartes = graphe ? toutes.filter((c) => !graphe.places.has(c.dataset.carteId)) : toutes;
    const n = cartes.length;
    const cols = Math.min(n, Math.max(1, Math.round(Math.sqrt(n * 1.2))));
    const depart = graphe ? graphe.h + ECART_GRAPHE_Y : 0;
    const hauts = new Array(Math.max(1, cols)).fill(depart);
    for (const c of cartes) {
      const k = hauts.indexOf(Math.min(...hauts));
      c.style.left = k * (LARGEUR_NOTE + ECART) + 'px';
      c.style.top = hauts[k] + 'px';
      hauts[k] += c.offsetHeight + ECART;
    }
    const conteneur = zone.querySelector('.zone-notes');
    if (!conteneur || !toutes.length) continue;
    const largeur = Math.max(graphe ? graphe.w : 0, n ? cols * LARGEUR_NOTE + (cols - 1) * ECART : 0);
    conteneur.style.width = largeur + 'px';
    conteneur.style.height = Math.max(graphe ? graphe.h : 0, n ? Math.max(...hauts) - ECART : 0) + 'px';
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

// ---------- liens entre notes ----------
// Deux sortes de liens, dessinés sur la carte :
// · « Mentionne » : une note en cite une autre dans son texte ([[Titre]]). Fin trait gris ; libellé au survol.
// · les liens tirés à la main (table liens) : d'un petit rond (haut, bas, gauche, droite) de la note choisie
//   jusqu'à une autre note, puis on choisit le type dans un petit menu. Chaque type a son trait (plein, tirets,
//   points), sa flèche, sa couleur et son épaisseur ; on peut créer ses propres types. Le libellé est pré-rempli
//   par le type et modifiable. Clic sur le trait ou son libellé : changer le libellé, le type, le sens, ou supprimer.
// Sans aucun lien, rien n'est dessiné. Une note cachée dans un sujet ou un groupe réduit est reliée à son nom (pointillés).
const COTES = ['haut', 'droite', 'bas', 'gauche'];
const NORMALE = { haut: { x: 0, y: -1 }, bas: { x: 0, y: 1 }, gauche: { x: -1, y: 0 }, droite: { x: 1, y: 0 } };
const EPAISSEURS = { 1: 1.3, 2: 2, 3: 3.2 };
const TRAITS = { plein: '', tirets: '7 5', points: '0.5 5' };
const COULEURS_LIEN = ['gris', 'vert', 'bleu', 'orange', 'rouge', 'violet'];
const NOMS_TRAITS = { plein: 'Plein', tirets: 'Tirets', points: 'Points' };
const NOMS_FLECHES = { fin: 'Flèche vers la note visée', deux: 'Flèche des deux côtés', aucune: 'Sans flèche' };
const TYPE_SANS = { id: null, nom: 'Lien', libelle: '', trait: 'plein', fleche: 'fin', couleur: 'gris', epaisseur: 1 };
function typeLien(id) { return etat.typesLiens.find((t) => t.id === id) || TYPE_SANS; }
function typeMention() {
  return etat.typesLiens.find((t) => t.code === 'mentionne') || { ...TYPE_SANS, nom: 'Mentionne', libelle: 'mentionne', fleche: 'aucune' };
}
function libelleDefaut(t) { return (t.libelle || t.nom || '').trim(); }
function libelleDe(l) { return (l.libelle ?? '').trim() || libelleDefaut(typeLien(l.type_id)); }
function court(t, n = 28) { t = (t || 'sans titre').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; }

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
  const cachee = !el || el.tagName === 'LI';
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
const OPPOSE = { haut: 'bas', bas: 'haut', gauche: 'droite', droite: 'gauche' };
/** Dans un graphe : on arrive par le côté opposé au rond de départ si la note est bien de ce côté-là, sinon par le côté tourné vers le départ. */
function arrivee(a, cote, b) {
  const [dx, dy] = PAS[cote];
  const ca = centre(a); const cb = centre(b);
  const enFace = dx ? Math.sign(cb.x - ca.x) === dx && Math.abs(cb.x - ca.x) > a.w / 2 : Math.sign(cb.y - ca.y) === dy && Math.abs(cb.y - ca.y) > a.h / 2;
  return enFace ? OPPOSE[cote] : coteVers(b, pointCote(a, cote));
}
function centre(b) { return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; }
function pointCote(b, c) {
  if (c === 'haut') return { x: b.x + b.w / 2, y: b.y };
  if (c === 'bas') return { x: b.x + b.w / 2, y: b.y + b.h };
  if (c === 'gauche') return { x: b.x, y: b.y + b.h / 2 };
  return { x: b.x + b.w, y: b.y + b.h / 2 };
}
/** Le côté d'une boîte tourné vers un point. */
function coteVers(b, p) {
  const dx = (p.x - (b.x + b.w / 2)) / Math.max(1, b.w);
  const dy = (p.y - (b.y + b.h / 2)) / Math.max(1, b.h);
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'droite' : 'gauche') : (dy > 0 ? 'bas' : 'haut');
}
/** Le bord d'une boîte le plus proche d'un point (celui que vise la souris). */
function coteProche(b, m) {
  const d = { haut: Math.abs(m.y - b.y), bas: Math.abs(m.y - b.y - b.h), gauche: Math.abs(m.x - b.x), droite: Math.abs(m.x - b.x - b.w) };
  return Object.keys(d).reduce((a, k) => (d[k] < d[a] ? k : a));
}
/** Une courbe qui sort de chaque note perpendiculairement à son côté. */
function courbe(p, cp, q, cq) {
  const d = Math.hypot(q.x - p.x, q.y - p.y);
  const k = Math.min(160, Math.max(28, d * 0.4));
  const n1 = NORMALE[cp]; const n2 = NORMALE[cq];
  return { p, q, c1: { x: p.x + n1.x * k, y: p.y + n1.y * k }, c2: { x: q.x + n2.x * k, y: q.y + n2.y * k } };
}
const f1 = (n) => n.toFixed(1);
function cheminDe(c) {
  return `M${f1(c.p.x)},${f1(c.p.y)} C${f1(c.c1.x)},${f1(c.c1.y)} ${f1(c.c2.x)},${f1(c.c2.y)} ${f1(c.q.x)},${f1(c.q.y)}`;
}
function milieu(c) {
  return { x: (c.p.x + 3 * c.c1.x + 3 * c.c2.x + c.q.x) / 8, y: (c.p.y + 3 * c.c1.y + 3 * c.c2.y + c.q.y) / 8 };
}
/** Pointe de flèche (triangle) en `bout`, venant de `depuis`. */
function pointe(bout, depuis, taille) {
  let ux = bout.x - depuis.x; let uy = bout.y - depuis.y;
  const n = Math.hypot(ux, uy) || 1; ux /= n; uy /= n;
  const bx = bout.x - ux * taille; const by = bout.y - uy * taille;
  const l = taille * 0.42;
  return `M${f1(bout.x)},${f1(bout.y)} L${f1(bx - uy * l)},${f1(by + ux * l)} L${f1(bx + uy * l)},${f1(by - ux * l)} Z`;
}
/** Le dessin d'un lien : le trait, ses pointes de flèche et une large bande invisible pour le cliquer. */
function trace(c0, t, o) {
  const ep = EPAISSEURS[t.epaisseur] || 2;
  const taille = 7 + ep * 2.2;
  const c = { ...c0 };
  let pointes = '';
  // Le trait s'arrête au pied de la flèche (sinon son bout arrondi dépasse de la pointe).
  const recule = (bout, ctrl) => {
    const n = Math.hypot(bout.x - ctrl.x, bout.y - ctrl.y) || 1;
    const k = (taille * 0.7) / n;
    return { dx: (ctrl.x - bout.x) * k, dy: (ctrl.y - bout.y) * k };
  };
  if (t.fleche !== 'aucune') {
    pointes += pointe(c0.q, c0.c2, taille);
    const r = recule(c0.q, c0.c2);
    c.q = { x: c0.q.x + r.dx, y: c0.q.y + r.dy };
  }
  if (t.fleche === 'deux') {
    pointes += pointe(c0.p, c0.c1, taille);
    const r = recule(c0.p, c0.c1);
    c.p = { x: c0.p.x + r.dx, y: c0.p.y + r.dy };
  }
  const d = cheminDe(c);
  const tirets = o.cachee && t.trait === 'plein' ? '4 4' : TRAITS[t.trait] || '';
  const quoi = o.lien ? `data-lien="${o.lien}"` : `data-mention="${o.paire}"`;
  return `<g class="trait-lien couleur-${t.couleur}${o.mention ? ' mention' : ''}" ${quoi} data-ids="${o.ids.join(' ')}" style="--ep:${(ep + (o.plus || 0)).toFixed(1)}">
    <path class="trait" d="${d}"${tirets ? ` stroke-dasharray="${tirets}"` : ''}/>${pointes ? `<path class="pointe" d="${pointes}"/>` : ''}
    <path class="prise" d="${cheminDe(c0)}"/></g>`;
}
// Deux libellés au même endroit : le second se décale un peu (remis à zéro à chaque dessin des liens).
let etiquettesPlacees = [];
function etiquette(m0, texte, t, o) {
  if (!texte) return '';
  const m = { ...m0 };
  for (let k = 0; k < 6 && etiquettesPlacees.some((p) => Math.abs(p.x - m.x) < 70 && Math.abs(p.y - m.y) < 20); k++) m.y += 22;
  etiquettesPlacees.push(m);
  const quoi = o.lien ? `data-lien="${o.lien}"` : `data-mention="${o.paire}"`;
  return `<button type="button" class="etiquette-lien couleur-${t.couleur}${o.mention ? ' mention' : ''}" ${quoi} data-ids="${o.ids.join(' ')}"
    style="left:${f1(m.x)}px;top:${f1(m.y)}px" title="${o.lien ? 'Modifier le lien' : 'Lien écrit dans le texte'}">${echap(texte)}</button>`;
}
function dessinerLiens() {
  const monde = $('#monde');
  monde.querySelectorAll(':scope > .liens-notes, :scope > .etiquettes-liens').forEach((x) => x.remove());
  if (etat.mode !== 'notes') return;
  const chemins = [];
  const etiquettes = [];
  etiquettesPlacees = [];
  // 1. « Mentionne » ([[…]]) : plusieurs liens qui tombent au même endroit ne font qu'un trait, un peu plus épais.
  const tm = typeMention();
  const traits = new Map();
  for (const p of pairesDeLiens()) {
    const a = ancreDe(p.a); const b = ancreDe(p.b);
    if (!a || !b || a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const k = [a, b].map((x) => x.x + ',' + x.y).sort().join('|');
    const t = traits.get(k);
    if (t) { t.n++; t.ids.push(p.a, p.b); } else traits.set(k, { a, b, n: 1, ids: [p.a, p.b], paire: p.a + ' ' + p.b });
  }
  for (const { a, b, n, ids, paire } of traits.values()) {
    const ca = coteVers(a, centre(b)); const cb = coteVers(b, centre(a));
    const c = courbe(pointCote(a, ca), ca, pointCote(b, cb), cb);
    const o = { cachee: a.cachee || b.cachee, ids: [...new Set(ids)], paire, mention: true, plus: Math.min(1.7, (n - 1) * 0.5) };
    chemins.push(trace(c, tm, o));
    etiquettes.push(etiquette(milieu(c), libelleDefaut(tm), tm, o));
  }
  // 2. Les liens tirés à la main, chacun avec son type, ses côtés et son libellé.
  for (const l of etat.liensNotes) {
    const a = ancreDe(l.de); const b = ancreDe(l.vers);
    if (!a || !b || a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const t = typeLien(l.type_id);
    // Le lien part du rond choisi ; il arrive du côté tourné vers la note de départ (la note a été placée en face).
    const ca = a.cachee || !l.cote_de ? coteVers(a, centre(b)) : l.cote_de;
    const cb = b.cachee || !b.el.dataset.graphe || b.el.dataset.graphe !== a.el.dataset.graphe
      ? (b.cachee || !l.cote_vers ? coteVers(b, centre(a)) : l.cote_vers) : l.cote_vers || arrivee(a, ca, b);
    const c = courbe(pointCote(a, ca), ca, pointCote(b, cb), cb);
    const o = { cachee: a.cachee || b.cachee, ids: [l.de, l.vers], lien: l.id };
    chemins.push(trace(c, t, o));
    etiquettes.push(etiquette(milieu(c), libelleDe(l), t, o));
  }
  if (!chemins.length) return;
  monde.insertAdjacentHTML('beforeend', `<svg class="liens-notes" aria-hidden="true">${chemins.join('')}</svg>
    <div class="etiquettes-liens">${etiquettes.join('')}</div>`);
  eclairer();
}

// Au survol d'une note (ou quand elle est choisie), ses liens ressortent ; au survol d'un lien, lui seul.
let survol = { id: null, lien: null };
function cleDe(el) { return el.dataset.lien || 'm:' + el.dataset.mention; }
function eclairer() {
  const svg = $('#monde .liens-notes');
  if (!svg) return;
  const ids = new Set([survol.id, etat.selection].filter(Boolean));
  let un = false;
  for (const el of $('#monde').querySelectorAll('.trait-lien, .etiquette-lien')) {
    const lie = (survol.lien && cleDe(el) === survol.lien) || el.dataset.ids.split(' ').some((i) => ids.has(i));
    el.classList.toggle('eclaire', lie);
    un ||= lie;
  }
  svg.classList.toggle('survol', un);
  $('#monde .etiquettes-liens')?.classList.toggle('survol', un);
}
$('#monde').addEventListener('pointerover', (e) => {
  const lien = e.target.closest?.('.trait-lien, .etiquette-lien');
  const s = { id: lien ? null : e.target.closest?.('[data-carte-id]')?.dataset.carteId || null, lien: lien ? cleDe(lien) : null };
  if (s.id === survol.id && s.lien === survol.lien) return;
  survol = s;
  eclairer();
});

/** Choisir une note (clic) : elle s'entoure, ses ronds de connexion apparaissent et ses liens ressortent. */
function choisir(id) {
  etat.selection = id || null;
  document.querySelectorAll('#monde .note-carte.choisie').forEach((el) => el.classList.remove('choisie'));
  if (id) document.querySelector(`#monde .note-carte[data-carte-id="${CSS.escape(id)}"]`)?.classList.add('choisie');
  eclairer();
}

// ---------- tirer un lien : d'un rond de la note choisie jusqu'à une autre note ----------
function versMonde(cx, cy) {
  const r = $('#vue-carte-notes').getBoundingClientRect();
  return { x: (cx - r.left - etat.vue.x) / etat.vue.s, y: (cy - r.top - etat.vue.y) / etat.vue.s };
}
let brouillon = null; // le trait provisoire, gardé pendant que le menu des types est ouvert
function commencerLien(g) {
  fermerPop();
  const b = ancreDe(g.de);
  if (!b) return;
  g.depart = pointCote(b, g.cote);
  brouillon?.remove();
  $('#monde').insertAdjacentHTML('beforeend', '<svg class="lien-brouillon" aria-hidden="true"><path/></svg>');
  brouillon = $('#monde .lien-brouillon');
  document.body.classList.add('lien-en-cours');
  suivreLien(g, { clientX: g.x0, clientY: g.y0 });
}
function suivreLien(g, e) {
  g.cx = e.clientX; g.cy = e.clientY;
  const sous = document.elementFromPoint(e.clientX, e.clientY);
  let cible = sous?.closest('#monde .note-carte, #monde .titres li[data-carte-id]') || null;
  if (cible && cible.dataset.carteId === g.de) cible = null;
  const m = versMonde(e.clientX, e.clientY);
  let fin = m;
  let coteFin = coteVers({ x: m.x, y: m.y, w: 0, h: 0 }, g.depart);
  g.vers = null;
  if (cible) {
    const b = ancreDe(cible.dataset.carteId);
    if (cible.classList.contains('note-carte')) {
      coteFin = sous.closest('.connecteur')?.dataset.cote || coteProche(b, m);
      g.vers = { id: cible.dataset.carteId, cote: coteFin };
    } else {
      coteFin = coteVers(b, g.depart);
      g.vers = { id: cible.dataset.carteId, cote: null };
    }
    fin = pointCote(b, coteFin);
  }
  if (g.cible !== cible) {
    g.cible?.classList.remove('cible-lien');
    cible?.classList.add('cible-lien');
    g.cible = cible;
  }
  g.cible?.querySelectorAll('.connecteur').forEach((x) => x.classList.toggle('vise', x.dataset.cote === g.vers?.cote));
  brouillon?.querySelector('path').setAttribute('d', cheminDe(courbe(g.depart, g.cote, fin, coteFin)));
  brouillon?.classList.toggle('accroche', !!cible);
}
function finirLien(g, annule) {
  document.body.classList.remove('lien-en-cours');
  g.cible?.classList.remove('cible-lien');
  g.cible?.querySelectorAll('.vise').forEach((x) => x.classList.remove('vise'));
  if (annule || !g.vers) { brouillon?.remove(); brouillon = null; return; }
  const champs = { de: g.de, vers: g.vers.id, cote_de: g.cote, cote_vers: g.vers.cote };
  const el = ouvrirPop(g.cx, g.cy, { surFermer: () => { brouillon?.remove(); brouillon = null; } });
  menuTypes(el, champs);
}

// ---------- la petite fenêtre (menu des types, modifier un lien, créer un type) ----------
let pop = null; // { el, x, y, surFermer }
function popOuvert() { return !!pop; }
function ouvrirPop(x, y, { surFermer } = {}) {
  fermerPop();
  const el = document.createElement('div');
  el.className = 'pop-lien';
  document.body.append(el);
  pop = { el, x, y, surFermer };
  return el;
}
/** Remplit la fenêtre et la garde dans l'écran, près du point visé. */
function remplir(el, html) {
  el.innerHTML = html;
  if (!pop || pop.el !== el) return;
  const w = el.offsetWidth; const h = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, pop.x + 12)) + 'px';
  el.style.top = Math.max(8, Math.min(innerHeight - h - 8, pop.y + 12)) + 'px';
}
function fermerPop() {
  if (!pop) return;
  const p = pop;
  pop = null;
  p.el.remove();
  p.surFermer?.();
}
document.addEventListener('pointerdown', (e) => { if (pop && !e.target.closest('.pop-lien')) fermerPop(); }, true);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || glisse) return;
  if (pop) { fermerPop(); e.preventDefault(); } else if (etat.selection && !ecrivainOuvert) choisir(null);
});

function apercuType(t, w = 44) {
  const ep = EPAISSEURS[t.epaisseur] || 2;
  const taille = 5 + ep * 1.6;
  const x0 = t.fleche === 'deux' ? 2 + taille * 0.7 : 2;
  const x1 = t.fleche !== 'aucune' ? w - 2 - taille * 0.7 : w - 2;
  const tirets = TRAITS[t.trait] || '';
  let p = '';
  if (t.fleche !== 'aucune') p += pointe({ x: w - 2, y: 8 }, { x: 0, y: 8 }, taille);
  if (t.fleche === 'deux') p += pointe({ x: 2, y: 8 }, { x: w, y: 8 }, taille);
  return `<svg class="apercu-trait couleur-${t.couleur}" width="${w}" height="16" viewBox="0 0 ${w} 16" style="--ep:${ep}" aria-hidden="true">
    <path class="trait" d="M${f1(x0)},8 L${f1(x1)},8"${tirets ? ` stroke-dasharray="${tirets}"` : ''}/>${p ? `<path class="pointe" d="${p}"/>` : ''}</svg>`;
}
function listeTypes(actuel) {
  const types = etat.typesLiens.filter((t) => t.code !== 'mentionne');
  return `<div class="types-liens">
    ${types.map((t) => `<div class="type-ligne">
      <button type="button" class="type-lien${t.id === actuel ? ' actuel' : ''}" data-type="${t.id}">${apercuType(t)}<span>${echap(t.nom)}</span></button>
      ${t.predefini ? '' : `<button type="button" class="type-modif" data-modifier-type="${t.id}" title="Modifier ce type" aria-label="Modifier ce type">✎</button>`}
    </div>`).join('')}
    ${types.length ? '' : '<p class="pop-aide">Types de liens indisponibles pour l\'instant.</p>'}
    <button type="button" class="type-nouveau" data-nouveau-type>＋ Nouveau type…</button>
  </div>`;
}
const titreCourt = (id) => echap(court(libelle(trouver(id))));

/** Après avoir tiré un lien : choisir son type. */
function menuTypes(el, champs) {
  remplir(el, `<p class="pop-titre">Relier « ${titreCourt(champs.de)} » à « ${titreCourt(champs.vers)} »</p>${listeTypes(null)}`);
  el.oninput = null; el.onkeydown = null;
  el.onclick = async (e) => {
    const b = e.target.closest('[data-type]');
    if (b) { await creerEtEditer(champs, typeLien(b.dataset.type)); return; }
    if (e.target.closest('[data-nouveau-type]')) {
      formType(el, null, (t) => (t ? creerEtEditer(champs, t) : menuTypes(el, champs)));
      return;
    }
    const m = e.target.closest('[data-modifier-type]');
    if (m) formType(el, typeLien(m.dataset.modifierType), () => menuTypes(el, champs));
  };
}
async function creerEtEditer(champs, t) {
  const { x, y } = pop || {};
  fermerPop();
  const l = await creerLien({ ...champs, type_id: t.id });
  if (l) editerLien(l.id, x, y, { nouveau: true });
}
async function creerLien(champs) {
  if (etat.liensNotes.some((l) => l.de === champs.de && l.vers === champs.vers && l.type_id === champs.type_id)) {
    toast('Ces deux notes ont déjà ce lien.');
    return null;
  }
  const tmp = { id: 'tmp-' + Date.now(), libelle: null, cree_le: new Date().toISOString(), ...champs };
  etat.liensNotes.push(tmp);
  dessinerNotes();
  const { data, error } = await sb.from('liens').insert(champs).select('id, de, vers, cote_de, cote_vers, type_id, libelle, cree_le').single();
  if (error) {
    etat.liensNotes = etat.liensNotes.filter((l) => l !== tmp);
    dessinerNotes();
    toast('Lien impossible : ' + error.message);
    return null;
  }
  Object.assign(tmp, data);
  dessinerNotes();
  return tmp;
}
async function majLien(l, champs) {
  const avant = Object.fromEntries(Object.keys(champs).map((k) => [k, l[k] ?? null]));
  Object.assign(l, champs);
  // Un lien retourné change le graphe : on refait la disposition (un libellé ou un type, juste les traits).
  const refaire = () => ('de' in champs ? dessinerNotes() : dessinerLiens());
  refaire();
  const { error } = await sb.from('liens').update(champs).eq('id', l.id);
  if (error) { Object.assign(l, avant); refaire(); toast('Modification impossible : ' + error.message); }
}
async function supprimerLien(l) {
  fermerPop();
  etat.liensNotes = etat.liensNotes.filter((k) => k !== l);
  dessinerNotes();
  const { error } = await sb.from('liens').delete().eq('id', l.id);
  if (error) { etat.liensNotes.push(l); dessinerNotes(); toast('Suppression impossible : ' + error.message); return; }
  toast('Lien supprimé.', {
    nom: 'Annuler',
    faire: async () => {
      const r = await sb.from('liens').insert({ id: l.id, de: l.de, vers: l.vers, cote_de: l.cote_de, cote_vers: l.cote_vers, type_id: l.type_id, libelle: l.libelle });
      if (r.error) { toast('Annulation impossible : ' + r.error.message); return; }
      etat.liensNotes.push(l);
      dessinerNotes();
    },
  });
}

/** Modifier un lien : son libellé (pré-rempli par le type), son type, son sens ; ou le supprimer. */
function editerLien(id, x, y, { nouveau = false } = {}) {
  const l = etat.liensNotes.find((k) => k.id === id);
  if (!l) return;
  let minuteur = null;
  let dernier = '';
  // Libellé vide ou égal à celui du type : on n'enregistre rien (il suivra le type si on le change).
  const sauver = () => {
    clearTimeout(minuteur);
    minuteur = null;
    const v = dernier.trim();
    const val = !v || v === libelleDefaut(typeLien(l.type_id)) ? null : v;
    if (val !== (l.libelle ?? null)) majLien(l, { libelle: val });
  };
  const el = ouvrirPop(x, y, { surFermer: () => { if (minuteur) sauver(); } });
  const vue = () => {
    const t = typeLien(l.type_id);
    const sens = t.fleche === 'deux' ? '↔' : t.fleche === 'aucune' ? '—' : '→';
    remplir(el, `<p class="pop-titre">« ${titreCourt(l.de)} » <span class="sens">${sens}</span> « ${titreCourt(l.vers)} »</p>
      <label class="pop-champ">Libellé
        <input type="text" name="libelle-lien" maxlength="80" value="${echap(libelleDe(l))}" placeholder="${echap(libelleDefaut(t))}" autocomplete="off">
      </label>
      <p class="pop-sous">Type</p>
      ${listeTypes(l.type_id)}
      <div class="pop-actions">
        <button type="button" data-suppr-lien class="danger">Supprimer</button>
        <button type="button" data-inverser title="Inverser le sens du lien">⇄ Inverser</button>
        <button type="button" data-fini class="principal">OK</button>
      </div>`);
    const champ = el.querySelector('input');
    dernier = champ.value;
    return champ;
  };
  const champ = vue();
  if (nouveau) { champ.focus(); champ.select(); }
  el.oninput = (e) => {
    if (e.target.name !== 'libelle-lien') return;
    dernier = e.target.value;
    clearTimeout(minuteur);
    minuteur = setTimeout(sauver, 500);
  };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.name === 'libelle-lien') { sauver(); fermerPop(); } };
  el.onclick = async (e) => {
    const b = e.target.closest('[data-type]');
    if (b) {
      if (minuteur) sauver();
      // Libellé resté celui du type : il suit le nouveau type.
      await majLien(l, { type_id: b.dataset.type });
      vue();
      return;
    }
    if (e.target.closest('[data-nouveau-type]')) {
      if (minuteur) sauver();
      formType(el, null, async (t) => { if (t) await majLien(l, { type_id: t.id }); editerLien(id, x, y); });
      return;
    }
    const m = e.target.closest('[data-modifier-type]');
    if (m) { if (minuteur) sauver(); formType(el, typeLien(m.dataset.modifierType), () => editerLien(id, x, y)); return; }
    if (e.target.closest('[data-inverser]')) {
      if (minuteur) sauver();
      await majLien(l, { de: l.vers, vers: l.de, cote_de: l.cote_vers, cote_vers: l.cote_de });
      vue();
      return;
    }
    if (e.target.closest('[data-suppr-lien]')) { clearTimeout(minuteur); minuteur = null; supprimerLien(l); return; }
    if (e.target.closest('[data-fini]')) { if (minuteur) sauver(); fermerPop(); }
  };
}

/** Lien écrit dans le texte ([[…]]) : on le montre, il se retire en modifiant la note. */
function voirMention(paire, x, y) {
  const [a, b] = paire.split(' ').map(trouver);
  if (!a || !b) return;
  const el = ouvrirPop(x, y);
  remplir(el, `<p class="pop-titre">« ${echap(court(libelle(a)))} » <span class="sens">mentionne</span> « ${echap(court(libelle(b)))} »</p>
    <p class="pop-aide">Ce lien est écrit dans le texte de la note ([[…]]). Pour le retirer, modifie le texte.</p>
    <div class="pop-actions"><button type="button" data-ouvrir class="principal">Ouvrir « ${echap(court(libelle(a), 20))} »</button></div>`);
  el.onclick = (e) => { if (e.target.closest('[data-ouvrir]')) { fermerPop(); ouvrirNote(a); } };
}
document.addEventListener('click', (e) => {
  const cible = e.target.closest('#monde .prise, #monde .etiquette-lien');
  if (!cible) return;
  e.stopPropagation();
  const porteur = cible.closest('[data-lien], [data-mention]');
  if (!porteur) return;
  if (porteur.dataset.lien) editerLien(porteur.dataset.lien, e.clientX, e.clientY);
  else voirMention(porteur.dataset.mention, e.clientX, e.clientY);
});

/** Créer (ou modifier) son propre type de lien : nom, libellé proposé, trait, flèche, couleur, épaisseur. */
function formType(el, type, apres) {
  const v = type ? { ...type } : { nom: '', libelle: '', trait: 'plein', fleche: 'fin', couleur: 'bleu', epaisseur: 2 };
  let confirmer = false;
  const choix = (nom, valeurs, rendu, titres = {}) => `<div class="pop-choix" data-groupe="${nom}">
    ${valeurs.map((x) => `<button type="button" data-val="${x}" class="${String(v[nom]) === String(x) ? 'actuel' : ''}" title="${echap(titres[x] || x)}">${rendu(x)}</button>`).join('')}
  </div>`;
  const vue = () => {
    const nb = type ? etat.liensNotes.filter((l) => l.type_id === type.id).length : 0;
    remplir(el, `<p class="pop-titre">${type ? 'Modifier le type' : 'Nouveau type de lien'}</p>
      <label class="pop-champ">Nom <input name="nom" maxlength="40" value="${echap(v.nom)}" placeholder="ex. Inspire" autocomplete="off"></label>
      <label class="pop-champ">Libellé proposé <input name="libelle" maxlength="60" value="${echap(v.libelle || '')}" placeholder="${echap((v.nom || 'le nom').toLowerCase())}" autocomplete="off"></label>
      <div class="pop-ligne"><span>Trait</span>${choix('trait', ['plein', 'tirets', 'points'], (x) => apercuType({ ...v, trait: x, fleche: 'aucune' }, 34), NOMS_TRAITS)}</div>
      <div class="pop-ligne"><span>Flèche</span>${choix('fleche', ['fin', 'deux', 'aucune'], (x) => apercuType({ ...v, fleche: x }, 34), NOMS_FLECHES)}</div>
      <div class="pop-ligne"><span>Couleur</span>${choix('couleur', COULEURS_LIEN, (x) => `<i class="pastille couleur-${x}"></i>`)}</div>
      <div class="pop-ligne"><span>Épaisseur</span>${choix('epaisseur', [1, 2, 3], (x) => apercuType({ ...v, epaisseur: x, fleche: 'aucune' }, 34), { 1: 'Fin', 2: 'Moyen', 3: 'Épais' })}</div>
      <div class="apercu-type">${apercuType(v, 150)}<span>${echap(v.libelle || v.nom || '')}</span></div>
      <div class="pop-actions">
        ${type ? `<button type="button" data-suppr-type class="danger">${confirmer ? (nb ? `Supprimer (${nb} lien${nb > 1 ? 's' : ''} sans type)` : 'Vraiment supprimer') : 'Supprimer'}</button>` : ''}
        <button type="button" data-annuler>Annuler</button>
        <button type="button" data-enregistrer class="principal">Enregistrer</button>
      </div>`);
  };
  vue();
  el.querySelector('input[name="nom"]').focus();
  el.oninput = (e) => {
    if (!e.target.name) return;
    v[e.target.name] = e.target.value;
    const ap = el.querySelector('.apercu-type span');
    if (ap) ap.textContent = v.libelle || v.nom || '';
  };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('input')) el.querySelector('[data-enregistrer]')?.click(); };
  el.onclick = async (e) => {
    const c = e.target.closest('[data-val]');
    if (c) {
      const g = c.closest('[data-groupe]').dataset.groupe;
      v[g] = g === 'epaisseur' ? Number(c.dataset.val) : c.dataset.val;
      vue();
      return;
    }
    if (e.target.closest('[data-annuler]')) { apres(null); return; }
    if (e.target.closest('[data-suppr-type]')) {
      if (!confirmer) { confirmer = true; vue(); return; }
      const { error } = await sb.from('types_liens').delete().eq('id', type.id);
      if (error) { toast('Suppression impossible : ' + error.message); return; }
      etat.typesLiens = etat.typesLiens.filter((t) => t.id !== type.id);
      for (const l of etat.liensNotes) if (l.type_id === type.id) l.type_id = null;
      dessinerLiens();
      toast(`Type « ${type.nom} » supprimé.`);
      apres(null);
      return;
    }
    if (!e.target.closest('[data-enregistrer]')) return;
    const nom = (v.nom || '').trim();
    if (!nom) { toast('Donne un nom au type.'); el.querySelector('input[name="nom"]').focus(); return; }
    if (etat.typesLiens.some((t) => t.id !== type?.id && t.nom.trim().toLowerCase() === nom.toLowerCase())) {
      toast(`Le type « ${nom} » existe déjà.`);
      return;
    }
    const champs = { nom, libelle: (v.libelle || '').trim() || null, trait: v.trait, fleche: v.fleche, couleur: v.couleur, epaisseur: v.epaisseur };
    const cols = 'id, code, nom, libelle, trait, fleche, couleur, epaisseur, predefini, ordre';
    const r = type
      ? await sb.from('types_liens').update(champs).eq('id', type.id).select(cols).single()
      : await sb.from('types_liens').insert(champs).select(cols).single();
    if (r.error) { toast('Enregistrement impossible : ' + r.error.message); return; }
    const k = etat.typesLiens.findIndex((t) => t.id === r.data.id);
    if (k >= 0) etat.typesLiens[k] = r.data; else etat.typesLiens.push(r.data);
    dessinerLiens();
    toast(type ? `Type « ${nom} » modifié.` : `Type « ${nom} » enregistré.`);
    apres(r.data);
  };
}

/** Notes reliées entre elles dans un même groupe : rangées en graphe, sur une grille, là où pointe le rond choisi
 *  (lien tiré du rond du bas : la note visée va dessous ; de droite : à droite ; etc.). Les mentions [[…]] vont à droite.
 *  Si la place est prise, la note se décale (vers le bas pour un lien horizontal, vers la droite pour un lien vertical).
 *  Renvoie les cartes placées et la taille du graphe, ou null s'il n'y a aucun lien. */
const ECART_GRAPHE_X = 110; // place pour le libellé d'un lien horizontal
const ECART_GRAPHE_Y = 56; // place pour le libellé d'un lien vertical
const PAS = { droite: [1, 0], gauche: [-1, 0], bas: [0, 1], haut: [0, -1] };
function disposerGraphes(cartes, mentions) {
  const ids = new Set(cartes.map((c) => c.dataset.carteId));
  const carte = new Map(cartes.map((c) => [c.dataset.carteId, c]));
  const aretes = [];
  const vues = new Set();
  // Où va la note visée : du côté du rond de départ, et de l'autre côté de son rond d'arrivée
  // (bas → gauche : en dessous et à droite ; droite → gauche : à droite).
  const pasDe = (cote, coteVers) => {
    const d = PAS[cote] || PAS.droite; const v = PAS[coteVers] || [0, 0];
    return [d[0] || -v[0], d[1] || -v[1]];
  };
  const ajouter = (a, b, cote, coteVers) => {
    const k = [a, b].sort().join('|');
    if (a === b || !ids.has(a) || !ids.has(b) || vues.has(k)) return;
    vues.add(k);
    aretes.push({ a, b, pas: pasDe(cote, coteVers), mention });
  };
  let mention = false;
  for (const l of etat.liensNotes) ajouter(l.de, l.vers, l.cote_de, l.cote_vers);
  mention = true;
  for (const p of mentions) ajouter(p.a, p.b, 'droite');
  if (!aretes.length) return null;
  const ordre = cartes.map((c) => c.dataset.carteId);
  const parNote = new Map(ordre.map((i) => [i, []]));
  for (const e of aretes) { parNote.get(e.a).push(e); parNote.get(e.b).push(e); }
  const entrants = new Set(aretes.map((e) => e.b));
  const places = new Set();
  let haut = 0; let large = 0;
  for (const depart of [...ordre.filter((i) => !entrants.has(i)), ...ordre]) {
    if (places.has(depart) || !parNote.get(depart).length) continue;
    // Une composante : on part d'une note d'où partent les liens, et on pose ses voisines là où pointent les ronds.
    const cellule = new Map(); const occupe = new Map();
    const poser = (id, c, r, [dc, dr]) => {
      const pas = dr ? [1, 0] : [0, 1];
      while (occupe.has(c + ',' + r)) { c += pas[0]; r += pas[1]; }
      cellule.set(id, [c, r]); occupe.set(c + ',' + r, id);
    };
    poser(depart, 0, 0, [1, 0]);
    // D'abord les liens tirés à la main (ils disent où aller), puis les mentions pour les notes restantes.
    const file = [depart];
    let avecMentions = false;
    while (file.length || !avecMentions) {
      if (!file.length) { avecMentions = true; file.push(...cellule.keys()); continue; }
      const u = file.shift();
      const [cu, ru] = cellule.get(u);
      for (const e of parNote.get(u)) {
        if (e.mention && !avecMentions) continue;
        const v = e.a === u ? e.b : e.a;
        if (cellule.has(v)) continue;
        const [dc, dr] = e.pas;
        const sens = e.a === u ? 1 : -1;
        poser(v, cu + dc * sens, ru + dr * sens, [dc, dr]);
        file.push(v);
      }
    }
    // Une note placée par un premier lien peut contredire un autre (ex. 1 → 4 à droite, puis 2 → 4 par le bas vers
    // la gauche de 4) : on la décale jusqu'à respecter chaque lien tiré à la main, puis on resserre la grille.
    // Un lien vers la droite (ou la gauche) ne fait pas remonter la note ; un lien vers le bas ne la met pas plus à gauche.
    const besoin = (e, [ca, ra], [cb, rb]) => {
      const [dx, dy] = e.pas;
      let nc = cb; let nr = rb;
      if (dx > 0 && cb <= ca) nc = ca + 1;
      if (dx < 0 && cb >= ca) nc = ca - 1;
      if (!dx && cb < ca) nc = ca;
      if (dy > 0 && rb <= ra) nr = ra + 1;
      if (dy < 0 && rb >= ra) nr = ra - 1;
      if (!dy && rb < ra) nr = ra;
      return [nc, nr];
    };
    const aMain = aretes.filter((e) => !e.mention && cellule.has(e.a) && cellule.has(e.b));
    for (let tour = 0; tour < 30; tour++) {
      let bouge = false;
      for (const e of aMain) {
        const [cb, rb] = cellule.get(e.b);
        let [nc, nr] = besoin(e, cellule.get(e.a), [cb, rb]);
        if (nc === cb && nr === rb) continue;
        occupe.delete(cb + ',' + rb);
        const sc = Math.sign(nc - cb); const sr = Math.sign(nr - rb);
        while (occupe.has(nc + ',' + nr)) { if (sc) nc += sc; else nr += sr; }
        cellule.set(e.b, [nc, nr]); occupe.set(nc + ',' + nr, e.b);
        bouge = true;
      }
      if (!bouge) break;
    }
    const valide = (id, cel) => aMain.every((e) => {
      if (e.a !== id && e.b !== id) return true;
      const pa = e.a === id ? cel : cellule.get(e.a); const pb = e.b === id ? cel : cellule.get(e.b);
      const [nc, nr] = besoin(e, pa, pb);
      return nc === pb[0] && nr === pb[1];
    });
    // (sans sortir de la grille actuelle : un lien vers la gauche laisserait sinon filer la note à l'infini)
    const cMin = Math.min(...[...cellule.values()].map((x) => x[0]));
    const rMin = Math.min(...[...cellule.values()].map((x) => x[1]));
    for (let tour = 0; tour < 10; tour++) {
      let bouge = false;
      for (const id of [...cellule.keys()]) {
        if (id === depart) continue;
        for (const [dc, dr] of [[-1, 0], [0, -1]]) {
          for (;;) {
            const [c, r] = cellule.get(id);
            const cel = [c + dc, r + dr];
            if (cel[0] < cMin || cel[1] < rMin || occupe.has(cel[0] + ',' + cel[1]) || !valide(id, cel)) break;
            occupe.delete(c + ',' + r); cellule.set(id, cel); occupe.set(cel[0] + ',' + cel[1], id);
            bouge = true;
          }
        }
      }
      if (!bouge) break;
    }
    // Grille → pixels : colonnes de largeur fixe, lignes aussi hautes que leur plus grande note.
    const c0 = Math.min(...[...cellule.values()].map((x) => x[0]));
    const r0 = Math.min(...[...cellule.values()].map((x) => x[1]));
    const hLigne = [];
    for (const [id, [, r]] of cellule) hLigne[r - r0] = Math.max(hLigne[r - r0] || 0, carte.get(id).offsetHeight);
    const yLigne = [];
    let y = 0;
    for (let r = 0; r < hLigne.length; r++) { yLigne[r] = y; y += (hLigne[r] || 0) + ECART_GRAPHE_Y; }
    let cols = 0;
    for (const [id, [c, r]] of cellule) {
      const el = carte.get(id);
      el.style.left = (c - c0) * (LARGEUR_NOTE + ECART_GRAPHE_X) + 'px';
      el.style.top = haut + yLigne[r - r0] + 'px';
      el.dataset.graphe = depart;
      cols = Math.max(cols, c - c0 + 1);
      places.add(id);
    }
    large = Math.max(large, cols * LARGEUR_NOTE + (cols - 1) * ECART_GRAPHE_X);
    haut += y; // y inclut déjà un écart après la dernière ligne
  }
  return { places, w: large, h: haut - ECART_GRAPHE_Y };
}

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
$('#btn-zoom-plus').addEventListener('click', () => (etat.mode === 'taches' ? zoomerFrise(1.2) : zoomer(1.3)));
$('#btn-zoom-moins').addEventListener('click', () => (etat.mode === 'taches' ? zoomerFrise(1 / 1.2) : zoomer(1 / 1.3)));

// ---------- zoom de la frise des tâches (molette, pincement, boutons − / +) ----------
function appliquerZoomFrise() {
  $('#frise').style.zoom = zoomFrise;
}
/** Zoome la frise en gardant sous le curseur (ou au centre) ce qui y était. */
function zoomerFrise(facteur, cx, cy, depart = zoomFrise) {
  const vue = $('#vue-carte-taches');
  if (cx == null) { cx = vue.clientWidth / 2; cy = vue.clientHeight / 2; }
  const z = Math.min(1.6, Math.max(0.35, depart * facteur));
  if (Math.abs(z - zoomFrise) < 0.001) return;
  const px = (vue.scrollLeft + cx) / zoomFrise;
  const py = (vue.scrollTop + cy) / zoomFrise;
  zoomFrise = z;
  appliquerZoomFrise();
  vue.scrollLeft = px * z - cx;
  vue.scrollTop = py * z - cy;
  ecrire('carte.zoomFrise', String(Math.round(z * 1000) / 1000));
}
$('#vue-carte-taches').addEventListener('wheel', (e) => {
  // Comme partout sur PC : molette = défiler (Maj = de côté) ; Ctrl + molette ou pincement du pavé tactile = zoomer.
  if (!e.ctrlKey) return;
  e.preventDefault();
  const r = e.currentTarget.getBoundingClientRect();
  const pas = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
  zoomerFrise(Math.exp(-pas * (Math.abs(pas) >= 50 ? 0.0018 : 0.01)), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
// Deux doigts sur la frise : on pince pour zoomer (le navigateur ne zoome pas la page).
let pinceFrise = null;
const ecartTouches = (t) => ({ d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1,
  cx: (t[0].clientX + t[1].clientX) / 2, cy: (t[0].clientY + t[1].clientY) / 2 });
$('#vue-carte-taches').addEventListener('touchstart', (e) => {
  if (e.touches.length !== 2) return;
  if (glisse) { clearTimeout(glisse.minuteur); if (glisse.actif) finirGlisse(null, true); glisse = null; }
  pinceFrise = { ...ecartTouches(e.touches), z: zoomFrise };
}, { passive: true });
$('#vue-carte-taches').addEventListener('touchmove', (e) => {
  if (!pinceFrise || e.touches.length !== 2) return;
  e.preventDefault();
  const c = ecartTouches(e.touches);
  const vue = e.currentTarget;
  const r = vue.getBoundingClientRect();
  zoomerFrise(c.d / pinceFrise.d, c.cx - r.left, c.cy - r.top, pinceFrise.z);
  // On suit aussi le déplacement des deux doigts.
  vue.scrollLeft -= c.cx - pinceFrise.cx; vue.scrollTop -= c.cy - pinceFrise.cy;
  pinceFrise.cx = c.cx; pinceFrise.cy = c.cy;
}, { passive: false });
$('#vue-carte-taches').addEventListener('touchend', (e) => { if (e.touches.length < 2) pinceFrise = null; });
$('#vue-carte-taches').addEventListener('touchcancel', () => { pinceFrise = null; });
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
  if (ecrivainOuvert || e.target.closest('input, textarea, [contenteditable]')) return;
  if (etat.mode === 'taches') {
    if (e.key === '+' || e.key === '=') zoomerFrise(1.2);
    else if (e.key === '-') zoomerFrise(1 / 1.2);
    else if (e.key === '0') { zoomerFrise(1, null, null, 1); }
    return;
  }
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
  if (e.target.closest('.carte-haut, .apercu, .sequences-panneau, .toast, .pop-lien, .prise, button, input, a')) return;
  const base = { x0: e.clientX, y0: e.clientY, actif: false, id: e.pointerId };
  if (etat.mode === 'notes') {
    if (!e.target.closest('#vue-carte-notes')) return;
    // Un rond de la note choisie : on tire un lien (tout de suite, même au doigt).
    const rond = e.target.closest('.note-carte .connecteur');
    if (rond && etat.vue) {
      e.preventDefault();
      glisse = { ...base, type: 'lien', actif: true, de: rond.closest('.note-carte').dataset.carteId, cote: rond.dataset.cote };
      commencerLien(glisse);
      return;
    }
    const note = e.target.closest('.note-carte');
    const tete = e.target.closest('.region-nom');
    if (note) glisse = { ...base, type: 'note', el: note, item: trouver(note.dataset.carteId), fixe: note.closest('.a-trier') };
    else if (tete) {
      const region = tete.closest('.region');
      glisse = { ...base, type: 'region', el: region, x: region.offsetLeft, y: region.offsetTop };
    } else glisse = { ...base, type: 'fond', vx: etat.vue.x, vy: etat.vue.y, titre: e.target.closest('.zone h3') };
  } else {
    const t = e.target.closest('.tache-carte');
    // À la souris, tirer le fond de la frise la fait défiler (pratique quand la molette zoome).
    if (!t && e.pointerType === 'mouse' && e.target.closest('#vue-carte-taches')) {
      const f = $('#vue-carte-taches');
      e.preventDefault();
      glisse = { ...base, type: 'defiler', actif: true, sl: f.scrollLeft, st: f.scrollTop };
      f.classList.add('saisie');
      return;
    }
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
  if (g.type === 'lien') { suivreLien(g, e); return; }
  const dx = e.clientX - g.x0;
  const dy = e.clientY - g.y0;
  if (g.type === 'defiler') { const f = $('#vue-carte-taches'); f.scrollLeft = g.sl - dx; f.scrollTop = g.st - dy; return; }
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
  if (g.type === 'lien') { finirLien(g, annule); return; }
  if (g.type === 'defiler') { $('#vue-carte-taches').classList.remove('saisie'); return; }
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
    // Note : un clic la choisit (ses ronds de connexion apparaissent), un second clic l'ouvre.
    if (g.type === 'note' && g.item) { if (etat.selection === g.item.id) ouvrirNote(g.item); else choisir(g.item.id); }
    else if (g.type === 'tache' && g.item) montrerApercu(g.item);
    // Clic sur le nom d'un sujet ou d'un groupe : réduire / agrandir (comme les rubriques du widget).
    else if (g.type === 'region') basculer('r:' + g.el.dataset.region, g.el);
    else if (g.type === 'fond' && g.titre) {
      const z = g.titre.closest('.zone');
      basculer('z:' + z.dataset.region + '>' + z.dataset.zone, z);
    } else if (g.type === 'fond') choisir(null);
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
  if (i.sequence_id && etat.planSeq?.has(i.id)) return colonneDeDate(etat.planSeq.get(i.id));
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
  const seq = t.sequence_id && sequence(t.sequence_id);
  if (seq) {
    const d = etat.planSeq?.get(t.id);
    tags.unshift(`<span class="tag seq-date">${t.sequence_rang ?? ''}${d ? ' · ' + (d === auj ? 'aujourd\'hui' : dateJour(d)) : seq.en_pause ? ' · en pause' : ''}</span>`);
  }
  return `<article class="tache-carte${t.etat === 'a_trier' ? ' brute' : ''}${t.priorite_jour === auj ? ' prioritaire' : ''}${seq ? ' seq' : ''}" data-carte-id="${t.id}" tabindex="0"${seq ? ` style="--seq:${echap(seq.couleur)}"` : ''}>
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
  calculerPlans();
  const cols = colonnes();
  const toutes = etat.items.filter((i) => TYPES_TACHE.includes(i.type));
  // Les tâches d'une séquence ont leur propre ligne (en haut), pas celle de leur catégorie.
  const taches = toutes.filter((i) => !i.sequence_id);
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
    <span class="compte">${[...visibles, ...toutes.filter((t) => t.sequence_id && sequence(t.sequence_id))].filter((t) => colonneDe(t) === c.cle).length || ''}</span></div>`).join('');
  for (const s of etat.sequences) {
    const dans = toutes.filter((t) => t.sequence_id === s.id && t.etat !== 'a_trier');
    if (!dans.length) continue;
    const faites = etat.sequencesFaites.filter((f) => f.sequence_id === s.id).length;
    html += `<button type="button" class="tete-ligne tete-seq" style="--teinte:${echap(s.couleur)}" data-seq-ouvrir="${s.id}" title="Régler la séquence">
      <span>${echap(s.nom)}</span><span class="compte">${faites}/${faites + dans.length} · ${s.en_pause ? 'en pause' : `${s.par_jour}/jour · ${joursCourts(s.jours)}`}</span></button>`;
    html += colsAffichees.map((c) => {
      const ici = dans.filter((t) => colonneDe(t) === c.cle).sort((a, b) => (a.sequence_rang ?? 0) - (b.sequence_rang ?? 0));
      return `<div class="case-frise ligne-seq col-${c.cle}" style="--seq:${echap(s.couleur)}" data-col="${c.cle}" data-seq="${s.id}">${ici.map((t) => htmlTache(t, c.cle)).join('')}</div>`;
    }).join('');
  }
  for (const l of lignesAffichees) {
    const dans = visibles.filter((t) => (t.categorie_id || '') === l.cle);
    html += `<div class="tete-ligne" style="--teinte: var(${l.couleur >= 0 ? '--c' + l.couleur : '--discret'})"><span>${echap(l.nom)}</span><span class="compte">${dans.length || ''}</span></div>`;
    html += colsAffichees.map((c) => {
      const ici = dans.filter((t) => colonneDe(t) === c.cle).sort(tri);
      return `<div class="case-frise col-${c.cle}" data-col="${c.cle}" data-cat="${l.cle}">${ici.map((t) => htmlTache(t, c.cle)).join('')}</div>`;
    }).join('');
  }
  if (!toutes.length) html = '<div class="carte-vide">Aucune tâche en cours.</div>';
  frise.innerHTML = html;
  appliquerRecherche();
}

/** Tâche lâchée dans une autre case : autre colonne (horizon) et/ou autre ligne (catégorie). */
function deplacerTache(item, cible) {
  const col = cible.dataset.col;
  // Ligne d'une séquence : on range la tâche dans la séquence, à la place correspondant à la colonne.
  if (cible.dataset.seq || item.sequence_id) {
    if (!cible.dataset.seq) { toast('Elle fait partie d\'une séquence : glisse-la dans la ligne de sa séquence, ou retire-la depuis « Séquences ».'); return; }
    if (item.etat === 'a_trier') { toast('Claude n\'a pas encore rangé cette tâche : attends le prochain tri.'); return; }
    if (col === 'a_trier' || col === 'retard') { toast('Impossible de la mettre là.'); return; }
    rangerDansSequence(item, cible.dataset.seq, col);
    return;
  }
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
/** Clic sur une tâche : à droite, la même fiche complète que dans l'appli (réglages, échéance, rappels, sous-tâches…). */
function montrerApercu(t) {
  const a = $('#apercu');
  if (!t) return;
  if (!a.hidden && a.dataset.id === t.id) return;
  a.dataset.id = t.id;
  a.classList.add('avec-fiche');
  let cadre = a.querySelector('iframe');
  if (!cadre) {
    a.innerHTML = `<div class="haut-fiche"><span>Tâche</span>
      <button type="button" class="fermer-apercu" aria-label="Fermer" title="Fermer (Échap)">✕</button></div>
      <iframe class="fiche-app" title="Fiche de la tâche" src="index.html?fiche=${encodeURIComponent(t.id)}"></iframe>`;
  } else cadre.contentWindow.postMessage({ fiche: t.id }, location.origin);
  a.hidden = false;
}
addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  if (e.data?.fermerFiche) fermerApercu();
  if (e.data?.ficheFinie && e.data.ficheFinie === $('#apercu').dataset.id) fermerApercu();
});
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

// =====================================================================
// SÉQUENCES : un plan de travail ordonné, N tâches par jour travaillé
// (option avancée : réglages ici seulement ; le calcul du jour est fait par Supabase)
// =====================================================================
const COULEURS_SEQ = ['#3b7a6b', '#2f6db5', '#b4572e', '#8a4fb3', '#c0392b', '#b8860b', '#2e8b9a', '#6b6b6b'];
const NOMS_JOURS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const JOURS_LONGS = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
etat.sequences = [];
etat.sequencesFaites = [];
etat.planSeq = new Map();
etat.seqOuverte = null; // null = liste des séquences ; sinon l'id de la séquence réglée

function sequence(id) { return etat.sequences.find((s) => s.id === id); }
function jourIso(iso) { const d = dateDe(iso).getDay(); return d === 0 ? 7 : d; }
function joursCourts(jours) {
  const j = [...(jours || [])].sort();
  if (j.length === 7) return 'tous les jours';
  if (j.join() === '1,2,3,4,5') return 'lun → ven';
  return j.map((n) => JOURS_LONGS[n - 1]).join(' ') || 'aucun jour';
}
function colonneDeDate(d) {
  if (!d) return 'un_jour';
  const j = joursJusqua(d);
  return j <= 0 ? 'auj' : j <= 7 ? 'semaine' : j <= 31 ? 'mois' : 'plus_tard';
}
function tachesDeSequence(id) {
  return etat.items.filter((i) => i.sequence_id === id && TYPES_TACHE.includes(i.type) && i.etat !== 'a_trier')
    .sort((a, b) => (!!b.sequence_jour - !!a.sequence_jour) || (a.sequence_rang ?? 1e9) - (b.sequence_rang ?? 1e9));
}

/** Date prévue de chaque tâche : celles du jour aujourd'hui, puis N par jour travaillé à partir de demain. */
function planSequence(s) {
  const plan = new Map();
  const auj = aujourdhui();
  const taches = tachesDeSequence(s.id);
  const reste = [];
  for (const t of taches) { if (t.sequence_jour) plan.set(t.id, auj); else reste.push(t); }
  if (s.en_pause || !s.jours?.length) { for (const t of reste) plan.set(t.id, null); return plan; }
  let d = auj;
  let k = 0;
  while (k < reste.length) {
    d = ajouterJours(d, 1);
    if (!s.jours.includes(jourIso(d))) continue;
    for (let n = 0; n < s.par_jour && k < reste.length; n++) plan.set(reste[k++].id, d);
  }
  return plan;
}
function calculerPlans() {
  etat.planSeq = new Map();
  for (const s of etat.sequences) for (const [id, d] of planSequence(s)) etat.planSeq.set(id, d);
}

/** Range une tâche dans une séquence, à la place qui correspond à la colonne visée (et retire / ajoute « du jour »). */
async function rangerDansSequence(item, seqId, col) {
  const s = sequence(seqId);
  if (!s) return;
  calculerPlans();
  const auj = aujourdhui();
  const autres = tachesDeSequence(seqId).filter((t) => t.id !== item.id);
  const duJour = autres.filter((t) => t.sequence_jour);
  const suite = autres.filter((t) => !t.sequence_jour);
  let ordre;
  if (col === 'auj') ordre = [...duJour, item, ...suite];
  else {
    const rang = RANG_COLONNE[col];
    let idx = suite.findIndex((t) => RANG_COLONNE[colonneDeDate(etat.planSeq.get(t.id))] >= rang);
    if (idx < 0) idx = suite.length;
    ordre = [...duJour, ...suite.slice(0, idx), item, ...suite.slice(idx)];
  }
  const entre = item.sequence_id !== seqId;
  const etaitDuJour = !!item.sequence_jour && !entre;
  const veutDuJour = col === 'auj';
  if (entre) {
    // Nouvelle venue : le déclencheur de la base la sort des horizons (et lui donne un rang provisoire).
    const r = await sb.from('items').update({ sequence_id: seqId }).eq('id', item.id);
    if (r.error) { toast('Impossible : ' + r.error.message); return; }
    await journal(item.id, 'sequence', { sequence_id: item.sequence_id ?? null, horizon: item.horizon ?? null }, { sequence_id: seqId });
    item.sequence_id = seqId;
  }
  await enregistrerOrdre(ordre);
  if (veutDuJour !== etaitDuJour) {
    await sb.from('items').update({ sequence_jour: veutDuJour ? auj : null }).eq('id', item.id);
    await sb.rpc('sequences_actualiser', { p_seq: seqId });
  }
  toast(entre ? `Ajoutée à la séquence « ${s.nom} ».` : 'Séquence réordonnée.');
  charger();
}

/** Numérote 1..n dans l'ordre donné (seulement les rangs qui changent). */
async function enregistrerOrdre(ordre) {
  const maj = [];
  ordre.forEach((t, n) => {
    if (t.sequence_rang !== n + 1) { t.sequence_rang = n + 1; maj.push(sb.from('items').update({ sequence_rang: n + 1 }).eq('id', t.id)); }
  });
  const res = await Promise.all(maj);
  const err = res.find((r) => r.error);
  if (err) toast('Ordre pas enregistré : ' + err.error.message);
}

// ---------- le panneau « Séquences » ----------
function ouvrirSequences(id = null) {
  if (etat.mode !== 'taches') choisirMode('taches');
  fermerApercu();
  etat.seqOuverte = id && sequence(id) ? id : null;
  $('#sequences').hidden = false;
  dessinerSequences(true);
}
function fermerSequences() { $('#sequences').hidden = true; etat.seqOuverte = null; }

function dessinerSequences(force = false) {
  const p = $('#sequences');
  if (!p || p.hidden) return;
  // On ne redessine pas sous les doigts (saisie en cours ou tâche qu'on glisse dans la liste).
  if (!force && (seqGlisse || (p.contains(document.activeElement) && document.activeElement.matches('input[type=text], input:not([type]), textarea, input[type=time]')))) return;
  if (etat.seqOuverte && !sequence(etat.seqOuverte)) etat.seqOuverte = null;
  p.innerHTML = etat.seqOuverte ? htmlReglageSequence(sequence(etat.seqOuverte)) : htmlListeSequences();
}

function htmlListeSequences() {
  calculerPlans();
  const cartes = etat.sequences.map((s) => {
    const taches = tachesDeSequence(s.id);
    const faites = etat.sequencesFaites.filter((f) => f.sequence_id === s.id).length;
    const dates = taches.map((t) => etat.planSeq.get(t.id)).filter(Boolean).sort();
    const fin = dates.length ? dates[dates.length - 1] : null;
    return `<button type="button" class="seq-carte" data-seq-choisir="${s.id}" style="--seq:${echap(s.couleur)}">
      <strong>${echap(s.nom)}</strong>
      <span>${faites}/${faites + taches.length} faites · ${s.par_jour} par jour · ${joursCourts(s.jours)}</span>
      <span>${s.en_pause ? 'En pause' : taches.length ? `Fin prévue : ${dateJour(fin)}` : 'Plus rien à faire'}</span>
    </button>`;
  }).join('');
  return `<button type="button" class="fermer-apercu" data-seq-fermer aria-label="Fermer" title="Fermer (Échap)">✕</button>
    <h2>Séquences</h2>
    <p class="seq-aide">Un plan de travail : des tâches dans l'ordre, quelques-unes par jour. Celles du jour apparaissent dans ta liste, dans un bloc à part.</p>
    <div class="seq-cartes">${cartes || '<p class="seq-aide"><em>Aucune séquence pour l\'instant.</em></p>'}</div>
    <p><button type="button" class="principal" data-seq-nouvelle>＋ Nouvelle séquence</button></p>`;
}

function htmlReglageSequence(s) {
  calculerPlans();
  const auj = aujourdhui();
  const taches = tachesDeSequence(s.id);
  const faites = etat.sequencesFaites.filter((f) => f.sequence_id === s.id);
  const dates = taches.map((t) => etat.planSeq.get(t.id)).filter(Boolean).sort();
  const fin = dates.length ? dates[dates.length - 1] : null;
  const existantes = etat.items.filter((i) => i.type === 'tache' && !i.sequence_id && !i.parent_id && i.etat !== 'a_trier')
    .sort((a, b) => libelle(a).localeCompare(libelle(b), 'fr'));
  const lignes = taches.map((t, n) => {
    const d = etat.planSeq.get(t.id);
    return `<li data-id="${t.id}" class="${t.sequence_jour ? 'du-jour' : ''}">
      <span class="poignee" title="Glisser pour changer l'ordre" aria-hidden="true">⠿</span>
      <span class="num">${n + 1}</span>
      <span class="t">${echap(libelle(t))}</span>
      <span class="date">${d ? (d === auj ? 'aujourd\'hui' : dateJour(d)) : '—'}</span>
      <button type="button" class="retirer" data-seq-retirer="${t.id}" title="Retirer de la séquence (elle revient dans « Maintenant »)" aria-label="Retirer">✕</button>
    </li>`;
  }).join('');
  return `<button type="button" class="fermer-apercu" data-seq-fermer aria-label="Fermer" title="Fermer (Échap)">✕</button>
    <button type="button" class="lien seq-retour" data-seq-retour>‹ Toutes les séquences</button>
    <input type="text" class="seq-nom" data-seq-champ="nom" value="${echap(s.nom)}" maxlength="80" aria-label="Nom de la séquence" style="--seq:${echap(s.couleur)}">
    <div class="seq-ligne"><span class="etiquette">Couleur</span><span class="seq-couleurs">${COULEURS_SEQ.map((c) =>
      `<button type="button" class="pastille-seq${c.toLowerCase() === s.couleur.toLowerCase() ? ' choisie' : ''}" style="background:${c}" data-seq-couleur="${c}" aria-label="Couleur ${c}"></button>`).join('')}</span></div>
    <div class="seq-ligne"><span class="etiquette">Jours</span><span class="seq-jours">${NOMS_JOURS.map((j, n) =>
      `<button type="button" aria-pressed="${s.jours.includes(n + 1)}" data-seq-jour="${n + 1}" title="${JOURS_LONGS[n]}">${j}</button>`).join('')}</span></div>
    <div class="seq-ligne"><span class="etiquette">Par jour</span><span class="seq-n">
      <button type="button" data-seq-n="-1" aria-label="Moins">−</button><strong>${s.par_jour}</strong><button type="button" data-seq-n="1" aria-label="Plus">+</button></span></div>
    <div class="seq-ligne"><span class="etiquette">Quand c'est fait</span><span class="seq-mode">
      <button type="button" aria-pressed="${s.mode === 'limite'}" data-seq-mode="limite">Limite par jour</button>
      <button type="button" aria-pressed="${s.mode === 'suite'}" data-seq-mode="suite">À la suite</button></span></div>
    <p class="seq-aide">${s.mode === 'limite'
      ? `${s.par_jour} tâche${s.par_jour > 1 ? 's' : ''} par jour travaillé, pas plus (un lien « Avancer la suivante » reste possible). Une tâche pas faite reste au programme le jour suivant.`
      : `Toujours ${s.par_jour} tâche${s.par_jour > 1 ? 's' : ''} à faire : dès qu'une est faite, la suivante arrive (comme une pile).`}</p>
    <div class="seq-ligne"><label class="seq-case"><input type="checkbox" data-seq-champ="alerte_debut" ${s.alerte_debut ? 'checked' : ''}> Alerte de début</label>
      <input type="time" data-seq-champ="heure_debut" value="${(s.heure_debut || '09:00').slice(0, 5)}" ${s.alerte_debut ? '' : 'disabled'}></div>
    <div class="seq-ligne"><label class="seq-case"><input type="checkbox" data-seq-champ="alerte_rappel" ${s.alerte_rappel ? 'checked' : ''}> Rappel si pas fini</label>
      <input type="time" data-seq-champ="heure_rappel" value="${(s.heure_rappel || '18:00').slice(0, 5)}" ${s.alerte_rappel ? '' : 'disabled'}></div>
    <div class="seq-ligne"><label class="seq-case"><input type="checkbox" data-seq-champ="en_pause" ${s.en_pause ? 'checked' : ''}> En pause</label></div>

    <h3>Tâches <span class="seq-compte">${taches.length}${fin ? ` · fin prévue ${dateJour(fin)}` : ''}</span></h3>
    ${taches.length ? `<ol class="seq-taches">${lignes}</ol>` : '<p class="seq-aide"><em>Pas encore de tâches : ajoute-les ci-dessous.</em></p>'}
    <textarea class="seq-ajout" rows="3" placeholder="Nouvelles tâches, une par ligne…"></textarea>
    <p class="seq-boutons"><button type="button" class="principal" data-seq-ajouter>Ajouter</button></p>
    <input type="text" class="seq-existante" list="seq-existantes" placeholder="Ou ajouter une tâche existante…" autocomplete="off">
    <datalist id="seq-existantes">${existantes.map((i) => `<option value="${echap(libelle(i))}"></option>`).join('')}</datalist>
    ${faites.length ? `<details class="seq-faites"><summary>✓ ${faites.length} faite${faites.length > 1 ? 's' : ''}</summary>
      <ul>${faites.map((f) => `<li>${echap(libelle(f))}</li>`).join('')}</ul></details>` : ''}
    <p class="seq-supprimer"><button type="button" class="lien" data-seq-supprimer>Supprimer la séquence</button></p>`;
}

async function majSequence(s, champs) {
  Object.assign(s, champs);
  dessiner();
  dessinerSequences(true);
  const { error } = await sb.from('sequences').update(champs).eq('id', s.id);
  if (error) { toast('Réglage pas enregistré : ' + error.message); charger(); }
}

$('#btn-sequences').addEventListener('click', () => ($('#sequences').hidden ? ouvrirSequences() : fermerSequences()));

document.addEventListener('click', async (e) => {
  const o = e.target.closest('[data-seq-ouvrir]');
  if (o) { ouvrirSequences(o.dataset.seqOuvrir); return; }
  const p = e.target.closest('#sequences');
  if (!p) return;
  const s = sequence(etat.seqOuverte);
  const b = (sel) => e.target.closest(sel);
  if (b('[data-seq-fermer]')) fermerSequences();
  else if (b('[data-seq-retour]')) { etat.seqOuverte = null; dessinerSequences(true); }
  else if (b('[data-seq-choisir]')) { etat.seqOuverte = b('[data-seq-choisir]').dataset.seqChoisir; dessinerSequences(true); }
  else if (b('[data-seq-nouvelle]')) {
    const couleur = COULEURS_SEQ[etat.sequences.length % COULEURS_SEQ.length];
    const { data, error } = await sb.from('sequences').insert({ nom: 'Nouvelle séquence', couleur, ordre: etat.sequences.length }).select('*').single();
    if (error) { toast('Création impossible : ' + error.message); return; }
    etat.sequences.push(data);
    etat.seqOuverte = data.id;
    dessinerSequences(true);
    const nom = p.querySelector('.seq-nom');
    nom?.focus(); nom?.select();
  } else if (!s) return;
  else if (b('[data-seq-couleur]')) majSequence(s, { couleur: b('[data-seq-couleur]').dataset.seqCouleur });
  else if (b('[data-seq-jour]')) {
    const j = Number(b('[data-seq-jour]').dataset.seqJour);
    majSequence(s, { jours: s.jours.includes(j) ? s.jours.filter((x) => x !== j) : [...s.jours, j].sort() });
  } else if (b('[data-seq-n]')) {
    const n = Math.min(20, Math.max(1, s.par_jour + Number(b('[data-seq-n]').dataset.seqN)));
    if (n !== s.par_jour) majSequence(s, { par_jour: n });
  } else if (b('[data-seq-mode]')) majSequence(s, { mode: b('[data-seq-mode]').dataset.seqMode });
  else if (b('[data-seq-retirer]')) {
    const t = trouver(b('[data-seq-retirer]').dataset.seqRetirer);
    if (!t) return;
    const { error } = await sb.from('items').update({ sequence_id: null }).eq('id', t.id);
    if (error) { toast('Impossible : ' + error.message); return; }
    await journal(t.id, 'sequence', { sequence_id: s.id }, { sequence_id: null });
    toast(`« ${libelle(t)} » est revenue dans « Maintenant ».`);
    charger();
  } else if (b('[data-seq-ajouter]')) {
    const zone = p.querySelector('.seq-ajout');
    const titres = zone.value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 100);
    if (!titres.length) { zone.focus(); return; }
    const depart = Math.max(0, ...tachesDeSequence(s.id).map((t) => t.sequence_rang ?? 0), ...etat.sequencesFaites.filter((f) => f.sequence_id === s.id).map((f) => f.sequence_rang ?? 0));
    const lignes = titres.map((t, n) => ({ texte_brut: t, titre: t.slice(0, 200), type: 'tache', etat: 'a_faire', source: 'app', sequence_id: s.id, sequence_rang: depart + n + 1 }));
    const { error } = await sb.from('items').insert(lignes);
    if (error) { toast('Ajout impossible : ' + error.message); return; }
    zone.value = '';
    toast(titres.length > 1 ? `${titres.length} tâches ajoutées.` : 'Tâche ajoutée.');
    charger();
  } else if (b('[data-seq-supprimer]')) {
    if (!confirm(`Supprimer la séquence « ${s.nom} » ? Ses tâches pas encore faites reviennent dans ta liste normale.`)) return;
    await majSequence(s, { archivee: true });
    etat.sequences = etat.sequences.filter((x) => x.id !== s.id);
    etat.seqOuverte = null;
    toast('Séquence supprimée. Ses tâches sont revenues dans la liste.');
    charger();
  }
});

document.addEventListener('change', async (e) => {
  const p = e.target.closest('#sequences');
  const s = p && sequence(etat.seqOuverte);
  if (!s) return;
  const champ = e.target.dataset.seqChamp;
  if (champ === 'nom') {
    const nom = e.target.value.trim();
    if (nom && nom !== s.nom) majSequence(s, { nom: nom.slice(0, 80) }); else e.target.value = s.nom;
  } else if (['alerte_debut', 'alerte_rappel', 'en_pause'].includes(champ)) majSequence(s, { [champ]: e.target.checked });
  else if (['heure_debut', 'heure_rappel'].includes(champ) && e.target.value) majSequence(s, { [champ]: e.target.value });
  else if (e.target.matches('.seq-existante')) {
    const v = e.target.value.trim().toLowerCase();
    const t = etat.items.find((i) => i.type === 'tache' && !i.sequence_id && !i.parent_id && libelle(i).toLowerCase() === v);
    if (!t) return;
    e.target.value = '';
    calculerPlans();
    const dernier = tachesDeSequence(s.id).map((x) => colonneDeDate(etat.planSeq.get(x.id))).pop() || 'semaine';
    rangerDansSequence(t, s.id, dernier === 'auj' ? 'semaine' : dernier === 'un_jour' ? 'un_jour' : 'plus_tard');
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#sequences').hidden && !ecrivainOuvert && !glisse) fermerSequences();
  if (e.key === 'Enter' && e.target.matches?.('#sequences .seq-nom')) e.target.blur();
});

// Réordonner dans le panneau : on tire la poignée ⠿ (souris ou doigt).
let seqGlisse = null;
document.addEventListener('pointerdown', (e) => {
  const poignee = e.target.closest('#sequences .poignee');
  if (!poignee) return;
  e.preventDefault();
  const li = poignee.closest('li');
  li.classList.add('tiree');
  seqGlisse = { li, id: e.pointerId };
  poignee.setPointerCapture?.(e.pointerId);
});
document.addEventListener('pointermove', (e) => {
  const g = seqGlisse;
  if (!g || e.pointerId !== g.id) return;
  e.preventDefault();
  const liste = g.li.parentElement;
  const autres = [...liste.children].filter((x) => x !== g.li);
  const avant = autres.find((x) => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
  if (avant) { if (g.li.nextElementSibling !== avant) liste.insertBefore(g.li, avant); } else if (liste.lastElementChild !== g.li) liste.append(g.li);
  [...liste.children].forEach((x, n) => (x.querySelector('.num').textContent = n + 1));
});
async function finirSeqGlisse(e) {
  const g = seqGlisse;
  if (!g || e.pointerId !== g.id) return;
  seqGlisse = null;
  g.li.classList.remove('tiree');
  const s = sequence(etat.seqOuverte);
  if (!s) return;
  const ids = [...g.li.parentElement.children].map((x) => x.dataset.id);
  const avant = tachesDeSequence(s.id).map((t) => t.id);
  if (ids.join() === avant.join()) return;
  // L'ordre des tâches du jour compte aussi : une tâche remontée avant celles du jour ne devient pas « du jour » toute seule.
  await enregistrerOrdre(ids.map(trouver).filter(Boolean));
  dessiner();
  dessinerSequences(true);
}
document.addEventListener('pointerup', finirSeqGlisse);
document.addEventListener('pointercancel', finirSeqGlisse);

demarrer();
