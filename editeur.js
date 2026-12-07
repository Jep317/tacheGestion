// Notes mises en forme : le texte est rangé en Markdown simple dans items.details
// (lisible tel quel sur le widget Android et par Claude), affiché comme un article,
// et écrit dans un éditeur plein écran façon Calm Writer.

function echap(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Gras, italique, liens, barré, liens entre notes [[…]], dans une ligne (échappée ici). */
function enLigne(t) {
  // Les liens [[Titre]] sont mis de côté pendant la mise en forme (un « _ » ou un « * » dans un titre ne doit rien casser).
  const liens = [];
  const sansLiens = String(t ?? '').replace(LIEN_NOTE, (_, cible, alias) => { liens.push(htmlLienNote(cible, alias)); return `${liens.length - 1}`; });
  return formatLigne(sansLiens).replace(/(\d+)/g, (_, k) => liens[k]);
}
function formatLigne(t) {
  return echap(t)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, txt, url) => `<a href="${url}" target="_blank" rel="noopener">${txt}</a>`)
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+?)~~/g, '<s>$1</s>');
}

// ---------- images ----------
// Une image est rangée sur sa propre ligne : « ![image](images/2026-12/xxxx.webp) ».
// « images/… » = fichier du stockage Supabase privé (bucket « images », lisible seulement par le compte autorisé) ;
// une adresse https://… est affichée telle quelle.
const LIGNE_IMAGE = /^!\[([^\]\n]*)\]\(((?:images\/|https:\/\/)[^)\s]+)\)$/;
const PREFIXE = 'images/';

function figureImage(src, alt = '') {
  const prive = src.startsWith(PREFIXE);
  const img = prive ? `<img data-stockage="${echap(src)}" alt="${echap(alt)}" loading="lazy">` : `<img src="${echap(src)}" alt="${echap(alt)}" loading="lazy" referrerpolicy="no-referrer">`;
  return `<figure class="note-image" contenteditable="false" data-md="${echap(src)}">${img}</figure>`;
}

let client = null;               // client Supabase, donné par l'appli (brancherImages)
const adresses = new Map();      // chemin -> { url, expire } (adresses signées ou images locales qu'on vient de coller)

async function remplirImages(racine = document) {
  if (!client) return;
  const imgs = [...racine.querySelectorAll('img[data-stockage]:not([src])')];
  if (!imgs.length) return;
  const maintenant = Date.now();
  const manquants = [...new Set(imgs.map((i) => i.dataset.stockage))]
    .filter((c) => !(adresses.get(c)?.expire > maintenant));
  if (manquants.length) {
    const { data } = await client.storage.from('images').createSignedUrls(manquants.map((c) => c.slice(PREFIXE.length)), 6 * 3600);
    (data || []).forEach((d, k) => { if (d?.signedUrl) adresses.set(manquants[k], { url: d.signedUrl, expire: maintenant + 5 * 3600 * 1000 }); });
  }
  for (const i of imgs) { const a = adresses.get(i.dataset.stockage); if (a && !i.getAttribute('src')) i.src = a.url; }
}

/** À appeler une fois par l'appli : les images des notes s'affichent dès qu'elles apparaissent à l'écran. */
export function brancherImages(sb) {
  client = sb;
  let prevu = false;
  new MutationObserver(() => {
    if (prevu) return;
    prevu = true;
    requestAnimationFrame(() => { prevu = false; remplirImages().catch(() => {}); });
  }).observe(document.body, { childList: true, subtree: true });
  remplirImages().catch(() => {});
  // Clic sur une image (double-clic pendant l'écriture) : on la voit en grand.
  document.addEventListener('click', (e) => {
    const img = e.target.closest?.('.note-image img');
    if (img && img.src && !img.closest('.ecrivain-texte')) { e.preventDefault(); e.stopPropagation(); agrandirImage(img.src); }
  }, true);
  document.addEventListener('dblclick', (e) => {
    const img = e.target.closest?.('.ecrivain-texte .note-image img');
    if (img && img.src) agrandirImage(img.src);
  });
}

function agrandirImage(src) {
  const v = document.createElement('div');
  v.className = 'visionneuse';
  v.setAttribute('role', 'dialog');
  v.setAttribute('aria-label', 'Image en grand');
  v.innerHTML = '<img alt=""><button type="button" class="visionneuse-fermer" aria-label="Fermer">×</button>';
  v.querySelector('img').src = src;
  const fermer = () => { v.remove(); window.removeEventListener('keydown', clavier, true); };
  // Sur la fenêtre, en capture : Échap ferme l'image sans fermer la note.
  const clavier = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermer(); } };
  window.addEventListener('keydown', clavier, true);
  v.addEventListener('click', fermer);
  document.body.appendChild(v);
}

