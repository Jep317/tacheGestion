-- Vérifie que la base en ligne correspond à supabase/structure-actuelle.sql (tables, déclencheurs,
-- fonctions, accès). Si un test échoue après un changement voulu : mettre à jour structure-actuelle.sql
-- et les nombres ci-dessous. Lecture seule, lancé dans begin … rollback comme les autres.
begin;
do $$
declare n int; manquantes text;
begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r';
  assert n = 18, format('18 tables attendues, %s trouvées', n);

  select string_agg(c.relname, ', ') into manquantes from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  assert manquantes is null, 'tables sans RLS : ' || manquantes;

  select string_agg(policyname, ', ') into manquantes from pg_policies
    where schemaname = 'public' and not (roles @> array['authenticated']::name[] and cardinality(roles) = 1);
  assert manquantes is null, 'règles ouvertes à d''autres que les connectés : ' || manquantes;

  select count(*) into n from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and not t.tgisinternal;
  assert n = 14, format('14 déclencheurs attendus, %s trouvés', n);

  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public';
  assert n = 35, format('35 fonctions attendues, %s trouvées', n);

  select string_agg(x, ', ') into manquantes from unnest(array['liste_affichage', 'deplacer_item', 'maintenance_items', 'est_autorise', 'sequences_actualiser']) x
    where not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = x);
  assert manquantes is null, 'fonctions manquantes : ' || manquantes;

  select count(*) into n from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'auth' and c.relname = 'users' and t.tgname = 'bloque_inscription' and t.tgenabled <> 'D';
  assert n = 1, 'inscriptions fermées : déclencheur bloque_inscription absent';

  select count(*) into n from cron.job where jobname in ('maintenance-items', 'sequences') and active;
  assert n = 2, 'tâches planifiées maintenance-items et sequences attendues';
end $$;
select 'structure ok' as resultat;
rollback;
