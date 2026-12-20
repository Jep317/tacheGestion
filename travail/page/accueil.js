// Page « Version travail » : l'état du serveur local et ce qui reste à faire.
// Hors du PC du travail (par exemple sur GitHub Pages), elle dit seulement qu'elle ne s'ouvre que là-bas.
const LOCAL = ['127.0.0.1', 'localhost'].includes(location.hostname);
const $ = (s) => document.querySelector(s);

async function afficher() {
  if (!LOCAL) { $('#hors-pc').hidden = false; return; }
  $('#sur-pc').hidden = false;
  $('#lien-web').href = `https://jep317.github.io/tacheGestion/?travail=${location.port || 80}`;
  try {
    const rep = await fetch('../api/infos', { headers: { 'X-Taches': 'travail' } });
    const i = await rep.json();
    if (!rep.ok) throw new Error(i.error?.message || rep.status);
    $('#e-version').textContent = i.version;
    $('#e-dossier').textContent = i.dossier;
    $('#e-elements').textContent = `${i.elements.ouverts} ouverts, ${i.elements.total} en tout`;
    $('#e-base').textContent = `${i.migrations} fichiers SQL appliqués (dernier : ${i.derniere_migration})`;
    $('#e-polarion').textContent = i.connecteurs.polarion.etat;
    $('#e-github').textContent = i.connecteurs.github.etat;
  } catch (e) {
    $('#e-version').textContent = 'Serveur local injoignable : ' + e.message;
  }
}
afficher();