/** Réduit une image collée (capture d'écran) et l'envoie dans le stockage. Renvoie « images/… ». */
async function envoyerImage(fichier) {
  if (!client) throw new Error('pas de connexion');
  let blob = fichier;
  if (fichier.type !== 'image/gif') {
    const bmp = await createImageBitmap(fichier);
    const max = 1800;
    const r = Math.min(1, max / bmp.width);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * r); c.height = Math.round(bmp.height * r);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const webp = await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.88));
    if (webp && webp.type === 'image/webp' && webp.size < fichier.size * 1.2) blob = webp;
    else if (r < 1) blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  }
  const ext = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }[blob.type] || 'png';
  const d = new Date();
  const nom = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.${ext}`;
  const { error } = await client.storage.from('images').upload(nom, blob, { contentType: blob.type || 'image/png', cacheControl: '31536000' });
  if (error) throw error;
  adresses.set(PREFIXE + nom, { url: URL.createObjectURL(blob), expire: Infinity });
  return PREFIXE + nom;
}

// ---------- liens entre notes (comme Obsidian) ----------
// Dans le texte : « [[Titre d'une note]] » ou « [[Titre|texte affiché]] ». Le lien suit le titre (sans tenir compte
// des majuscules) ; une note qui n'existe pas encore est créée au premier clic. Chaque note liste celles qui pointent vers elle.
const LIEN_NOTE = /\[\[([^[\]\n|]+?)(?:\|([^[\]\n]+?))?\]\]/g;
/** Titre comparable : sans majuscules ni espaces en trop. */
export function cleTitre(t) { return String(t ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase(); }
/** Les titres (comparables) vers lesquels pointe un texte. */
export function liensDe(md) {
  const vus = new Set();
  for (const m of String(md || '').matchAll(LIEN_NOTE)) { const k = cleTitre(m[1]); if (k) vus.add(k); }
  return [...vus];
}

let reseau = null; // donné par l'appli (brancherLiens) : { notes(), ouvrir(note, titre, { depuisEcrivain, depuis }) }
function notesConnues() { return (reseau?.notes() || []).filter((n) => n.titre); }
/** La note qui porte ce titre (ou null). */
export function noteDeTitre(titre) {
  const k = cleTitre(titre);
  return k ? notesConnues().find((n) => cleTitre(n.titre) === k) || null : null;
}
/** Les notes qui pointent vers cette note (rétroliens). */
export function retroliens(note) {
  const k = cleTitre(note?.titre);
  if (!k) return [];
  return notesConnues().filter((n) => n.id !== note.id && liensDe(n.details || n.texte_brut).includes(k));
}

function htmlLienNote(cible, alias) {
  const titre = cible.replace(/\s+/g, ' ').trim();
  const absent = reseau && !noteDeTitre(titre);
  return `<a class="lien-note${absent ? ' absent' : ''}" href="#" data-note="${echap(titre)}" contenteditable="false"`
    + ` title="${absent ? 'Pas encore de note « ' + echap(titre) + ' » : clic pour la créer' : 'Ouvrir « ' + echap(titre) + ' »'}">${echap((alias || titre).trim())}</a>`;
}

/** Remplace, dans un texte, les liens vers « ancien » par des liens vers « nouveau » (en gardant le texte affiché). */
export function renommerDansTexte(md, ancien, nouveau) {
  const k = cleTitre(ancien);
  return String(md || '').replace(LIEN_NOTE, (tout, cible, alias) => (cleTitre(cible) === k ? `[[${nouveau}${alias ? '|' + alias : ''}]]` : tout));
}

/**
 * Une note vient de changer de titre : les liens des autres notes la suivent.
 * Renvoie le nombre de notes modifiées.
 */
export async function renommerLiens(ancien, nouveau, idNote) {
  const k = cleTitre(ancien);
  if (!client || !reseau || !k || !cleTitre(nouveau) || k === cleTitre(nouveau)) return 0;
  // Une autre note porte encore l'ancien titre : les liens continuent de pointer vers elle.
  if (notesConnues().some((n) => n.id !== idNote && cleTitre(n.titre) === k)) return 0;
  let n = 0;
  for (const note of reseau.notes()) {
    if (note.id === idNote || !note.details || !liensDe(note.details).includes(k)) continue;
    const details = renommerDansTexte(note.details, ancien, nouveau);
    const { error } = await client.from('items').update({ details }).eq('id', note.id);
    if (error) continue;
    await client.from('journal').insert({ item_id: note.id, action: 'modifie', avant: { details: note.details }, apres: { details, lien_renomme: { ancien, nouveau } }, par: 'appli' });
    note.details = details;
    n++;
  }
  return n;
}

/** Crée la note d'un lien qui ne mène encore nulle part, rangée à côté de la note d'où l'on vient. */
export async function creerNoteLiee(titre, depuis) {
  if (!client) return null;
  titre = titre.replace(/\s+/g, ' ').trim();
  const ligne = { texte_brut: titre, titre, type: 'note', source: 'app' };
  // Dans le même sujet (et groupe) que la note d'origine : déjà rangée. Sinon, à trier (Claude lui trouvera un sujet).
  if (depuis?.projet) Object.assign(ligne, { projet: depuis.projet, groupe: depuis.groupe || null, etat: 'a_faire' });
  const { data, error } = await client.from('items').insert(ligne).select('id').single();
  if (error) return null;
  await client.from('journal').insert({ item_id: data.id, action: 'cree', apres: { ...ligne, depuis_lien: depuis?.id || null }, par: 'appli' });
  return { etat: 'a_trier', projet: null, groupe: null, details: null, ...ligne, id: data.id };
}

/** À appeler une fois par l'appli : les liens [[…]] deviennent cliquables partout où une note est affichée. */
export function brancherLiens(r) {
  reseau = r;
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a.lien-note');
    if (!a || a.closest('.ecrivain-texte')) return;
    e.preventDefault();
    e.stopPropagation();
    reseau.ouvrir(noteDeTitre(a.dataset.note), a.dataset.note, { depuis: a.closest('[data-id]')?.dataset.id });
  }, true);
}

/** Markdown simple -> HTML sûr (tout est échappé avant d'ajouter nos balises). */
export function rendreMarkdown(md) {
  const lignes = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let liste = null; // { type: 'ul'|'ol', items: [] }
  let citation = [];
  const fermer = () => {
    if (para.length) { out.push(`<p>${para.map(enLigne).join('<br>')}</p>`); para = []; }
    if (liste) { out.push(`<${liste.type}>${liste.items.map((x) => `<li>${enLigne(x)}</li>`).join('')}</${liste.type}>`); liste = null; }
    if (citation.length) { out.push(`<blockquote>${citation.map(enLigne).join('<br>')}</blockquote>`); citation = []; }
  };
  for (const brute of lignes) {
    const l = brute.replace(/\s+$/, '');
    let m;
    if (!l.trim()) { fermer(); continue; }
    if ((m = l.trim().match(LIGNE_IMAGE))) { fermer(); out.push(figureImage(m[2], m[1])); continue; }
    if ((m = l.match(/^(#{1,3})\s+(.*)$/))) { fermer(); out.push(m[1].length === 3 ? `<h3>${enLigne(m[2])}</h3>` : `<h2>${enLigne(m[2])}</h2>`); continue; }
    if (/^(-{3,}|\*{3,})$/.test(l.trim())) { fermer(); out.push('<hr>'); continue; }
    if ((m = l.match(/^>\s?(.*)$/))) { if (para.length || liste) { const c = citation; citation = []; fermer(); citation = c; } citation.push(m[1]); continue; }
    if ((m = l.match(/^\s*[-*•]\s+(.*)$/))) {
      if (!liste || liste.type !== 'ul') { fermer(); liste = { type: 'ul', items: [] }; }
      liste.items.push(m[1]); continue;
    }
    if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (!liste || liste.type !== 'ol') { fermer(); liste = { type: 'ol', items: [] }; }
      liste.items.push(m[1]); continue;
    }
    if (liste || citation.length) fermer();
    para.push(l);
  }
  fermer();
  return out.join('');
}

/** Le texte sans les marques de mise en forme (aperçu dans la liste, comptage de mots). */
export function texteSimple(md) {
  return String(md || '')
    .replace(/!\[[^\]\n]*\]\([^)\s]*\)/g, ' ')
    .replace(LIEN_NOTE, (_, cible, alias) => (alias || cible).trim())
    .replace(/^\s{0,3}(#{1,3}|>|[-*•]|\d+[.)])\s+/gm, '')
    .replace(/^(-{3,}|\*{3,})$/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*|~~/g, '')
    .replace(/(^|\W)[*_]([^*_\n]+)[*_](?=\W|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nombreDeMots(md) { const t = texteSimple(md); return t ? t.split(' ').length : 0; }
export function tempsDeLecture(md) { return Math.max(1, Math.round(nombreDeMots(md) / 220)); }

// ---------- éditeur : HTML de l'éditeur -> Markdown ----------
function inlineMd(noeud) {
  let s = '';
  for (const n of noeud.childNodes) {
    if (n.nodeType === 3) { s += n.nodeValue.replace(/ /g, ' '); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName;
    const dedans = inlineMd(n);
    if (tag === 'FIGURE' || tag === 'IMG') { const src = n.dataset?.md; if (src) s += (s && !s.endsWith('\n') ? '\n' : '') + `![image](${src})\n`; continue; }
    if (tag === 'A' && n.classList.contains('lien-note')) {
      const cible = n.dataset.note || '';
      const affiche = n.textContent.replace(/\s+/g, ' ').trim();
      if (cible) s += `[[${cible}${affiche && affiche !== cible ? '|' + affiche : ''}]]`;
      continue;
    }
    if (tag === 'BR') s += '\n';
    else if (!dedans.trim()) s += dedans;
    else if (tag === 'B' || tag === 'STRONG' || (tag === 'SPAN' && /bold|[6-9]00/.test(n.style.fontWeight))) s += entourer(dedans, '**');
    else if (tag === 'I' || tag === 'EM' || (tag === 'SPAN' && n.style.fontStyle === 'italic')) s += entourer(dedans, '*');
    else if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') s += entourer(dedans, '~~');
    else if (tag === 'A' && /^https?:/.test(n.getAttribute('href') || '')) s += `[${dedans}](${n.getAttribute('href')})`;
    else if (['DIV', 'P'].includes(tag)) s += (s && !s.endsWith('\n') ? '\n' : '') + dedans;
    else s += dedans;
  }
  return s;
}
// Les espaces restent à l'extérieur des marques : « **mot** » et pas « ** mot** ».
function entourer(t, m) {
  const a = t.match(/^\s*/)[0];
  const b = t.match(/\s*$/)[0];
  return a + m + t.trim() + m + b;
}

export function htmlVersMarkdown(racine) {
  const blocs = [];
  const ajouter = (t) => { if (t != null) blocs.push(t); };
  for (const n of racine.childNodes) {
    if (n.nodeType === 3) { if (n.nodeValue.trim()) ajouter(n.nodeValue.trim()); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName;
    const txt = inlineMd(n).replace(/\n+$/, '');
    if (tag === 'FIGURE') { if (n.dataset.md) ajouter(`![image](${n.dataset.md})`); continue; }
    if (tag === 'H1' || tag === 'H2') { if (txt.trim()) ajouter('## ' + txt.replace(/\n/g, ' ').trim()); }
    else if (tag === 'H3' || tag === 'H4') { if (txt.trim()) ajouter('### ' + txt.replace(/\n/g, ' ').trim()); }
    else if (tag === 'BLOCKQUOTE') { if (txt.trim()) ajouter(txt.split('\n').map((l) => '> ' + l).join('\n')); }
    else if (tag === 'UL' || tag === 'OL') {
      const items = [...n.children].filter((li) => li.tagName === 'LI').map((li) => inlineMd(li).replace(/\n+/g, ' ').trim()).filter(Boolean);
      if (items.length) ajouter(items.map((x, k) => (tag === 'OL' ? `${k + 1}. ` : '- ') + x).join('\n'));
    } else if (tag === 'HR') ajouter('---');
    else if (tag === 'BR') ajouter('');
    else ajouter(txt);
  }
  // Paragraphes séparés par une ligne vide ; les paragraphes vides consécutifs sont fusionnés.
  return blocs.join('\n\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
}

// ---------- éditeur plein écran ----------
let ouvert = null;

/**
 * Ouvre l'éditeur plein écran pour une note.
 * enregistrer({ titre, details }) est appelé pendant l'écriture (après une pause) et à la fermeture.
 */
export function ouvrirEcrivain({ id = null, titre, details, enregistrer, fermer: quandFerme, libelleFin = 'Terminé', enGrand = null, noteId = null, restaure = null }) {
  if (ouvert) ouvert.fermer();
  document.execCommand('defaultParagraphSeparator', false, 'p');
  const voile = document.createElement('div');
  voile.className = 'ecrivain';
  voile.setAttribute('role', 'dialog');
  voile.setAttribute('aria-label', 'Écrire la note');
  voile.innerHTML = `
    <div class="ecrivain-haut">
      <div class="outils" role="toolbar" aria-label="Mise en forme">
        <button type="button" data-f="h2" title="Titre (# puis espace)">Titre</button>
        <button type="button" data-f="h3" title="Sous-titre (## puis espace)">Sous-titre</button>
        <button type="button" data-f="liste" title="Liste à puces (- puis espace)">• Liste</button>
        <button type="button" data-f="numeros" title="Liste numérotée (1. puis espace)">1. Liste</button>
        <button type="button" data-f="citation" title="Citation (> puis espace)">“ Citation</button>
        <button type="button" data-f="gras" title="Gras (Ctrl+B)"><b>G</b></button>
        <button type="button" data-f="italique" title="Italique (Ctrl+I)"><i>I</i></button>
      </div>
      <div class="ecrivain-actions">
        ${noteId && client ? '<button type="button" class="ecrivain-historique" title="Versions précédentes de la note">Historique</button>' : ''}
        ${enGrand ? '<button type="button" class="ecrivain-grand" title="Ouvrir la note dans une grande fenêtre">⤢ En grand</button>' : ''}
        <button type="button" class="ecrivain-fin">${libelleFin}</button>
      </div>
    </div>
    <div class="ecrivain-page">
      <textarea class="ecrivain-titre" rows="1" maxlength="200" placeholder="Titre"></textarea>
      <div class="ecrivain-texte article" contenteditable="true" spellcheck="true" data-placeholder="Raconte ton histoire…"></div>
    </div>
    <div class="ecrivain-pied"><span class="mots"></span><span class="etat-sauve"></span></div>
    <div class="barre-format" role="toolbar" aria-label="Mise en forme" hidden>
      <button type="button" data-f="gras" title="Gras (Ctrl+B)"><b>B</b></button>
      <button type="button" data-f="italique" title="Italique (Ctrl+I)"><i>i</i></button>
      <button type="button" data-f="lien" title="Lien">↗</button>
      <span class="sep"></span>
      <button type="button" data-f="h2" title="Titre (# puis espace)" class="f-h2">T</button>
      <button type="button" data-f="h3" title="Sous-titre (## puis espace)" class="f-h3">T</button>
      <button type="button" data-f="citation" title="Citation (> puis espace)" class="f-cit">“</button>
      <button type="button" data-f="liste" title="Liste (- puis espace)">•</button>
    </div>`;
  document.body.appendChild(voile);
  document.body.classList.add('ecrivain-ouvert');

  const champTitre = voile.querySelector('.ecrivain-titre');
  const texte = voile.querySelector('.ecrivain-texte');
  const barre = voile.querySelector('.barre-format');
  const mots = voile.querySelector('.mots');
  const etatSauve = voile.querySelector('.etat-sauve');
  champTitre.value = titre || '';
  texte.innerHTML = rendreMarkdown(details) || '<p><br></p>';
  // Pendant l'écriture, chaque image a sa petite croix pour la retirer.
  const croix = (fig) => {
    if (fig.querySelector('.retirer-image')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'retirer-image'; b.title = 'Retirer l\'image'; b.textContent = '×';
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => { e.preventDefault(); fig.remove(); if (!texte.firstElementChild) texte.innerHTML = '<p><br></p>'; compter(); plusTard(); });
    fig.appendChild(b);
  };
  texte.querySelectorAll('.note-image').forEach(croix);

  const hauteurTitre = () => { champTitre.style.height = 'auto'; champTitre.style.height = champTitre.scrollHeight + 'px'; };
  hauteurTitre();

  let dernier = { titre: champTitre.value.trim(), details: htmlVersMarkdown(texte) };
  let minuteur = null;
  const compter = () => { const n = nombreDeMots(htmlVersMarkdown(texte)); mots.textContent = n + (n > 1 ? ' mots' : ' mot'); };
  const sauver = async () => {
    clearTimeout(minuteur);
    const v = { titre: champTitre.value.replace(/\s+/g, ' ').trim(), details: htmlVersMarkdown(texte) };
    if (v.titre === dernier.titre && v.details === dernier.details) return;
    etatSauve.textContent = 'Enregistrement…';
    const ok = await enregistrer(v, dernier);
    if (ok !== false) { dernier = v; etatSauve.textContent = 'Enregistré'; if (ouvert) majRetroliens(); } else etatSauve.textContent = 'Non enregistré';
  };
  const plusTard = () => { etatSauve.textContent = ''; clearTimeout(minuteur); minuteur = setTimeout(sauver, 1500); };
  compter();

  // Le paragraphe en cours ressort, les autres s'estompent (mode concentration).
  const blocCourant = () => {
    const sel = getSelection();
    if (!sel.rangeCount || !texte.contains(sel.anchorNode)) return null;
    let n = sel.anchorNode;
    while (n && n.parentNode !== texte) n = n.parentNode;
    return n && n.nodeType === 1 ? n : null;
  };
  const marquerActif = () => {
    const b = blocCourant();
    texte.querySelectorAll('.actif').forEach((x) => { if (x !== b) x.classList.remove('actif'); });
    if (b) b.classList.add('actif');
  };

  // Barre de mise en forme au-dessus du texte sélectionné.
  const placerBarre = () => {
    const sel = getSelection();
    if (barre.classList.contains('saisie-lien')) return;
    if (!sel.rangeCount || sel.isCollapsed || !texte.contains(sel.anchorNode)) { barre.hidden = true; return; }
    const r = sel.getRangeAt(0).getBoundingClientRect();
    barre.hidden = false;
    const l = Math.min(Math.max(8, r.left + r.width / 2 - barre.offsetWidth / 2), innerWidth - barre.offsetWidth - 8);
    const haut = r.top - barre.offsetHeight - 10;
    barre.style.left = l + 'px';
    barre.style.top = (haut < 8 ? r.bottom + 10 : haut) + 'px';
    barre.classList.toggle('dessous', haut < 8);
  };

  const dansBloc = (tags) => { const b = blocCourant(); return b && tags.includes(b.tagName); };
  // Change la forme d'un bloc (paragraphe, titre, citation, liste) sans passer par execCommand,
  // qui imbrique mal les listes dans les paragraphes.
  const curseurDans = (el, fin) => {
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(!fin);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  };
  const remplir = (el) => { if (!el.textContent) { el.textContent = ''; el.appendChild(document.createElement('br')); } };
  const transformer = (b, tag) => {
    if (!b) return;
    if (b.tagName === 'UL' || b.tagName === 'OL') {
      // Liste -> un paragraphe (ou un titre, une citation) par ligne.
      const cible = tag === 'ul' || tag === 'ol' ? 'p' : tag;
      const blocs = [...b.children].map((li) => { const x = document.createElement(cible); x.append(...li.childNodes); remplir(x); return x; });
      b.replaceWith(...blocs);
      curseurDans(blocs[blocs.length - 1], true);
      return;
    }
    if (tag === 'ul' || tag === 'ol') {
      const liste = document.createElement(tag);
      const li = document.createElement('li');
      li.append(...b.childNodes);
      remplir(li);
      liste.appendChild(li);
      b.replaceWith(liste);
      curseurDans(li, true);
      return;
    }
    const x = document.createElement(tag);
    x.append(...b.childNodes);
    remplir(x);
    b.replaceWith(x);
    curseurDans(x, true);
  };
  const basculer = (tag) => {
    const b = blocCourant();
    if (!b) return;
    const actuel = b.tagName.toLowerCase();
    if ((tag === 'ul' || tag === 'ol') && (actuel === 'ul' || actuel === 'ol') && actuel !== tag) {
      // Liste à puces <-> liste numérotée : on garde les lignes.
      const l = document.createElement(tag); l.append(...b.childNodes); b.replaceWith(l); curseurDans(l.lastElementChild || l, true);
      return;
    }
    transformer(b, actuel === tag ? 'p' : tag);
  };
  const format = (f) => {
    texte.focus();
    if (f === 'gras') document.execCommand('bold');
    else if (f === 'italique') document.execCommand('italic');
    else if (f === 'lien') { demanderLien(); return; }
    else if (f === 'h2') basculer('h2');
    else if (f === 'h3') basculer('h3');
    else if (f === 'citation') basculer('blockquote');
    else if (f === 'liste') basculer('ul');
    else if (f === 'numeros') basculer('ol');
    compter(); plusTard(); marquerActif(); placerBarre();
  };
  // Lien : la barre devient un petit champ d'adresse (pas de fenêtre « prompt », absente du panneau Windows).
  const demanderLien = () => {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const plage = sel.getRangeAt(0).cloneRange();
    barre.classList.add('saisie-lien');
    const f = document.createElement('form');
    f.className = 'champ-lien';
    f.innerHTML = '<input type="url" placeholder="Coller l\'adresse puis Entrée" aria-label="Adresse du lien">';
    barre.appendChild(f);
    const champ = f.querySelector('input');
    const finir = (url) => {
      f.remove(); barre.classList.remove('saisie-lien');
      texte.focus();
      const s = getSelection(); s.removeAllRanges(); s.addRange(plage);
      if (url && /^https?:\/\/\S+$/.test(url)) { document.execCommand('createLink', false, url); compter(); plusTard(); }
      placerBarre();
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); let u = champ.value.trim(); if (u && !/^https?:/.test(u)) u = 'https://' + u; finir(u); });
    champ.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finir(''); } });
    champ.addEventListener('blur', () => setTimeout(() => { if (f.isConnected) finir(''); }, 150));
    champ.focus();
  };
  barre.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); }); // garder la sélection
  barre.addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) format(b.dataset.f); });
  // Barre d'outils fixe en haut : mêmes actions, sans avoir à sélectionner du texte.
  const outils = voile.querySelector('.outils');
  let derniereSelection = null;
  const garderSelection = () => { const s = getSelection(); if (s.rangeCount && texte.contains(s.anchorNode)) derniereSelection = s.getRangeAt(0).cloneRange(); };
  outils.addEventListener('mousedown', (e) => e.preventDefault()); // garder le curseur dans le texte
  outils.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    const s = getSelection();
    if ((!s.rangeCount || !texte.contains(s.anchorNode)) && derniereSelection) { texte.focus(); s.removeAllRanges(); s.addRange(derniereSelection); }
    if (!texte.contains(getSelection().anchorNode)) { texte.focus(); curseurDans(texte.lastElementChild || texte, true); }
    format(b.dataset.f);
  });

  // Raccourcis à la Medium : « # », « ## », « > », « - », « 1. » en début de paragraphe, puis espace.
  texte.addEventListener('keydown', (e) => {
    if (e.key === ' ') {
      const b = blocCourant();
      const sel = getSelection();
      if (b && b.tagName === 'P' && sel.isCollapsed) {
        const avant = b.textContent.slice(0, (() => { const r = sel.getRangeAt(0).cloneRange(); r.selectNodeContents(b); r.setEnd(sel.anchorNode, sel.anchorOffset); return r.toString().length; })());
        const regles = { '#': 'h2', '##': 'h3', '###': 'h3', '>': 'blockquote', '-': 'ul', '*': 'ul', '1.': 'ol' };
        const cible = regles[avant];
        if (cible) {
          e.preventDefault();
          // Effacer la marque tapée, puis appliquer la forme.
          const premier = document.createTreeWalker(b, NodeFilter.SHOW_TEXT).nextNode();
          if (premier) premier.nodeValue = premier.nodeValue.replace(/^\s*\S+\s?/, '');
          transformer(b, cible);
          compter(); plusTard(); marquerActif();
          return;
        }
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && dansBloc(['H2', 'H3', 'BLOCKQUOTE'])) {
      // Entrée à la fin d'un titre ou d'une citation : on repart sur un paragraphe normal.
      const b = blocCourant();
      const sel = getSelection();
      const reste = sel.getRangeAt(0).cloneRange();
      reste.setEndAfter(b);
      if (!reste.toString().trim()) {
        e.preventDefault();
        const p = document.createElement('p');
        p.appendChild(document.createElement('br'));
        b.after(p);
        const r = document.createRange(); r.setStart(p, 0); r.collapse(true);
        sel.removeAllRanges(); sel.addRange(r);
        compter(); plusTard(); marquerActif();
        return;
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); format('lien'); }
  });
  texte.addEventListener('input', () => { compter(); plusTard(); marquerActif(); });
  // Image collée ou déposée (capture d'écran…) : elle s'affiche tout de suite, et part dans le stockage en fond.
  const envois = new Set(); // images encore en route : on les attend avant de fermer la note
  const fichiersImages = (dt) => [...(dt?.items || [])].filter((x) => x.kind === 'file' && x.type.startsWith('image/')).map((x) => x.getAsFile()).filter(Boolean);
  const insererImages = (fichiers) => {
    let b = blocCourant();
    for (const f of fichiers) {
      const fig = document.createElement('figure');
      fig.className = 'note-image envoi';
      fig.contentEditable = 'false';
      const img = document.createElement('img');
      img.alt = '';
      img.src = URL.createObjectURL(f);
      fig.appendChild(img);
      // Dans un paragraphe vide, l'image prend sa place ; sinon elle se met juste après le paragraphe en cours.
      const vide = b && b.tagName === 'P' && !b.textContent.trim() && !b.querySelector('img');
      if (vide) b.replaceWith(fig); else if (b) b.after(fig); else texte.appendChild(fig);
      croix(fig);
      b = fig;
      etatSauve.textContent = 'Envoi de l\'image…';
      const envoi = envoyerImage(f).then((chemin) => {
        fig.dataset.md = chemin;
        fig.classList.remove('envoi');
        compter(); plusTard();
      }).catch(() => {
        fig.remove();
        etatSauve.textContent = 'Image non envoyée (connexion ?)';
      }).finally(() => envois.delete(envoi));
      envois.add(envoi);
    }
    // Un paragraphe vide après l'image pour continuer à écrire.
    let suite = b.nextElementSibling;
    if (!suite || suite.tagName === 'FIGURE') { suite = document.createElement('p'); suite.appendChild(document.createElement('br')); b.after(suite); }
    curseurDans(suite, false);
    marquerActif();
  };
  // Coller : seulement le texte (pas les couleurs et polices d'une page web), ou une image.
  texte.addEventListener('paste', (e) => {
    e.preventDefault();
    const cd = e.clipboardData || window.clipboardData;
    const imgs = fichiersImages(cd);
    if (imgs.length) { insererImages(imgs); return; }
    const t = cd.getData('text/plain');
    document.execCommand('insertText', false, t);
  });
  texte.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.items || [])].some((x) => x.kind === 'file')) e.preventDefault(); });
  texte.addEventListener('drop', (e) => {
    const imgs = fichiersImages(e.dataTransfer);
    if (!imgs.length) return;
    e.preventDefault();
    const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (pos) { const s = getSelection(); s.removeAllRanges(); s.addRange(pos); }
    insererImages(imgs);
  });
  // Un clic sur un lien pendant l'écriture ne quitte pas la note.
  texte.addEventListener('click', (e) => { if (e.target.closest('a:not(.lien-note)') && (e.ctrlKey || e.metaKey)) window.open(e.target.closest('a').href, '_blank', 'noopener'); });

  // ---------- liens entre notes : « [[ » propose les titres des notes ; un clic sur un lien ouvre la note ----------
  const suivreLien = async (cible) => {
    if (!reseau) return;
    await sauver();
    reseau.ouvrir(noteDeTitre(cible), cible, { depuisEcrivain: true, depuis: id });
  };
  texte.addEventListener('click', (e) => {
    const a = e.target.closest('a.lien-note');
    if (!a) return;
    e.preventDefault();
    suivreLien(a.dataset.note);
  });
  const choixLien = document.createElement('div');
  choixLien.className = 'choix-lien';
  choixLien.setAttribute('role', 'listbox');
  choixLien.setAttribute('aria-label', 'Lier une note');
  choixLien.hidden = true;
  voile.appendChild(choixLien);
  let saisieLien = null; // { noeud, debut, fin, requete, items, k }
  const chercherLien = () => {
    const sel = getSelection();
    if (!reseau || !sel.rangeCount || !sel.isCollapsed) return null;
    const noeud = sel.anchorNode;
    if (!noeud || noeud.nodeType !== 3 || !texte.contains(noeud)) return null;
    const m = noeud.nodeValue.slice(0, sel.anchorOffset).match(/\[\[([^[\]\n|]{0,80})$/);
    return m ? { noeud, debut: m.index, fin: sel.anchorOffset, requete: m[1] } : null;
  };
  const fermerChoix = () => { saisieLien = null; choixLien.hidden = true; };
  const marquerChoix = () => choixLien.querySelectorAll('[data-k]').forEach((b) => b.setAttribute('aria-selected', String(+b.dataset.k === saisieLien.k)));
  const majChoix = () => {
    const s = chercherLien();
    if (!s) { fermerChoix(); return; }
    const q = cleTitre(s.requete);
    const moi = cleTitre(champTitre.value);
    const vus = new Set();
    const trouves = notesConnues()
      .map((n) => ({ n, k: cleTitre(n.titre) }))
      .filter((x) => x.k !== moi && (!q || x.k.includes(q)))
      .sort((a, b) => (b.k.startsWith(q) - a.k.startsWith(q)) || a.k.localeCompare(b.k, 'fr'))
      .filter((x) => !vus.has(x.k) && vus.add(x.k))
      .slice(0, 8)
      .map((x) => ({ titre: x.n.titre.replace(/\s+/g, ' ').trim(), sujet: [x.n.projet, x.n.groupe].filter(Boolean).join(' › ') }));
    const nom = s.requete.replace(/\s+/g, ' ').trim();
    if (nom && !trouves.some((t) => cleTitre(t.titre) === q) && q !== moi) trouves.push({ titre: nom, nouvelle: true });
    if (!trouves.length) { fermerChoix(); return; }
    const k = saisieLien && saisieLien.requete === s.requete ? Math.min(saisieLien.k, trouves.length - 1) : 0;
    saisieLien = { ...s, items: trouves, k };
    choixLien.innerHTML = trouves.map((t, i) => `<button type="button" role="option" data-k="${i}" aria-selected="${i === k}"${t.nouvelle ? ' class="nouvelle"' : ''}>`
      + (t.nouvelle ? `＋ Nouvelle note « ${echap(t.titre)} »` : `<span>${echap(t.titre)}</span>${t.sujet ? `<small>${echap(t.sujet)}</small>` : ''}`)
      + '</button>').join('');
    // Sous le curseur (au-dessus s'il n'y a pas la place).
    let r = getSelection().getRangeAt(0).getBoundingClientRect();
    if (!r.top && !r.left) r = (blocCourant() || texte).getBoundingClientRect();
    choixLien.hidden = false;
    const l = Math.min(Math.max(8, r.left - 12), innerWidth - choixLien.offsetWidth - 8);
    let haut = r.bottom + 6;
    if (haut + choixLien.offsetHeight > innerHeight - 8) haut = Math.max(8, r.top - choixLien.offsetHeight - 6);
    choixLien.style.left = l + 'px';
    choixLien.style.top = haut + 'px';
  };
  const insererLien = (t) => {
    const s = saisieLien;
    fermerChoix();
    if (!s || !t || !s.noeud.isConnected) return;
    const r = document.createRange();
    r.setStart(s.noeud, s.debut);
    r.setEnd(s.noeud, Math.min(s.fin, s.noeud.nodeValue.length));
    r.deleteContents();
    const tmp = document.createElement('span');
    tmp.innerHTML = htmlLienNote(t.titre);
    const a = tmp.firstChild;
    const espace = document.createTextNode('\u00a0');
    r.insertNode(espace);
    r.insertNode(a);
    const apres = document.createRange(); apres.setStart(espace, 1); apres.collapse(true);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(apres);
    compter(); plusTard(); marquerActif();
  };
  choixLien.addEventListener('mousedown', (e) => e.preventDefault()); // garder le curseur dans le texte
  choixLien.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b && saisieLien) insererLien(saisieLien.items[+b.dataset.k]); });
  // Sur la fenêtre, en capture : flèches, Entrée et Échap servent à la liste, sans fermer la note.
  const clavierLien = (e) => {
    if (!saisieLien || choixLien.hidden) return;
    const n = saisieLien.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { saisieLien.k = (saisieLien.k + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; marquerChoix(); }
    else if (e.key === 'Enter' || e.key === 'Tab') insererLien(saisieLien.items[saisieLien.k]);
    else if (e.key === 'Escape') fermerChoix();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('keydown', clavierLien, true);
  texte.addEventListener('input', majChoix);
  voile.querySelector('.ecrivain-page').addEventListener('scroll', fermerChoix);

  // Rétroliens : sous le texte, les notes qui pointent vers celle-ci (avec la phrase où se trouve le lien).
  const retro = document.createElement('aside');
  retro.className = 'retroliens';
  texte.after(retro);
  const majRetroliens = () => {
    const titreActuel = champTitre.value.replace(/\s+/g, ' ').trim();
    const k = cleTitre(titreActuel);
    const liste = reseau ? retroliens({ id, titre: titreActuel }) : [];
    retro.hidden = !liste.length;
    retro.innerHTML = liste.length ? `<h4>Notes qui pointent ici <span class="compte">${liste.length}</span></h4><ul>${liste.map((n) => {
      const phrase = String(n.details || n.texte_brut || '').split('\n').find((l) => liensDe(l).includes(k)) || '';
      const ctx = texteSimple(phrase);
      return `<li><button type="button" data-retrolien="${echap(n.titre)}">${echap(n.titre)}</button>${ctx ? `<p>${echap(ctx.length > 160 ? ctx.slice(0, 160) + '…' : ctx)}</p>` : ''}</li>`;
    }).join('')}</ul>` : '';
  };
  majRetroliens();
  retro.addEventListener('click', (e) => { const b = e.target.closest('[data-retrolien]'); if (b) suivreLien(b.dataset.retrolien); });

  const surSelection = () => { if (!ouvert) return; garderSelection(); marquerActif(); placerBarre(); if (saisieLien && !chercherLien()) fermerChoix(); };
  document.addEventListener('selectionchange', surSelection);
  voile.querySelector('.ecrivain-page').addEventListener('scroll', () => placerBarre());

  champTitre.addEventListener('input', () => { hauteurTitre(); plusTard(); majRetroliens(); });
  champTitre.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      texte.focus();
      const r = document.createRange(); r.setStart(texte, 0); r.collapse(true);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }
  });

  const fermer = async () => {
    if (!ouvert) return;
    ouvert = null;
    document.removeEventListener('selectionchange', surSelection);
    document.removeEventListener('keydown', echappe, true);
    window.removeEventListener('keydown', clavierLien, true);
    if (envois.size) { etatSauve.textContent = 'Envoi de l\'image…'; await Promise.allSettled([...envois]); }
    await sauver();
    voile.remove();
    document.body.classList.remove('ecrivain-ouvert');
    quandFerme?.();
  };
  const echappe = (e) => {
    if (e.target.closest?.('.champ-lien, .historique-champ')) return;
    const h = voile.querySelector('.historique');
    if (h) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); h.remove(); } return; }
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); fermer(); } };
  document.addEventListener('keydown', echappe, true);
  voile.querySelector('.ecrivain-fin').addEventListener('click', fermer);
  // « En grand » : on enregistre et on referme ici, puis la note s'ouvre dans sa propre fenêtre.
  voile.querySelector('.ecrivain-grand')?.addEventListener('click', async () => { await fermer(); enGrand(); });
  window.addEventListener('beforeunload', () => { if (ouvert) sauver(); });
  // Historique : on enregistre d'abord, pour que « Version actuelle » soit bien ce qui est écrit.
  voile.querySelector('.ecrivain-historique')?.addEventListener('click', async () => {
    if (envois.size) await Promise.allSettled([...envois]);
    await sauver();
    ouvrirHistorique(voile, noteId, dernier, (v) => {
      champTitre.value = v.titre || '';
      hauteurTitre();
      texte.innerHTML = rendreMarkdown(v.details) || '<p><br></p>';
      texte.querySelectorAll('.note-image').forEach(croix);
      dernier = { titre: champTitre.value.replace(/\s+/g, ' ').trim(), details: htmlVersMarkdown(texte) };
      compter();
      etatSauve.textContent = 'Version restaurée';
      restaure?.(v);
    });
  });

  ouvert = { fermer, sauver };
  // Curseur à la fin du texte (ou dans le titre s'il est vide).
  if (!champTitre.value) champTitre.focus();
  else {
    texte.focus();
    const r = document.createRange(); r.selectNodeContents(texte); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  marquerActif();
  return ouvert;
}

/** Ferme l'éditeur ouvert (en enregistrant), par exemple avant d'ouvrir une note liée. */
export async function fermerEcrivain() { if (ouvert) await ouvert.fermer(); }

// ---------- historique des versions (façon Notion / Evernote) ----------
// Les versions sont gardées par la base (table note_versions) : une par jour de modification
// (une session qui passe minuit compte pour une), plus celles gardées à la main (garder_version).
// Restaurer passe par restaurer_version(), qui garde d'abord l'état actuel. Fusionner masque une
// version (masquer_version), ce qu'on peut annuler.

function dateVersion(d) {
  const j = new Date(); j.setHours(0, 0, 0, 0);
  const jour = new Date(d); jour.setHours(0, 0, 0, 0);
  const ecart = Math.round((j - jour) / 864e5);
  const heure = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (ecart === 0) return `Aujourd'hui, ${heure}`;
  if (ecart === 1) return `Hier, ${heure}`;
  const date = d.toLocaleDateString('fr-FR', { weekday: ecart < 7 ? 'long' : undefined, day: 'numeric', month: 'long', year: d.getFullYear() !== j.getFullYear() ? 'numeric' : undefined });
  return `${date.charAt(0).toUpperCase() + date.slice(1)}, ${heure}`;
}

