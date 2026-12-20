-- Propre à la version travail : relie un élément (tâche, note) à un objet de Polarion ou du GitHub de l'entreprise.
-- Rempli plus tard par les connecteurs (travail/connecteurs/). Lecture seule côté Polarion/GitHub pour commencer.
create table public.liens_externes (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.items(id) on delete set null,
  source text not null check (source in ('polarion', 'github')),
  ref text not null,                 -- identifiant chez la source : « PROJ-123 », « org/depot#42 »
  type_objet text,                   -- user story, tâche, bug, issue, pull request…
  parent_ref text,                   -- la US parente d'un ticket Polarion, par exemple
  url text,
  titre text,
  etat text,                         -- statut chez la source (colonnes du futur Kanban)
  donnees jsonb,                     -- le reste, tel que reçu
  vu_le timestamptz not null default now(),
  cree_le timestamptz not null default now(),
  unique (source, ref)
);
create index liens_externes_item on public.liens_externes (item_id);
