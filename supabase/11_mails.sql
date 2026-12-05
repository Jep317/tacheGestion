-- Mails Gmail sous un libellé (par défaut « Tâches ») : chaque matin, Claude transforme les nouveaux en tâches à trier.
-- Réglage dans le même panneau « Agenda et mails » de l'appli web. Un mail n'est lu qu'une fois (table mails_vus).

alter table public.agenda_reglages
  add column if not exists mails_claude boolean not null default false,
  add column if not exists mails_libelle text not null default 'Tâches' check (length(mails_libelle) between 1 and 100),
  add column if not exists mails_derniere_lecture date;

create table if not exists public.mails_vus (
  message_id text primary key check (length(message_id) between 1 and 1024),
  item_id    uuid references public.items(id) on delete set null,
  le         timestamptz not null default now()
);
alter table public.mails_vus enable row level security;
create policy "autorises_mails_vus" on public.mails_vus for all to authenticated
  using ((select public.est_autorise())) with check ((select public.est_autorise()));

-- Claude passe tels quels les mails lus : [{"id","sujet","de","extrait","lien"}].
-- La base ne garde que les nouveaux : un élément « à trier » chacun (source 'mail'), et note la lecture du jour.
create or replace function public.mails_ajouter(p_mails jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  m jsonb;
  nouvel_id uuid;
  n integer := 0;
  texte text;
begin
  for m in select * from jsonb_array_elements(coalesce(p_mails, '[]'::jsonb)) loop
    continue when coalesce(m->>'id', '') = '' or exists (select 1 from public.mails_vus v where v.message_id = m->>'id');
    texte := left(coalesce(nullif(trim(m->>'sujet'), ''), '(mail sans objet)')
             || coalesce(' — ' || nullif(trim(m->>'extrait'), ''), ''), 2000);
    insert into public.items (texte_brut, details, etat, source)
    values (texte,
            concat_ws(E'\n', 'Mail' || coalesce(' de ' || nullif(trim(m->>'de'), ''), ''),
                      nullif(trim(m->>'lien'), '')),
            'a_trier', 'mail')
    returning id into nouvel_id;
    insert into public.mails_vus (message_id, item_id) values (m->>'id', nouvel_id);
    insert into public.journal (item_id, action, apres, par)
    values (nouvel_id, 'cree', jsonb_build_object('mail', m->>'id'), 'claude');
    n := n + 1;
  end loop;
  update public.agenda_reglages set mails_derniere_lecture = (now() at time zone 'Europe/Paris')::date where id = 1;
  return n;
end $$;

-- Travail d'agenda et de mails pour Claude (remplace la version de 10_agenda.sql : ajoute « mails »).
create or replace function public.agenda_travail()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  r public.agenda_reglages;
  jour date := (now() at time zone 'Europe/Paris')::date;
  envois jsonb := '[]'::jsonb;
begin
  select * into r from public.agenda_reglages where id = 1;
  if r.id is null then return jsonb_build_object('envois', envois, 'lire', false, 'mails', false); end if;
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
    'lire_au', jour + 7,
    'mails', r.mails_claude and (r.mails_derniere_lecture is null or r.mails_derniere_lecture < jour),
    'libelle', r.mails_libelle);
end $$;
