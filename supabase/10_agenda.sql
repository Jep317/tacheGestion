-- Agenda (Google ou autre) : les tâches datées vont dans l'agenda, les événements de l'agenda peuvent devenir des tâches.
-- Deux façons, au choix dans le panneau « Agenda » de l'appli web :
--   • par Claude (tri planifié + connecteur Google Agenda) : dans les deux sens, économe (rien à faire = aucun appel) ;
--   • par un lien d'abonnement ICS (fonction Edge agenda-ics) : tâches -> n'importe quel agenda, sans Claude.
-- Seules les tâches cochées « 📅 Dans l'agenda » partent, sauf si « toutes les tâches datées » est choisi.

alter table public.items
  add column if not exists agenda boolean not null default false,  -- 📅 cochée par Jérémie
  add column if not exists agenda_event_id text,                     -- événement Google créé par Claude pour cette tâche
  add column if not exists agenda_empreinte text;                    -- ce qui a été envoyé (titre, date, heure, fait)

create table if not exists public.agenda_reglages (
  id                smallint primary key default 1 check (id = 1),
  synchro_claude    boolean not null default false,  -- Claude envoie les tâches dans Google Agenda
  lecture_claude    boolean not null default false,  -- Claude propose chaque matin les événements à venir
  flux_ics          boolean not null default false,  -- lien d'abonnement ICS actif
  toutes_echeances  boolean not null default false,  -- toutes les tâches datées, pas seulement les 📅
  calendrier        text not null default 'primary' check (length(calendrier) between 1 and 200),
  jeton             uuid not null default gen_random_uuid(),  -- secret du lien ICS
  derniere_lecture  date,
  modifie_le        timestamptz not null default now()
);
insert into public.agenda_reglages default values on conflict do nothing;
alter table public.agenda_reglages enable row level security;
create policy "autorises_agenda_reglages_lire" on public.agenda_reglages for select to authenticated
  using ((select public.est_autorise()));
create policy "autorises_agenda_reglages_modifier" on public.agenda_reglages for update to authenticated
  using ((select public.est_autorise())) with check ((select public.est_autorise()));

-- Événements de l'agenda déjà vus : proposés, ajoutés aux tâches ou refusés (on ne redemande jamais).
create table if not exists public.agenda_evenements (
  event_id    text primary key check (length(event_id) between 1 and 1024),
  titre       text not null check (length(titre) between 1 and 200),
  jour        date not null,
  heure       time,
  statut      text not null default 'propose' check (statut in ('propose', 'ajoute', 'refuse')),
  item_id     uuid references public.items(id) on delete set null,
  cree_le     timestamptz not null default now(),
  repondu_le  timestamptz
);
create index if not exists agenda_evenements_statut_idx on public.agenda_evenements (statut, jour);
alter table public.agenda_evenements enable row level security;
create policy "autorises_agenda_evenements" on public.agenda_evenements for all to authenticated
  using ((select public.est_autorise())) with check ((select public.est_autorise()));
alter publication supabase_realtime add table public.agenda_evenements;

-- Événements à effacer de Google après la suppression (🗑) d'une tâche qui y était.
create table if not exists public.agenda_suppressions (
  event_id text primary key,
  le       timestamptz not null default now(),
  traite   boolean not null default false
);
alter table public.agenda_suppressions enable row level security;
create policy "autorises_agenda_suppressions" on public.agenda_suppressions for all to authenticated
  using ((select public.est_autorise())) with check ((select public.est_autorise()));

create or replace function public.items_agenda_suppression()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.agenda_event_id is not null then
    insert into public.agenda_suppressions (event_id) values (old.agenda_event_id)
      on conflict (event_id) do update set traite = false, le = now();
  end if;
  return old;
end $$;
create trigger items_agenda_suppression after delete on public.items
  for each row execute function public.items_agenda_suppression();

