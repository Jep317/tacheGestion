// Lien d'abonnement ICS : les tâches « 📅 Dans l'agenda » (ou toutes les tâches datées) dans n'importe quel agenda
// (Google Agenda « À partir de l'URL », Outlook, iCloud, téléphone). Lecture seule, sans Claude.
// Adresse : https://rxkcnajehfzckwfuxdqp.supabase.co/functions/v1/agenda-ics?jeton=<secret du panneau Agenda>
// Déployée avec verify_jwt = false : les agendas n'envoient pas de connexion ; le jeton (secret) fait office de clé.

const URL_BASE = Deno.env.get('SUPABASE_URL')!;
const CLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

type Tache = { id: string; titre: string; jour: string; heure: string | null; modifie: string; lien: string };

const VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Paris',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE',
];

function texte(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// Lignes de 75 octets au plus (RFC 5545), sans couper un caractère.
function plier(ligne: string) {
  const enc = new TextEncoder();
  if (enc.encode(ligne).length <= 75) return ligne;
  const morceaux: string[] = [];
  let courant = '';
  for (const c of ligne) {
    const max = morceaux.length ? 74 : 75;
    if (enc.encode(courant + c).length > max) { morceaux.push(courant); courant = c; } else courant += c;
  }
  morceaux.push(courant);
  return morceaux.join('\r\n ');
}

const compact = (d: string) => d.replace(/-/g, '');
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function jourSuivant(jour: string) {
  const d = new Date(jour + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Heure locale + 30 min (même fuseau, simple calcul sur l'horloge).
function plus30(jour: string, heure: string) {
  const d = new Date(`${jour}T${heure}:00Z`);
  d.setUTCMinutes(d.getUTCMinutes() + 30);
  return d.toISOString().slice(0, 19).replace(/[-:]/g, '');
}

function evenement(t: Tache, maintenant: string) {
  const l = ['BEGIN:VEVENT', `UID:${t.id}@tachegestion`, `DTSTAMP:${maintenant}`,
    `LAST-MODIFIED:${utc(new Date(t.modifie))}`, `SUMMARY:${texte(t.titre)}`];
  if (t.heure) {
    l.push(`DTSTART;TZID=Europe/Paris:${compact(t.jour)}T${t.heure.replace(':', '')}00`);
    l.push(`DTEND;TZID=Europe/Paris:${plus30(t.jour, t.heure)}`);
  } else {
    l.push(`DTSTART;VALUE=DATE:${compact(t.jour)}`, `DTEND;VALUE=DATE:${compact(jourSuivant(t.jour))}`, 'TRANSP:TRANSPARENT');
  }
  l.push(`URL:${t.lien}`, `DESCRIPTION:${texte('Ouvrir dans Tâches : ' + t.lien)}`, 'END:VEVENT');
  return l;
}

Deno.serve(async (req) => {
  const jeton = new URL(req.url).searchParams.get('jeton') || '';
  if (!/^[0-9a-f-]{36}$/i.test(jeton)) return new Response('Lien inconnu', { status: 404 });
  const r = await fetch(`${URL_BASE}/rest/v1/rpc/agenda_ics`, {
    method: 'POST',
    headers: { apikey: CLE, Authorization: `Bearer ${CLE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_jeton: jeton }),
  });
  if (!r.ok) return new Response('Indisponible', { status: 503 });
  const taches = (await r.json()) as Tache[] | null;
  if (!taches) return new Response('Lien inconnu ou désactivé', { status: 404 });
  const maintenant = utc(new Date());
  const lignes = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//tacheGestion//Taches//FR', 'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH', 'X-WR-CALNAME:Tâches', 'X-WR-TIMEZONE:Europe/Paris',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H', ...VTIMEZONE];
  for (const t of taches) lignes.push(...evenement(t, maintenant));
  lignes.push('END:VCALENDAR');
  return new Response(lignes.map(plier).join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="taches.ics"',
      'Cache-Control': 'no-store',
    },
  });
});
