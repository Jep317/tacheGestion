// Ce que l'appli (app.js) et la Carte (carte.js) partagent et qui touche au navigateur :
// le client Supabase, le stockage local, le message en bas de l'écran, le journal.
// (La logique pure, sans navigateur, est dans logique.js.)
import { createClient } from './vendor/supabase-js-2.45.4.js';
import { SUPABASE_URL, SUPABASE_KEY, MODE } from './config.js';
import { creerClientLocal } from './local.js?v=1';
import { echap } from './logique.js?v=5';

/** Version travail : servie par le serveur local du PC du travail, données sur ce PC seulement (voir travail/). */
export const TRAVAIL = MODE === 'travail';
export const sb = TRAVAIL ? creerClientLocal() : createClient(SUPABASE_URL, SUPABASE_KEY);
if (TRAVAIL && typeof document !== 'undefined') document.documentElement.classList.add('mode-travail');
export const $ = (s) => document.querySelector(s);

/** Réglage gardé sur cet appareil (clé préfixée « taches. »). */
export function lire(cle) { try { return localStorage.getItem('taches.' + cle); } catch { return null; } }
export function ecrire(cle, v) { try { localStorage.setItem('taches.' + cle, v); } catch { /* navigation privée */ } }

/** Message en bas de l'écran, avec un bouton facultatif { nom, faire } (« Annuler »). */
let minuteurToast;
export function toast(texte, action, { duree = action ? 6000 : 3000 } = {}) {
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
  minuteurToast = setTimeout(() => (el.hidden = true), duree);
}

/** Inscrit une action au journal (lu par le tri de Claude et la maintenance : par = 'appli' pour un
 *  changement fait par l'appli, 'jeremie' pour un choix explicite de Jérémie, comme un glisser-déposer).
 *  C'est le seul endroit des applis web qui écrit dans le journal. */
export async function journal(item_id, action, avant = null, apres = null, par = 'appli') {
  return sb.from('journal').insert({ item_id, action, avant, apres, par });
}
/** Plusieurs lignes de journal en un seul envoi : [{ item_id, action, avant, apres }], même `par` pour toutes. */
export async function journalPlusieurs(lignes, par = 'appli') {
  if (!lignes.length) return { error: null };
  return sb.from('journal').insert(lignes.map(({ item_id, action, avant = null, apres = null }) => ({ item_id, action, avant, apres, par })));
}