-- Titre tel qu'il apparaît dans l'agenda (✓ devant quand c'est fait).
create or replace function public.agenda_titre(i public.items)
returns text language sql stable set search_path = '' as $$
  select case when i.etat = 'fait' then '✓ ' else '' end || coalesce(nullif(i.titre, ''), left(i.texte_brut, 120))
$$;

create or replace function public.agenda_empreinte_de(i public.items)
returns text language sql stable set search_path = '' as $$
  select md5(public.agenda_titre(i) || '|' || coalesce(i.echeance::text, '') || '|' || coalesce(i.echeance_heure::text, ''))
$$;

-- Les tâches qui doivent être dans l'agenda (par Claude ou par le lien ICS).
-- Une tâche venue d'un événement de l'agenda n'y est jamais renvoyée (pas de doublon).
create or replace function public.agenda_voulu(i public.items, r public.agenda_reglages)
returns boolean language sql stable set search_path = '' as $$
  select i.echeance is not null
     and i.special is null
     and i.type in ('tache', 'course')
     and (i.agenda or r.toutes_echeances)
     and (i.etat in ('a_faire', 'en_cours') or (i.etat = 'fait' and i.agenda_event_id is not null))
     and not exists (select 1 from public.agenda_evenements e where e.item_id = i.id)
$$;

-- Travail d'agenda pour Claude. Ne coûte rien quand il n'y a rien à faire : envois vide et lire = false.
-- envois : action creer | modifier | supprimer, avec ce qu'il faut pour l'événement.
create or replace function public.agenda_travail()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  r public.agenda_reglages;
  jour date := (now() at time zone 'Europe/Paris')::date;
  envois jsonb := '[]'::jsonb;
begin
  select * into r from public.agenda_reglages where id = 1;
  if r.id is null then return jsonb_build_object('envois', envois, 'lire', false); end if;
  if r.synchro_claude then
    select coalesce(jsonb_agg(x order by x->>'jour'), '[]'::jsonb) into envois from (
      select jsonb_build_object(
               'id', i.id,
               'action', case when i.agenda_event_id is null then 'creer'
                              when not public.agenda_voulu(i, r) then 'supprimer' else 'modifier' end,
               'event_id', i.agenda_event_id,
               'titre', public.agenda_titre(i),
               'jour', i.echeance,
               'heure', to_char(i.echeance_heure, 'HH24:MI'),
               'lien', 'https://jep317.github.io/tacheGestion/?item=' || i.id) as x
      from public.items i
      where (public.agenda_voulu(i, r) and i.agenda_event_id is null and i.etat <> 'fait')
         or (public.agenda_voulu(i, r) and i.agenda_event_id is not null and i.agenda_empreinte is distinct from public.agenda_empreinte_de(i))
         or (not public.agenda_voulu(i, r) and i.agenda_event_id is not null)
      union all
      select jsonb_build_object('id', null, 'action', 'supprimer', 'event_id', s.event_id)
      from public.agenda_suppressions s where not s.traite
    ) t;
  end if;
  return jsonb_build_object(
    'calendrier', r.calendrier,
    'envois', envois,
    'lire', r.lecture_claude and (r.derniere_lecture is null or r.derniere_lecture < jour),
    'lire_du', jour,
    'lire_au', jour + 7);
end $$;

-- Claude dit ce qu'il a fait dans Google. p_event_id = id de l'événement (null après une suppression).
create or replace function public.agenda_envoye(p_id uuid, p_action text, p_event_id text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  i public.items;
begin
  if p_id is null then
    update public.agenda_suppressions set traite = true where event_id = p_event_id;
    return 'ok';
  end if;
  select * into i from public.items where id = p_id for update;
  if i.id is null then return 'inconnue'; end if;
  if p_action = 'supprimer' then
    update public.items set agenda_event_id = null, agenda_empreinte = null where id = p_id;
  else
    update public.items set agenda_event_id = coalesce(p_event_id, agenda_event_id),
                            agenda_empreinte = public.agenda_empreinte_de(i)
     where id = p_id;
  end if;
  return 'ok';
end $$;

-- Claude passe tels quels les événements lus dans Google : [{"id","titre","jour":"AAAA-MM-JJ","heure":"HH:MM"|null}].
-- La base ne garde que les nouveaux (ni déjà vus, ni créés pour une tâche) et note la lecture du jour.
create or replace function public.agenda_proposer(p_evenements jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  n integer;
begin
  insert into public.agenda_evenements (event_id, titre, jour, heure)
  select e->>'id', left(coalesce(nullif(trim(e->>'titre'), ''), '(sans titre)'), 200),
         (e->>'jour')::date, nullif(e->>'heure', '')::time
  from jsonb_array_elements(coalesce(p_evenements, '[]'::jsonb)) e
  where coalesce(e->>'id', '') <> '' and e->>'jour' is not null
    and not exists (select 1 from public.items i where i.agenda_event_id = e->>'id')
    and coalesce(e->>'titre', '') not like '✓ %'
  on conflict (event_id) do nothing;
  get diagnostics n = row_count;
  update public.agenda_reglages set derniere_lecture = (now() at time zone 'Europe/Paris')::date where id = 1;
  return n;
end $$;

-- Réponse de Jérémie dans l'appli : oui = nouvelle tâche à trier (Claude la range au prochain passage).
create or replace function public.repondre_evenement(p_event_id text, p_oui boolean)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  e public.agenda_evenements;
  nouvel_id uuid;
begin
  select * into e from public.agenda_evenements where event_id = p_event_id and statut = 'propose' for update;
  if e.event_id is null then return 'deja_traite'; end if;
  if not p_oui then
    update public.agenda_evenements set statut = 'refuse', repondu_le = now() where event_id = p_event_id;
    return 'refuse';
  end if;
  insert into public.items (texte_brut, titre, type, etat, echeance, echeance_heure, source)
  values (e.titre, e.titre, 'tache', 'a_trier', e.jour, e.heure, 'agenda')
  returning id into nouvel_id;
  update public.agenda_evenements set statut = 'ajoute', item_id = nouvel_id, repondu_le = now() where event_id = p_event_id;
  insert into public.journal (item_id, action, apres, par)
  values (nouvel_id, 'cree', jsonb_build_object('agenda', e.event_id, 'jour', e.jour), 'appli');
  return 'ajoute';
end $$;

-- Lien ICS : lu par la fonction Edge agenda-ics.
create or replace function public.agenda_ics(p_jeton uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r public.agenda_reglages;
begin
  -- Réservée à la fonction Edge (clé de service). Le jeton est de toute façon le secret du lien.
  if coalesce(current_setting('request.jwt.claims', true)::jsonb->>'role', '') <> 'service_role'
     and current_user not in ('postgres', 'service_role') then
    return null;
  end if;
  select * into r from public.agenda_reglages where id = 1 and flux_ics and jeton = p_jeton;
  if r.id is null then return null; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id, 'titre', public.agenda_titre(i), 'jour', i.echeance,
      'heure', to_char(i.echeance_heure, 'HH24:MI'), 'modifie', i.modifie_le,
      'lien', 'https://jep317.github.io/tacheGestion/?item=' || i.id) order by i.echeance)
    from public.items i
    where i.echeance is not null and i.special is null and i.type in ('tache', 'course')
      and (i.agenda or r.toutes_echeances)
      and (i.etat in ('a_faire', 'en_cours') or (i.etat = 'fait' and i.echeance >= current_date - 60))
      and not exists (select 1 from public.agenda_evenements e where e.item_id = i.id)
  ), '[]'::jsonb);
