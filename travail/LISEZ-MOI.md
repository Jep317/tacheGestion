# Version travail

La même appli que celle de la maison, mais **servie par ce PC et avec les données sur ce PC seulement**.
Étude complète (architecture, choix, étapes) : https://claude.ai/artifact/7rFyKooE56mknR86bUGLXV

## Lancer

Sous Windows : double-clic sur `demarrer.cmd` (il faut Node.js 20 ou plus). L'appli s'ouvre sur http://127.0.0.1:8787/.
Ailleurs : `npm install` puis `node serveur.mjs --ouvrir`.

- Données : `%LOCALAPPDATA%\TachesTravail\base` (PostgreSQL embarqué, PGlite), sauvegarde quotidienne dans `sauvegardes\` (7 jours).
- Réglages : `TACHES_TRAVAIL_PORT` (8787), `TACHES_TRAVAIL_DONNEES` (dossier des données).
- Page d'état et de suivi : http://127.0.0.1:8787/travail/ (lien en bas de l'appli).

## Comment c'est fait

| Morceau | Rôle |
| --- | --- |
| `../config.js` | `MODE = 'maison'` ; le serveur local le sert avec `'travail'`. Seule différence entre les deux applis. |
| `../local.js` | Client qui imite la partie du client Supabase utilisée par l'appli et parle au serveur local. |
| `serveur.mjs` | Sert les fichiers de l'appli, `/api/requete`, `/api/rpc`, `/api/flux` (changements), `/api/etat`, `/api/infos`. Lance la maintenance chaque heure et les séquences toutes les 15 min (pg_cron à la maison). |
| `base.mjs` | Ouvre la base et rejoue les fichiers SQL pas encore appliqués : `sql/00_compat.sql`, puis `../supabase/NN_*.sql`, puis `sql/NN_*.sql`. |
| `requetes.mjs` | Traduit les demandes en SQL paramétré (noms vérifiés, valeurs toujours en paramètres). |
| `sql/` | Ce qui est propre au travail (`liens_externes` : liens vers Polarion et GitHub). |
| `page/` | La page « Version travail » (état, ce qui est prêt, ce qui vient). |

## Règles pour que les améliorations passent de la maison au travail

1. Tout changement de base passe par un nouveau fichier numéroté dans `supabase/` (jamais de modification d'un fichier déjà appliqué).
2. Une nouvelle méthode du client Supabase utilisée par l'appli (ex. `.or()`, `.range()`) doit être ajoutée dans `../local.js` et `requetes.mjs`, sinon le test de `tests/couverture.test.mjs` échoue.
3. Ce qui n'a de sens qu'à la maison porte la classe `seulement-maison` ; ce qui n'a de sens qu'au travail, `seulement-travail`.

## Sécurité

- Écoute sur 127.0.0.1 seulement ; l'adresse demandée doit être `127.0.0.1:port` ou `localhost:port` (contre le « DNS rebinding »).
- Les appels à la base exigent l'en-tête `X-Taches: travail` et une origine locale : un autre site ouvert dans le navigateur ne peut ni lire ni écrire.
- Seul `/api/etat` répond à `https://jep317.github.io`, et seulement « la version travail tourne » (pour afficher le lien 💼 Travail).
- Aucune adresse de serveur ni donnée de l'entreprise dans ce dépôt public. Les futurs jetons Polarion/GitHub iront dans le coffre de Windows.

## Tests

`npm install` puis `npm test` (base en mémoire, aucun fichier touché).
