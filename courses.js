// Checklists (table checklist, une ligne = { id, item_id, texte, coche, ordre }) et liste de courses
// (la tâche spéciale « 🛒 Courses », dont les articles sont les lignes de sa checklist).
// L'état est partagé avec app.js ; les actions de app.js arrivent par brancherCourses({...}).
import { sb, $, toast } from './commun.js?v=2';
import { echap } from './logique.js?v=5';

/** Découpe un texte collé ou dicté en lignes : une par retour à la ligne, point-virgule ou virgule. */
export function decouperLignes(texte) {
  return texte.split(/[\n;,]+/).map((t) => t.trim()).filter(Boolean).map((t) => t.slice(0, 200));
}

export function brancherCourses({ etat, afficher, recharger, saisie, peutAvoirSousTache, ajouterSousTache }) {
  // ---------- checklist (réutilisable : table checklist, une ligne = { id, item_id, texte, coche, ordre }) ----------
  function lignesChecklist(itemId) { return etat.checklist.get(itemId) || []; }

  async function ajouterLignesChecklist(itemId, texte) {
    const textes = decouperLignes(texte);
    if (!textes.length) return false;
    const depart = Math.max(0, ...lignesChecklist(itemId).map((l) => l.ordre)) + 1;
    const { error } = await sb.from('checklist').insert(textes.map((t, n) => ({ item_id: itemId, texte: t, ordre: depart + n })));
    if (error) { toast('Ajout impossible : ' + error.message); return false; }
    await recharger();
    return true;
  }

  async function cocherLigne(ligneId, coche) {
    for (const lignes of etat.checklist.values()) {
      const l = lignes.find((x) => x.id === ligneId);
      if (l) l.coche = coche;
    }
    afficher(); // tout de suite, sans attendre le serveur
    const { error } = await sb.from('checklist').update({ coche }).eq('id', ligneId);
    if (error) { toast('Modification impossible : ' + error.message); recharger(); }
  }

  // ---------- liste de courses (tâche spéciale, ses articles = lignes de sa checklist) ----------
  const DELAI_ACHETE = 4000; // un article coché disparaît au bout de 4 secondes (le temps de se rattraper)
  const effacements = new Map(); // ligne id -> minuteur
  function articlesCourses() { return etat.courses ? lignesChecklist(etat.courses.id) : []; }

  /** Programme la disparition des articles cochés (y compris ceux cochés sur un autre appareil). */
  function programmerEffacements() {
    for (const l of articlesCourses()) {
      if (l.coche && !effacements.has(l.id)) {
        effacements.set(l.id, setTimeout(async () => {
          effacements.delete(l.id);
          const encore = articlesCourses().find((x) => x.id === l.id);
          if (!encore || !encore.coche) return;
          await sb.from('checklist').delete().eq('id', l.id).eq('coche', true);
          recharger();
        }, DELAI_ACHETE));
      } else if (!l.coche && effacements.has(l.id)) {
        clearTimeout(effacements.get(l.id));
        effacements.delete(l.id);
      }
    }
  }

  async function ajouterArticles(texte, vocal = false) {
    if (!etat.courses) { toast('Liste de courses introuvable.'); return false; }
    // En dictée, « du lait et du pain » donne deux articles.
    if (vocal) texte = texte.replace(/\s+(et|puis)\s+/gi, ',');
    const deja = new Set(articlesCourses().filter((l) => !l.coche).map((l) => l.texte.toLowerCase()));
    const nouveaux = decouperLignes(texte).filter((t) => !deja.has(t.toLowerCase()));
    if (!nouveaux.length) { toast('Déjà dans la liste.'); return true; }
    return ajouterLignesChecklist(etat.courses.id, nouveaux.join('\n'));
  }

  function afficherCourses() {
    const lignes = articlesCourses();
    const restants = lignes.filter((l) => !l.coche).length;
    if (articleEdite && !lignes.some((l) => l.id === articleEdite)) articleEdite = null;
    $('#liste-courses').innerHTML = lignes.length
      ? lignes.map((l) => l.id === articleEdite
        ? `<li class="edition"><form data-article-form="${l.id}">
            <input data-garder="article-${l.id}" data-article-champ="${l.id}" value="${echap(l.texte)}" maxlength="200" autocomplete="off" enterkeyhint="done" aria-label="Nom de l'article">
            <button type="submit" class="mini" aria-label="Enregistrer" title="Enregistrer (Entrée)">✓</button>
            <button type="button" class="mini" data-article-annuler aria-label="Annuler" title="Annuler (Échap)">✕</button>
            <button type="button" class="mini" data-article-retirer="${l.id}" aria-label="Retirer de la liste" title="Retirer de la liste">🗑</button>
          </form></li>`
        : `<li class="${l.coche ? 'coche' : ''}"><label>
          <input type="checkbox" data-check-coche="${l.id}" ${l.coche ? 'checked' : ''}>
          <span data-article-texte="${l.id}">${echap(l.texte)}</span></label>
          <button type="button" class="mini article-modifier" data-article-modifier="${l.id}" aria-label="Modifier" title="Modifier (ou appui long sur l'article)">✏️</button></li>`).join('')
      : '<li class="vide">La liste est vide. Ajoute un article en bas.</li>';
    const onglet = document.querySelector('[data-vue="courses"]');
    if (onglet) onglet.textContent = '🛒 Courses' + (restants ? ` ${restants}` : '');
    afficherSuggestions();
    programmerEffacements();
  }

  // Modifier un article : ✏️ à droite (au survol sur ordinateur) ou appui long sur l'article (téléphone).
  let articleEdite = null;
  function editerArticle(id) {
    articleEdite = id;
    afficherCourses();
    const c = document.querySelector(`[data-article-champ="${id}"]`);
    if (c) { c.focus(); c.setSelectionRange(c.value.length, c.value.length); }
  }
  async function enregistrerArticle(id, brut) {
    const l = articlesCourses().find((x) => x.id === id);
    articleEdite = null;
    const texte = (brut || '').trim().slice(0, 200);
    if (!l || !texte || texte === l.texte) { afficherCourses(); return; }
    const avant = l.texte;
    l.texte = texte;
    afficherCourses();
    const { error } = await sb.from('checklist').update({ texte }).eq('id', id);
    if (error) { l.texte = avant; toast('Modification impossible : ' + error.message); }
    recharger();
  }
  async function retirerArticle(id) {
    articleEdite = null;
    for (const lignes of etat.checklist.values()) {
      const n = lignes.findIndex((x) => x.id === id);
      if (n >= 0) lignes.splice(n, 1);
    }
    afficherCourses();
    await supprimerLigne(id);
  }

  /** Articles déjà achetés qui ne sont pas dans la liste, filtrés par ce qu'on tape. */
  function afficherSuggestions() {
    const zone = $('#suggestions');
    if (etat.vue !== 'courses') { zone.innerHTML = ''; return; }
    const q = saisie().trim().toLowerCase();
    const dedans = new Set(articlesCourses().filter((l) => !l.coche).map((l) => l.texte.toLowerCase()));
    const proposes = etat.articles
      .filter((a) => !dedans.has(a.nom.toLowerCase()) && (!q || a.nom.toLowerCase().includes(q)))
      .sort((a, b) => q ? (b.nom.toLowerCase().startsWith(q) - a.nom.toLowerCase().startsWith(q)) || b.fois - a.fois : 0)
      .slice(0, q ? 6 : 10);
    zone.innerHTML = proposes.length
      ? `<span class="discret petit">${q ? 'Déjà achetés :' : 'Souvent achetés :'}</span>` +
        proposes.map((a) => `<button type="button" data-article="${echap(a.nom)}">＋ ${echap(a.nom)}</button>`).join('')
      : '';
  }

  async function supprimerLigne(ligneId) {
    const { error } = await sb.from('checklist').delete().eq('id', ligneId);
    if (error) toast('Suppression impossible : ' + error.message);
    recharger();
  }

  async function supprimerLignesCochees(itemId) {
    const { error } = await sb.from('checklist').delete().eq('item_id', itemId).eq('coche', true);
    if (error) toast('Suppression impossible : ' + error.message);
    recharger();
  }

  /** Transforme une ligne de checklist en vraie sous-tâche. */
  async function promouvoirLigne(ligneId) {
    let ligne;
    for (const lignes of etat.checklist.values()) ligne = ligne || lignes.find((x) => x.id === ligneId);
    const parent = ligne && etat.items.find((i) => i.id === ligne.item_id);
    if (!parent) return;
    if (!peutAvoirSousTache(parent)) { toast('Trois niveaux de sous-tâches au maximum.'); return; }
    if (await ajouterSousTache(parent, ligne.texte)) {
      await sb.from('checklist').delete().eq('id', ligneId);
      toast('« ' + ligne.texte + ' » est devenue une sous-tâche.');
      recharger();
    }
  }

  /** HTML de la checklist d'un élément, avec ajout rapide (plusieurs lignes d'un coup). */
  function afficherChecklist(itemId, { formulaire = true, annuler = '' } = {}) {
    const lignes = lignesChecklist(itemId);
    const promouvable = (() => { const i = etat.items.find((x) => x.id === itemId); return !!i && peutAvoirSousTache(i); })();
    return `<div class="bloc checklist">
      <div class="bloc-titre">Checklist${lignes.length ? ` <span class="compte">${lignes.filter((l) => l.coche).length}/${lignes.length}</span>` : ''}</div>
      ${lignes.length ? `<ul class="lignes">${lignes.map((l) => `<li class="${l.coche ? 'coche' : ''}">
        <label><input type="checkbox" data-check-coche="${l.id}" ${l.coche ? 'checked' : ''}><span class="check-texte" data-check-texte="${l.id}">${echap(l.texte)}</span></label>
        ${promouvable ? `<button type="button" class="mini" data-check-promouvoir="${l.id}" title="En faire une sous-tâche (ou appui long sur la ligne)" aria-label="En faire une sous-tâche">⤴</button>` : ''}
        <button type="button" class="mini" data-check-suppr="${l.id}" title="Supprimer" aria-label="Supprimer">✕</button>
      </li>`).join('')}</ul>` : ''}
      ${formulaire ? `<form class="mini-ajout" data-ajout-check="${itemId}">
        <input data-garder="check-${itemId}" placeholder="Nouvelle ligne (virgule pour plusieurs)" autocomplete="off" enterkeyhint="done">
        <button type="submit" class="mini" aria-label="Ajouter">＋</button>${annuler}
      </form>` : ''}
      ${lignes.some((l) => l.coche) ? `<button type="button" class="lien petit" data-check-vider="${itemId}">Retirer les lignes cochées</button>` : ''}
    </div>`;
  }

  function annulerEdition() { articleEdite = null; afficherCourses(); }

  // Article de courses en cours de modification : Entrée / ✓ enregistre, Échap / ✕ annule, cliquer ailleurs enregistre.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-article-modifier], [data-article-annuler], [data-article-retirer]');
    if (!b) return;
    e.preventDefault();
    if (b.dataset.articleModifier) editerArticle(b.dataset.articleModifier);
    else if (b.dataset.articleRetirer) retirerArticle(b.dataset.articleRetirer);
    else annulerEdition();
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-article-form]');
    if (!f) return;
    e.preventDefault();
    enregistrerArticle(f.dataset.articleForm, f.querySelector('input').value);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !e.target.closest('[data-article-champ]')) return;
    e.preventDefault();
    e.stopPropagation();
    annulerEdition();
  }, true);
  document.addEventListener('focusout', (e) => {
    const c = e.target.closest?.('[data-article-champ]');
    if (!c) return;
    // Le focus part vers ✓ / ✕ / 🗑 du même article : ces boutons s'en occupent.
    if (e.relatedTarget && c.form && c.form.contains(e.relatedTarget)) return;
    setTimeout(() => { if (c.isConnected && articleEdite === c.dataset.articleChamp) enregistrerArticle(c.dataset.articleChamp, c.value); }, 0);
  });

  return {
    lignesChecklist, ajouterLignesChecklist, cocherLigne, ajouterArticles, afficherCourses, editerArticle,
    afficherSuggestions, supprimerLigne, supprimerLignesCochees, promouvoirLigne, afficherChecklist,
  };
}