end $$;

-- Droits : les fonctions appelées par l'appli et par Claude sont « security invoker »
-- (la sécurité de ligne s'applique : sans compte autorisé, elles ne voient et n'écrivent rien).

-- Répétitions : l'occurrence suivante garde la case 📅 (mais pas l'événement, elle aura le sien).
create or replace function public.items_recurrence()
returns trigger language plpgsql set search_path = '' as $function$
declare
  aujourd_hui date := (now() at time zone 'Europe/Paris')::date;
  base date;
  prochaine date;
  nouvel_id uuid;
  garde int := 0;
begin
  if old.etat = 'fait' and new.etat <> 'fait' then
    new.suite_id := null;
    return new;
  end if;

  if new.etat <> 'fait' or old.etat = 'fait' or new.recurrence is null or new.suite_id is not null then
    return new;
  end if;

  if new.recurrence->>'depuis' = 'fait' then
    prochaine := public.echeance_suivante(new.recurrence, aujourd_hui);
  else
    base := coalesce(new.echeance, aujourd_hui);
    prochaine := public.echeance_suivante(new.recurrence, base);
    while prochaine is not null and prochaine <= aujourd_hui and garde < 1000 loop
      prochaine := public.echeance_suivante(new.recurrence, prochaine);
      garde := garde + 1;
    end loop;
  end if;
  if prochaine is null then return new; end if;

  insert into public.items (texte_brut, titre, details, type, espace, horizon, etat, theme, projet,
                            categorie_id, parent_id, echeance, echeance_heure, recurrence, source, trie_le, agenda)
  values (new.texte_brut, new.titre, new.details, new.type, new.espace,
          coalesce(public.horizon_selon_echeance(prochaine), new.horizon),
          case when new.titre is null then 'a_trier'::public.item_etat else 'a_faire'::public.item_etat end,
          new.theme, new.projet, new.categorie_id, new.parent_id, prochaine, new.echeance_heure, new.recurrence,
          'recurrence', new.trie_le, new.agenda)
  returning id into nouvel_id;

  insert into public.rappels (item_id, titre, texte, relatif_min, quand)
  select nouvel_id, r.titre, r.texte, r.relatif_min, public.heure_rappel(prochaine, r.relatif_min)
  from public.rappels r where r.item_id = new.id and r.relatif_min is not null;

  insert into public.checklist (item_id, texte, coche, ordre)
  select nouvel_id, c.texte, false, c.ordre from public.checklist c where c.item_id = new.id;

  insert into public.journal (item_id, action, avant, apres, par)
  values (nouvel_id, 'cree', jsonb_build_object('repete', new.id),
          jsonb_build_object('echeance', prochaine, 'recurrence', new.recurrence), 'recurrence');

  new.suite_id := nouvel_id;
  return new;
end $function$;
