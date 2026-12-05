-- Tests de la base Supabase « taches » : fonctions, déclencheurs et sécurité (RLS).
-- Tout se passe dans une transaction annulée à la fin (ROLLBACK) : rien n'est gardé, rien n'est supprimé.
-- Lancer : coller dans l'éditeur SQL de Supabase, ou demander à Claude « lance les tests de la base ».
-- Un test qui échoue arrête tout avec son message ; sinon la dernière ligne affiche « tous les tests passent ».
begin;

-- 1. Horizon selon l'échéance : mêmes seuils que horizonSelonEcheance() de logique.js.
do $$
declare auj date := (now() at time zone 'Europe/Paris')::date;
begin
  assert public.horizon_selon_echeance(null) is null, 'horizon : sans échéance';
  assert public.horizon_selon_echeance(auj - 3) = 'maintenant', 'horizon : en retard';
  assert public.horizon_selon_echeance(auj + 1) = 'maintenant', 'horizon : demain';
  assert public.horizon_selon_echeance(auj + 2) = 'bientot', 'horizon : J+2';
  assert public.horizon_selon_echeance(auj + 7) = 'bientot', 'horizon : J+7';
  assert public.horizon_selon_echeance(auj + 8) = 'plus_tard', 'horizon : J+8';
  assert public.horizon_selon_echeance(auj + 30) = 'plus_tard', 'horizon : J+30';
  assert public.horizon_selon_echeance(auj + 31) = 'un_jour', 'horizon : J+31';
end $$;

-- 2. Échéance suivante d'une tâche répétée.
do $$
begin
  assert public.echeance_suivante('{"freq":"jour"}', '2026-12-05') = '2026-12-06', 'répétition : chaque jour';
  assert public.echeance_suivante('{"freq":"jour","intervalle":3}', '2026-12-05') = '2026-12-08', 'répétition : tous les 3 jours';
  assert public.echeance_suivante('{"freq":"semaine"}', '2026-12-05') = '2026-12-12', 'répétition : chaque semaine';
  -- samedi 5 -> lundi 7 (jours 1 = lundi, 4 = jeudi)
  assert public.echeance_suivante('{"freq":"semaine","jours":[1,4]}', '2026-12-05') = '2026-12-07', 'répétition : lundi et jeudi';
  assert public.echeance_suivante('{"freq":"semaine","jours":[1,4]}', '2026-12-07') = '2026-12-10', 'répétition : lundi -> jeudi';
  -- toutes les 2 semaines le lundi : lundi 7 -> lundi 21
  assert public.echeance_suivante('{"freq":"semaine","jours":[1],"intervalle":2}', '2026-12-07') = '2026-12-21', 'répétition : 1 lundi sur 2';
  assert public.echeance_suivante('{"freq":"mois","jour":31}', '2027-01-31') = '2027-02-28', 'répétition : le 31 en février';
  assert public.echeance_suivante('{"freq":"mois","jour":31}', '2028-01-31') = '2028-02-29', 'répétition : le 31, année bissextile';
  assert public.echeance_suivante('{"freq":"mois","jour":15}', '2026-12-15') = '2027-01-15', 'répétition : le 15 du mois';
  assert public.echeance_suivante('{"freq":"an"}', '2028-02-29') = '2029-02-28', 'répétition : chaque année depuis un 29 février';
  assert public.echeance_suivante('{"freq":"inconnue"}', '2026-12-05') is null, 'répétition : fréquence inconnue';
end $$;

-- 3. Heure d'un rappel relatif (heure de Paris, hiver et été).
do $$
begin
  assert public.heure_rappel('2026-12-05', 540) = '2026-12-05 08:00:00+00', 'rappel : 9 h à Paris en hiver';
  assert public.heure_rappel('2026-07-05', 540) = '2026-07-05 07:00:00+00', 'rappel : 9 h à Paris en été';
  assert public.heure_rappel('2026-12-05', -60) = '2026-12-04 22:00:00+00', 'rappel : la veille à 23 h';
end $$;

-- 4. Déclencheurs des tâches : date de modification, tâche répétée, sous-tâches, liste de courses.
do $$
declare
  auj date := (now() at time zone 'Europe/Paris')::date;
  a uuid; b uuid; c uuid; d uuid; suite uuid; n int;
  t timestamptz;
