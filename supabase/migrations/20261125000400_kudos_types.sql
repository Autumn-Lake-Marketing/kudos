-- Kudos round 1: kudos types (kudos cards). Repo file only: apply it by hand on staging when Avi
-- says so (see the README), after 20261125000300_kudos_direct_gifts.sql. Additive and safe to run
-- more than once; existing kudos keep no type (they show as plain kudos, as today).
--
--   kudos_types: a card's title (1-40 characters), background colour (#rrggbb), square image (an
--                object in the public kudos-type-images bucket, or a site path for the built-in
--                art under /kudos-types/), who may use it (all_members | admins_only), active, order.
--                Different from "values" (message templates), which stay as they are.
--   kudos.type_id: the card the giver picked (optional). kudos.card_token: a random token per
--                kudos for its card image URL (/api/cards/<token>), so card URLs can't be guessed.
--   kudos_set_type(): sets a saved kudos's type for its giver, re-checking that the giver may use
--                it (an admins_only type needs the giver's counted admin / super admin role or the
--                allowlist), service role only.
--   Storage: bucket kudos-type-images (public read, so the card renderer and Slack can fetch it;
--   2 MB; PNG, JPEG, GIF, WebP); only admins upload, replace or delete.
-- RLS: members and admins read the types; only admins insert or update (never delete: deactivate).

create table if not exists public.kudos_types (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 40),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  image_path text check (char_length(image_path) <= 300 and image_path ~ '^[A-Za-z0-9][A-Za-z0-9/_.-]*$'),
  image_url text check (char_length(image_url) <= 1000 and image_url ~ '^(https://[^[:space:]]+|/kudos-types/[A-Za-z0-9_.-]+)$'),
  permission text not null default 'all_members' check (permission in ('all_members', 'admins_only')),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  -- The built-in types' key, so the seed below never adds one twice.
  builtin_key text unique check (builtin_key ~ '^[a-z0-9-]{1,40}$'),
  created_by text check (char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (image_path is null or image_url is null)
);
create unique index if not exists kudos_types_title_idx on public.kudos_types (lower(btrim(title)));
drop trigger if exists kudos_types_set_updated_at on public.kudos_types;
create trigger kudos_types_set_updated_at before update on public.kudos_types
  for each row execute function public.set_updated_at();

alter table public.kudos_types enable row level security;
revoke all on table public.kudos_types from anon;
revoke delete, truncate on table public.kudos_types from authenticated;
drop policy if exists kudos_types_select on public.kudos_types;
create policy kudos_types_select on public.kudos_types
  for select to authenticated using (public.is_admin() or public.is_member());
drop policy if exists kudos_types_insert_admins on public.kudos_types;
create policy kudos_types_insert_admins on public.kudos_types
  for insert to authenticated with check (public.is_admin());
drop policy if exists kudos_types_update_admins on public.kudos_types;
create policy kudos_types_update_admins on public.kudos_types
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

alter table public.kudos
  add column if not exists type_id uuid references public.kudos_types (id) on delete set null,
  add column if not exists card_token text not null default replace(gen_random_uuid()::text, '-', '');
create unique index if not exists kudos_card_token_idx on public.kudos (card_token);

-- Sets a saved kudos's card type, for the person who gave it. {"set": true|false}: false when the
-- kudos already has that type. Refused when the type is inactive, or admins-only and the giver
-- isn't an admin (an allowlisted owner, or an active non-guest teammate whose role is admin or
-- super admin), so a forged type id from Slack can't put an admin card on a member's kudos.
create or replace function public.kudos_set_type(p_kudos_id uuid, p_type_id uuid, p_giver_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k public.kudos;
  t public.kudos_types;
  giver_admin boolean;
begin
  select * into k from public.kudos x where x.id = p_kudos_id for update;
  if not found or k.giver_id is distinct from p_giver_id then
    raise exception 'Only the person who gave this kudos can pick its card';
  end if;
  select * into t from public.kudos_types y where y.id = p_type_id;
  if not found or not t.is_active then
    raise exception 'That card isn''t available. Pick another one';
  end if;
  if t.permission = 'admins_only' then
    select exists (
      select 1 from public.people p
      where p.id = p_giver_id and p.is_active and not p.is_guest and not p.is_bot
        and (
          (p.email is not null and exists (select 1 from public.admin_allowlist a where a.email = lower(p.email)))
          or exists (select 1 from public.people_giving_settings g where g.person_id = p.id and g.role in ('admin', 'super_admin'))
        )
    ) into giver_admin;
    if not giver_admin then
      raise exception 'Only admins can use the “%” card', t.title;
    end if;
  end if;
  if k.type_id is not distinct from t.id then
    return jsonb_build_object('set', false, 'kudos_id', k.id);
  end if;
  update public.kudos x set type_id = t.id where x.id = k.id;
  return jsonb_build_object('set', true, 'kudos_id', k.id);
end;
$$;
revoke execute on function public.kudos_set_type(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.kudos_set_type(uuid, uuid, uuid) to service_role;

-- Storage: public read (the card renderer and Slack fetch the images), admins write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kudos-type-images', 'kudos-type-images', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

drop policy if exists kudos_type_images_insert_admins on storage.objects;
create policy kudos_type_images_insert_admins on storage.objects
  for insert to authenticated
  with check (bucket_id = 'kudos-type-images' and public.is_admin());
drop policy if exists kudos_type_images_update_admins on storage.objects;
create policy kudos_type_images_update_admins on storage.objects
  for update to authenticated
  using (bucket_id = 'kudos-type-images' and public.is_admin())
  with check (bucket_id = 'kudos-type-images' and public.is_admin());
drop policy if exists kudos_type_images_delete_admins on storage.objects;
create policy kudos_type_images_delete_admins on storage.objects
  for delete to authenticated
  using (bucket_id = 'kudos-type-images' and public.is_admin());

-- The built-in cards: our own titles and original art (public/kudos-types/*.svg). Added once each
-- (by builtin_key); an admin's edits are never overwritten.
insert into public.kudos_types (builtin_key, title, color, image_url, permission, sort_order, created_by)
values
  ('above-and-beyond', 'Above and beyond', '#5B45C9', '/kudos-types/rocket.svg', 'all_members', 0, 'built-in'),
  ('big-win', 'Big win', '#C98A00', '/kudos-types/trophy.svg', 'all_members', 1, 'built-in'),
  ('bright-idea', 'Bright idea', '#E8A93B', '/kudos-types/light-bulb.svg', 'all_members', 2, 'built-in'),
  ('team-spirit', 'Team spirit', '#2A78D6', '/kudos-types/high-five.svg', 'all_members', 3, 'built-in'),
  ('thank-you', 'Thank you', '#D2476B', '/kudos-types/heart.svg', 'all_members', 4, 'built-in'),
  ('coffee-on-me', 'Coffee''s on me', '#8A5A3B', '/kudos-types/coffee-cup.svg', 'all_members', 5, 'built-in'),
  ('helping-hand', 'Helping hand', '#178A6B', '/kudos-types/handshake.svg', 'all_members', 6, 'built-in'),
  ('fresh-start', 'Fresh start', '#E2703A', '/kudos-types/sunrise.svg', 'all_members', 7, 'built-in'),
  ('summit', 'Reached the top', '#4D6575', '/kudos-types/mountain.svg', 'all_members', 8, 'built-in'),
  ('shining-star', 'Shining star', '#7A3FB8', '/kudos-types/star.svg', 'admins_only', 9, 'built-in')
on conflict do nothing;
