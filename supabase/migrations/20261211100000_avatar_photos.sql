-- Profile photos and the new default picture.
--
-- 1. New players start with the Cloud Mahjong tile on jade ('cloud-jade') instead of the red dragon.
--    Existing players keep what they have.
-- 2. A public Storage bucket "avatars" for players' own photos. Each player may write only inside
--    their own folder (avatars/<user id>/...). Files are the browser's 256 x 256 WebP crop, so the
--    bucket takes WebP, PNG or JPEG up to 512 KB. Anyone can read them (they are shown at tables).
--    profiles.avatar then holds 'photo-<8 hex>', which the existing format check already allows;
--    the site builds the address avatars/<user id>/photo-<8 hex>.webp from it.

alter table public.profiles alter column avatar set default 'cloud-jade';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists avatars_read on storage.objects;
create policy avatars_read on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists avatars_insert_own on storage.objects;
create policy avatars_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text
              and name ~ '^[0-9a-f-]{36}/photo-[0-9a-f]{8}\.webp$');

drop policy if exists avatars_update_own on storage.objects;
create policy avatars_update_own on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists avatars_delete_own on storage.objects;
create policy avatars_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
