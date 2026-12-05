-- Séquences de tâches : un plan de travail ordonné, N tâches par jour travaillé.
-- Les tâches d'une séquence sont des tâches normales (items) avec sequence_id / sequence_rang.
-- Elles n'ont pas d'horizon : seules celles « du jour » (sequence_jour renseigné) s'affichent,
-- dans leur propre bloc. Le calcul est fait ici (pas par le tri de Claude).

create table if not exists public.sequences (
  id            uuid primary key default gen_random_uuid(),
  nom           text not null check (length(nom) between 1 and 80),
  couleur       text not null default '#3b7a6b' check (couleur ~ '^#[0-9a-fA-F]{6}$'),
  jours         smallint[] not null default '{1,2,3,4,5}',   -- 1 = lundi … 7 = dimanche
  par_jour      smallint not null default 2 check (par_jour between 1 and 20),
  mode          text not null default 'limite' check (mode in ('limite', 'suite')),
  en_pause      boolean not null default false,
  alerte_debut  boolean not null default false,
  heure_debut   time not null default '09:00',
  alerte_rappel boolean not null default false,
  heure_rappel  time not null default '18:00',
  ordre         integer not null default 0,
  archivee      boolean not null default false,   -- « supprimer » = archiver (rien n'est jamais effacé)
  cree_le       timestamptz not null default now()
);

alter table public.sequences enable row level security;
create policy autorises_sequences on public.sequences for all
  using ((select public.est_autorise())) with check ((select public.est_autorise()));

alter table public.items
  add column if not exists sequence_id   uuid references public.sequences(id),
  add column if not exists sequence_rang integer,
  add column if not exists sequence_jour date;
create index if not exists items_sequence_idx on public.items (sequence_id, sequence_rang);

-- Une ligne de « rappels » par séquence et par genre d'alerte, réutilisée chaque jour :
-- son heure est avancée au jour travaillé, ou repoussée en 2999 quand l'alerte ne doit pas sonner.
create table if not exists public.sequences_alertes (
  sequence_id uuid not null references public.sequences(id),
  genre       text not null check (genre in ('debut', 'rappel')),
  rappel_id   uuid not null,
  primary key (sequence_id, genre)
);
alter table public.sequences_alertes enable row level security;
create policy autorises_sequences_alertes on public.sequences_alertes for all
  using ((select public.est_autorise())) with check ((select public.est_autorise()));

-- Le rang et le jour de séquence ne comptent pas comme une « modification » de la tâche.
create or replace function public.touche_modifie_le()
 returns trigger language plpgsql set search_path to '' as $$
begin
  if (to_jsonb(new) - array['ordre','modifie_le','priorite_jour','priorite_rang','priorite_raison','sequence_rang','sequence_jour'])
     is distinct from
     (to_jsonb(old) - array['ordre','modifie_le','priorite_jour','priorite_rang','priorite_raison','sequence_rang','sequence_jour']) then
    new.modifie_le := now();
  end if;
  return new;
end $$;

-- Pose ou repousse une alerte de séquence (ligne de « rappels » sans item, réutilisée).
create or replace function public.sequence_alerte(p_seq uuid, p_genre text, p_voulu boolean,
                                                   p_quand timestamptz, p_titre text, p_texte text)
 returns void language plpgsql set search_path to '' as $$
declare
  rid     uuid;
  actuel  timestamptz;
  jamais  constant timestamptz := '2999-12-31 12:00+00';
begin
  select a.rappel_id, r.quand into rid, actuel
    from public.sequences_alertes a left join public.rappels r on r.id = a.rappel_id
   where a.sequence_id = p_seq and a.genre = p_genre;
  if p_voulu and p_quand > now() then
    if rid is null or actuel is null then
      insert into public.rappels (titre, texte, quand) values (p_titre, p_texte, p_quand) returning id into rid;
      insert into public.sequences_alertes (sequence_id, genre, rappel_id) values (p_seq, p_genre, rid)
        on conflict (sequence_id, genre) do update set rappel_id = excluded.rappel_id;
    else
      update public.rappels set titre = p_titre, texte = p_texte, quand = p_quand
       where id = rid and (titre, texte, quand) is distinct from (p_titre, p_texte, p_quand);
    end if;
  elsif not p_voulu and actuel is not null and actuel > now() and actuel <> jamais then
    -- plus besoin (tout est fait, pause, réglage coupé) : on la repousse, elle ne sonnera pas
    update public.rappels set quand = jamais where id = rid;
  end if;
end $$;

-- Calcule les tâches du jour (et les alertes) d'une séquence, ou de toutes (p_seq null).
-- Mode « limite » : N par jour, celles faites aujourd'hui comptent.
-- Mode « suite »  : toujours N à faire ; dès qu'une est faite, la suivante arrive.
-- Une tâche du jour non faite reste du jour (elle compte dans les N du jour travaillé suivant).
create or replace function public.sequences_actualiser(p_seq uuid default null)
 returns integer language plpgsql set search_path to '' as $$
declare
  jour    date := (now() at time zone 'Europe/Paris')::date;
  dow     int  := extract(isodow from (now() at time zone 'Europe/Paris'))::int;
  s       record;
  n_ouv   int;
  n_faites int;
  besoin  int;
  k       int;
  total   int := 0;
  travail boolean;
  liste   text;
begin
  for s in select * from public.sequences where p_seq is null or id = p_seq loop
    travail := not s.en_pause and not s.archivee and dow = any(s.jours);
    if travail then
      select count(*) into n_ouv from public.items
       where sequence_id = s.id and etat in ('a_faire', 'en_cours') and sequence_jour is not null;
      n_faites := 0;
      if s.mode = 'limite' then
        select count(*) into n_faites from public.items
         where sequence_id = s.id and etat = 'fait' and sequence_jour is not null
           and (coalesce(fait_le, modifie_le) at time zone 'Europe/Paris')::date = jour;
      end if;
      besoin := s.par_jour - n_ouv - n_faites;
      if besoin > 0 then
        with c as (
          select id from public.items
           where sequence_id = s.id and etat in ('a_faire', 'en_cours') and sequence_jour is null
           order by sequence_rang asc nulls last, cree_le asc
           limit besoin
        )
        update public.items i set sequence_jour = jour from c where i.id = c.id;
        get diagnostics k = row_count;
        total := total + k;
      end if;
    end if;

    -- alertes du jour
    select count(*), string_agg(coalesce(nullif(titre, ''), texte_brut), ' · ' order by sequence_rang nulls last)
      into n_ouv, liste
      from public.items
     where sequence_id = s.id and etat in ('a_faire', 'en_cours') and sequence_jour is not null;
    perform public.sequence_alerte(s.id, 'debut',
      travail and s.alerte_debut and n_ouv > 0,
      (jour + s.heure_debut) at time zone 'Europe/Paris',
      'Séquence · ' || s.nom,
      case when n_ouv = 1 then '1 tâche aujourd''hui : ' else n_ouv || ' tâches aujourd''hui : ' end || coalesce(liste, ''));
    perform public.sequence_alerte(s.id, 'rappel',
      travail and s.alerte_rappel and n_ouv > 0,
      (jour + s.heure_rappel) at time zone 'Europe/Paris',
      'Séquence · ' || s.nom,
      case when n_ouv = 1 then 'Il te reste 1 tâche : ' else 'Il te reste ' || n_ouv || ' tâches : ' end || coalesce(liste, ''));
  end loop;
  return total;
end $$;

revoke execute on function public.sequences_actualiser(uuid) from anon;
revoke execute on function public.sequence_alerte(uuid, text, boolean, timestamptz, text, text) from anon, authenticated;
grant execute on function public.sequences_actualiser(uuid) to authenticated;

-- Déclencheurs : une tâche faite / ajoutée / retirée, ou un réglage changé => on recalcule la séquence.
create or replace function public.items_sequence_suivie()
 returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and old.sequence_id is not null and old.sequence_id is distinct from new.sequence_id then
    perform public.sequences_actualiser(old.sequence_id);
  end if;
  if new.sequence_id is not null then
    perform public.sequences_actualiser(new.sequence_id);
  end if;
  return null;
end $$;

create trigger items_sequence_suivie_ins
  after insert on public.items
  for each row when (new.sequence_id is not null)
  execute function public.items_sequence_suivie();
create trigger items_sequence_suivie_maj
  after update of etat, sequence_id, titre on public.items
  for each row when (new.sequence_id is not null or old.sequence_id is not null)
  execute function public.items_sequence_suivie();

-- Entrée / sortie d'une séquence : la tâche quitte (ou retrouve) les horizons.
create or replace function public.items_sequence_entree()
 returns trigger language plpgsql set search_path to '' as $$
begin
  if new.sequence_id is not null and (tg_op = 'INSERT' or old.sequence_id is distinct from new.sequence_id) then
    new.horizon := null;
    new.ordre := null;
    new.priorite_jour := null; new.priorite_rang := null; new.priorite_raison := null;
    new.sequence_jour := null;
    if new.etat = 'a_trier' then new.etat := 'a_faire'; end if;
    if new.titre is null or new.titre = '' then new.titre := new.texte_brut; end if;
    if new.sequence_rang is null then
      select coalesce(max(sequence_rang), 0) + 1 into new.sequence_rang
        from public.items where sequence_id = new.sequence_id;
    end if;
  elsif tg_op = 'UPDATE' and new.sequence_id is null and old.sequence_id is not null then
    new.horizon := coalesce(new.horizon, 'maintenant');
    new.ordre := null;
    new.sequence_rang := null;
    new.sequence_jour := null;
  end if;
  return new;
end $$;

create trigger items_sequence_entree
  before insert or update of sequence_id on public.items
  for each row execute function public.items_sequence_entree();

-- Réglages changés (jours, nombre, mode, pause, alertes) : on recalcule tout de suite.
-- Séquence archivée (« supprimée ») : ses tâches restantes reviennent dans les horizons
-- (celles du jour dans « Maintenant », les autres dans « Bientôt »), ses alertes ne sonnent plus.
create or replace function public.sequences_reglages()
 returns trigger language plpgsql set search_path to '' as $$
begin
  if new.archivee and (tg_op = 'INSERT' or not old.archivee) then
    update public.items
       set horizon = coalesce(horizon, case when sequence_jour is not null then 'maintenant' else 'bientot' end::public.item_horizon),
           sequence_id = null
     where sequence_id = new.id and etat in ('a_trier', 'a_faire', 'en_cours');
  end if;
  perform public.sequences_actualiser(new.id);
  return null;
end $$;
create trigger sequences_reglages after insert or update on public.sequences
  for each row execute function public.sequences_reglages();

alter publication supabase_realtime add table public.sequences;

-- Changement de jour et heures d'alerte : toutes les 15 minutes.
select cron.schedule('sequences', '*/15 * * * *', 'select public.sequences_actualiser()');
