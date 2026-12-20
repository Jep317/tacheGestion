-- Ce que Supabase fournit d'office et que nos fichiers supabase/NN_*.sql supposent présent.
-- Rejoué une seule fois, à la création de la base locale, AVANT les fichiers de supabase/.
-- Rien ici ne sert à la sécurité : en local il n'y a qu'un utilisateur, le serveur n'écoute que sur 127.0.0.1.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;

-- auth : une seule « personne », travail@local.
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text);
create function auth.jwt() returns jsonb language sql stable as $$ select '{"email":"travail@local"}'::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;

-- storage : les images des notes (pas encore gérées en local, voir local.js).
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;

-- pg_cron : les tâches planifiées sont lancées par le serveur local (serveur.mjs), pas par la base.
create schema cron;
create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(text) returns boolean language sql as $$ select true $$;

-- temps réel : le serveur annonce lui-même les changements (flux /api/flux).
create publication supabase_realtime;
