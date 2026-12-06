-- =====================================================================
-- Structure complète de la base « taches », relevée sur la base en ligne le 2026-12-06.
-- C'est une photo de référence (pour lire d'un coup d'œil ce qui existe), pas un script à rejouer :
-- l'historique des changements est dans les fichiers numérotés 01_… à 17_…, dans l'ordre.
-- Le code des fonctions est dans ces fichiers (liste en bas, avec le fichier de chacune).
-- Pour la remettre à jour : demander à Claude « relève la structure de la base ».
-- =====================================================================

-- ---------- types ----------
create type public.item_espace as enum ('perso', 'famille');   -- ancien, plus utilisé (remplacé par categories)
create type public.item_etat as enum ('a_trier', 'a_faire', 'en_cours', 'fait', 'abandonne');
create type public.item_horizon as enum ('maintenant', 'bientot', 'plus_tard', 'un_jour');
create type public.item_type as enum ('tache', 'note', 'idee', 'course');

-- ---------- tables ----------
create table public.items (
  id uuid default gen_random_uuid() not null,
  texte_brut text not null,
  titre text,
  details text,
  type item_type default 'tache'::item_type not null,
  espace item_espace default 'perso'::item_espace not null,
  horizon item_horizon,
  etat item_etat default 'a_trier'::item_etat not null,
  theme text,
  projet text,                       -- « Sujet » dans l'appli
  ordre integer,
  echeance date,
  source text default 'app'::text,
  cree_le timestamp with time zone default now() not null,
  modifie_le timestamp with time zone default now() not null,
  trie_le timestamp with time zone,
  fait_le timestamp with time zone,
  categorie_id uuid,
  priorite_jour date,
  priorite_rang smallint,
  priorite_raison text,
  parent_id uuid,
  echeance_heure time without time zone,
  recurrence jsonb,
  suite_id uuid,
  special text,                      -- 'courses' : la liste de courses
  groupe text,                       -- « Groupe » à l'intérieur d'un sujet (notes)
  agenda boolean default false not null,
  agenda_event_id text,
  agenda_empreinte text,
  sequence_id uuid,
  sequence_rang integer,
  sequence_jour date,
  constraint items_special_key unique (special),
  constraint items_pkey primary key (id),
  constraint items_categorie_id_fkey foreign key (categorie_id) references categories(id) on delete set null,
  constraint items_parent_id_fkey foreign key (parent_id) references items(id) on delete set null,
  constraint items_sequence_id_fkey foreign key (sequence_id) references sequences(id),
  constraint items_suite_id_fkey foreign key (suite_id) references items(id) on delete set null,
  constraint items_priorite_raison_check check ((length(priorite_raison) <= 200)),
  constraint items_priorite_rang_check check (((priorite_rang >= 1) and (priorite_rang <= 5))),
  constraint items_special_check check ((special = 'courses'::text))
);

create table public.categories (
  id uuid default gen_random_uuid() not null,
  nom text not null,
  ordre integer default 0 not null,
  cree_le timestamp with time zone default now() not null,
  constraint categories_pkey primary key (id),
  constraint categories_nom_check check (((length(trim(both from nom)) >= 1) and (length(trim(both from nom)) <= 40)))
);

create table public.checklist (
  id uuid default gen_random_uuid() not null,
  item_id uuid not null,
  texte text not null,
  coche boolean default false not null,
  ordre integer default 0 not null,
  cree_le timestamp with time zone default now() not null,
  constraint checklist_pkey primary key (id),
  constraint checklist_item_id_fkey foreign key (item_id) references items(id) on delete cascade,
  constraint checklist_texte_check check (((length(trim(both from texte)) >= 1) and (length(trim(both from texte)) <= 200)))
);

create table public.articles_courses (
  nom text not null,
  fois integer default 1 not null,
  dernier timestamp with time zone default now() not null,
  id bigint generated always as identity not null,
  constraint articles_courses_pkey primary key (id),
  constraint articles_courses_nom_check check (((length(trim(both from nom)) >= 1) and (length(trim(both from nom)) <= 200)))
);