begin
  insert into public.items (texte_brut, titre, type, etat, horizon, ordre, modifie_le)
    values ('[test] répétée', '[test] répétée', 'tache', 'a_faire', 'maintenant', 999, '2000-01-01') returning id into a;
  -- Changer seulement l'ordre ne compte pas comme une modification (remontée automatique, revue du dimanche).
  update public.items set ordre = 998 where id = a;
  select modifie_le into t from public.items where id = a;
  assert t = '2000-01-01', 'modifie_le : l''ordre seul ne doit pas changer la date de modification';
  update public.items set titre = '[test] répétée bis' where id = a;
  select modifie_le into t from public.items where id = a;
  assert t > '2000-01-01', 'modifie_le : un vrai changement met la date à jour';

  -- Tâche répétée chaque jour, faite : la suivante est créée pour demain, avec sa checklist.
  update public.items set recurrence = '{"freq":"jour"}', echeance = auj where id = a;
  insert into public.checklist (item_id, texte, coche) values (a, '[test] ligne', true);
  update public.items set etat = 'fait', fait_le = now() where id = a;
  select suite_id into suite from public.items where id = a;
  assert suite is not null, 'répétition : la tâche suivante doit être créée';
  select count(*) into n from public.items where id = suite and echeance = auj + 1 and etat = 'a_faire' and horizon = 'maintenant';
  assert n = 1, 'répétition : la suivante est pour demain, à faire, dans Maintenant';
  select count(*) into n from public.checklist where item_id = suite and not coche;
  assert n = 1, 'répétition : la checklist est recopiée, décochée';
  -- Rouvrir la tâche oublie le lien vers la suivante.
  update public.items set etat = 'a_faire' where id = a;
  select suite_id into suite from public.items where id = a;
  assert suite is null, 'répétition : rouvrir efface suite_id';

  -- Sous-tâches : 3 niveaux au plus, pas de boucle, pas de parent « note ».
  insert into public.items (texte_brut, type, etat) values ('[test] niveau 2', 'tache', 'a_faire') returning id into b;
  update public.items set parent_id = a where id = b;
  insert into public.items (texte_brut, type, etat, parent_id) values ('[test] niveau 3', 'tache', 'a_faire', b) returning id into c;
  begin
    insert into public.items (texte_brut, type, etat, parent_id) values ('[test] niveau 4', 'tache', 'a_faire', c);
    raise exception 'ECHEC sous-tâches : un 4e niveau a été accepté';
  exception when raise_exception then
    if sqlerrm like 'ECHEC%' then raise; end if;
  end;
  begin
    update public.items set parent_id = c where id = a;
    raise exception 'ECHEC sous-tâches : une boucle a été acceptée';
  exception when raise_exception then
    if sqlerrm like 'ECHEC%' then raise; end if;
  end;
  insert into public.items (texte_brut, type, etat) values ('[test] une note', 'note', 'a_faire') returning id into d;
  begin
    insert into public.items (texte_brut, type, etat, parent_id) values ('[test] sous une note', 'tache', 'a_faire', d);
    raise exception 'ECHEC sous-tâches : une note acceptée comme parent';
  exception when raise_exception then
    if sqlerrm like 'ECHEC%' then raise; end if;
  end;
  -- Une note peut être rattachée à une tâche de 3e niveau.
  update public.items set parent_id = c where id = d;

  -- La liste de courses reste en cours et ne devient pas une sous-tâche.
  if exists (select 1 from public.items where special = 'courses') then
    begin
      update public.items set etat = 'fait' where special = 'courses';
      raise exception 'ECHEC courses : la liste a pu être terminée';
    exception when raise_exception then
      if sqlerrm like 'ECHEC%' then raise; end if;
    end;
    begin
      insert into public.items (texte_brut, type, etat, parent_id)
        select '[test] sous courses', 'tache', 'a_faire', id from public.items where special = 'courses';
      raise exception 'ECHEC courses : une sous-tâche a été acceptée';
    exception when raise_exception then
      if sqlerrm like 'ECHEC%' then raise; end if;
    end;
  end if;
end $$;