/** Les blocs (paragraphes, titres, listes…) d'un texte Markdown, pour comparer deux versions. */
function blocsMd(md) {
  return String(md || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
}

/** Compare deux versions bloc par bloc : [{ t: 'meme'|'ajout'|'retire', md }]. */
function comparer(avant, apres) {
  const a = blocsMd(avant), b = blocsMd(apres);
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ t: 'meme', md: b[j] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: 'retire', md: a[i++] });
    else out.push({ t: 'ajout', md: b[j++] });
  }
  while (i < n) out.push({ t: 'retire', md: a[i++] });
  while (j < m) out.push({ t: 'ajout', md: b[j++] });
  return out;
}

async function ouvrirHistorique(voile, noteId, actuel, appliquer) {
  voile.querySelector('.historique')?.remove();
  const h = document.createElement('div');
  h.className = 'historique';
  h.setAttribute('role', 'dialog');
  h.setAttribute('aria-label', 'Historique de la note');
  h.innerHTML = `
    <div class="historique-haut">
      <span class="historique-nom">Historique</span>
      <label class="historique-diff"><input type="checkbox" checked> Surligner les changements</label>
      <button type="button" class="historique-fermer" title="Revenir à la note (Échap)">Fermer</button>
    </div>
    <div class="historique-corps">
      <div class="historique-apercu"><p class="discret">Chargement…</p></div>
      <ol class="historique-liste" aria-label="Versions"></ol>
    </div>
    <div class="historique-annonce" hidden></div>`;
  voile.appendChild(h);
  const apercu = h.querySelector('.historique-apercu');
  const liste = h.querySelector('.historique-liste');
  const surligner = h.querySelector('.historique-diff input');
  const annonce = h.querySelector('.historique-annonce');
  h.querySelector('.historique-fermer').addEventListener('click', () => h.remove());

  let versions = [];
  let choisie = 0;
  const nomDe = (v) => (v.id ? (v.nom || dateVersion(v.le)) : 'Version actuelle');

  const charger = async (garderId) => {
    const { data, error } = await client.from('note_versions').select('id, titre, details, le, raison, nom')
      .eq('item_id', noteId).is('supprime_le', null).order('le', { ascending: false }).limit(200);
    if (!h.isConnected) return false;
    if (error) { apercu.innerHTML = `<p class="discret">Historique indisponible : ${echap(error.message)}</p>`; return false; }
    // La version actuelle en tête, puis les anciennes, de la plus récente à la plus ancienne.
    versions = [{ id: null, titre: actuel.titre, details: actuel.details, le: null }, ...data.map((v) => ({ ...v, le: new Date(v.le) }))];
    const k = garderId === undefined ? -1 : versions.findIndex((v) => v.id === garderId);
    choisie = k >= 0 ? k : Math.min(choisie, versions.length - 1);
    dessinerListe();
    montrer();
    return true;
  };

  // Petit message en bas, avec « Annuler » pendant quelques secondes (pas de « Êtes-vous sûr ? »).
  let minuteurAnnonce = null;
  const annoncer = (texte, annuler) => {
    clearTimeout(minuteurAnnonce);
    annonce.innerHTML = `<span>${echap(texte)}</span>${annuler ? '<button type="button">Annuler</button>' : ''}`;
    annonce.hidden = false;
    annonce.querySelector('button')?.addEventListener('click', async () => { annonce.hidden = true; await annuler(); });
    minuteurAnnonce = setTimeout(() => { annonce.hidden = true; }, 8000);
  };

  // Champ de nom en place (garder la version actuelle, ou renommer une version).
  const champNom = (ou, { valeur = '', bouton, quandValide }) => {
    ou.innerHTML = `<span class="historique-champ"><input type="text" maxlength="80" placeholder="Nom (facultatif)" value="${echap(valeur)}"><button type="button" class="historique-valider">${bouton}</button></span>`;
    const champ = ou.querySelector('input');
    const valider = async () => { champ.disabled = true; await quandValide(champ.value.trim()); };
    ou.querySelector('.historique-valider').addEventListener('click', valider);
    champ.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); valider(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); montrer(); }
    });
    champ.focus(); champ.select();
  };

  const renommer = (v) => {
    const ou = apercu.querySelector('.historique-bandeau-nom');
    if (!ou) return;
    champNom(ou, { valeur: v.nom || '', bouton: 'OK', quandValide: async (nom) => {
      const { error } = await client.rpc('renommer_version', { p_version: v.id, p_nom: nom });
      if (error) { alerte(apercu, 'Impossible de renommer : ' + error.message); montrer(); return; }
      await charger(v.id);
    } });
  };

  // Fusionner : « avec la suivante » = cette version disparaît, ses changements rejoignent la plus récente ;
  // « avec la précédente » = la plus ancienne disparaît, ses changements sont rattachés à celle-ci.
  const fusionner = async (k, sens) => {
    const v = versions[k];
    const cible = sens === 'suivante' ? v : versions[k + 1];
    if (!cible?.id) return;
    const { error } = await client.rpc('masquer_version', { p_version: cible.id, p_masquer: true });
    if (error) { alerte(apercu, 'Fusion impossible : ' + error.message); return; }
    // Le nom de la version retirée passe à celle qui reste, si elle n'en a pas.
    const reste = sens === 'suivante' ? versions[k - 1] : v;
    const nomRepris = cible.nom && reste?.id && !reste.nom;
    if (nomRepris) await client.rpc('renommer_version', { p_version: reste.id, p_nom: cible.nom });
    await charger(reste?.id ?? null);
    annoncer(`Versions fusionnées (« ${nomDe(cible)} » retirée).`, async () => {
      if (nomRepris) await client.rpc('renommer_version', { p_version: reste.id, p_nom: '' });
      await client.rpc('masquer_version', { p_version: cible.id, p_masquer: false });
      await charger(cible.id);
    });
  };

  const fermerMenus = () => liste.querySelectorAll('.historique-menu-liste').forEach((m) => m.remove());
  const ouvrirMenu = (k, li) => {
    const deja = li.querySelector('.historique-menu-liste');
    fermerMenus();
    if (deja) return;
    const plusAncienne = versions[k + 1];
    const m = document.createElement('div');
    m.className = 'historique-menu-liste';
    m.setAttribute('role', 'menu');
    m.innerHTML = `
      <button type="button" data-action="renommer">Renommer</button>
      <button type="button" data-action="suivante" title="Cette version disparaît ; ses changements rejoignent la version plus récente">Fusionner avec la suivante</button>
      ${plusAncienne ? '<button type="button" data-action="precedente" title="La version plus ancienne disparaît ; ses changements sont rattachés à celle-ci">Fusionner avec la précédente</button>' : ''}`;
    li.appendChild(m);
    m.addEventListener('click', (e) => {
      const a = e.target.closest('button')?.dataset.action;
      if (!a) return;
      e.stopPropagation();
      fermerMenus();
      if (a === 'renommer') { choisie = k; montrer(); renommer(versions[k]); }
      else fusionner(k, a === 'suivante' ? 'suivante' : 'precedente');
    });
  };

  const montrer = () => {
    const v = versions[choisie];
    if (!v) return;
    const avant = versions[choisie + 1];
    liste.querySelectorAll('li[data-k]').forEach((li) => li.classList.toggle('choisie', Number(li.dataset.k) === choisie));
    let corps;
    if (surligner.checked && avant) {
      corps = comparer(avant.details, v.details).map((x) => {
        const html = rendreMarkdown(x.md);
        return x.t === 'meme' ? html : `<div class="diff-${x.t}">${html}</div>`;
      }).join('');
    } else corps = rendreMarkdown(v.details);
    const titreChange = surligner.checked && avant && (avant.titre || '') !== (v.titre || '');
    apercu.innerHTML = `
      <div class="historique-bandeau">
        <span class="historique-bandeau-nom">${v.id
          ? `<button type="button" class="historique-renommer" title="Donner un nom à cette version">${echap(nomDe(v))}</button>${v.nom ? ` <span class="historique-bandeau-date">${echap(dateVersion(v.le))}</span>` : ''}`
          : 'Version actuelle'}</span>
        ${v.id
          ? '<button type="button" class="historique-restaurer">Restaurer cette version</button>'
          : '<button type="button" class="historique-garder" title="Enregistre tout de suite l\'état actuel comme une version ; la suite part sur une nouvelle version">Garder cette version</button>'}
      </div>
      <article class="article historique-article">
        <h1 class="historique-titre${titreChange ? ' diff-ajout' : ''}">${echap(v.titre || 'Sans titre')}</h1>
        ${titreChange && avant.titre ? `<p class="diff-retire historique-ancien-titre">${echap(avant.titre)}</p>` : ''}
        ${corps || '<p class="discret">(note vide)</p>'}
      </article>`;
    apercu.scrollTop = 0;
    apercu.querySelector('.historique-renommer')?.addEventListener('click', () => renommer(v));
    apercu.querySelector('.historique-garder')?.addEventListener('click', (e) => {
      e.currentTarget.hidden = true;
      champNom(apercu.querySelector('.historique-bandeau-nom'), { bouton: 'Garder', quandValide: async (nom) => {
        const { data: id, error } = await client.rpc('garder_version', { p_item: noteId, p_nom: nom || null });
        if (error) { alerte(apercu, 'Impossible de garder la version : ' + error.message); montrer(); return; }
        await charger(null);
        choisie = 0; montrer();
        annoncer(nom ? `Version « ${nom} » gardée.` : 'Version gardée.', null);
      } });
    });
    apercu.querySelector('.historique-restaurer')?.addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true; b.textContent = 'Restauration…';
      const { data: r, error: err } = await client.rpc('restaurer_version', { p_version: v.id });
      if (err) { b.disabled = false; b.textContent = 'Restaurer cette version'; alerte(apercu, 'Restauration impossible : ' + err.message); return; }
      const ligne = Array.isArray(r) ? r[0] : r;
      h.remove();
      appliquer({ titre: ligne?.titre ?? v.titre, details: ligne?.details ?? v.details });
    });
  };

  const dessinerListe = () => {
    liste.innerHTML = versions.map((v, k) => {
      const mots = nombreDeMots(v.details);
      const avant = versions[k + 1];
      const ecart = avant ? mots - nombreDeMots(avant.details) : 0;
      const detail = [];
      if (v.nom) detail.push(dateVersion(v.le));
      detail.push(`${mots} mot${mots > 1 ? 's' : ''}`);
      if (avant && ecart) detail.push(`${ecart > 0 ? '+' : '−'}${Math.abs(ecart)}`);
      if (v.raison === 'restauration') detail.push('avant une restauration');
      const extrait = texteSimple(v.details).slice(0, 90);
      return `<li data-k="${k}"><button type="button" class="historique-choix" data-k="${k}">
        <span class="historique-date${v.nom ? ' nommee' : ''}">${echap(nomDe(v))}</span>
        <span class="historique-info">${echap(detail.join(' · '))}</span>
        ${extrait ? `<span class="historique-extrait">${echap(extrait)}</span>` : ''}
      </button>${v.id ? `<button type="button" class="historique-menu" data-menu="${k}" title="Renommer, fusionner" aria-label="Plus d'actions">⋯</button>` : ''}</li>`;
    }).join('');
    if (versions.length === 1) liste.insertAdjacentHTML('beforeend', '<li class="historique-vide">Pas encore d\'ancienne version. Une version est gardée chaque jour où tu modifies la note ; « Garder cette version » en crée une tout de suite.</li>');
  };

  liste.addEventListener('click', (e) => {
    const menu = e.target.closest('button[data-menu]');
    if (menu) { e.stopPropagation(); ouvrirMenu(Number(menu.dataset.menu), menu.closest('li')); return; }
    const b = e.target.closest('button.historique-choix');
    if (!b) return;
    fermerMenus();
    choisie = Number(b.dataset.k);
    montrer();
  });
  h.addEventListener('click', (e) => { if (!e.target.closest('.historique-menu-liste, [data-menu]')) fermerMenus(); });
  surligner.addEventListener('change', montrer);
  await charger();
}

function alerte(ou, texte) {
  const p = document.createElement('p');
  p.className = 'historique-erreur';
  p.textContent = texte;
  ou.prepend(p);
}
