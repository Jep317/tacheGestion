// Boutons propres au panneau Windows (appli Electron « MesTaches ») : il se reconnaît à « TachesPanneau/N »
// dans son User-Agent, N = version des boutons qu'il comprend.
// Panneau Windows (appli « MesTaches », version 1.1.2 et suivantes) : un bouton pour masquer le panneau.
// Le panneau intercepte l'ouverture de « taches://masquer » ; Ctrl+Alt+T le rappelle.
export function boutonsPanneau() {
  if (!/TachesPanneau\//.test(navigator.userAgent)) return;
  const masquer = document.createElement('button');
  masquer.className = 'btn-masquer';
  masquer.type = 'button';
  masquer.title = 'Masquer (le raccourci clavier le rappelle)';
  masquer.setAttribute('aria-label', 'Masquer le panneau');
  masquer.textContent = '—';
  masquer.addEventListener('click', () => window.open('taches://masquer'));
  document.body.append(masquer);
  // Cadenas (panneau 2 et suivants) : verrouille ou libère la position du panneau.
  if (/TachesPanneau\/([2-9]|\d\d)/.test(navigator.userAgent)) {
    const verrou = document.createElement('button');
    verrou.className = 'btn-verrou';
    verrou.type = 'button';
    verrou.title = 'Verrouiller / déverrouiller la position';
    verrou.setAttribute('aria-label', 'Verrouiller la position du panneau');
    verrou.addEventListener('click', () => window.open('taches://verrou'));
    document.body.append(verrou);
  }
  // Panneau 3 et suivants : deux boutons, « masquer complètement » (✕) et « réduire » en petite barre (—).
  // En petite barre, le panneau ajoute .reduit au body : on ne montre plus que la barre, sans aucune tâche.
  if (/TachesPanneau\/([3-9]|\d\d)/.test(navigator.userAgent)) {
    masquer.textContent = '✕';
    masquer.title = 'Masquer complètement (le raccourci clavier le rappelle)';
    const reduire = document.createElement('button');
    reduire.className = 'btn-reduire';
    reduire.type = 'button';
    reduire.title = 'Réduire en petite barre';
    reduire.setAttribute('aria-label', 'Réduire le panneau en petite barre');
    reduire.textContent = '—';
    reduire.addEventListener('click', () => window.open('taches://reduire'));
    document.body.append(reduire);
    const barre = document.createElement('div');
    barre.className = 'barre-reduite';
    barre.innerHTML = '<span class="poignee">Tâches</span>' +
      '<button type="button" class="agrandir" title="Agrandir" aria-label="Agrandir le panneau">▢</button>' +
      '<button type="button" class="fermer" title="Masquer complètement" aria-label="Masquer le panneau">✕</button>';
    barre.querySelector('.agrandir').addEventListener('click', () => window.open('taches://agrandir'));
    barre.querySelector('.fermer').addEventListener('click', () => window.open('taches://masquer'));
    // Position verrouillée : la barre ne se déplace plus, un clic sur « Tâches » rouvre le panneau.
    barre.querySelector('.poignee').addEventListener('click', () => {
      if (document.body.classList.contains('verrouille')) window.open('taches://agrandir');
    });
    document.body.append(barre);
    document.body.classList.add('panneau3');
  }
  document.body.classList.add('panneau');
}
