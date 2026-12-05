-- Liens dessinés entre notes sur la carte (appliqué le 2026-12-05, migration liens_notes).
-- Un lien va d'une note (de) à une autre (vers), part d'un côté de chaque note (haut, bas, gauche, droite),
-- a un type (style du trait) et un libellé libre (vide = le libellé par défaut du type).
-- Les liens [[Titre]] écrits dans le texte ne sont pas ici : ils sont lus dans items.details
-- et dessinés avec le type « Mentionne » (code 'mentionne').

create table types_liens (
  id        uuid primary key default gen_random_uuid(),
  nom       text not null check (length(trim(nom)) between 1 and 40),
  libelle   text check (libelle is null or length(libelle) <= 60), -- libellé proposé pour un nouveau lien (sinon le nom)
  trait     text not null default 'plein' check (trait in ('plein', 'tirets', 'points')),
  fleche    text not null default 'fin' check (fleche in ('fin', 'deux', 'aucune')),
  couleur   text not null default 'gris' check (couleur in ('gris', 'vert', 'bleu', 'orange', 'rouge', 'violet')),
  epaisseur smallint not null default 2 check (epaisseur between 1 and 3),
  predefini boolean not null default false, -- types fournis : ni modifiables ni supprimables
  code      text unique,                    -- types fournis : 'mentionne', 'cause', …
  ordre     integer not null default 100,
  cree_le   timestamptz not null default now()
);
create unique index types_liens_nom_unique on types_liens (lower(trim(nom)));
alter table types_liens enable row level security;
create policy "autorises_types_liens_lecture" on types_liens for select to authenticated
  using ((select est_autorise()));
create policy "autorises_types_liens_ajout" on types_liens for insert to authenticated
  with check ((select est_autorise()) and not predefini and code is null);
create policy "autorises_types_liens_modif" on types_liens for update to authenticated
  using ((select est_autorise()) and not predefini) with check ((select est_autorise()) and not predefini and code is null);
create policy "autorises_types_liens_suppr" on types_liens for delete to authenticated
  using ((select est_autorise()) and not predefini);

insert into types_liens (code, nom, libelle, trait, fleche, couleur, epaisseur, predefini, ordre) values
  ('mentionne', 'Mentionne',      'mentionne',  'plein',  'aucune', 'gris',   1, true, 0),
  ('cause',     'Cause → effet',  'entraîne',   'plein',  'fin',    'bleu',   2, true, 1),
  ('depend',    'Dépend de',      'dépend de',  'tirets', 'fin',    'orange', 2, true, 2),
  ('ensuite',   'Ensuite',        'ensuite',    'plein',  'fin',    'vert',   1, true, 3),
  ('detaille',  'Détaille',       'détaille',   'points', 'fin',    'violet', 2, true, 4),
  ('oppose',    'S''oppose à',    's''oppose à','plein',  'deux',   'rouge',  2, true, 5),
  ('voir',      'Voir aussi',     'voir aussi', 'tirets', 'aucune', 'gris',   1, true, 6);

create table liens (
  id        uuid primary key default gen_random_uuid(),
  de        uuid not null references items(id) on delete cascade,
  vers      uuid not null references items(id) on delete cascade,
  cote_de   text check (cote_de in ('haut', 'bas', 'gauche', 'droite')),
  cote_vers text check (cote_vers in ('haut', 'bas', 'gauche', 'droite')),
  type_id   uuid references types_liens(id) on delete set null,
  libelle   text check (libelle is null or length(libelle) <= 80),
  cree_le   timestamptz not null default now(),
  check (de <> vers)
);
create index liens_de_idx on liens (de);
create index liens_vers_idx on liens (vers);
create index liens_type_idx on liens (type_id);
alter table liens enable row level security;
create policy "autorises_liens" on liens for all to authenticated
  using ((select est_autorise())) with check ((select est_autorise()));

alter publication supabase_realtime add table types_liens;
alter publication supabase_realtime add table liens;
