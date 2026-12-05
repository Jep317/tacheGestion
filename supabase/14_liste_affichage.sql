-- Code partagé entre l'appli web (et donc le panneau Windows) et le widget Android, rangé dans la base :
--  * liste_affichage() : la liste prête à afficher en un seul appel (au lieu de 7 à 12 requêtes),
--    avec les compteurs calculés ici (sous-tâches « 2/5 », checklist « ☑ 2/4 », séquences « 3/12 »).
--    Ne renvoie que ce qui est ouvert : les vieilles sous-tâches et checklists ne voyagent plus.
--  * deplacer_item() : glisser-déposer / « Monter », « Descendre », « En tête » du widget, en une seule écriture,
--    avec la renumérotation de l'horizon et l'inscription au journal.
-- Les deux s'exécutent avec les droits de l'appelant : la sécurité RLS (est_autorise) s'applique comme avant.

create or replace function public.liste_affichage()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with ouverts as (
    select i.* from public.items i where i.etat in ('a_trier', 'a_faire', 'en_cours')
  ),
  enfants as (
    select e.parent_id,
           count(*) filter (where e.etat <> 'abandonne') as total,
           count(*) filter (where e.etat = 'fait') as faites
      from public.items e
     where e.parent_id in (select id from ouverts) and e.type in ('tache', 'course')
     group by e.parent_id
  ),
  lignes as (
    select l.item_id, count(*) as total, count(*) filter (where l.coche) as cochees
      from public.checklist l
     where l.item_id in (select id from ouverts)
     group by l.item_id
  ),
  parents as (
    select p.id, p.titre, p.texte_brut, p.parent_id, p.etat, p.type
      from public.items p
     where p.id in (select parent_id from ouverts where parent_id is not null)
  ),
  seq_faites as (
    select f.sequence_id,
           count(*) as faites,
           count(*) filter (where (coalesce(f.fait_le, f.modifie_le) at time zone 'Europe/Paris')::date
                                  = (now() at time zone 'Europe/Paris')::date) as faites_auj
      from public.items f
     where f.sequence_id is not null and f.etat = 'fait'
     group by f.sequence_id
  )
  select jsonb_build_object(
    'jour', (now() at time zone 'Europe/Paris')::date,
    'items', coalesce((
      select jsonb_agg(
               (to_jsonb(o) - 'agenda_empreinte' - 'espace')
               || jsonb_build_object(
                    'categorie_nom', c.nom,
                    'parent_titre', coalesce(nullif(p.titre, ''), p.texte_brut),
                    'sous_faites', coalesce(e.faites, 0), 'sous_total', coalesce(e.total, 0),
                    'check_cochees', coalesce(l.cochees, 0), 'check_total', coalesce(l.total, 0))
               order by o.ordre asc nulls last, o.cree_le asc)
        from ouverts o
        left join public.categories c on c.id = o.categorie_id
        left join parents p on p.id = o.parent_id
        left join enfants e on e.parent_id = o.id
        left join lignes l on l.item_id = o.id
       where o.special is null), '[]'::jsonb),
    'courses', (
      select to_jsonb(o) - 'agenda_empreinte' - 'espace'
             || jsonb_build_object('restants', coalesce(l.total - l.cochees, 0))
        from ouverts o left join lignes l on l.item_id = o.id
       where o.special = 'courses'
       limit 1),
    'hors_liste', coalesce((select jsonb_agg(to_jsonb(p)) from parents p where p.etat not in ('a_trier', 'a_faire', 'en_cours')), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nom', c.nom, 'ordre', c.ordre) order by c.ordre, c.nom)
                              from public.categories c), '[]'::jsonb),
    'checklist', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'texte', l.texte, 'coche', l.coche,
                                                               'ordre', l.ordre, 'cree_le', l.cree_le) order by l.ordre, l.cree_le)
                             from public.checklist l where l.item_id in (select id from ouverts)), '[]'::jsonb),
    'sequences', coalesce((
      select jsonb_agg(to_jsonb(s) || jsonb_build_object('faites', coalesce(f.faites, 0), 'faites_auj', coalesce(f.faites_auj, 0))
                       order by s.ordre, s.cree_le)
        from public.sequences s left join seq_faites f on f.sequence_id = s.id
       where not s.archivee), '[]'::jsonb)
  )
