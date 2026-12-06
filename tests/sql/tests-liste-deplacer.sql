-- Tests de liste_affichage() et deplacer_item() (supabase/14_liste_affichage.sql).
-- Transaction annulée à la fin : rien n'est gardé.
begin;

do $$
declare
  h public.item_horizon := 'un_jour';
  a uuid; b uuid; c uuid; x uuid; enfant uuid; r jsonb; l jsonb; it jsonb; ordres text;
begin
  -- Trois tâches dans « Un jour », une à trier.
  insert into public.items (texte_brut, titre, type, etat, horizon, ordre) values ('[test] A', '[test] A', 'tache', 'a_faire', h, 9001) returning id into a;
  insert into public.items (texte_brut, titre, type, etat, horizon, ordre) values ('[test] B', '[test] B', 'tache', 'a_faire', h, 9002) returning id into b;
  insert into public.items (texte_brut, titre, type, etat, horizon, ordre) values ('[test] C', '[test] C', 'tache', 'a_faire', h, 9003) returning id into c;
  insert into public.items (texte_brut, type, etat) values ('[test] X', 'tache', 'a_trier') returning id into x;

  -- liste_affichage : compteurs de sous-tâches (faites comprises, abandonnées exclues) et de checklist.
  insert into public.items (texte_brut, type, etat, parent_id) values ('[test] enfant 1', 'tache', 'fait', a) returning id into enfant;
  insert into public.items (texte_brut, type, etat, parent_id) values ('[test] enfant 2', 'tache', 'a_faire', a), ('[test] enfant 3', 'tache', 'abandonne', a);
  insert into public.checklist (item_id, texte, coche) values (a, '[test] l1', true), (a, '[test] l2', false);
  update public.items set etat = 'fait', fait_le = now() where id = enfant; -- déjà fait : ne change rien
  l := public.liste_affichage();
  assert l ? 'items' and l ? 'categories' and l ? 'checklist' and l ? 'sequences' and l ? 'hors_liste', 'liste : toutes les rubriques';
  select e into it from jsonb_array_elements(l->'items') e where e->>'id' = a::text;
  assert (it->>'sous_total')::int = 2 and (it->>'sous_faites')::int = 1, 'liste : 1/2 sous-tâches (abandonnée exclue) ' || it::text;
  assert (it->>'check_total')::int = 2 and (it->>'check_cochees')::int = 1, 'liste : checklist 1/2';
  select e into it from jsonb_array_elements(l->'items') e where e->>'texte_brut' = '[test] enfant 2';
  assert it->>'parent_titre' = '[test] A', 'liste : titre du parent';
  assert not exists (select 1 from jsonb_array_elements(l->'items') e where e->>'texte_brut' = '[test] enfant 1'), 'liste : pas d''éléments faits';
  assert not exists (select 1 from jsonb_array_elements(l->'items') e where e ? 'special' and e->>'special' is not null), 'liste : la liste de courses est à part';
  assert exists (select 1 from jsonb_array_elements(l->'checklist') e where e->>'texte' = '[test] l1'), 'liste : lignes de checklist des éléments ouverts';
  -- Un enfant ouvert d'un parent fait : le parent est dans hors_liste.
  update public.items set etat = 'fait', fait_le = now() where id = b;
  insert into public.items (texte_brut, type, etat, parent_id) values ('[test] orphelin', 'tache', 'a_faire', b);
  l := public.liste_affichage();
  assert exists (select 1 from jsonb_array_elements(l->'hors_liste') e where e->>'id' = b::text), 'liste : parent fait dans hors_liste';
  update public.items set etat = 'a_faire', fait_le = null where id = b;
  update public.items set parent_id = null where texte_brut = '[test] orphelin';
  update public.items set etat = 'abandonne' where texte_brut = '[test] orphelin';

  -- deplacer_item : C en tête -> C, A, B renumérotés 1, 2, 3 (avant les autres tâches de l'horizon).
  r := public.deplacer_item(c, h, 0);
  assert (r->>'rang')::int = 1, 'déplacer : C en tête';
  select string_agg(texte_brut, ',' order by ordre) into ordres from public.items where id in (a, b, c);
  assert ordres = '[test] C,[test] A,[test] B', 'déplacer : ordre ' || ordres;
  assert not exists (select 1 from (select ordre, count(*) from public.items where horizon = h and etat in ('a_faire','en_cours') and special is null and sequence_id is null and type in ('tache','course') group by ordre having count(*) > 1) d), 'déplacer : pas deux fois le même ordre';
  assert exists (select 1 from public.journal where item_id = c and action = 'deplace' and par = 'jeremie' and (apres->>'ordre')::int = 1), 'déplacer : journal';
  -- Boutons du widget.
  r := public.deplacer_item(c, h, p_mode => 'descendre');
  assert (r->>'rang')::int = 2 and (r->>'ancien_rang')::int = 1, 'déplacer : descendre ' || r::text;
  r := public.deplacer_item(c, h, p_mode => 'monter');
  assert (r->>'rang')::int = 1, 'déplacer : monter';
  r := public.deplacer_item(c, h, p_mode => 'monter');
  assert (r->>'rang')::int = 1, 'déplacer : monter en tête reste en tête';
  r := public.deplacer_item(c, h, p_mode => 'fin');
  assert (r->>'rang')::int = (r->>'total')::int, 'déplacer : à la fin';
  r := public.deplacer_item(c, h, 999);
  assert (r->>'rang')::int = (r->>'total')::int, 'déplacer : position trop grande = à la fin';
  -- Changer d'horizon ; une tâche à trier rangée devient « à faire ».
  r := public.deplacer_item(a, 'maintenant', 0);
  assert (select horizon from public.items where id = a) = 'maintenant' and (r->>'ancien_horizon') = h::text, 'déplacer : autre horizon';
  r := public.deplacer_item(x, 'bientot', null);
  assert (select etat from public.items where id = x) = 'a_faire', 'déplacer : à trier -> à faire';
  assert (select avant->>'etat' from public.journal where item_id = x and action = 'deplace' order by le desc limit 1) = 'a_trier', 'déplacer : journal garde l''état d''avant';
  -- Refus : une note, la liste de courses.
  begin
    perform public.deplacer_item((select id from public.items where type = 'note' limit 1), h, 0);
    raise exception 'ECHEC déplacer : une note a été rangée';
  exception when raise_exception then if sqlerrm like 'ECHEC%' then raise; end if;
  end;
end $$;

select 'tous les tests passent' as resultat;
rollback;