create table public.journal (
  id bigint generated always as identity not null,
  item_id uuid,
  action text not null,
  avant jsonb,
  apres jsonb,
  par text default 'claude'::text not null,   -- 'claude', 'appli', 'jeremie', 'maintenance'
  le timestamp with time zone default now() not null,
  constraint journal_pkey primary key (id),
  constraint journal_item_id_fkey foreign key (item_id) references items(id) on delete set null
);

create table public.rappels (
  id uuid default gen_random_uuid() not null,
  item_id uuid,
  titre text,
  texte text,
  quand timestamp with time zone not null,
  relatif_min integer,                         -- minutes depuis minuit du jour d'échéance (suit l'échéance)
  cree_le timestamp with time zone default now() not null,
  constraint rappels_pkey primary key (id),
  constraint rappels_item_id_fkey foreign key (item_id) references items(id) on delete cascade,
  constraint rappels_check check (((item_id is not null) or (titre is not null))),
  constraint rappels_check1 check (((relatif_min is null) or (item_id is not null)))
);

create table public.propositions (
  id uuid default gen_random_uuid() not null,
  item_id uuid not null,
  revue date not null,
  action text not null,
  changements jsonb default '{}'::jsonb not null,
  raison text not null,
  statut text default 'en_attente'::text not null,
  cree_le timestamp with time zone default now() not null,
  repondu_le timestamp with time zone,
  constraint propositions_pkey primary key (id),
  constraint propositions_item_id_fkey foreign key (item_id) references items(id) on delete cascade,
  constraint propositions_action_check check ((action = any (array['reporter'::text, 'abandonner'::text, 'planifier'::text]))),
  constraint propositions_raison_check check (((length(raison) >= 1) and (length(raison) <= 300))),
  constraint propositions_statut_check check ((statut = any (array['en_attente'::text, 'acceptee'::text, 'refusee'::text, 'expiree'::text])))
);

create table public.questions (
  id uuid default gen_random_uuid() not null,
  item_id uuid not null,
  question text not null,
  choix jsonb not null,
  statut text default 'en_attente'::text not null,
  reponse smallint,
  cree_le timestamp with time zone default now() not null,
  repondu_le timestamp with time zone,
  constraint questions_pkey primary key (id),
  constraint questions_item_id_fkey foreign key (item_id) references items(id) on delete cascade,
  constraint questions_choix_check check (((jsonb_typeof(choix) = 'array'::text) and ((jsonb_array_length(choix) >= 2) and (jsonb_array_length(choix) <= 4)))),
  constraint questions_question_check check (((length(question) >= 1) and (length(question) <= 200))),
  constraint questions_statut_check check ((statut = any (array['en_attente'::text, 'repondue'::text, 'expiree'::text])))
);

create table public.note_versions (
  id bigint generated always as identity not null,
  item_id uuid not null,
  titre text,
  details text,
  le timestamp with time zone default now() not null,
  raison text default 'modification'::text not null,
  constraint note_versions_pkey primary key (id),
  constraint note_versions_item_id_fkey foreign key (item_id) references items(id) on delete cascade
);

create table public.liens (
  id uuid default gen_random_uuid() not null,
  de uuid not null,
  vers uuid not null,
  cote_de text,
  cote_vers text,
  type_id uuid,
  libelle text,
  cree_le timestamp with time zone default now() not null,
  constraint liens_pkey primary key (id),
  constraint liens_de_fkey foreign key (de) references items(id) on delete cascade,
  constraint liens_type_id_fkey foreign key (type_id) references types_liens(id) on delete set null,
  constraint liens_vers_fkey foreign key (vers) references items(id) on delete cascade,
  constraint liens_check check ((de <> vers)),
  constraint liens_cote_de_check check ((cote_de = any (array['haut'::text, 'bas'::text, 'gauche'::text, 'droite'::text]))),
  constraint liens_cote_vers_check check ((cote_vers = any (array['haut'::text, 'bas'::text, 'gauche'::text, 'droite'::text]))),
  constraint liens_libelle_check check (((libelle is null) or (length(libelle) <= 80)))
);

