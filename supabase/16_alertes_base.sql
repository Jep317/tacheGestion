-- Nettoyage des alertes du « conseiller » Supabase (bilan d'architecture, point 9, 2026-12-06).
-- Rien n'est supprimé ni retiré : on ajoute des index et on resserre des règles d'accès.

-- Index sur les clés étrangères qui n'en avaient pas (une suppression d'élément les parcourt).
create index if not exists agenda_evenements_item_idx on public.agenda_evenements (item_id);
create index if not exists items_suite_idx on public.items (suite_id);
create index if not exists mails_vus_item_idx on public.mails_vus (item_id);

-- auth.jwt() évalué une fois par requête, et non une fois par ligne.
alter policy lecture_soi on public.autorises using (lower(email) = lower((select auth.jwt()) ->> 'email'));

-- Les séquences : réservées aux connectés, comme toutes les autres tables (est_autorise() refusait déjà les anonymes).
alter policy autorises_sequences on public.sequences to authenticated;
alter policy autorises_sequences_alertes on public.sequences_alertes to authenticated;

-- Alertes laissées volontairement :
--  * items_espace_idx, items_categorie_idx, liens_type_idx « jamais utilisés » : la base est petite, on ne
--    supprime rien (items_categorie_idx sert quand une catégorie est supprimée).
--  * agenda_ics() appelable sans connexion : c'est voulu (lien ICS protégé par un jeton secret).
--  * garder_version_note(), items_agenda_suppression() : fonctions de déclencheur, refusées hors déclencheur.
--  * restaurer_version(), est_autorise() : vérifient elles-mêmes est_autorise().
--  * Protection contre les mots de passe divulgués : réservée à l'offre payante.
