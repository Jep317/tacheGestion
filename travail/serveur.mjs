// Serveur local de la version travail.
//  * sert les fichiers de l'appli (les mêmes qu'à la maison) sur http://127.0.0.1:8787/ ;
//  * garde les données dans une base PGlite, dans le dossier de l'utilisateur (rien ne sort du PC) ;
//  * répond aux demandes du client local (local.js) : /api/requete, /api/rpc, /api/flux ;
//  * lance les tâches planifiées que pg_cron fait à la maison (maintenance chaque heure, séquences).
// Plus tard : connecteurs Polarion et GitHub de l'entreprise (dossier connecteurs/), jetons dans le coffre Windows.
//
// Lancement : node serveur.mjs [--ouvrir]   (ou demarrer.cmd sous Windows)
// Réglages par variables d'environnement : TACHES_TRAVAIL_PORT (8787), TACHES_TRAVAIL_DONNEES (dossier de la base).
import http from 'node:http';
import { readFile, writeFile, readdir, unlink, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, dirname, extname, normalize, sep } from 'node:path';
import { homedir, platform } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exec } from 'node:child_process';
import { ouvrirBase } from './base.mjs';
import { executerRequete, executerRpc, lireFonctions } from './requetes.mjs';

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = join(ICI, '..');
export const VERSION = JSON.parse(readFileSync(join(ICI, 'package.json'), 'utf8')).version;
export const PORT_DEFAUT = 8787;
/** Sites autorisés à demander « la version travail tourne-t-elle sur ce PC ? » (et rien d'autre). */
const ORIGINES_WEB = ['https://jep317.github.io'];

export function dossierParDefaut() {
  const base = process.env.LOCALAPPDATA || join(homedir(), '.local', 'share');
  return join(base, 'TachesTravail');
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
// Ce qui peut être servi : les fichiers du haut du dépôt (pages, modules, styles) et ces dossiers.
// Tout le reste (supabase/, android/, bureau/, tests/, travail/ hors page/) ne sort pas.
const DOSSIERS_SERVIS = ['icons', 'polices', 'vendor'];

function cheminStatique(url) {
  let chemin;
  try { chemin = decodeURIComponent(new URL(url, 'http://x').pathname); } catch { return null; }
  if (chemin === '/') chemin = '/index.html';
  if (chemin === '/travail' || chemin === '/travail/') chemin = '/travail/index.html';
  if (chemin.includes('\0') || chemin.split('/').some((s) => s.startsWith('.'))) return null;
  const morceaux = chemin.slice(1).split('/');
  let fichier;
  if (morceaux[0] === 'travail' && morceaux.length === 2) fichier = join(ICI, 'page', morceaux[1]);
  else if (morceaux.length === 1) fichier = join(RACINE, morceaux[0]);
  else if (DOSSIERS_SERVIS.includes(morceaux[0])) fichier = join(RACINE, ...morceaux);
  else return null;
  fichier = normalize(fichier);
  if (!fichier.startsWith(RACINE + sep) || !TYPES[extname(fichier)]) return null;
  return fichier;
}

function lireCorps(req, max = 2e6) {
  return new Promise((ok, ko) => {
    let taille = 0;
    const morceaux = [];
    req.on('data', (m) => { taille += m.length; if (taille > max) { ko(new Error('Demande trop grosse')); req.destroy(); } else morceaux.push(m); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(morceaux).toString('utf8') || '{}')); } catch { ko(new Error('JSON invalide')); } });
    req.on('error', ko);
  });
}

