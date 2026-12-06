// Glisser-déposer des tâches dans la liste : changer d'horizon ou d'ordre.
// Souris : on attrape une tâche et on la fait glisser. Téléphone : appui long, puis on glisse.
// Lâchée sur le titre d'une section (même repliée), elle va en tête de cette section.
const $ = (s) => document.querySelector(s);
let glisse = null; // { item, el, x0, y0, actif, tactile, minuteur, fantome, repere, cible, recharger, ouvrirMinuteur }
let appli = null;

/** Pendant un glisser, l'appli ne redessine pas la liste sous le doigt : elle demande un rechargement au lâcher. */
export function glisseEnCours() { return !!glisse; }
export function rechargerApres() { if (glisse) glisse.recharger = true; }

/**
 * actif() : le glisser est-il permis (pas en mode fond d'écran) ; item(id) : la tâche d'une ligne ;
 * deposer(item, { horizon, avant | enTete | fin }) ; recharger() : relire la liste.
 */
export function brancherGlisser(a) { appli = a; }


document.addEventListener('pointerdown', (e) => {
  if (!appli || !appli.actif() || glisse || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const el = e.target.closest('#vue-liste .horizon:not(.a-trier) > .items > .item');
  if (!el || e.target.closest('button, input, select, textarea, a, label, .details')) return;
  const item = appli.item(el.dataset.id);
  if (!item || item.etat === 'a_trier') return;
  glisse = { item, el, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, actif: false, tactile: e.pointerType !== 'mouse', id: e.pointerId };
  if (glisse.tactile) glisse.minuteur = setTimeout(() => commencerGlisse(), 420);
});

function commencerGlisse() {
  const g = glisse;
  if (!g || g.actif) return;
  g.actif = true;
  const r = g.el.getBoundingClientRect();
  g.dx = g.x0 - r.left;
  g.dy = g.y0 - r.top;
  g.fantome = g.el.cloneNode(true);
  g.fantome.classList.add('fantome');
  g.fantome.style.width = r.width + 'px';
  document.body.append(g.fantome);
  g.repere = document.createElement('li');
  g.repere.className = 'repere';
  g.el.classList.add('glisse-origine');
  document.body.classList.add('glisse-en-cours');
  window.getSelection?.()?.removeAllRanges();
  if (g.tactile) navigator.vibrate?.(15);
  bougerGlisse();
  defilerAuto();
}

function annulerGlisse() {
  const g = glisse;
  if (!g) return;
  clearTimeout(g.minuteur);
  clearTimeout(g.ouvrirMinuteur);
  g.fantome?.remove();
  g.repere?.remove();
  g.el.classList.remove('glisse-origine');
  document.querySelectorAll('.horizon.cible').forEach((d) => d.classList.remove('cible'));
  document.body.classList.remove('glisse-en-cours');
  glisse = null;
  if (g.recharger) appli.recharger();
}

/** Où la tâche tomberait : { horizon, avant (id) | enTete | fin }. Place le repère. */
function bougerGlisse() {
  const g = glisse;
  g.fantome.style.transform = `translate(${g.x - g.dx}px, ${g.y - g.dy}px)`;
  const sous = document.elementFromPoint(g.x, g.y);
  const details = sous?.closest('#vue-liste details.horizon[data-section]:not(.a-trier)');
  document.querySelectorAll('.horizon.cible').forEach((d) => { if (d !== details) d.classList.remove('cible'); });
  if (!details) { g.repere.remove(); g.cible = null; clearTimeout(g.ouvrirMinuteur); g.surTitre = null; return; }
  const horizon = details.dataset.section;
  const ul = details.querySelector(':scope > .items');
  const surTitre = !!sous.closest('summary') || !details.open || !ul;
  if (surTitre) {
    g.repere.remove();
    details.classList.add('cible');
    g.cible = { horizon, enTete: true };
    // Rester un instant sur une section repliée l'ouvre, pour choisir la place exacte.
    if (!details.open && g.surTitre !== details) {
      clearTimeout(g.ouvrirMinuteur);
      g.ouvrirMinuteur = setTimeout(() => { if (glisse === g) { details.open = true; bougerGlisse(); } }, 700);
    }
    g.surTitre = details;
    return;
  }
  clearTimeout(g.ouvrirMinuteur);
  g.surTitre = null;
  details.classList.remove('cible');
  const cartes = [...ul.querySelectorAll(':scope > .item')].filter((c) => c !== g.el);
  const suivante = cartes.find((c) => { const r = c.getBoundingClientRect(); return g.y < r.top + r.height / 2; });
  if (suivante) {
    if (g.repere.nextElementSibling !== suivante) ul.insertBefore(g.repere, suivante);
    g.cible = { horizon, avant: suivante.dataset.id };
  } else {
    if (g.repere.parentNode !== ul || g.repere.nextElementSibling) ul.append(g.repere);
    g.cible = { horizon, fin: true };
  }
}

// Près du haut ou du bas de l'écran, la liste défile toute seule.
function defilerAuto() {
  const g = glisse;
  if (!g || !g.actif) return;
  const haut = ($('.entete')?.getBoundingClientRect().bottom || 0) + 50;
  const bas = ($('#form-ajout')?.getBoundingClientRect().top || innerHeight) - 50;
  const v = g.y < haut ? -Math.min(18, (haut - g.y) / 3 + 2) : g.y > bas ? Math.min(18, (g.y - bas) / 3 + 2) : 0;
  if (v) { scrollBy(0, v); bougerGlisse(); }
  requestAnimationFrame(defilerAuto);
}

document.addEventListener('pointermove', (e) => {
  const g = glisse;
  if (!g || e.pointerId !== g.id) return;
  g.x = e.clientX;
  g.y = e.clientY;
  if (!g.actif) {
    const loin = Math.hypot(g.x - g.x0, g.y - g.y0);
    if (g.tactile ? loin > 10 : loin > 6) {
      if (g.tactile) annulerGlisse(); // le doigt bouge avant l'appui long : c'est un défilement
      else commencerGlisse();
    }
    return;
  }
  bougerGlisse();
});
// Une fois l'appui long passé, le doigt fait glisser la tâche au lieu de faire défiler la page.
document.addEventListener('touchmove', (e) => { if (glisse?.actif) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', (e) => { if (glisse) e.preventDefault(); });
document.addEventListener('pointercancel', (e) => { if (glisse && e.pointerId === glisse.id) annulerGlisse(); });
document.addEventListener('pointerup', (e) => {
  const g = glisse;
  if (!g || e.pointerId !== g.id) return;
  if (!g.actif) { annulerGlisse(); return; }
  const cible = g.cible;
  // Le relâchement ne doit pas ouvrir la fiche de la tâche.
  const bloquer = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
  document.addEventListener('click', bloquer, { capture: true, once: true });
  setTimeout(() => document.removeEventListener('click', bloquer, { capture: true }), 50);
  g.recharger = false;
  annulerGlisse();
  if (cible) appli.deposer(g.item, cible);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && glisse) annulerGlisse(); });

