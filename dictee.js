// Dictée longue dans un champ (reconnaissance vocale du navigateur, en français).
// Le navigateur coupe la reconnaissance à chaque pause ; on la relance tant que Jérémie n'a pas retouché le micro
// (ou envoyé), et on met les morceaux bout à bout (joindre, dans logique.js).
import { joindre } from './logique.js?v=5';

const Reconnaissance = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
const SILENCE_MAX = 3 * 60 * 1000; // arrêt tout seul après 3 minutes sans un mot

/** champ : textarea ; bouton : le micro ; message(texte) ; surTexte() après chaque mot reconnu ; surFin() à l'arrêt. */
export function brancherDictee({ champ, bouton, message, surTexte, surFin = () => {} }) {
  let reco = null;
  let voulue = false;
  let acquis = '';
  let derniereParole = 0;
  if (!Reconnaissance) bouton.hidden = true;

  function demarrer() {
    if (!Reconnaissance || reco) return;
    voulue = true;
    acquis = champ.value;
    derniereParole = Date.now();
    bouton.classList.add('ecoute');
    bouton.title = 'Terminer la dictée';
    message('J’écoute… parle aussi longtemps que tu veux, retouche 🎤 pour finir.');
    ecouterMorceau();
  }

  function ecouterMorceau() {
    reco = new Reconnaissance();
    reco.lang = 'fr-FR';
    reco.interimResults = true;
    reco.continuous = false; // plus fiable sur Android (pas de phrases en double) ; la relance fait le reste
    let morceau = '';
    reco.onresult = (ev) => {
      let fini = '', provisoire = '';
      for (const r of ev.results) (r.isFinal ? (fini += r[0].transcript + ' ') : (provisoire += r[0].transcript));
      morceau = (fini + provisoire).trim();
      derniereParole = Date.now();
      champ.value = joindre(acquis, morceau);
      surTexte();
    };
    reco.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed' || ev.error === 'audio-capture') {
        voulue = false;
        message('Dictée impossible : ' + ev.error);
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted' && ev.error !== 'network') {
        message('Dictée : ' + ev.error);
      }
    };
    reco.onend = () => {
      acquis = joindre(acquis, morceau);
      reco = null;
      if (voulue && Date.now() - derniereParole < SILENCE_MAX && !document.hidden) {
        setTimeout(() => { if (voulue && !reco) ecouterMorceau(); }, 150);
        return;
      }
      voulue = false;
      bouton.classList.remove('ecoute');
      bouton.title = 'Dicter';
      champ.value = acquis;
      surFin();
      champ.focus();
    };
    try { reco.start(); } catch { reco = null; voulue = false; bouton.classList.remove('ecoute'); }
  }

  function arreter() { voulue = false; if (reco) reco.stop(); }
  bouton.addEventListener('click', () => (reco ? arreter() : demarrer()));
  return { demarrer, arreter };
}
