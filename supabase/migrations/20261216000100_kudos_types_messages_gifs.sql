-- Kudos types become one thing: a type has a title, an emoji, its card (colour and art), fully
-- prewritten messages, GIF search words, admin-curated GIFs and who may use it. Repo file only:
-- the PM applies it on staging by hand, after 20261215000100_kudos_rewards_featured.sql, and
-- before the code is deployed (old code ignores everything here). Additive and safe to run more
-- than once. Only kudos_* objects and the named public.kudos columns change (the Supabase project
-- is shared with other apps); public."values" and kudos.value_id are left exactly as they are.
--
--   1. kudos_types: emoji (<= 16), gif_keywords (<= 100) and legacy_value_id (the old message
--      template a type replaces, for analytics; unique; set null if that row is ever deleted).
--   2. kudos_type_messages: 1-5 prewritten messages per type (the app checks the count and that
--      none is a fill-in-the-blank). Members and admins read; only admins write.
--   3. kudos_type_gifs: each type's curated GIFs, the primary GIF source: a file in the public
--      kudos-type-images bucket under gifs/, or an https URL, or a site path under /kudos-gifs/
--      (our own placeholder art), with alt text, on/off and order; at most 12 per type. Members
--      and admins read; only admins write. Nothing is seeded (no clearly licensed set).
--   4. kudos_announcement_gifs: the curated GIFs the bot's own broadcast posts may use (reminders,
--      the recap, celebrations, challenge and survey announcements); at most 24. Admins only.
--   5. kudos_gif_settings: one row: GIFs in the form on/off, "Match my message", the bot posts'
--      GIF switch per message type, and the last announcement GIF used (no repeats). Admins.
--   6. kudos: the chosen GIF (provider, id, url, preview url, alt), all or none, https only.
--   7. kudos_set_gif(): adds the chosen GIF to a saved kudos, for its giver, once (service role).
--   8. kudos_save_type(): saves a type and its messages in one transaction (security invoker:
--      the caller's row level security applies; it checks for an admin itself too).
--   9. The five new types (Teamwork, Compassion, Going the Extra Mile, Integrity, Growth; linked
--      to the five old templates), the ten built-in cards' emoji (only where still empty), and
--      the default messages of all fifteen (only for a type that has none). An admin's edits are
--      never overwritten.
-- No anon access to any new table.

-- ---------------------------------------------------------------------------
-- 1. Kudos types: emoji, GIF words, the old template they replace
-- ---------------------------------------------------------------------------

alter table public.kudos_types
  add column if not exists emoji text not null default '' check (char_length(emoji) <= 16),
  add column if not exists gif_keywords text not null default '' check (char_length(gif_keywords) <= 100),
  add column if not exists legacy_value_id uuid unique references public."values" (id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2. Prewritten messages
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_type_messages (
  id uuid primary key default gen_random_uuid(),
  type_id uuid not null references public.kudos_types (id) on delete cascade,
  body text not null check (char_length(body) <= 1000 and char_length(btrim(body)) >= 1),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists kudos_type_messages_type_idx on public.kudos_type_messages (type_id, sort_order);
drop trigger if exists kudos_type_messages_set_updated_at on public.kudos_type_messages;
create trigger kudos_type_messages_set_updated_at before update on public.kudos_type_messages
  for each row execute function public.set_updated_at();

alter table public.kudos_type_messages enable row level security;
revoke all on table public.kudos_type_messages from anon;
revoke truncate on table public.kudos_type_messages from authenticated;
drop policy if exists kudos_type_messages_select on public.kudos_type_messages;
create policy kudos_type_messages_select on public.kudos_type_messages
  for select to authenticated using (public.is_admin() or public.is_member());
drop policy if exists kudos_type_messages_insert_admins on public.kudos_type_messages;
create policy kudos_type_messages_insert_admins on public.kudos_type_messages
  for insert to authenticated with check (public.is_admin());
drop policy if exists kudos_type_messages_update_admins on public.kudos_type_messages;
create policy kudos_type_messages_update_admins on public.kudos_type_messages
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists kudos_type_messages_delete_admins on public.kudos_type_messages;
create policy kudos_type_messages_delete_admins on public.kudos_type_messages
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 3. Curated GIFs per type
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_type_gifs (
  id uuid primary key default gen_random_uuid(),
  type_id uuid not null references public.kudos_types (id) on delete cascade,
  -- An uploaded file (kudos-type-images, gifs/<uuid>.<ext>)…
  image_path text check (char_length(image_path) <= 300 and image_path ~ '^gifs/[A-Za-z0-9_-]+\.(gif|webp|png|jpg|jpeg)$'),
  -- …or an https URL (the app also keeps it to its GIF host allowlist), or our own art on the site.
  image_url text check (char_length(image_url) <= 1000 and image_url ~ '^(https://[^[:space:]]+|/kudos-gifs/[A-Za-z0-9_-]+\.(gif|webp|png|jpg|jpeg))$'),
  alt text not null default '' check (char_length(alt) <= 200),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_by text check (char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((image_path is null) <> (image_url is null))
);
create index if not exists kudos_type_gifs_type_idx on public.kudos_type_gifs (type_id, sort_order);
drop trigger if exists kudos_type_gifs_set_updated_at on public.kudos_type_gifs;
create trigger kudos_type_gifs_set_updated_at before update on public.kudos_type_gifs
  for each row execute function public.set_updated_at();

-- At most 12 GIFs per type (the editor says so too).
create or replace function public.kudos_type_gifs_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.kudos_type_gifs g where g.type_id = new.type_id) > 12 then
    raise exception 'A kudos type can have up to 12 GIFs';
  end if;
  return new;
end;
$$;
drop trigger if exists kudos_type_gifs_cap on public.kudos_type_gifs;
create trigger kudos_type_gifs_cap after insert or update of type_id on public.kudos_type_gifs
  for each row execute function public.kudos_type_gifs_cap();

alter table public.kudos_type_gifs enable row level security;
revoke all on table public.kudos_type_gifs from anon;
revoke truncate on table public.kudos_type_gifs from authenticated;
drop policy if exists kudos_type_gifs_select on public.kudos_type_gifs;
create policy kudos_type_gifs_select on public.kudos_type_gifs
  for select to authenticated using (public.is_admin() or public.is_member());
drop policy if exists kudos_type_gifs_insert_admins on public.kudos_type_gifs;
create policy kudos_type_gifs_insert_admins on public.kudos_type_gifs
  for insert to authenticated with check (public.is_admin());
drop policy if exists kudos_type_gifs_update_admins on public.kudos_type_gifs;
create policy kudos_type_gifs_update_admins on public.kudos_type_gifs
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists kudos_type_gifs_delete_admins on public.kudos_type_gifs;
create policy kudos_type_gifs_delete_admins on public.kudos_type_gifs
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 4. Curated GIFs for the bot's own posts
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_announcement_gifs (
  id uuid primary key default gen_random_uuid(),
  image_path text check (char_length(image_path) <= 300 and image_path ~ '^gifs/[A-Za-z0-9_-]+\.(gif|webp|png|jpg|jpeg)$'),
  image_url text check (char_length(image_url) <= 1000 and image_url ~ '^(https://[^[:space:]]+|/kudos-gifs/[A-Za-z0-9_-]+\.(gif|webp|png|jpg|jpeg))$'),
  alt text not null default '' check (char_length(alt) <= 200),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_by text check (char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((image_path is null) <> (image_url is null))
);
create index if not exists kudos_announcement_gifs_order_idx on public.kudos_announcement_gifs (sort_order);
drop trigger if exists kudos_announcement_gifs_set_updated_at on public.kudos_announcement_gifs;
create trigger kudos_announcement_gifs_set_updated_at before update on public.kudos_announcement_gifs
  for each row execute function public.set_updated_at();

create or replace function public.kudos_announcement_gifs_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.kudos_announcement_gifs) > 24 then
    raise exception 'The announcement GIFs can have up to 24 GIFs';
  end if;
  return new;
end;
$$;
drop trigger if exists kudos_announcement_gifs_cap on public.kudos_announcement_gifs;
create trigger kudos_announcement_gifs_cap after insert on public.kudos_announcement_gifs
  for each row execute function public.kudos_announcement_gifs_cap();

alter table public.kudos_announcement_gifs enable row level security;
revoke all on table public.kudos_announcement_gifs from anon;
revoke truncate on table public.kudos_announcement_gifs from authenticated;
drop policy if exists kudos_announcement_gifs_select_admins on public.kudos_announcement_gifs;
create policy kudos_announcement_gifs_select_admins on public.kudos_announcement_gifs
  for select to authenticated using (public.is_admin());
drop policy if exists kudos_announcement_gifs_insert_admins on public.kudos_announcement_gifs;
create policy kudos_announcement_gifs_insert_admins on public.kudos_announcement_gifs
  for insert to authenticated with check (public.is_admin());
drop policy if exists kudos_announcement_gifs_update_admins on public.kudos_announcement_gifs;
create policy kudos_announcement_gifs_update_admins on public.kudos_announcement_gifs
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists kudos_announcement_gifs_delete_admins on public.kudos_announcement_gifs;
create policy kudos_announcement_gifs_delete_admins on public.kudos_announcement_gifs
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 5. GIF settings (one row)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_gif_settings (
  id boolean primary key default true check (id),
  -- GIFs in the Give kudos form (off: no GIF section at all; the kill switch).
  gifs_enabled boolean not null default true,
  -- With a GIF service on: search with words from the message too (off: the type's words only).
  match_message boolean not null default true,
  -- The bot's own posts: one curated GIF each, per message type (used only while the pool has GIFs).
  announce_recap boolean not null default true,
  announce_reminder boolean not null default true,
  announce_reminder_dm boolean not null default true,
  announce_celebrations boolean not null default true,
  announce_challenges boolean not null default true,
  announce_surveys boolean not null default true,
  -- The last announcement GIF used, so the next post picks another one (no foreign key: a GIF
  -- removed since just means there's nothing to avoid).
  last_announcement_gif_id uuid,
  updated_at timestamptz not null default now()
);
insert into public.kudos_gif_settings (id) values (true) on conflict do nothing;
drop trigger if exists kudos_gif_settings_set_updated_at on public.kudos_gif_settings;
create trigger kudos_gif_settings_set_updated_at before update on public.kudos_gif_settings
  for each row execute function public.set_updated_at();

alter table public.kudos_gif_settings enable row level security;
revoke all on table public.kudos_gif_settings from anon;
revoke insert, delete, truncate on table public.kudos_gif_settings from authenticated;
drop policy if exists kudos_gif_settings_select_admins on public.kudos_gif_settings;
create policy kudos_gif_settings_select_admins on public.kudos_gif_settings
  for select to authenticated using (public.is_admin());
drop policy if exists kudos_gif_settings_update_admins on public.kudos_gif_settings;
create policy kudos_gif_settings_update_admins on public.kudos_gif_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- 6. The chosen GIF on a kudos
-- ---------------------------------------------------------------------------

alter table public.kudos
  add column if not exists gif_provider text check (gif_provider in ('klipy', 'giphy', 'curated')),
  add column if not exists gif_id text check (char_length(gif_id) <= 200),
  add column if not exists gif_url text check (char_length(gif_url) <= 1000 and gif_url ~ '^https://[^[:space:]]+$'),
  add column if not exists gif_preview_url text check (char_length(gif_preview_url) <= 1000 and gif_preview_url ~ '^https://[^[:space:]]+$'),
  add column if not exists gif_alt text check (char_length(gif_alt) <= 200);

-- All or none: a GIF has its provider and URL; without one there's no id, preview or alt either.
alter table public.kudos drop constraint if exists kudos_gif_all_or_none;
alter table public.kudos add constraint kudos_gif_all_or_none check (
  (gif_url is null) = (gif_provider is null)
  and (gif_url is not null or (gif_id is null and gif_preview_url is null and gif_alt is null))
);

-- ---------------------------------------------------------------------------
-- 7. kudos_set_gif(): the giver's chosen GIF, once
-- ---------------------------------------------------------------------------

-- Adds the GIF the giver chose in the form to their saved kudos. {"set": true|false}: false when
-- the kudos already has a GIF (a retry, or a second call), which is never replaced. Refused for
-- anyone but the giver. The column checks refuse anything but https URLs and the known providers.
create or replace function public.kudos_set_gif(
  p_kudos_id uuid,
  p_giver_id uuid,
  p_provider text,
  p_id text,
  p_url text,
  p_preview_url text,
  p_alt text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k public.kudos;
begin
  select * into k from public.kudos x where x.id = p_kudos_id for update;
  if not found or k.giver_id is distinct from p_giver_id then
    raise exception 'Only the person who gave this kudos can add its GIF';
  end if;
  if k.gif_url is not null then
    return jsonb_build_object('set', false, 'kudos_id', k.id);
  end if;
  update public.kudos x
  set gif_provider = p_provider,
      gif_id = nullif(btrim(coalesce(p_id, '')), ''),
      gif_url = p_url,
      gif_preview_url = nullif(btrim(coalesce(p_preview_url, '')), ''),
      gif_alt = nullif(btrim(coalesce(p_alt, '')), '')
  where x.id = k.id;
  return jsonb_build_object('set', true, 'kudos_id', k.id);
end;
$$;
revoke execute on function public.kudos_set_gif(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_set_gif(uuid, uuid, text, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 8. kudos_save_type(): a type and its messages in one transaction
-- ---------------------------------------------------------------------------

-- p_id null = a new type (at the end of the order). p_type: title, color, permission, is_active,
-- emoji, gif_keywords, created_by (new types), and image_path / image_url only when the image
-- changes. p_messages: a JSON array of 1-5 strings, in order; they replace the type's messages.
-- Security invoker: the caller's row level security applies (admins write), and anyone else is
-- refused here first. Returns {"id": <type id>}.
create or replace function public.kudos_save_type(p_id uuid, p_type jsonb, p_messages jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  saved_id uuid;
  n integer;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can save kudos types';
  end if;
  if p_messages is null or jsonb_typeof(p_messages) <> 'array' then
    raise exception 'Add at least one message';
  end if;
  n := jsonb_array_length(p_messages);
  if n < 1 or n > 5 then
    raise exception 'A kudos type has 1 to 5 messages';
  end if;
  if exists (select 1 from jsonb_array_elements(p_messages) e where jsonb_typeof(e) <> 'string') then
    raise exception 'Each message is text';
  end if;

  if p_id is null then
    insert into public.kudos_types (title, color, permission, is_active, emoji, gif_keywords, image_path, image_url, sort_order, created_by)
    values (
      btrim(p_type ->> 'title'),
      p_type ->> 'color',
      coalesce(p_type ->> 'permission', 'all_members'),
      coalesce((p_type ->> 'is_active')::boolean, true),
      coalesce(btrim(p_type ->> 'emoji'), ''),
      coalesce(btrim(p_type ->> 'gif_keywords'), ''),
      p_type ->> 'image_path',
      p_type ->> 'image_url',
      coalesce((select max(t.sort_order) + 1 from public.kudos_types t), 0),
      p_type ->> 'created_by'
    )
    returning id into saved_id;
  else
    update public.kudos_types t
    set title = btrim(p_type ->> 'title'),
        color = p_type ->> 'color',
        permission = coalesce(p_type ->> 'permission', t.permission),
        is_active = coalesce((p_type ->> 'is_active')::boolean, t.is_active),
        emoji = coalesce(btrim(p_type ->> 'emoji'), t.emoji),
        gif_keywords = coalesce(btrim(p_type ->> 'gif_keywords'), t.gif_keywords),
        image_path = case when p_type ? 'image_path' or p_type ? 'image_url' then p_type ->> 'image_path' else t.image_path end,
        image_url = case when p_type ? 'image_path' or p_type ? 'image_url' then p_type ->> 'image_url' else t.image_url end
    where t.id = p_id
    returning t.id into saved_id;
    if saved_id is null then
      raise exception 'That kudos type doesn''t exist anymore';
    end if;
  end if;

  delete from public.kudos_type_messages m where m.type_id = saved_id;
  insert into public.kudos_type_messages (type_id, body, sort_order)
  select saved_id, btrim(e.value), (e.ordinality - 1)::integer
  from jsonb_array_elements_text(p_messages) with ordinality as e (value, ordinality);

  return jsonb_build_object('id', saved_id);
end;
$$;
revoke execute on function public.kudos_save_type(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.kudos_save_type(uuid, jsonb, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. The default types and messages (our own wording: no blanks, no names)
-- ---------------------------------------------------------------------------

-- The five that replace the old message templates, first in the dropdown (sort orders -5 to -1, so
-- the ten existing cards keep theirs), each linked to the template it replaces when that row is
-- still there. Added once each (by builtin_key; a title an admin already uses is skipped too).
insert into public.kudos_types (builtin_key, title, emoji, color, image_url, permission, sort_order, gif_keywords, legacy_value_id, created_by)
select n.builtin_key, n.title, n.emoji, n.color, n.image_url, n.permission, n.sort_order, n.gif_keywords, v.id, 'built-in'
from (
  values
    ('teamwork', 'Teamwork', '🤝', '#0E7490', '/kudos-types/puzzle.svg', 'all_members', -5, 'teamwork, high five', '00000000-0000-4000-8000-000000000001'::uuid),
    ('compassion', 'Compassion', '💛', '#B84A8A', '/kudos-types/caring-hands.svg', 'all_members', -4, 'compassion, kindness, caring', '00000000-0000-4000-8000-000000000002'::uuid),
    ('extra-mile', 'Going the Extra Mile', '🚀', '#C8463B', '/kudos-types/finish-flag.svg', 'all_members', -3, 'extra mile, above and beyond', '00000000-0000-4000-8000-000000000003'::uuid),
    ('integrity', 'Integrity', '🧭', '#1F3A93', '/kudos-types/compass.svg', 'all_members', -2, 'integrity, honesty, doing the right thing', '00000000-0000-4000-8000-000000000004'::uuid),
    ('growth', 'Growth', '🌱', '#3F8F2F', '/kudos-types/sprout.svg', 'all_members', -1, 'growth, learning, proud', '00000000-0000-4000-8000-000000000005'::uuid)
) as n (builtin_key, title, emoji, color, image_url, permission, sort_order, gif_keywords, legacy_value_id)
left join public."values" v on v.id = n.legacy_value_id
on conflict do nothing;

-- The ten built-in cards get their emoji (the new column), only where it's still empty.
update public.kudos_types t
set emoji = e.emoji
from (
  values
    ('above-and-beyond', '🚀'),
    ('big-win', '🏆'),
    ('bright-idea', '💡'),
    ('team-spirit', '🙌'),
    ('thank-you', '❤️'),
    ('coffee-on-me', '☕'),
    ('helping-hand', '🤲'),
    ('fresh-start', '🌅'),
    ('summit', '⛰️'),
    ('shining-star', '🌟')
) as e (builtin_key, emoji)
where t.builtin_key = e.builtin_key
  and t.emoji = '';

-- Messages for all fifteen, only for a type that has none yet.
insert into public.kudos_type_messages (type_id, sort_order, body)
select t.id, m.sort_order, m.body
from (
  values
    ('teamwork', 0, 'Thank you for being such a great teammate. You jumped in when it mattered, and the whole team is better for it.'),
    ('teamwork', 1, 'Working with you makes the work lighter. Thanks for sharing what you know and for always making room for others.'),
    ('teamwork', 2, 'This is what teamwork looks like: you listened, you pitched in, and you helped us get it done together. Thank you!'),
    ('compassion', 0, 'Thank you for the care you showed. It made a real difference to the people around you, and it didn''t go unnoticed.'),
    ('compassion', 1, 'Your kindness and patience set the tone for everyone. Thank you for treating people with such warmth.'),
    ('compassion', 2, 'You took the time to listen and to understand. That kind of compassion matters more than you know. Thank you.'),
    ('extra-mile', 0, 'You went above and beyond, and it showed. Thank you for the extra effort and the care you put into it.'),
    ('extra-mile', 1, 'Nobody asked you to do more, and you did it anyway. We really appreciate it!'),
    ('extra-mile', 2, 'Thank you for going the extra mile. Your dedication raises the bar for all of us.'),
    ('integrity', 0, 'Thank you for doing the right thing, even when it wasn''t the easy choice. Your integrity makes this a place people can trust.'),
    ('integrity', 1, 'You were honest, you kept your word and you followed through. That builds trust, and we''re grateful for it.'),
    ('integrity', 2, 'Thank you for speaking up and standing by what''s right. It takes courage, and it didn''t go unnoticed.'),
    ('growth', 0, 'It''s been great watching you grow. The progress you''ve made is real, and we''re proud of you.'),
    ('growth', 1, 'Thank you for being open to learning and for taking on new challenges. Your growth inspires the people around you.'),
    ('growth', 2, 'You''ve come a long way, and you keep getting better. Keep it up!'),
    ('above-and-beyond', 0, 'Above and beyond, once again. Thank you for the extra effort and the great result.'),
    ('above-and-beyond', 1, 'You went further than anyone expected. Thank you for everything you put into this.'),
    ('big-win', 0, 'That''s a big win, and you made it happen. Congratulations, and thank you for all the hard work behind it!'),
    ('big-win', 1, 'Huge congratulations on this result. It took real effort, and it shows.'),
    ('bright-idea', 0, 'What a bright idea! Thank you for thinking differently and for making things better for all of us.'),
    ('bright-idea', 1, 'Your idea made things simpler and smarter. Thank you for sharing it.'),
    ('team-spirit', 0, 'Thank you for the positive energy you bring. It lifts the whole team.'),
    ('team-spirit', 1, 'You make this team a great place to be. Thank you for the good spirit and the support.'),
    ('thank-you', 0, 'Thank you so much. Your help made a real difference, and I appreciate it.'),
    ('thank-you', 1, 'Just a big thank you for everything you do. It doesn''t go unnoticed.'),
    ('coffee-on-me', 0, 'Thanks for the help. Coffee''s on me next time!'),
    ('coffee-on-me', 1, 'You earned a coffee break. Thank you for all you do.'),
    ('helping-hand', 0, 'Thank you for lending a hand right when it was needed. It meant a lot.'),
    ('helping-hand', 1, 'You stepped up to help without being asked. Thank you for being so generous with your time.'),
    ('fresh-start', 0, 'Congratulations on the fresh start! Wishing you all the best in this next chapter.'),
    ('fresh-start', 1, 'Welcome to the new beginning. We''re excited to see what you do next.'),
    ('summit', 0, 'You reached the summit. Congratulations on this milestone, and thank you for the work that got you here.'),
    ('summit', 1, 'What an achievement. Thank you for your persistence all the way to the top.'),
    ('shining-star', 0, 'You''re a shining star. Thank you for the standout work and the example you set.'),
    ('shining-star', 1, 'Outstanding work, and our sincere thanks. You make a real difference here.')
) as m (builtin_key, sort_order, body)
join public.kudos_types t on t.builtin_key = m.builtin_key
where not exists (select 1 from public.kudos_type_messages x where x.type_id = t.id);