-- 5. Séquences : une tâche entrée dans une séquence quitte les horizons ; N tâches « du jour ».
do $$
declare s uuid; a uuid; n int; r int;
begin
  insert into public.sequences (nom, jours, par_jour, mode, couleur)
    values ('[test] séquence', '{1,2,3,4,5,6,7}', 2, 'limite', '#3b7a6b') returning id into s;
  insert into public.items (texte_brut, type, etat, horizon, ordre, priorite_jour, sequence_id)
    values ('[test] s1', 'tache', 'a_trier', 'maintenant', 1, current_date, s) returning id into a;
  select count(*) into n from public.items
   where id = a and horizon is null and ordre is null and priorite_jour is null and etat = 'a_faire' and titre = '[test] s1' and sequence_rang = 1;
  assert n = 1, 'séquence : à l''entrée, horizon/ordre/priorité effacés, à faire, titré, rang 1';
  insert into public.items (texte_brut, type, etat, sequence_id) values ('[test] s2', 'tache', 'a_faire', s), ('[test] s3', 'tache', 'a_faire', s);
  select max(sequence_rang) into r from public.items where sequence_id = s;
  assert r = 3, 'séquence : rangs 1, 2, 3 dans l''ordre d''arrivée';
  select count(*) into n from public.items where sequence_id = s and sequence_jour is not null;
  assert n = 2, 'séquence : 2 tâches du jour (par_jour = 2), pas plus';
  -- Mode « limite » : une tâche du jour faite n'est pas remplacée le même jour.
  update public.items set etat = 'fait', fait_le = now() where id = a;
  perform public.sequences_actualiser(s);
  select count(*) into n from public.items where sequence_id = s and etat = 'a_faire' and sequence_jour is not null;
  assert n = 1, 'séquence limite : pas de nouvelle tâche le jour où l''une est faite';
  -- Mode « suite » : dès qu'une est faite, la suivante arrive.
  update public.sequences set mode = 'suite' where id = s;
  select count(*) into n from public.items where sequence_id = s and etat = 'a_faire' and sequence_jour is not null;
  assert n = 2, 'séquence suite : la suivante arrive tout de suite';
  -- Sortir une tâche de la séquence la remet dans Maintenant.
  update public.items set sequence_id = null where sequence_id = s and etat = 'a_faire' and sequence_jour is not null
    and sequence_rang = (select min(sequence_rang) from public.items where sequence_id = s and etat = 'a_faire');
  select count(*) into n from public.items where texte_brut in ('[test] s2', '[test] s3') and sequence_id is null and horizon = 'maintenant' and sequence_rang is null;
  assert n = 1, 'séquence : une tâche sortie revient dans Maintenant';
end $$;

-- 6. Maintenance horaire : s'exécute sans erreur et rend ses compteurs (annulée ensuite).
do $$
declare r jsonb;
begin
  r := public.maintenance_items();
  assert jsonb_typeof(r) = 'object', 'maintenance_items : doit rendre un objet de compteurs';
end $$;

-- 7. Sécurité (RLS) : un compte non autorisé ne voit et n'écrit rien ; le compte autorisé voit la liste.
select set_config('request.jwt.claims', '{"email":"inconnu@exemple.org","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  assert not public.est_autorise(), 'RLS : un inconnu ne doit pas être autorisé';
  select count(*) into n from public.items;            assert n = 0, 'RLS : un inconnu voit des tâches';
  select count(*) into n from public.journal;          assert n = 0, 'RLS : un inconnu voit le journal';
  select count(*) into n from public.categories;       assert n = 0, 'RLS : un inconnu voit les catégories';
  select count(*) into n from public.agenda_reglages;  assert n = 0, 'RLS : un inconnu voit les réglages agenda (jeton ICS)';
  begin
    insert into public.items (texte_brut) values ('[test] intrus');
    raise exception 'ECHEC RLS : un inconnu a pu ajouter une tâche';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role anon;
do $$
declare n int;
begin
  select count(*) into n from public.items; assert n = 0, 'RLS : un visiteur sans compte voit des tâches';
end $$;
reset role;
do $$ begin perform set_config('request.jwt.claims', json_build_object('email', (select email from public.autorises limit 1), 'role', 'authenticated')::text, true); end $$;
set local role authenticated;
do $$
declare n int;
begin
  assert public.est_autorise(), 'RLS : le compte autorisé doit l''être';
  select count(*) into n from public.items; assert n > 0, 'RLS : le compte autorisé doit voir ses tâches';
end $$;
reset role;

select 'tous les tests passent' as resultat;
rollback;
