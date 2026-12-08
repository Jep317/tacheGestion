// Petite fenêtre « Ajout rapide » : ouverte par le raccourci clavier du panneau Windows.
// Entrée = Ajouter (à trier : Claude le range), Ctrl+Entrée = Compléter (créé rangé, puis ouvert en entier
// dans le panneau), Tab = change le type (Vrac / Tâche / Note), Échap = ferme et rend la main à l'appli d'avant.
import { sb, lire, ecrire, journal } from './commun.js?v=2';
import { ligneComplete } from './logique.js?v=5';

const PANNEAU = /TachesPanneau\//.test(navigator.userAgent);
const saisie = document.getElementById('saisie');
const aide = document.getElementById('aide');
const boutonsType = [...document.querySelectorAll('[data-type]')];
const AIDE = aide.textContent;
let type = lire('ajout-type') || '';
let envoiEnCours = false;
let minuteurAide;

function choisirType(t) {
  type = t;
  ecrire('ajout-type', t);
  for (const b of boutonsType) b.setAttribute('aria-pressed', String(b.dataset.type === t));
}
choisirType(boutonsType.some((b) => b.dataset.type === type) ? type : '');
for (const b of boutonsType) b.addEventListener('click', () => { choisirType(b.dataset.type); saisie.focus(); });

function message(texte, classe = '', duree = 0) {
  clearTimeout(minuteurAide);
  aide.textContent = texte;
  aide.className = 'aide ' + classe;
  if (duree) minuteurAide = setTimeout(() => { aide.textContent = AIDE; aide.className = 'aide'; }, duree);
}

function fermer() {
  if (PANNEAU) window.open('taches://ajout/fermer');
}

async function envoyer(complet) {
  const texte = saisie.value.trim();
  if (!texte || envoiEnCours) return;
  envoiEnCours = true;
  document.querySelectorAll('.bas button').forEach((b) => (b.disabled = true));
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { message('Connecte-toi d\'abord dans le panneau.', 'erreur'); return; }
    let ligne, id;
    if (complet) {
      ligne = ligneComplete(texte, type || 'tache', 'app');
      const { data, error } = await sb.from('items').insert(ligne).select('id').single();
      if (error) throw error;
      id = data.id;
      await journal(id, 'cree', null, { ...ligne, complete: true }, 'jeremie');
    } else {
      ligne = type ? { texte_brut: texte, source: 'app', type } : { texte_brut: texte, source: 'app' };
      const { data, error } = await sb.from('items').insert(ligne).select('id').single();
      if (error) throw error;
      id = data.id;
      await journal(id, 'cree', null, ligne);
    }
    saisie.value = '';
    if (complet) {
      if (PANNEAU) window.open('taches://ajout/completer/' + encodeURIComponent(id));
      else location.href = './?completer=' + encodeURIComponent(id);
      message(AIDE);
      return;
    }
    message(type === 'note' ? 'Note ajoutée ✓' : 'Ajouté ✓ Claude le rangera.', 'ok', 2500);
    if (PANNEAU) setTimeout(fermer, 700);
  } catch (e) {
    message('Ajout impossible : ' + (e.message || e), 'erreur');
  } finally {
    envoiEnCours = false;
    document.querySelectorAll('.bas button').forEach((b) => (b.disabled = false));
  }
}

document.getElementById('btn-ajouter').addEventListener('click', () => envoyer(false));
document.getElementById('btn-completer').addEventListener('click', () => envoyer(true));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); fermer(); return; }
  if (e.key === 'Tab') {
    e.preventDefault();
    const i = boutonsType.findIndex((b) => b.dataset.type === type);
    const n = boutonsType.length;
    choisirType(boutonsType[(i + (e.shiftKey ? n - 1 : 1)) % n].dataset.type);
    return;
  }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); envoyer(true); return; }
  if (e.key === 'Enter' && !e.shiftKey && e.target === saisie) { e.preventDefault(); envoyer(false); }
});

// Appelé par le panneau à chaque ouverture : curseur dans le champ (le texte pas encore envoyé reste là).
window.__ouvrir = () => { saisie.focus(); saisie.select(); if (aide.classList.contains('erreur')) message(AIDE); };
saisie.focus();
