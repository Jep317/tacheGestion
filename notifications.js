// Notifications des rappels sur l'ordinateur (panneau Windows ou navigateur ouvert).
// Sur le téléphone, c'est l'appli Android qui notifie : la page web ne le fait pas, pour éviter les doublons.
import { lire, ecrire } from './commun.js?v=1';
import { rappelsAProgrammer } from './logique.js?v=3';

const ICI = typeof window !== 'undefined' && 'Notification' in window && !/Android|iPhone|iPad/i.test(navigator.userAgent);
let minuteurs = [];
let appli = { corps: () => '', ouvrir: () => {} };

/** L'appli dit quoi écrire par défaut (corps(item)) et quoi ouvrir au clic (ouvrir(item, titre)). */
export function brancherNotifications(a) { appli = { ...appli, ...a }; }

export function demanderPermission(ensuite) {
  if (ICI && Notification.permission === 'default') Notification.requestPermission().then(ensuite);
}

function dejaMontres() { try { return JSON.parse(lire('notifies') || '{}'); } catch { return {}; } }

/** Programme les rappels des prochaines 24 h (éléments ouverts seulement, jamais deux fois sur cet appareil). */
export function planifierRappels(items, rappels) {
  minuteurs.forEach(clearTimeout);
  minuteurs = [];
  if (!ICI || Notification.permission !== 'granted') return;
  for (const { r, item, cle, delai } of rappelsAProgrammer(items, rappels, dejaMontres(), Date.now())) {
    minuteurs.push(setTimeout(() => montrer(r, item, cle), delai));
  }
}

function montrer(r, item, cle) {
  const vus = dejaMontres();
  if (vus[cle]) return;
  // on garde la trace une semaine, pour ne jamais montrer deux fois le même rappel sur cet appareil
  const limite = Date.now() - 7 * 86400e3;
  for (const k of Object.keys(vus)) if (vus[k] < limite) delete vus[k];
  vus[cle] = Date.now();
  ecrire('notifies', JSON.stringify(vus));
  const titre = r.titre || (item ? item.titre || item.texte_brut : 'Rappel');
  const corps = r.texte || appli.corps(item);
  try {
    const n = new Notification(titre, { body: corps, tag: cle, icon: 'icons/icon-192.png', requireInteraction: true });
    n.onclick = () => { window.focus(); appli.ouvrir(item, titre); n.close(); };
  } catch { /* notifications refusées par le système */ }
}