$$;

comment on function public.liste_affichage() is
  'Liste prête à afficher (appli web, Carte, widget Android) : éléments ouverts + compteurs, catégories, checklist des éléments ouverts, séquences.';

create or replace function public.deplacer_item(
  p_id uuid,
  p_horizon public.item_horizon,
  p_position int default null,   -- 0 = en tête ; null = à la fin
  p_mode text default null,      -- ou bien : 'tete' | 'monter' | 'descendre' | 'fin' (boutons du widget)
  p_par text default 'jeremie'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  it public.items;
  ids uuid[];
  avant int;
  pos int;
  n int;
begin
  select * into it from public.items where id = p_id for update;
  if not found then raise exception 'Élément introuvable'; end if;
  if it.special is not null or it.sequence_id is not null or it.type not in ('tache', 'course') then
    raise exception 'Cet élément ne se range pas dans un horizon';
  end if;
  if p_horizon is null then raise exception 'Horizon manquant'; end if;

  -- Les autres tâches ouvertes de l'horizon visé, dans leur ordre actuel (verrouillées le temps du calcul).
  perform 1 from public.items
   where horizon = p_horizon and etat in ('a_faire', 'en_cours') and type in ('tache', 'course')
     and special is null and sequence_id is null
   for update;
  select coalesce(array_agg(id order by ordre asc nulls last, cree_le asc), '{}') into ids
    from public.items
   where horizon = p_horizon and etat in ('a_faire', 'en_cours') and type in ('tache', 'course')
     and special is null and sequence_id is null;

  avant := array_position(ids, p_id) - 1;   -- place actuelle (0 = en tête), null si ailleurs
  ids := array_remove(ids, p_id);
  n := cardinality(ids);
  pos := case p_mode
           when 'tete' then 0
           when 'fin' then n
           when 'monter' then case when avant is null then n else avant - 1 end
           when 'descendre' then case when avant is null then n else avant + 1 end
           else coalesce(p_position, n)
         end;
  pos := least(greatest(pos, 0), n);
  ids := ids[1:pos] || p_id || ids[pos + 1:n];

  update public.items i
     set ordre = k.rang,
         horizon = case when i.id = p_id then p_horizon else i.horizon end,
         etat = case when i.id = p_id and i.etat = 'a_trier' then 'a_faire'::public.item_etat else i.etat end
    from unnest(ids) with ordinality as k(id, rang)
   where i.id = k.id
     and (i.ordre is distinct from k.rang::int
          or (i.id = p_id and (i.horizon is distinct from p_horizon or i.etat = 'a_trier')));

  insert into public.journal (item_id, action, avant, apres, par)
  values (p_id, 'deplace',
          jsonb_build_object('horizon', it.horizon, 'ordre', it.ordre)
            || case when it.etat = 'a_trier' then jsonb_build_object('etat', 'a_trier') else '{}'::jsonb end,
          jsonb_build_object('horizon', p_horizon, 'ordre', pos + 1),
          coalesce(nullif(p_par, ''), 'jeremie'));

  return jsonb_build_object('horizon', p_horizon, 'rang', pos + 1, 'total', n + 1,
                            'ancien_horizon', it.horizon, 'ancien_rang', avant + 1);
end $$;

comment on function public.deplacer_item(uuid, public.item_horizon, int, text, text) is
  'Range une tâche dans un horizon à une position (ou tete/monter/descendre/fin), renumérote l''horizon 1..n, inscrit « deplace » au journal.';