create table public.types_liens (
  id uuid default gen_random_uuid() not null,
  nom text not null,
  libelle text,
  trait text default 'plein'::text not null,
  fleche text default 'fin'::text not null,
  couleur text default 'gris'::text not null,
  epaisseur smallint default 2 not null,
  predefini boolean default false not null,
  code text,
  ordre integer default 100 not null,
  cree_le timestamp with time zone default now() not null,
  constraint types_liens_code_key unique (code),
  constraint types_liens_pkey primary key (id),
  constraint types_liens_couleur_check check ((couleur = any (array['gris'::text, 'vert'::text, 'bleu'::text, 'orange'::text, 'rouge'::text, 'violet'::text]))),
  constraint types_liens_epaisseur_check check (((epaisseur >= 1) and (epaisseur <= 3))),
  constraint types_liens_fleche_check check ((fleche = any (array['fin'::text, 'deux'::text, 'aucune'::text]))),
  constraint types_liens_libelle_check check (((libelle is null) or (length(libelle) <= 60))),
  constraint types_liens_nom_check check (((length(trim(both from nom)) >= 1) and (length(trim(both from nom)) <= 40))),
  constraint types_liens_trait_check check ((trait = any (array['plein'::text, 'tirets'::text, 'points'::text])))
);

create table public.sequences (
  id uuid default gen_random_uuid() not null,
  nom text not null,
  couleur text default '#3b7a6b'::text not null,
  jours smallint[] default '{1,2,3,4,5}'::smallint[] not null,
  par_jour smallint default 2 not null,
  mode text default 'limite'::text not null,
  en_pause boolean default false not null,
  alerte_debut boolean default false not null,
  heure_debut time without time zone default '09:00:00'::time without time zone not null,
  alerte_rappel boolean default false not null,
  heure_rappel time without time zone default '18:00:00'::time without time zone not null,
  ordre integer default 0 not null,
  archivee boolean default false not null,
  cree_le timestamp with time zone default now() not null,
  constraint sequences_pkey primary key (id),
  constraint sequences_couleur_check check ((couleur ~ '^#[0-9a-fA-F]{6}$'::text)),
  constraint sequences_mode_check check ((mode = any (array['limite'::text, 'suite'::text]))),
  constraint sequences_nom_check check (((length(nom) >= 1) and (length(nom) <= 80))),
  constraint sequences_par_jour_check check (((par_jour >= 1) and (par_jour <= 20)))
);

create table public.sequences_alertes (
  sequence_id uuid not null,
  genre text not null,
  rappel_id uuid not null,
  constraint sequences_alertes_pkey primary key (sequence_id, genre),
  constraint sequences_alertes_sequence_id_fkey foreign key (sequence_id) references sequences(id),
  constraint sequences_alertes_genre_check check ((genre = any (array['debut'::text, 'rappel'::text])))
);

create table public.agenda_reglages (
  id smallint default 1 not null,
  synchro_claude boolean default false not null,
  lecture_claude boolean default false not null,
  flux_ics boolean default false not null,
  toutes_echeances boolean default false not null,
  calendrier text default 'primary'::text not null,
  jeton uuid default gen_random_uuid() not null,
  derniere_lecture date,
  modifie_le timestamp with time zone default now() not null,
  mails_claude boolean default false not null,
  mails_libelle text default 'Tâches'::text not null,
  mails_derniere_lecture date,
  constraint agenda_reglages_pkey primary key (id),
  constraint agenda_reglages_calendrier_check check (((length(calendrier) >= 1) and (length(calendrier) <= 200))),
  constraint agenda_reglages_id_check check ((id = 1)),
  constraint agenda_reglages_mails_libelle_check check (((length(mails_libelle) >= 1) and (length(mails_libelle) <= 100)))
);

create table public.agenda_evenements (
  event_id text not null,
  titre text not null,
  jour date not null,
  heure time without time zone,
  statut text default 'propose'::text not null,
  item_id uuid,
  cree_le timestamp with time zone default now() not null,
  repondu_le timestamp with time zone,
  constraint agenda_evenements_pkey primary key (event_id),
  constraint agenda_evenements_item_id_fkey foreign key (item_id) references items(id) on delete set null,
  constraint agenda_evenements_event_id_check check (((length(event_id) >= 1) and (length(event_id) <= 1024))),
  constraint agenda_evenements_statut_check check ((statut = any (array['propose'::text, 'ajoute'::text, 'refuse'::text]))),
  constraint agenda_evenements_titre_check check (((length(titre) >= 1) and (length(titre) <= 200)))
);

