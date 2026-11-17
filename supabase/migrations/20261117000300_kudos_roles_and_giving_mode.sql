-- Kudos: roles (Member / Admin / Super admin) and the company giving mode. Repo file only: apply
-- it by hand when Avi says so (see the README); its live name is kudos_roles_and_giving_mode.
-- Safe to run more than once; keeps every row. Nobody's access or giving changes on the way in:
-- super admins stay super admins, everyone else is a member, and the mode starts as "everyone".
--
--   1. people_giving_settings.role ('member' | 'admin' | 'super_admin', default 'member')
--      replaces the is_super_admin flag: flagged people become 'super_admin', then the flag is
--      dropped (one source of truth; nothing reads it after this migration).
--   2. settings.giving_mode ('everyone' | 'admins_only', default 'everyone'). In admins_only only
--      admins and super admins can attach points; everyone can still send plain kudos.
--   3. is_admin(): an owner (an email in admin_allowlist) or the signed-in Google user whose
--      confirmed email belongs to an active, non-guest, non-bot teammate with role admin or
--      super_admin. New is_super_admin_user(): an owner, or such a teammate with role
--      super_admin. Owners get super admin permissions but not unlimited giving (that follows
--      their own person row's role, like everyone else's).
--   4. Only super admins and owners change anyone's giving settings (switch, amount, reset
--      period, "reset now") or role: people_giving_settings writes need is_super_admin_user().
--      Admins still read every row. The people rows those roles are matched by (email, active,
--      guest, bot) are written by hand by super admins and owners only too (Slack syncs use the
--      service role). On the single settings row, a trigger refuses a change to the
--      giving mode, the company giving default, the default allowance, its reset period or
--      "reset allowances now" unless the caller is a super admin or owner (the other settings
--      stay admin-only as before). Roles that bypass RLS (the service role, used by server code
--      after its own checks, and migrations) aren't limited by it.
--   5. create_kudos_with_points() (and so create_kudos_once()) enforces the mode: in admins_only
--      a member's points are refused; an admin keeps their own switch, allowance and period; a
--      super admin is unlimited (as before). In "everyone" nothing changes.
--   6. points_config() also returns giving_mode (members may read it, to hide what they can't use).

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------

alter table public.people_giving_settings
  add column if not exists role text not null default 'member';

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'people_giving_settings_role_check' and conrelid = 'public.people_giving_settings'::regclass
  ) then
    alter table public.people_giving_settings
      add constraint people_giving_settings_role_check check (role in ('member', 'admin', 'super_admin'));
  end if;
end
$$;

comment on column public.people_giving_settings.role is
  'Kudos role: member (default), admin (Kudos admin; gives within their allowance in both giving modes) or super_admin (admin, unlimited giving, and the only role that changes limits, roles and the giving mode). Counts only for an active, non-guest, non-bot teammate. Set by super admins and owners only.';

-- The super admin flag from kudos_super_admins becomes the role, then goes away.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'people_giving_settings' and column_name = 'is_super_admin'
  ) then
    execute 'update public.people_giving_settings set role = ''super_admin'' where is_super_admin and role <> ''super_admin''';
    alter table public.people_giving_settings drop column is_super_admin;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Company giving mode
-- ---------------------------------------------------------------------------

alter table public.settings
  add column if not exists giving_mode text not null default 'everyone';

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'settings_giving_mode_check' and conrelid = 'public.settings'::regclass
  ) then
    alter table public.settings
      add constraint settings_giving_mode_check check (giving_mode in ('everyone', 'admins_only'));
  end if;
end
$$;

comment on column public.settings.giving_mode is
  'everyone: everyone gives points within their limit. admins_only: only admins and super admins give points; everyone can still send kudos without points. Changed by super admins and owners only.';

-- ---------------------------------------------------------------------------
-- Who is an admin, and who is a super admin
-- ---------------------------------------------------------------------------

-- An owner (allowlisted email), or an active, non-guest, non-bot teammate with role admin or
-- super_admin whose email is the signed-in user's (auth_email(): confirmed, Google only).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_allowlist a where a.email = public.auth_email()
  ) or exists (
    select 1
    from public.people_giving_settings g
    join public.people p on p.id = g.person_id
    where g.role in ('admin', 'super_admin')
      and p.is_active
      and not p.is_guest
      and not p.is_bot
      and p.email is not null
      and lower(p.email) = public.auth_email()
  )
$$;

