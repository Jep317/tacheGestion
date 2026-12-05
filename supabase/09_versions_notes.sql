-- Historique des versions des notes (appliqué le 2026-12-05, migration versions_notes).
-- Chaque fois qu'une note change (titre ou texte), l'état d'AVANT est gardé, mais au plus une fois
-- toutes les 10 minutes : une session d'écriture (enregistrement auto toutes les 1,5 s) donne une version,
-- pas des centaines. Vaut pour toutes les modifications : appli, panneau Windows, widget, tri de Claude.
-- On garde les 60 dernières versions de chaque note. Restaurer garde d'abord l'état actuel (rien ne se perd).
create table note_versions (
  id       bigint generated always as identity primary key,
  item_id  uuid not null references items(id) on delete cascade,
  titre    text,
  details  text,
  le       timestamptz not null default now(),   -- moment où cet état a été remplacé
  raison   text not null default 'modification' -- modification, restauration
);
create index note_versions_item_idx on note_versions (item_id, le desc);
alter table note_versions enable row level security;
create policy "autorises_versions_lecture" on note_versions for select to authenticated
  using ((select est_autorise()));
-- Pas d'écriture directe : seuls le déclencheur et restaurer_version() ajoutent des versions.

create or replace function garder_version_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.titre is null and coalesce(old.details, '') = '' then return new; end if;
  if exists (select 1 from public.note_versions v
             where v.item_id = old.id and v.le > now() - interval '10 minutes') then
    return new;
  end if;
  insert into public.note_versions (item_id, titre, details) values (old.id, old.titre, old.details);
  delete from public.note_versions where id in (
    select id from public.note_versions where item_id = old.id order by le desc offset 60);
  return new;
end $$;
revoke execute on function garder_version_note() from public, anon, authenticated;

create trigger items_versions_notes after update of titre, details on items
  for each row
  when (new.type = 'note' and (old.titre is distinct from new.titre or old.details is distinct from new.details))
  execute function garder_version_note();

-- Remet une note dans l'état d'une version. L'état actuel est gardé avant, comme une version.
create or replace function restaurer_version(p_version bigint)
returns table (titre text, details text)
language plpgsql security definer set search_path = '' as $$
declare v public.note_versions; cur public.items;
begin
  if not public.est_autorise() then raise exception 'non autorisé'; end if;
  select * into v from public.note_versions where id = p_version;
  if not found then raise exception 'version introuvable'; end if;
  select * into cur from public.items where id = v.item_id;
  if not found then raise exception 'note introuvable'; end if;
  insert into public.note_versions (item_id, titre, details, raison)
    values (cur.id, cur.titre, cur.details, 'restauration');
  update public.items i set titre = coalesce(v.titre, i.titre), details = v.details where i.id = cur.id;
  insert into public.journal (item_id, action, avant, apres, par)
    values (cur.id, 'modifie', jsonb_build_object('titre', cur.titre, 'details', cur.details),
            jsonb_build_object('titre', v.titre, 'details', v.details, 'restaure_version', v.le), 'jeremie');
  return query select coalesce(v.titre, cur.titre), v.details;
end $$;
revoke execute on function restaurer_version(bigint) from public, anon;
grant execute on function restaurer_version(bigint) to authenticated;