create table public.agenda_suppressions (
  event_id text not null,
  le timestamp with time zone default now() not null,
  traite boolean default false not null,
  constraint agenda_suppressions_pkey primary key (event_id)
);

create table public.mails_vus (
  message_id text not null,
  item_id uuid,
  le timestamp with time zone default now() not null,
  constraint mails_vus_pkey primary key (message_id),
  constraint mails_vus_item_id_fkey foreign key (item_id) references items(id) on delete set null,
  constraint mails_vus_message_id_check check (((length(message_id) >= 1) and (length(message_id) <= 1024)))
);

create table public.autorises (
  email text not null,
  ajoute_le timestamp with time zone default now() not null,
  constraint autorises_pkey primary key (email)
);

-- ---------- index (hors clés primaires et contraintes uniques) ----------
create index agenda_evenements_item_idx on public.agenda_evenements using btree (item_id);
create index agenda_evenements_statut_idx on public.agenda_evenements using btree (statut, jour);
create unique index articles_courses_nom_idx on public.articles_courses using btree (lower(nom));
create unique index categories_nom_unique on public.categories using btree (lower(trim(both from nom)));
create index checklist_item_idx on public.checklist using btree (item_id, ordre);
create index items_categorie_idx on public.items using btree (categorie_id);
create index items_espace_idx on public.items using btree (espace);
create index items_parent_idx on public.items using btree (parent_id);
create index items_priorite_idx on public.items using btree (priorite_jour) where (priorite_jour is not null);
create index items_sequence_idx on public.items using btree (sequence_id, sequence_rang);
create index items_suite_idx on public.items using btree (suite_id);
create index items_vue_idx on public.items using btree (etat, horizon, ordre);
create index journal_item_idx on public.journal using btree (item_id);
create index liens_de_idx on public.liens using btree (de);
create index liens_type_idx on public.liens using btree (type_id);
create index liens_vers_idx on public.liens using btree (vers);
create index mails_vus_item_idx on public.mails_vus using btree (item_id);
create index note_versions_item_idx on public.note_versions using btree (item_id, le desc);
create index propositions_attente_idx on public.propositions using btree (statut, revue);
create index propositions_item_idx on public.propositions using btree (item_id);
create index questions_attente_idx on public.questions using btree (statut);
create index questions_item_idx on public.questions using btree (item_id);
create index rappels_item_idx on public.rappels using btree (item_id);
create index rappels_quand_idx on public.rappels using btree (quand);
create unique index types_liens_nom_unique on public.types_liens using btree (lower(trim(both from nom)));

-- ---------- déclencheurs ----------
create trigger checklist_retient_article after insert on public.checklist for each row execute function retient_article();
create trigger items_agenda_suppression after delete on public.items for each row execute function items_agenda_suppression();
create trigger items_modifie_le before update on public.items for each row execute function touche_modifie_le();
create trigger items_protege_special before delete or update on public.items for each row execute function protege_special();
create trigger items_rappels_suivent after update of echeance on public.items for each row execute function items_rappels_suivent();
create trigger items_recurrence before update of etat on public.items for each row execute function items_recurrence();
create trigger items_recurrence_annulee after update of etat on public.items for each row execute function items_recurrence_annulee();
create trigger items_refuse_parent_courses before insert or update of parent_id on public.items for each row execute function refuse_parent_courses();
create trigger items_sequence_entree before insert or update of sequence_id on public.items for each row execute function items_sequence_entree();
create trigger items_sequence_suivie_ins after insert on public.items for each row when ((new.sequence_id is not null)) execute function items_sequence_suivie();
create trigger items_sequence_suivie_maj after update of etat, sequence_id, titre on public.items for each row when (((new.sequence_id is not null) or (old.sequence_id is not null))) execute function items_sequence_suivie();
create trigger items_verifie_parent before insert or update of parent_id, type on public.items for each row execute function verifie_parent();
create trigger items_versions_notes after update of titre, details on public.items for each row when (((new.type = 'note'::item_type) and ((old.titre is distinct from new.titre) or (old.details is distinct from new.details)))) execute function garder_version_note();
create trigger sequences_reglages after insert or update on public.sequences for each row execute function sequences_reglages();
-- sur les comptes (schéma auth) :
create trigger bloque_inscription before insert on auth.users for each row execute function public.bloque_inscription();

