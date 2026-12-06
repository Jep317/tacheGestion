// Sujets (colonne items.projet) : Claude les crée en rangeant ; ici Jérémie peut les corriger
// (changer le sujet d'un élément, renommer, fusionner, supprimer) depuis la fenêtre « Sujets ».
import { sb, $, ecrire, toast } from './commun.js?v=1';
import { echap, cleProjet } from './logique.js?v=3';

/** `etat` = état de l'appli (items, projet choisi) ; `estNote(i)` ; `recharger()` relit la liste. */
export function brancherSujets({ etat, estNote, recharger }) {
  /** Tous les projets des éléments en cours (tâches et notes), quel que soit l'onglet. */
  function tousLesProjets() {
    const vus = new Map();
    for (const i of etat.items) {
      const cle = cleProjet(i.projet);
      if (!cle) continue;
      const p = vus.get(cle) || { cle, nom: i.projet.trim(), taches: 0, notes: 0 };
      if (estNote(i)) p.notes++; else p.taches++;
      vus.set(cle, p);
    }
    return [...vus.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  }
  function majListeProjets() {
    $('#projets-connus').innerHTML = tousLesProjets().map((p) => `<option value="${echap(p.nom)}"></option>`).join('');
  }

  /** Change le nom de projet d'un ensemble d'éléments, avec une ligne de journal pour chacun. */
  async function poserProjet(items, nom, action) {
    if (!items.length) return true;
    const { error } = await sb.from('items').update({ projet: nom }).in('id', items.map((i) => i.id));
    if (error) { toast('Modification impossible : ' + error.message); recharger(); return false; }
    await sb.from('journal').insert(items.map((i) => ({ item_id: i.id, action, avant: { projet: i.projet ?? null }, apres: { projet: nom }, par: 'jeremie' }))); // une ligne par élément, en un seul envoi
    return true;
  }

  async function changerProjet(item, saisi) {
    let nom = saisi.trim().replace(/\s+/g, ' ') || null;
    // Même projet qu'un existant (casse près) : on reprend son nom exact pour ne pas créer un doublon.
    const existant = nom && tousLesProjets().find((p) => p.cle === cleProjet(nom));
    if (existant) nom = existant.nom;
    if ((nom || null) === ((item.projet || '').trim() || null)) return;
    if (item.groupe && cleProjet(nom) !== cleProjet(item.projet)) {
      await sb.from('items').update({ groupe: null }).eq('id', item.id);
    }
    if (await poserProjet([item], nom, 'projet_change')) {
      toast(nom ? 'Sujet : « ' + nom + ' ».' : 'Retiré de son sujet.');
      recharger();
    }
  }

  function afficherGestionProjets() {
    const projets = tousLesProjets();
    const compte = (p) => [p.taches && `${p.taches} tâche${p.taches > 1 ? 's' : ''}`, p.notes && `${p.notes} note${p.notes > 1 ? 's' : ''}`].filter(Boolean).join(', ');
    $('#liste-projets').innerHTML = projets.length ? projets.map((p) => `
      <li>
        <input value="${echap(p.nom)}" maxlength="60" aria-label="Nom du sujet" data-renommer-projet="${echap(p.cle)}">
        <span class="discret petit compte-projet">${compte(p)}</span>
        <button class="rond petit" data-retirer-projet="${echap(p.cle)}" aria-label="Supprimer le sujet" title="Supprimer le sujet">✕</button>
      </li>`).join('') : '<li class="discret">Aucun sujet pour l\'instant.</li>';
  }
  function ouvrirGestionProjets() { afficherGestionProjets(); $('#dlg-projets').hidden = false; }
  function fermerGestionProjets() { $('#dlg-projets').hidden = true; }

  async function renommerProjet(cle, saisi) {
    const nom = saisi.trim().replace(/\s+/g, ' ');
    const p = tousLesProjets().find((x) => x.cle === cle);
    if (!p || !nom || nom === p.nom) { afficherGestionProjets(); return; }
    const cible = tousLesProjets().find((x) => x.cle === cleProjet(nom) && x.cle !== cle);
    if (cible && !confirm(`« ${cible.nom} » existe déjà. Fusionner « ${p.nom} » dedans ?`)) { afficherGestionProjets(); return; }
    const nomFinal = cible ? cible.nom : nom;
    const items = etat.items.filter((i) => cleProjet(i.projet) === cle);
    if (!(await poserProjet(items, nomFinal, cible ? 'projet_fusionne' : 'projet_renomme'))) return;
    if (etat.projet === cle) { etat.projet = cleProjet(nomFinal); ecrire('projet', etat.projet); }
    toast(cible ? `Fusionné dans « ${nomFinal} ».` : `Renommé en « ${nomFinal} ».`);
    recharger();
  }

  async function retirerProjet(cle) {
    const p = tousLesProjets().find((x) => x.cle === cle);
    if (!p) return;
    const msg = `Supprimer le sujet « ${p.nom} » ? Ses éléments restent dans ta liste, sans sujet.`
      + (p.notes ? ' Claude rangera les notes dans un autre sujet au prochain tri.' : '');
    if (!confirm(msg)) return;
    const items = etat.items.filter((i) => cleProjet(i.projet) === cle);
    if (!(await poserProjet(items, null, 'projet_supprime'))) return;
    if (etat.projet === cle) { etat.projet = ''; ecrire('projet', ''); }
    toast(`Sujet « ${p.nom} » supprimé.`);
    recharger();
  }

  $('#liste-projets').addEventListener('change', (e) => {
    const c = e.target.closest('[data-renommer-projet]');
    if (c) renommerProjet(c.dataset.renommerProjet, c.value);
  });
  $('#liste-projets').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-renommer-projet]')) e.target.blur();
  });
  $('#liste-projets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-retirer-projet]');
    if (b) retirerProjet(b.dataset.retirerProjet);
  });
  $('#btn-fermer-projets').addEventListener('click', fermerGestionProjets);
  $('#dlg-projets').addEventListener('click', (e) => { if (e.target.id === 'dlg-projets') fermerGestionProjets(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#dlg-projets').hidden) fermerGestionProjets(); });

  return { tousLesProjets, majListeProjets, changerProjet, afficherGestionProjets, ouvrirGestionProjets };
}
