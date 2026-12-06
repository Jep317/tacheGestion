-- Inscriptions fermées (appliqué le 2026-12-06, validé par Jérémie) : seul un e-mail présent dans
-- la table autorises peut créer un compte. Les autres reçoivent « Inscriptions fermées ».
create or replace function public.bloque_inscription()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not exists (select 1 from public.autorises a where lower(a.email) = lower(new.email)) then
    raise exception 'Inscriptions fermées';
  end if;
  return new;
end $$;

create trigger bloque_inscription before insert on auth.users
  for each row execute function public.bloque_inscription();
