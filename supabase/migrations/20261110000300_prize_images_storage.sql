-- Kudos Phase 2: Supabase Storage bucket for prize photos. Repo file only; apply it together
-- with the other migrations when Phase 2 goes to staging (not before).
--
-- The bucket is private. Only admins upload, replace or delete prize images; signed-in members
-- can read images of published prizes (the app hands out short-lived signed URLs). The staging
-- open-access mode reads through the server-side service role, which Storage lets through.
-- Policies are scoped to this one bucket so other apps' buckets are untouched.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'kudos-prize-images',
  'kudos-prize-images',
  false,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do nothing;

create policy kudos_prize_images_insert_admins on storage.objects
  for insert to authenticated
  with check (bucket_id = 'kudos-prize-images' and public.is_admin());

create policy kudos_prize_images_update_admins on storage.objects
  for update to authenticated
  using (bucket_id = 'kudos-prize-images' and public.is_admin())
  with check (bucket_id = 'kudos-prize-images' and public.is_admin());

create policy kudos_prize_images_delete_admins on storage.objects
  for delete to authenticated
  using (bucket_id = 'kudos-prize-images' and public.is_admin());

create policy kudos_prize_images_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'kudos-prize-images'
    and (
      public.is_admin()
      or (public.is_member() and exists (
        select 1
        from public.prize_images i
        join public.prizes p on p.id = i.prize_id
        where i.storage_path = objects.name and p.is_published and not p.is_archived
      ))
    )
  );
