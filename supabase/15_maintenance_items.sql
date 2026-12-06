-- =====================================================================
-- Maintenance mécanique de la liste (étapes 1 quinquies, 3, 4, 4 bis et
-- ménage des questions de la consigne de tri). Journal : par = 'maintenance'.
-- Ne supprime jamais rien. Ne touche ni à la liste de courses (special),
-- ni aux notes sans horizon, ni à categories / checklist.
-- =====================================================================
create or replace function public.maintenance_items()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  jour        date := (now() at time zone 'Europe/Paris')::date;
  n_echeance  int := 0;
  n_remontee  int := 0;
  n_ordre     int := 0;
  n_questions int := 0;
begin
  -- Un seul passage à la fois (cron + tri planifié peuvent se croiser).
  if not pg_try_advisory_xact_lock(hashtext('public.maintenance_items')) then
    return jsonb_build_object('ignore', 'un autre passage est en cours');
  end if;

  -- 1 quinquies. Une tâche datée ne reste jamais sous l'horizon que donne
  -- son échéance (dépassée/aujourd'hui/demain -> maintenant, 7 j -> bientot,
  -- 30 j -> plus_tard). Elle perd son numéro d'ordre : l'étape 4 la replace.
  with cibles as (
    select i.id, i.horizon as h_avant, i.ordre as o_avant,
           public.horizon_selon_echeance(i.echeance) as h_apres
    from public.items i
    where i.etat in ('a_faire', 'en_cours')
      and i.special is null
      and i.horizon is not null
      and i.echeance is not null
      and public.horizon_selon_echeance(i.echeance) < i.horizon
  ), maj as (
    update public.items i
       set horizon = c.h_apres, ordre = null
      from cibles c
     where i.id = c.id
    returning i.id
  )
  insert into public.journal (item_id, action, avant, apres, par)
  select c.id, 'modifie',
         jsonb_build_object('horizon', c.h_avant, 'ordre', c.o_avant),
         jsonb_build_object('horizon', c.h_apres, 'raison', 'echeance'),
         'maintenance'
  from cibles c join maj using (id);
  get diagnostics n_echeance = row_count;

  -- 3. Remontée : tâche a_faire en plus_tard sans changement depuis 60 j
  -- -> bientot ; en bientot depuis 21 j -> maintenant. un_jour ne bouge pas.
  -- « Changement » = modifie_le (qui n'avance plus pour un simple ordre,
  -- voir touche_modifie_le) ou un déplacement fait par Jérémie.
  with ref as (
    select i.id, i.horizon, i.ordre,
           greatest(i.modifie_le,
                    (select max(j.le) from public.journal j
                      where j.item_id = i.id and j.par = 'jeremie')) as dernier
    from public.items i
    where i.etat = 'a_faire'
      and i.special is null
      and i.type in ('tache', 'course')
      and i.horizon in ('plus_tard', 'bientot')
  ), cibles as (
    select id, horizon as h_avant, ordre as o_avant,
           case horizon when 'plus_tard' then 'bientot'::public.item_horizon
                        else 'maintenant'::public.item_horizon end as h_apres
    from ref
    where (horizon = 'plus_tard' and dernier < now() - interval '60 days')
       or (horizon = 'bientot'   and dernier < now() - interval '21 days')
  ), maj as (
    update public.items i
       set horizon = c.h_apres, ordre = null
      from cibles c
     where i.id = c.id
    returning i.id
  )
  insert into public.journal (item_id, action, avant, apres, par)
  select c.id, 'modifie',
         jsonb_build_object('horizon', c.h_avant, 'ordre', c.o_avant),
         jsonb_build_object('horizon', c.h_apres, 'raison', 'remontee'),
         'maintenance'
  from cibles c join maj using (id);
  get diagnostics n_remontee = row_count;

  -- 4 + 4 bis. Ordre 1..n dans chaque horizon (tâches et courses, comme la
  -- liste de l'appli). On garde l'ordre actuel (celui de Jérémie et du tri),
  -- sauf qu'en tête passent les échéances dépassées, du jour et du lendemain
  -- (les retards d'abord), sauf si Jérémie a lui-même déplacé la tâche depuis
  -- qu'elle est devenue urgente. Les éléments sans ordre (nouveaux, ou qui
  -- viennent de changer d'horizon) vont à la fin, les plus proches échéances
  -- d'abord. À ordre égal (le tri a donné « 2 » à un nouvel élément), le plus
  -- récemment modifié passe devant.
  with base as (
    select i.id, i.horizon, i.ordre, i.echeance, i.echeance_heure,
           i.modifie_le, i.cree_le,
           (i.echeance is not null and i.echeance <= jour + 1
            and not exists (
              select 1 from public.journal j
               where j.item_id = i.id and j.par = 'jeremie' and j.action = 'deplace'
                 and j.le >= ((i.echeance - 1)::timestamp at time zone 'Europe/Paris')
            )) as urgent
    from public.items i
    where i.etat in ('a_faire', 'en_cours')
      and i.special is null
      and i.type in ('tache', 'course')
      and i.horizon is not null
  ), classe as (
    select id, horizon, ordre as o_avant,
           row_number() over (
             partition by horizon
             order by urgent desc,
                      case when urgent then echeance end asc,
                      case when urgent then echeance_heure end asc nulls last,
                      ordre asc nulls last,
                      case when ordre is null then echeance end asc nulls last,
                      modifie_le desc,
                      cree_le asc
           )::int as o_apres
    from base
  ), maj as (
    update public.items i
       set ordre = c.o_apres
      from classe c
     where i.id = c.id and i.ordre is distinct from c.o_apres
    returning i.id
  )
  insert into public.journal (item_id, action, avant, apres, par)
  select c.id, 'ordre',
         jsonb_build_object('ordre', c.o_avant),
         jsonb_build_object('ordre', c.o_apres, 'horizon', c.horizon),
         'maintenance'
  from classe c join maj using (id);
  get diagnostics n_ordre = row_count;

  -- Ménage des questions restées sans réponse plus de 7 jours.
  with q as (
    update public.questions
       set statut = 'expiree'
     where statut = 'en_attente' and cree_le < now() - interval '7 days'
    returning id, item_id, question
  )
  insert into public.journal (item_id, action, avant, apres, par)
  select q.item_id, 'question_expiree',
         jsonb_build_object('statut', 'en_attente'),
         jsonb_build_object('statut', 'expiree', 'question_id', q.id, 'question', q.question),
         'maintenance'
  from q;
  get diagnostics n_questions = row_count;

  return jsonb_build_object(
    'horizons_echeance', n_echeance,
    'remontees',         n_remontee,
    'ordres_changes',    n_ordre,
    'questions_expirees', n_questions
  );
end $$;

-- Personne d'autre que le serveur (pg_cron, connecteur Supabase) ne l'appelle.
revoke execute on function public.maintenance_items() from public, anon, authenticated;

-- Un simple changement d'ordre ou de priorité du jour ne compte plus comme une
-- modification (sinon la remontée de l'étape 3 et la règle « pas de
-- proposition pour une tâche modifiée ces 3 derniers jours » ne marchent jamais,
-- puisque l'ordre est renuméroté à chaque passage).
create or replace function public.touche_modifie_le()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - array['ordre','modifie_le','priorite_jour','priorite_rang','priorite_raison'])
     is distinct from
     (to_jsonb(old) - array['ordre','modifie_le','priorite_jour','priorite_rang','priorite_raison']) then
    new.modifie_le := now();
  end if;
  return new;
end $$;

-- Planification (pg_cron, heure UTC) :
-- (pg_cron est activé sur le projet « taches » depuis le 2026-12-05.)
create extension if not exists pg_cron;
-- Toutes les heures à :40 (heure UTC du serveur). Comme la fonction ne fait
-- rien quand tout est déjà en ordre, un passage horaire coûte presque rien,
-- suit le changement de date à minuit à Paris et tombe toujours 7 min avant
-- les tris de 6:47, 12:47 et 18:47 (heure d'hiver comme d'été).
select cron.schedule('maintenance-items', '40 * * * *', $$select public.maintenance_items()$$);
-- Pour l'arrêter : select cron.unschedule('maintenance-items');
-- Pour voir les passages : select * from cron.job_run_details order by start_time desc limit 20;
