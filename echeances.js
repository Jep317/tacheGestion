// Échéance, répétition et rappels d'un élément : le bloc « Planifier » de la fiche, ses réglages,
// et l'étiquette de date dans la liste. Le calcul des dates est dans logique.js (testé).
import { sb, toast } from './commun.js?v=1';
import { echap, aujourdhui, isoJour, dateDe, jourSemaine, ajouterJours, heureCourte, minutesDe, UNITES, texteRecurrence, premiereDate, respecte, quandRappel } from './logique.js?v=4';

const JOURS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']; // 1 = lundi … 7 = dimanche (comme la base)
const NOMS_JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

/** `etat` (items, rappels, agenda) ; `majItem(item, champs, message)` enregistre et relit ;
 *  `avantRappel()` est appelé avant de créer un rappel (pour demander la permission de notifier). */
export function brancherEcheances({ etat, majItem, recharger, dateCourte, avantRappel }) {
  function dateHeure(ts) {
    return new Date(ts).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function tagEcheance(i) {
    const auj = aujourdhui();
    const classe = i.echeance < auj ? ' retard' : i.echeance === auj ? ' du-jour' : '';
    const jour = i.echeance === auj ? 'Aujourd\'hui' : i.echeance === ajouterJours(auj, 1) ? 'Demain' : dateCourte(i.echeance);
    const titre = i.echeance < auj ? 'En retard' : 'Échéance';
    return `<span class="tag echeance${classe}" title="${titre}">${jour}${i.echeance_heure ? ' ' + heureCourte(i.echeance_heure) : ''}</span>`;
  }

  function rappelsDe(id) { return etat.rappels.filter((r) => r.item_id === id && new Date(r.quand) > Date.now() - 60e3); }

  function blocPlanif(i) {
    const r = i.recurrence || {};
    const freq = r.freq || '';
    const n = r.intervalle || 1;
    const options = [['', 'Ne pas répéter'], ['jour', 'Tous les jours'], ['semaine', 'Toutes les semaines'], ['mois', 'Tous les mois'], ['an', 'Tous les ans']]
      .map(([v, t]) => `<option value="${v}" ${v === freq ? 'selected' : ''}>${t}</option>`).join('');
    let repet = '';
    if (freq) {
      repet += `<div class="ligne-planif indente"><label>Tous les <input type="number" class="nombre" min="1" max="99" value="${n}" data-intervalle-de="${i.id}"> ${UNITES[freq][n > 1 ? 1 : 0]}</label></div>`;
      if (freq === 'semaine') {
        repet += `<div class="ligne-planif jours">${JOURS.map((j, k) => `<button type="button" class="jour" aria-pressed="${(r.jours || []).includes(k + 1)}" data-jour-de="${i.id}" data-jour="${k + 1}" title="${NOMS_JOURS[k]}">${j}</button>`).join('')}</div>`;
      }
      if (freq === 'mois') {
        repet += `<div class="ligne-planif indente"><label>Le <input type="number" class="nombre" min="1" max="31" value="${r.jour || ''}" data-jour-mois-de="${i.id}"> du mois</label></div>`;
      }
      repet += `<div class="ligne-planif"><label class="coche"><input type="checkbox" data-depuis-fait-de="${i.id}" ${r.depuis === 'fait' ? 'checked' : ''}> Compter à partir du jour où je la fais</label></div>`;
    }

    const rappels = rappelsDe(i.id).map((x) => `<li>🔔 ${echap(dateHeure(x.quand))} <button type="button" class="lien" data-rappel-suppr="${x.id}" aria-label="Supprimer ce rappel">✕</button></li>`).join('');
    const choix = i.echeance
      ? [['heure', `À l'échéance (${i.echeance_heure ? heureCourte(i.echeance_heure) : '9 h'})`], ['1h', '1 h avant'], ['veille', 'La veille à 18 h'], ['matin', 'Le matin à 8 h']]
      : [['dans1h', 'Dans 1 h'], ['soir', 'Ce soir à 18 h'], ['demain', 'Demain à 8 h']];
    choix.push(['libre', 'Date et heure précises…']);

    return `<div class="planif">`
      + `<div class="ligne-planif"><span class="etiquette">Échéance</span><input type="date" value="${i.echeance || ''}" data-echeance-de="${i.id}" aria-label="Date d'échéance">`
      + `<input type="time" value="${(i.echeance_heure || '').slice(0, 5)}" data-heure-de="${i.id}" aria-label="Heure (facultative)" ${i.echeance ? '' : 'disabled'}>`
      + (i.echeance ? `<button type="button" class="lien" data-sans-echeance="${i.id}" aria-label="Retirer l'échéance">✕</button>` : '') + `</div>`
      + ligneAgenda(i)
      + `<div class="ligne-planif"><span class="etiquette">Répéter</span><select data-repeter-de="${i.id}">${options}</select></div>${repet}`
      + `<div class="ligne-planif"><span class="etiquette">Rappel</span><select data-rappel-de="${i.id}"><option value="">Ajouter un rappel…</option>${choix.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></div>`
      + `<div class="ligne-planif" hidden data-libre-zone="${i.id}"><input type="datetime-local" data-rappel-libre-de="${i.id}" aria-label="Date et heure du rappel"></div>`
      + (rappels ? `<ul class="rappels">${rappels}</ul>` : '')
      + `</div>`;
  }

  // 📅 Dans l'agenda : seulement si l'agenda est branché (Claude ou lien ICS) dans les réglages avancés.
  function agendaActif() { const a = etat.agenda; return !!(a && (a.synchro_claude || a.flux_ics)); }
  function ligneAgenda(i) {
    if (!i.echeance || !agendaActif() || !['tache', 'course'].includes(i.type)) return '';
    if (etat.agenda.toutes_echeances) return `<div class="ligne-planif"><span class="etiquette">Agenda</span><span class="discret petit">📅 Oui (toutes les tâches datées y vont)</span></div>`;
    return `<div class="ligne-planif"><span class="etiquette">Agenda</span><label class="coche-reglage"><input type="checkbox" data-agenda-de="${i.id}" ${i.agenda ? 'checked' : ''}> 📅 Dans l'agenda</label></div>`;
  }
  document.addEventListener('change', (e) => {
    const id = e.target.dataset?.agendaDe;
    const item = id && etat.items.find((i) => i.id === id);
    if (!item) return;
    const oui = e.target.checked;
    majItem(item, { agenda: oui }, oui
      ? (etat.agenda.flux_ics && !etat.agenda.synchro_claude ? 'Ajoutée au lien d\'agenda.' : 'Claude la mettra dans ton agenda au prochain passage.')
      : 'Retirée de l\'agenda.');
  });


  function changerRecurrence(item, r) {
    const champs = { recurrence: r };
    if (r && (!item.echeance || !respecte(r, item.echeance))) champs.echeance = premiereDate(r);
    return majItem(item, champs, r ? 'Répétition : ' + texteRecurrence(r) + '.' : 'Ne se répète plus.');
  }

  async function ajouterRappel(item, choix, libre) {
    const quand = quandRappel(choix, item, new Date(), libre);
    if (!quand) return;
    const ligne = { item_id: item.id, ...quand };
    if (new Date(ligne.quand) < Date.now() - 60e3) { toast('Cette heure est déjà passée.'); return; }
    avantRappel();
    const { error } = await sb.from('rappels').insert(ligne);
    if (error) { toast('Rappel impossible : ' + error.message); return; }
    await sb.from('journal').insert({ item_id: item.id, action: 'rappel', apres: ligne, par: 'appli' });
    toast('Rappel le ' + dateHeure(ligne.quand) + '.');
    recharger();
  }

  async function supprimerRappel(id) {
    const r = etat.rappels.find((x) => x.id === id);
    const { error } = await sb.from('rappels').delete().eq('id', id);
    if (error) { toast('Suppression impossible : ' + error.message); return; }
    if (r) await sb.from('journal').insert({ item_id: r.item_id, action: 'rappel_supprime', avant: r, par: 'appli' });
    recharger();
  }

  document.addEventListener('change', (e) => {
    const c = e.target;
    const id = c.dataset.echeanceDe || c.dataset.heureDe || c.dataset.repeterDe || c.dataset.intervalleDe
      || c.dataset.jourMoisDe || c.dataset.depuisFaitDe || c.dataset.rappelDe || c.dataset.rappelLibreDe;
    const item = id && etat.items.find((i) => i.id === id);
    if (!item) return;
    const r = item.recurrence;
    if (c.dataset.echeanceDe) {
      majItem(item, c.value ? { echeance: c.value } : { echeance: null, echeance_heure: null });
    } else if (c.dataset.heureDe) {
      // les rappels « à l'échéance » et « 1 h avant » suivent la nouvelle heure
      const ecart = minutesDe(c.value || '09:00') - minutesDe(item.echeance_heure);
      const ancienne = minutesDe(item.echeance_heure);
      for (const x of rappelsDe(item.id)) {
        if (ecart && (x.relatif_min === ancienne || x.relatif_min === ancienne - 60)) {
          const rel = x.relatif_min + ecart;
          sb.from('rappels').update({ relatif_min: rel, quand: new Date(new Date(x.quand).getTime() + ecart * 60e3).toISOString() }).eq('id', x.id).then(() => {});
        }
      }
      majItem(item, { echeance_heure: c.value || null });
    } else if (c.dataset.repeterDe) {
      if (!c.value) { changerRecurrence(item, null); return; }
      const base = item.echeance || aujourdhui();
      const nouveau = { freq: c.value, intervalle: 1 };
      if (c.value === 'semaine') nouveau.jours = [jourSemaine(base)];
      if (c.value === 'mois') nouveau.jour = dateDe(base).getDate();
      changerRecurrence(item, nouveau);
    } else if (c.dataset.intervalleDe && r) {
      changerRecurrence(item, { ...r, intervalle: Math.min(99, Math.max(1, parseInt(c.value, 10) || 1)) });
    } else if (c.dataset.jourMoisDe && r) {
      const j = Math.min(31, Math.max(1, parseInt(c.value, 10) || 1));
      majItem(item, { recurrence: { ...r, jour: j }, echeance: premiereDate({ ...r, jour: j }) });
    } else if (c.dataset.depuisFaitDe && r) {
      const nouveau = { ...r };
      if (c.checked) nouveau.depuis = 'fait'; else delete nouveau.depuis;
      changerRecurrence(item, nouveau);
    } else if (c.dataset.rappelDe) {
      const v = c.value;
      c.value = '';
      if (v === 'libre') {
        const zone = document.querySelector(`[data-libre-zone="${item.id}"]`);
        zone.hidden = false;
        const champ = zone.querySelector('input');
        const d = item.echeance ? dateDe(item.echeance) : new Date(Date.now() + 3600e3);
        if (item.echeance) d.setHours(9, 0, 0, 0);
        champ.value = `${isoJour(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        champ.focus();
        champ.showPicker?.();
      } else if (v) ajouterRappel(item, v);
    } else if (c.dataset.rappelLibreDe) {
      if (c.value) ajouterRappel(item, 'libre', c.value);
    }
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-jour-de], [data-rappel-suppr], [data-sans-echeance]');
    if (!b) return;
    if (b.dataset.rappelSuppr) { supprimerRappel(b.dataset.rappelSuppr); return; }
    const item = etat.items.find((i) => i.id === (b.dataset.jourDe || b.dataset.sansEcheance));
    if (!item) return;
    if (b.dataset.sansEcheance) { majItem(item, { echeance: null, echeance_heure: null }); return; }
    const r = item.recurrence;
    if (!r) return;
    const j = Number(b.dataset.jour);
    const jours = new Set(r.jours || []);
    jours.has(j) ? jours.delete(j) : jours.add(j);
    if (!jours.size) { toast('Garde au moins un jour.'); return; }
    changerRecurrence(item, { ...r, jours: [...jours].sort() });
  });

  return { tagEcheance, blocPlanif, rappelsDe, dateHeure };
}