-- The same, for role super_admin only (owners always count). Used by the policies and the
-- settings trigger below for giving settings, roles, the giving mode and allowance resets.
create or replace function public.is_super_admin_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_allowlist a where a.email = public.auth_email()
  ) or exists (
    select 1
    from public.people_giving_settings g
    join public.people p on p.id = g.person_id
    where g.role = 'super_admin'
      and p.is_active
      and not p.is_guest
      and not p.is_bot
      and p.email is not null
      and lower(p.email) = public.auth_email()
  )
$$;

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke execute on function public.is_super_admin_user() from public, anon;
grant execute on function public.is_super_admin_user() to authenticated;

-- ---------------------------------------------------------------------------
-- Only super admins and owners change giving settings and roles
-- ---------------------------------------------------------------------------

-- Admins (and a member, for their own row) still read; writes need a super admin or owner.
drop policy if exists people_giving_settings_insert_admins on public.people_giving_settings;
drop policy if exists people_giving_settings_update_admins on public.people_giving_settings;
drop policy if exists people_giving_settings_delete_admins on public.people_giving_settings;
drop policy if exists people_giving_settings_insert_super_admins on public.people_giving_settings;
create policy people_giving_settings_insert_super_admins on public.people_giving_settings
  for insert to authenticated with check (public.is_super_admin_user());
drop policy if exists people_giving_settings_update_super_admins on public.people_giving_settings;
create policy people_giving_settings_update_super_admins on public.people_giving_settings
  for update to authenticated using (public.is_super_admin_user()) with check (public.is_super_admin_user());
drop policy if exists people_giving_settings_delete_super_admins on public.people_giving_settings;
create policy people_giving_settings_delete_super_admins on public.people_giving_settings
  for delete to authenticated using (public.is_super_admin_user());

-- The directory too (review round 1): a role is matched to the signed-in user through their
-- people row (email, active, guest, bot), so anyone who can edit people rows could put their own
-- email on a super admin's row (or insert a row, move a Slack id, deactivate or delete them) and
-- take or remove that role. Only super admins and owners edit people by hand now; the app never
-- does (Slack profile syncs run as the service role through upsert_person_from_slack()).
-- Members and admins still read the directory as before.
drop policy if exists people_insert_admins on public.people;
drop policy if exists people_update_admins on public.people;
drop policy if exists people_delete_admins on public.people;
drop policy if exists people_insert_super_admins on public.people;
create policy people_insert_super_admins on public.people
  for insert to authenticated with check (public.is_super_admin_user());
drop policy if exists people_update_super_admins on public.people;
create policy people_update_super_admins on public.people
  for update to authenticated using (public.is_super_admin_user()) with check (public.is_super_admin_user());
drop policy if exists people_delete_super_admins on public.people;
create policy people_delete_super_admins on public.people
  for delete to authenticated using (public.is_super_admin_user());

-- The settings row is one row for everything, so its giving columns are guarded by a trigger
-- (the row's update policy stays admins only). Security invoker: current_user is whoever runs
-- the update. A role that bypasses RLS (service role, migrations) is trusted, like everywhere.
create or replace function public.settings_giving_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (new.giving_mode, new.giving_enabled_default, new.monthly_allowance, new.allowance_period, new.allowance_reset_at)
       is distinct from
     (old.giving_mode, old.giving_enabled_default, old.monthly_allowance, old.allowance_period, old.allowance_reset_at)
     and not coalesce((select r.rolsuper or r.rolbypassrls from pg_catalog.pg_roles r where r.rolname = current_user), false)
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change point limits or the giving mode' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.settings_giving_guard() from public, anon;

drop trigger if exists settings_giving_guard on public.settings;
create trigger settings_giving_guard before update on public.settings
  for each row execute function public.settings_giving_guard();

-- ---------------------------------------------------------------------------
-- Give kudos with points: the giving mode, by role
-- ---------------------------------------------------------------------------

-- Same signature and checks as the super admins version. A giver's role counts only while
-- they're an active, non-guest, non-bot teammate (otherwise they're a member here):
--   super_admin: unlimited (no switch, allowance or window), in both modes;
--   admin: their own switch ?? the company default, their allowance and period, in both modes;
--   member: the same in "everyone"; refused in admins_only.
create or replace function public.create_kudos_with_points(
  p_giver_id uuid,
  p_recipient_ids uuid[],
  p_points integer[],
  p_value_id uuid,
  p_message text,
  p_source text,
  p_context_permalink text,
  p_timezone text
)
returns public.kudos
language plpgsql
security invoker
set search_path = ''
as $$
declare
  cfg public.settings;
  giver public.people;
  own public.people_giving_settings;
  giver_role text;
  created public.kudos;
  total integer;
  used integer;
  allowance integer;
  period text;
  window_start timestamptz;
