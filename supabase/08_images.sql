-- Images collées dans les notes (appliqué le 2026-12-05, migration images_notes).
-- Bucket privé « images » : seul le compte autorisé (est_autorise()) peut lire, ajouter, modifier ou supprimer.
-- Dans le Markdown des notes, une image est une ligne seule : ![image](images/AAAA-MM/uuid.webp)
-- (le chemin après « images/ » est celui du fichier dans le bucket). Affichage par adresse signée (web)
-- ou par /storage/v1/object/authenticated/images/… avec le jeton (Android).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('images', 'images', false, 10485760, array['image/webp','image/png','image/jpeg','image/gif'])
on conflict (id) do nothing;

create policy "images lecture" on storage.objects for select to authenticated
  using (bucket_id = 'images' and public.est_autorise());
create policy "images ajout" on storage.objects for insert to authenticated
  with check (bucket_id = 'images' and public.est_autorise());
create policy "images modif" on storage.objects for update to authenticated
  using (bucket_id = 'images' and public.est_autorise());
create policy "images suppression" on storage.objects for delete to authenticated
  using (bucket_id = 'images' and public.est_autorise());
