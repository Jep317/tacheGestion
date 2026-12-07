-- Historique des notes, 2e étape (appliqué le 2026-12-07, migration versions_par_jour).
-- • Une version par jour : quand une note est modifiée un nouveau jour (heure de Paris), l'état d'avant
--   devient une version, datée de sa dernière modification. Une session qui passe minuit (dernière
--   modification il y a moins d'une heure) reste une seule version.
-- • Une version peut avoir un nom ; « Garder cette version » enregistre tout de suite l'état actuel.
-- • Fusionner : la version est masquée (supprime_le), jamais effacée, pour pouvoir annuler.
alter table note_versions add column if not exists nom text;
alter table note_versions add column if not exists supprime_le timestamptz;

-- Dernière modification du titre ou du texte de chaque note.
create table if not exists note_edition (
  item_id uuid primary key references items(id) on delete cascade,
  dernier timestamptz not null
);
alter table note_edition enable row level security;

create or replace function garder_version_note() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d timestamptz;
begin
  select e.dernier into d from public.note_edition e where e.item_id = old.id;
  insert into public.note_edition (item_id, dernier) values (old.id, now())
    on conflict (item_id) do update set dernier = excluded.dernier;
  if old.titre is null and coalesce(old.details, '') = '' then return new; end if;
  d := coalesce(d, old.modifie_le, old.cree_le);
  if (d at time zone 'Europe/Paris')::date >= (now() at time zone 'Europe/Paris')::date then return new; end if;
  if now() - d < interval '1 hour' then return new; end if;   -- session qui passe minuit
  if exists (select 1 from public.note_versions v
             where v.item_id = old.id and v.supprime_le is null and v.le >= d) then
    return new;                                                 -- état déjà gardé (« Garder cette version »)
  end if;
  insert into public.note_versions (item_id, titre, details, le) values (old.id, old.titre, old.details, d);
  return new;
end $$;

-- « Garder cette version » : l'état actuel devient une version tout de suite.
create or replace function garder_version(p_item uuid, p_nom text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare cur public.items; nouveau bigint;
begin
  if not public.est_autorise() then raise exception 'non autorisé'; end if;
  select * into cur from public.items where id = p_item;
  if not found then raise exception 'note introuvable'; end if;
  insert into public.note_versions (item_id, titre, details, raison, nom)
    values (cur.id, cur.titre, cur.details, 'gardee', nullif(btrim(p_nom), ''))
    returning id into nouveau;
  return nouveau;
end $$;

create or replace function renommer_version(p_version bigint, p_nom text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_autorise() then raise exception 'non autorisé'; end if;
  update public.note_versions set nom = nullif(btrim(p_nom), '') where id = p_version;
end $$;

-- Masque une version (fusion) ou la fait réapparaître (annuler).
create or replace function masquer_version(p_version bigint, p_masquer boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_autorise() then raise exception 'non autorisé'; end if;
  update public.note_versions set supprime_le = case when p_masquer then now() end where id = p_version;
end $$;