begin
  if coalesce(array_length(p_recipient_ids, 1), 0) = 0 then
    raise exception 'A kudos needs at least one recipient';
  end if;
  if coalesce(array_length(p_points, 1), 0) <> array_length(p_recipient_ids, 1) then
    raise exception 'Give a points amount for each recipient';
  end if;
  if p_giver_id = any (p_recipient_ids) then
    raise exception 'You cannot give kudos or points to yourself';
  end if;
  if (select count(distinct r) from unnest(p_recipient_ids) r) <> array_length(p_recipient_ids, 1) then
    raise exception 'Each recipient can only be listed once';
  end if;
  if exists (select 1 from unnest(p_points) a where a is null or a < 0) then
    raise exception 'Points cannot be negative';
  end if;
  total := (select coalesce(sum(a), 0) from unnest(p_points) a);

  select * into cfg from public.settings s where s.id;
  if total > 0 then
    if not cfg.points_enabled then
      raise exception 'Points are turned off, so kudos cannot carry points right now';
    end if;
    if exists (select 1 from unnest(p_points) a where a > 0 and not (a = any (cfg.point_options))) then
      raise exception 'Points must be one of the allowed amounts (%)', array_to_string(cfg.point_options, ', ');
    end if;
    -- One give at a time per giver, so two at once can't both use the same allowance. "No key
    -- update" still makes a second give by the same giver wait, but doesn't block the key-share
    -- lock a ledger row's foreign key takes, so A→B and B→A at once can't deadlock.
    select * into giver from public.people p where p.id = p_giver_id for no key update;
    if not found then
      raise exception 'Unknown giver';
    end if;
    -- No row: every field is null, so the defaults apply (and they're a member).
    select * into own from public.people_giving_settings g where g.person_id = p_giver_id;
    giver_role := case
      when giver.is_active and not giver.is_guest and not giver.is_bot then coalesce(own.role, 'member')
      else 'member'
    end;
    if giver_role <> 'super_admin' then
      if coalesce(cfg.giving_mode, 'everyone') = 'admins_only' and giver_role <> 'admin' then
        raise exception 'Only admins can give points right now, so kudos cannot carry points. Send it without points';
      end if;
      if not coalesce(own.can_give, cfg.giving_enabled_default) then
        raise exception 'Giving points is turned off for you, so kudos cannot carry points. Send it without points';
      end if;
      allowance := coalesce(own.allowance, cfg.monthly_allowance);
      period := coalesce(own.reset_period, cfg.allowance_period);
      window_start := public.points_period_start(now(), p_timezone, period);
      if window_start is null then
        raise exception 'Unknown allowance period %', period;
      end if;
      -- greatest() skips nulls: no resets means the period start.
      window_start := greatest(window_start, own.manual_reset_at, cfg.allowance_reset_at);
      used := public.points_given_since(p_giver_id, window_start);
      if used + total > allowance then
        raise exception 'Not enough points left %: % of % used, % more requested', public.points_period_phrase(period), used, allowance, total;
      end if;
    end if;
  end if;

  created := public.create_kudos(p_giver_id, p_recipient_ids, p_value_id, p_message, p_source, p_context_permalink);

  insert into public.points_ledger (kind, person_id, amount, giver_id, kudos_id)
  select 'give', t.recipient_id, t.amount, p_giver_id, created.id
  from unnest(p_recipient_ids, p_points) as t (recipient_id, amount)
  where t.amount > 0;

  return created;
end;
$$;

-- Service role only (the Slack integration, after the signature check), as before.
revoke execute on function public.create_kudos_with_points(uuid, uuid[], integer[], uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_kudos_with_points(uuid, uuid[], integer[], uuid, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Points settings everyone in the app may read (now with the giving mode)
-- ---------------------------------------------------------------------------

-- The return columns grow, so the function is recreated (same name, same access rule and
-- grants). Every column the old version returned is still returned, in the same order.
drop function if exists public.points_config();
create function public.points_config()
returns table (
  points_enabled boolean,
  monthly_allowance integer,
  point_options integer[],
  leaderboard_enabled boolean,
  giving_enabled_default boolean,
  allowance_period text,
  allowance_reset_at timestamptz,
  giving_mode text
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.points_enabled, s.monthly_allowance, s.point_options, s.leaderboard_enabled,
         s.giving_enabled_default, s.allowance_period, s.allowance_reset_at, s.giving_mode
  from public.settings s
  where s.id
    and (
      -- The Slack integration and server code (the role PostgREST switched to, or its JWT claim).
      current_setting('role', true) = 'service_role'
      or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
      or public.is_member()
    )
$$;

revoke execute on function public.points_config() from public, anon;
grant execute on function public.points_config() to authenticated, service_role;