function ouvrirNavigateur(url) {
  const cmd = platform() === 'win32' ? `start "" "${url}"` : platform() === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

/** Démarre le serveur. dossier = null : base en mémoire (tests). Renvoie { url, port, db, fermer }. */
export async function demarrer({ port = PORT_DEFAUT, dossier = dossierParDefaut(), ouvrir = false, journaliser = console.log } = {}) {
  // Le port d'abord : si une autre copie tourne déjà, on s'arrête AVANT d'ouvrir la base (jamais deux à la fois).
  let pret = false;
  const serveur = http.createServer((req, res) => {
    if (!pret) { res.writeHead(503, { 'Retry-After': '1' }); res.end('Démarrage en cours'); return; }
    traiter(req, res);
  });
  await new Promise((ok, ko) => {
    serveur.once('error', ko);
    serveur.listen(port, '127.0.0.1', ok);
  });
  let db;
  try {
    ({ db } = await ouvrirBase(dossier ? join(dossier, 'base') : null, journaliser));
  } catch (e) {
    await new Promise((ok) => serveur.close(ok));
    throw e;
  }
  const tables = new Set((await db.query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)).rows.map((r) => r.table_name));
  const fonctions = await lireFonctions(db);

  // ---------- annonces de changements (remplace le temps réel de Supabase) ----------
  const ecouteurs = new Set();
  const annoncer = (changements) => {
    for (const c of changements) {
      const ligne = `data: ${JSON.stringify(c)}\n\n`;
      for (const rep of ecouteurs) rep.write(ligne);
    }
  };
  const battement = setInterval(() => { for (const rep of ecouteurs) rep.write(': ok\n\n'); }, 25e3);

  // ---------- tâches planifiées (pg_cron à la maison) ----------
  async function lancer(nom, sql) {
    try { await db.query(sql); annoncer([{ table: 'items', eventType: 'UPDATE', new: null, old: null }]); }
    catch (e) { journaliser(`${nom} a échoué : ${e.message}`); }
  }
  const minuteurs = [
    setInterval(() => lancer('maintenance_items', 'select public.maintenance_items()'), 3600e3),
    setInterval(() => lancer('sequences_actualiser', 'select public.sequences_actualiser()'), 15 * 60e3),
  ];
  const premierPassage = setTimeout(() => lancer('maintenance_items', 'select public.maintenance_items()'), 60e3);

  // ---------- sauvegarde quotidienne, 7 jours gardés ----------
  async function sauvegarder() {
    if (!dossier) return;
    const rep = join(dossier, 'sauvegardes');
    await mkdir(rep, { recursive: true });
    const jour = new Date().toISOString().slice(0, 10);
    const existants = (await readdir(rep)).filter((f) => f.startsWith('base-') && f.endsWith('.tar.gz')).sort();
    if (!existants.includes(`base-${jour}.tar.gz`)) {
      const archive = await db.dumpDataDir('gzip');
      await writeFile(join(rep, `base-${jour}.tar.gz`), Buffer.from(await archive.arrayBuffer()));
      existants.push(`base-${jour}.tar.gz`);
    }
    for (const vieux of existants.slice(0, -7)) await unlink(join(rep, vieux)).catch(() => {});
  }
  const minuteurSauvegarde = setInterval(() => sauvegarder().catch((e) => journaliser('Sauvegarde : ' + e.message)), 3600e3);
  const sauvegardeDuJour = sauvegarder().catch((e) => journaliser('Sauvegarde : ' + e.message));

  const portReel = serveur.address().port;
  const hotesPermis = () => [`127.0.0.1:${portReel}`, `localhost:${portReel}`];
  const originesLocales = () => hotesPermis().map((h) => 'http://' + h);

  async function traiter(req, res) {
    const envoyer = (code, corps, entetes = {}) => {
      const json = typeof corps !== 'string';
      res.writeHead(code, { 'Content-Type': json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...entetes });
      res.end(json ? JSON.stringify(corps) : corps);
    };
    // Contre le « DNS rebinding » : seul un nom local est accepté dans l'adresse demandée.
    if (!hotesPermis().includes(req.headers.host)) return envoyer(403, 'Adresse refusée');
    const chemin = (req.url || '/').split('?')[0];
    const origine = req.headers.origin;
    const origineLocale = !origine || originesLocales().includes(origine);

    // « La version travail tourne-t-elle ici ? » : seule question permise à l'appli web de la maison.
    if (chemin === '/api/etat') {
      const cors = ORIGINES_WEB.includes(origine)
        ? { 'Access-Control-Allow-Origin': origine, 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Allow-Methods': 'GET', Vary: 'Origin' }
        : {};
      if (req.method === 'OPTIONS') return envoyer(204, '', cors);
      if (req.method !== 'GET') return envoyer(405, 'Méthode refusée');
      return envoyer(200, { travail: true, version: VERSION }, cors);
    }

    if (chemin.startsWith('/api/')) {
      // Une page d'un autre site ne peut ni ajouter cet en-tête sans autorisation (que ce serveur ne donne jamais),
      // ni lire les réponses : seules les pages servies ici parlent à la base.
      if (!origineLocale) return envoyer(403, { error: { message: 'Origine refusée' } });
      if (chemin === '/api/flux' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': bonjour\n\n');
        ecouteurs.add(res);
        req.on('close', () => ecouteurs.delete(res));
        return;
      }
      if (req.headers['x-taches'] !== 'travail') return envoyer(403, { error: { message: 'En-tête X-Taches manquant' } });
      try {
        if (chemin === '/api/infos' && req.method === 'GET') {
          const { rows } = await db.query(`select count(*) filter (where etat in ('a_trier','a_faire','en_cours')) as ouverts, count(*) as total from public.items where special is null`);
          const migrations = (await db.query('select fichier, applique_le from travail.migrations order by applique_le, fichier')).rows;
          return envoyer(200, {
            version: VERSION, dossier: dossier || '(mémoire)', elements: rows[0], migrations: migrations.length,
            derniere_migration: migrations.at(-1)?.fichier ?? null,
            connecteurs: { polarion: { etat: 'à configurer' }, github: { etat: 'à configurer' } },
          });
        }
        if (req.method !== 'POST') return envoyer(405, { error: { message: 'Méthode refusée' } });
        const corps = await lireCorps(req);
        if (chemin === '/api/requete') {
          const { data, error, changements } = await executerRequete(db, corps, tables);
          annoncer(changements);
          return envoyer(error ? 400 : 200, { data, error });
        }
        if (chemin === '/api/rpc') {
          const r = await executerRpc(db, corps.nom, corps.args, fonctions);
          if (!r.error && fonctions.get(corps.nom)?.volatile === 'v') annoncer([{ table: 'items', eventType: 'UPDATE', new: null, old: null }]);
          return envoyer(r.error ? 400 : 200, r);
        }
        return envoyer(404, { error: { message: 'Inconnu' } });
      } catch (e) {
        return envoyer(400, { error: { message: e.message } });
      }
    }

    // ---------- fichiers de l'appli ----------
    if (req.method !== 'GET' && req.method !== 'HEAD') return envoyer(405, 'Méthode refusée');
    const fichier = cheminStatique(req.url || '/');
    if (!fichier) return envoyer(404, 'Introuvable');
    try {
      let contenu = await readFile(fichier);
      // Le seul fichier qui change entre maison et travail : config.js dit « travail ».
      if (fichier === join(RACINE, 'config.js')) {
        const texte = contenu.toString('utf8');
        const modifie = texte.replace(/export const MODE = 'maison';/, `export const MODE = 'travail';`);
        if (modifie === texte) return envoyer(500, 'config.js : la ligne MODE est introuvable');
        contenu = Buffer.from(modifie);
      }
      res.writeHead(200, { 'Content-Type': TYPES[extname(fichier)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : contenu);
    } catch {
      envoyer(404, 'Introuvable');
    }
  }

  const url = `http://127.0.0.1:${portReel}/`;
  pret = true;
  if (ouvrir) ouvrirNavigateur(url);

  async function fermer() {
    clearInterval(battement); clearInterval(minuteurSauvegarde); clearTimeout(premierPassage);
    minuteurs.forEach(clearInterval);
    for (const rep of ecouteurs) rep.end();
    await sauvegardeDuJour;
    await new Promise((ok) => serveur.close(ok));
    await db.close();
  }
  return { url, port: portReel, db, fermer };
}

// ---------- lancement direct ----------
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.TACHES_TRAVAIL_PORT) || PORT_DEFAUT;
  const dossier = process.env.TACHES_TRAVAIL_DONNEES || dossierParDefaut();
  const ouvrir = process.argv.includes('--ouvrir');
  try {
    const { url, fermer } = await demarrer({ port, dossier, ouvrir });
    console.log(`Tâches travail ${VERSION} : ${url}  (données : ${dossier})`);
    const arreter = async () => { await fermer(); process.exit(0); };
    process.on('SIGINT', arreter);
    process.on('SIGTERM', arreter);
  } catch (e) {
    if (e.code === 'EADDRINUSE') {
      console.log(`Déjà lancé sur le port ${port}.`);
      if (ouvrir) ouvrirNavigateur(`http://127.0.0.1:${port}/`);
    } else {
      console.error(e.message);
      process.exitCode = 1;
    }
  }
}