-- ---------- accès (RLS : toutes les tables, réservées au compte de Jérémie via est_autorise()) ----------
alter table public.agenda_evenements enable row level security;
alter table public.agenda_reglages enable row level security;
alter table public.agenda_suppressions enable row level security;
alter table public.articles_courses enable row level security;
alter table public.autorises enable row level security;
alter table public.categories enable row level security;
alter table public.checklist enable row level security;
alter table public.items enable row level security;
alter table public.journal enable row level security;
alter table public.liens enable row level security;
alter table public.mails_vus enable row level security;
alter table public.note_versions enable row level security;
alter table public.propositions enable row level security;
alter table public.questions enable row level security;
alter table public.rappels enable row level security;
alter table public.sequences enable row level security;
alter table public.sequences_alertes enable row level security;
alter table public.types_liens enable row level security;

create policy autorises_agenda_evenements on public.agenda_evenements for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_agenda_reglages_lire on public.agenda_reglages for select to authenticated using ((select est_autorise()));
create policy autorises_agenda_reglages_modifier on public.agenda_reglages for update to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_agenda_suppressions on public.agenda_suppressions for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_articles_courses on public.articles_courses for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy lecture_soi on public.autorises for select to authenticated using ((lower(email) = lower(((select auth.jwt()) ->> 'email'::text))));
create policy autorises_categories on public.categories for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_checklist on public.checklist for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_items on public.items for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_journal on public.journal for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_liens on public.liens for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_mails_vus on public.mails_vus for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_versions_lecture on public.note_versions for select to authenticated using ((select est_autorise()));
create policy autorises_propositions on public.propositions for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_questions on public.questions for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_rappels on public.rappels for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_sequences on public.sequences for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_sequences_alertes on public.sequences_alertes for all to authenticated using ((select est_autorise())) with check ((select est_autorise()));
create policy autorises_types_liens_ajout on public.types_liens for insert to authenticated with check (((select est_autorise()) and (not predefini) and (code is null)));
create policy autorises_types_liens_lecture on public.types_liens for select to authenticated using ((select est_autorise()));
create policy autorises_types_liens_modif on public.types_liens for update to authenticated using (((select est_autorise()) and (not predefini))) with check (((select est_autorise()) and (not predefini) and (code is null)));
create policy autorises_types_liens_suppr on public.types_liens for delete to authenticated using (((select est_autorise()) and (not predefini)));

-- ---------- temps réel (publication supabase_realtime) ----------
-- agenda_evenements, categories, checklist, items, liens, propositions, questions, rappels, sequences, types_liens

-- ---------- tâches planifiées (pg_cron, heure UTC) ----------
-- select cron.schedule('maintenance-items', '40 * * * *', 'select public.maintenance_items()');
-- select cron.schedule('sequences', '*/15 * * * *', 'select public.sequences_actualiser()');

-- ---------- fonctions (code dans le fichier indiqué ; la dernière version l'emporte) ----------
-- Accès          est_autorise()                                              02_acces_reserve.sql
--                bloque_inscription() (inscriptions fermées)                 17_inscriptions_fermees.sql
-- Liste          liste_affichage(), deplacer_item(…)                         14_liste_affichage.sql
-- Tri mécanique  maintenance_items(), touche_modifie_le()                    15_maintenance_items.sql
-- Récurrence     echeance_suivante, heure_rappel, horizon_selon_echeance,
--                items_rappels_suivent, items_recurrence(_annulee)           04_rappels_recurrence.sql (+10_agenda.sql)
-- Sous-tâches    verifie_parent()                                            04_sous_taches_checklist.sql
-- Revue          repondre_proposition(…)                                     05_resume_et_revue.sql
-- Courses        protege_special, refuse_parent_courses, retient_article     06_liste_courses.sql
-- Questions      repondre_question(…)                                        07_questions.sql
-- Versions       garder_version_note(), restaurer_version(…)                 09_versions_notes.sql
-- Agenda         agenda_* , items_agenda_suppression, repondre_evenement     10_agenda.sql (+11_mails.sql)
-- Mails          mails_ajouter(…)                                            11_mails.sql
-- Séquences      items_sequence_entree/suivie, sequence_alerte,
--                sequences_actualiser, sequences_reglages                    13_sequences.sql
