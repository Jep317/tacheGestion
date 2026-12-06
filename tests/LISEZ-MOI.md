# Tests

Tout tourne tout seul sur GitHub (actions « Tests » et « Appli Android ») à chaque demande de fusion.

| Quoi | Où | Lancer à la main |
|---|---|---|
| Logique partagée (dates, horizons, répétitions, glisser-déposer, carte, séquences) | `logique.test.mjs` → `../logique.js` | `TZ=Europe/Paris node --test tests/*.test.mjs` |
| Rendu des notes (Markdown, liens `[[…]]`, sécurité HTML) | `editeur.test.mjs` → `../editeur.js` | idem |
| Versions des fichiers (`?v=N` identiques partout, modules dans la liste hors ligne de `sw.js`) | `fichiers.test.mjs` | idem |
| Parcours de l'appli web (connexion, liste, ajout, cocher, notes, carte) dans Chromium, Supabase simulé | `fonctionnel/` | `cd tests && npm install && npx playwright install chromium && npm run fonctionnel` |
| Widget Android (Markdown, lecture de la liste) | `android/app/src/test/` | `cd android && gradle testReleaseUnitTest` |
| Base Supabase (fonctions, déclencheurs, sécurité RLS, liste_affichage, deplacer_item ; `tests-structure.sql` vérifie que la base correspond à `supabase/structure-actuelle.sql`) | `sql/*.sql` | Coller dans l'éditeur SQL de Supabase, ou demander à Claude. Tout est annulé à la fin (`rollback`). |

`cas-communs/markdown.json` : mêmes cas pour le JavaScript et le Kotlin, pour que l'aperçu d'une note soit identique
sur le PC et sur le widget. Ajouter un cas ici le teste des deux côtés.
