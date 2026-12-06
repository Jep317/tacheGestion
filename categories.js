// Catégories choisies par Jérémie (table categories) : couleurs et fenêtre de gestion
// (ajouter, renommer, monter, supprimer). L'état est partagé avec app.js.
import { sb, $, toast, journal } from './commun.js?v=1';
import { echap } from './logique.js?v=2';

const COULEURS = 8; // teintes définies dans style.css (--c0 … --c7)

/** Branche la fenêtre « Catégories ». `etat` est l'état de l'appli (categories, items) ;
 *  `recharger()` relit la liste après un changement. */
export function brancherCategories({ etat, recharger }) {
  function categorie(id) { return etat.categories.find((c) => c.id === id); }
  function couleur(id) { return Math.max(0, etat.categories.findIndex((c) => c.id === id)) % COULEURS; }

  function afficherGestion() {
    const cats = etat.categories;
    const compte = (id) => etat.items.filter((i) => i.categorie_id === id).length;
    $('#liste-categories').innerHTML = cats.length ? cats.map((c, n) => `
      <li data-cat="${c.id}">
        <span class="pastille c${couleur(c.id)}"></span>
        <input value="${echap(c.nom)}" maxlength="40" aria-label="Nom de la catégorie" data-renommer="${c.id}">
        <span class="discret petit" title="Éléments en cours">${compte(c.id) || ''}</span>
        <button class="rond petit" data-monter="${c.id}" ${n === 0 ? 'disabled' : ''} aria-label="Monter" title="Monter">↑</button>
        <button class="rond petit" data-supprimer="${c.id}" aria-label="Supprimer" title="Supprimer">✕</button>
      </li>`).join('') : '<li class="discret">Aucune catégorie pour l\'instant.</li>';
  }

  function ouvrirGestion() {
    afficherGestion();
    $('#dlg-categories').hidden = false;
  }
  function fermerGestion() { $('#dlg-categories').hidden = true; }

  async function ajouterCategorie(nom) {
    nom = nom.trim();
    if (!nom) return false;
    if (etat.categories.some((c) => c.nom.toLowerCase() === nom.toLowerCase())) { toast('Cette catégorie existe déjà.'); return false; }
    const ordre = Math.max(0, ...etat.categories.map((c) => c.ordre)) + 1;
    const { error } = await sb.from('categories').insert({ nom, ordre });
    if (error) { toast('Ajout impossible : ' + error.message); return false; }
    await journal(null, 'categorie_creee', null, { nom });
    await recharger();
    return true;
  }

  async function renommerCategorie(id, nom) {
    const c = categorie(id);
    nom = nom.trim();
    if (!c || !nom || nom === c.nom) { afficherGestion(); return; }
    const { error } = await sb.from('categories').update({ nom }).eq('id', id);
    if (error) { toast(/duplicate|unique/i.test(error.message) ? 'Ce nom est déjà pris.' : 'Renommage impossible : ' + error.message); afficherGestion(); return; }
    await journal(null, 'categorie_renommee', { nom: c.nom }, { nom });
    toast('Renommée en « ' + nom + ' ».');
    recharger();
  }

  async function monterCategorie(id) {
    const cats = [...etat.categories];
    const n = cats.findIndex((c) => c.id === id);
    if (n <= 0) return;
    [cats[n - 1], cats[n]] = [cats[n], cats[n - 1]];
    const res = await Promise.all(cats.map((c, k) => (c.ordre === k + 1 ? null : sb.from('categories').update({ ordre: k + 1 }).eq('id', c.id))));
    const err = res.find((r) => r && r.error);
    if (err) toast('Modification impossible : ' + err.error.message);
    recharger();
  }

  async function supprimerCategorie(id) {
    const c = categorie(id);
    if (!c) return;
    const n = etat.items.filter((i) => i.categorie_id === id).length;
    const msg = n
      ? `Supprimer « ${c.nom} » ? Ses ${n} élément(s) restent dans ta liste, sans catégorie : Claude les reclassera.`
      : `Supprimer « ${c.nom} » ?`;
    if (!confirm(msg)) return;
    const { error } = await sb.from('categories').delete().eq('id', id);
    if (error) { toast('Suppression impossible : ' + error.message); return; }
    await journal(null, 'categorie_supprimee', { nom: c.nom, elements: n }, null);
    toast('« ' + c.nom + ' » supprimée.');
    recharger();
  }

  // Fenêtre « Catégories »
  $('#form-categorie').addEventListener('submit', async (e) => {
    e.preventDefault();
    const champ = $('#nouvelle-categorie');
    if (await ajouterCategorie(champ.value)) { champ.value = ''; champ.focus(); }
  });
  $('#liste-categories').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.monter) monterCategorie(b.dataset.monter);
    if (b.dataset.supprimer) supprimerCategorie(b.dataset.supprimer);
  });
  $('#liste-categories').addEventListener('change', (e) => {
    const c = e.target.closest('[data-renommer]');
    if (c) renommerCategorie(c.dataset.renommer, c.value);
  });
  $('#liste-categories').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-renommer]')) e.target.blur();
  });
  $('#btn-fermer-categories').addEventListener('click', fermerGestion);
  $('#dlg-categories').addEventListener('click', (e) => { if (e.target.id === 'dlg-categories') fermerGestion(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#dlg-categories').hidden) fermerGestion(); });

  return { categorie, couleur, afficherGestion, ouvrirGestion };
}
