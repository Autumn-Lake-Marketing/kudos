-- Kudos: who can give points, how many, and how often the allowance resets; how gift-card
-- requests are approved; and one sender at a time for a gift card's link. Repo file only: apply it by hand when Avi says so (see the README).
--
-- Safe to run more than once (every statement is "if not exists" / "or replace" / drop-then-
-- create), and it keeps every existing row: the defaults below reproduce today's behavior
-- exactly (giving on for everyone, 100 points, resetting on the 1st of each month, gift cards
-- approved by hand). Only Kudos tables are touched.
--
-- The points rules themselves don't change: the append-only points_ledger is still the only
-- record, and "allowance used" is still derived from it (gives since the window started).

-- ---------------------------------------------------------------------------
-- Company defaults (settings, single row, admins only as before)
-- ---------------------------------------------------------------------------

-- monthly_allowance keeps its name (so a running app keeps working until the new code ships) but
-- now means the default number of points per person per reset period. Its current value is the
-- default amount, so nothing needs copying.
alter table public.settings
  -- Giving on/off for anyone without their own setting.
  add column if not exists giving_enabled_default boolean not null default true,
  -- How often allowances reset (in KUDOS_TIMEZONE): weeks start on Sunday; biweekly periods are
  -- two-week blocks counted from Sunday 2026-01-04; quarters are calendar quarters; manual means
  -- only when an admin resets it.
  add column if not exists allowance_period text not null default 'monthly'
    check (allowance_period in ('weekly', 'biweekly', 'monthly', 'quarterly', 'manual')),
  -- "Reset allowances now" for everyone: the current window starts here if that's later than
  -- the period start.
  add column if not exists allowance_reset_at timestamptz,
  -- manual: an admin approves every request (today's behavior).
  -- auto: gift-card requests are approved and ordered from Tremendous right away (only while
  -- Tremendous ordering is on; otherwise they wait for an admin as before).
  add column if not exists gift_card_approval text not null default 'manual'
    check (gift_card_approval in ('manual', 'auto'));

comment on column public.settings.monthly_allowance is
  'Default giving allowance: points per person per reset period (allowance_period). Name kept from Phase 2.';

-- ---------------------------------------------------------------------------
-- Per-person overrides
-- ---------------------------------------------------------------------------

-- One row per person an admin has set something for; no row = the company defaults. Null in a
-- column also means "use the default".
create table if not exists public.people_giving_settings (
  person_id uuid primary key references public.people (id) on delete cascade,
  -- Giving points on or off for this person. Off: no allowance, no points picker, and attaching
  -- points is refused (plain kudos still work).
  can_give boolean,
  allowance integer check (allowance is null or allowance between 0 and 100000),
  reset_period text check (reset_period is null or reset_period in ('weekly', 'biweekly', 'monthly', 'quarterly', 'manual')),
  -- This person's last "reset now": their window starts here if that's later.
  manual_reset_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists people_giving_settings_set_updated_at on public.people_giving_settings;
create trigger people_giving_settings_set_updated_at before update on public.people_giving_settings
  for each row execute function public.set_updated_at();

-- Admins manage every row; a member can read only their own (to know whether to show their
-- allowance). The service role (Slack, staging open access) bypasses RLS as everywhere else.
alter table public.people_giving_settings enable row level security;

drop policy if exists people_giving_settings_select on public.people_giving_settings;
create policy people_giving_settings_select on public.people_giving_settings
  for select to authenticated
  using (public.is_admin() or person_id = public.my_person_id());
drop policy if exists people_giving_settings_insert_admins on public.people_giving_settings;
create policy people_giving_settings_insert_admins on public.people_giving_settings
  for insert to authenticated with check (public.is_admin());
drop policy if exists people_giving_settings_update_admins on public.people_giving_settings;
create policy people_giving_settings_update_admins on public.people_giving_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists people_giving_settings_delete_admins on public.people_giving_settings;
create policy people_giving_settings_delete_admins on public.people_giving_settings
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Allowance windows (mirrors allowanceWindow() in src/lib/points/giving.ts)
-- ---------------------------------------------------------------------------

-- When the reset period containing p_at starts in p_timezone ('-infinity' for manual: nothing
-- resets it but an admin). Null for an unknown period, which callers refuse.
create or replace function public.points_period_start(p_at timestamptz, p_timezone text, p_period text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  with local as (
    select coalesce(nullif(p_timezone, ''), 'Asia/Hebron') as tz,
           (p_at at time zone coalesce(nullif(p_timezone, ''), 'Asia/Hebron'))::date as day
  )
  select case p_period
    when 'weekly' then (local.day - extract(dow from local.day)::integer)::timestamp at time zone local.tz
    when 'biweekly' then (local.day - (((local.day - date '2026-01-04') % 14) + 14) % 14)::timestamp at time zone local.tz
    when 'monthly' then date_trunc('month', local.day::timestamp) at time zone local.tz
    when 'quarterly' then date_trunc('quarter', local.day::timestamp) at time zone local.tz
    when 'manual' then '-infinity'::timestamptz
  end
  from local
$$;

-- "this month", "this week"... for messages.
create or replace function public.points_period_phrase(p_period text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_period
    when 'weekly' then 'this week'
    when 'biweekly' then 'this two-week period'
    when 'monthly' then 'this month'
    when 'quarterly' then 'this quarter'
    else 'since the last reset'
  end
$$;

-- ---------------------------------------------------------------------------
-- Give kudos with points: the effective per-person allowance, period and on/off switch
-- ---------------------------------------------------------------------------

-- Same signature and checks as before, plus: someone with giving off can't attach points, and
-- the allowance is the person's own amount (or the default) for their own period (or the
-- default), counted from the latest of the period start and any reset.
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
  own public.people_giving_settings;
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
    -- One give at a time per giver, so two at once can't both use the same allowance.
    perform 1 from public.people p where p.id = p_giver_id for update;
    if not found then
      raise exception 'Unknown giver';
    end if;
    -- No row: every field is null, so the defaults apply.
    select * into own from public.people_giving_settings g where g.person_id = p_giver_id;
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

  created := public.create_kudos(p_giver_id, p_recipient_ids, p_value_id, p_message, p_source, p_context_permalink);

  insert into public.points_ledger (kind, person_id, amount, giver_id, kudos_id)
  select 'give', t.recipient_id, t.amount, p_giver_id, created.id
  from unnest(p_recipient_ids, p_points) as t (recipient_id, amount)
  where t.amount > 0;

  return created;
end;
$$;

-- ---------------------------------------------------------------------------
-- Points settings everyone in the app may read (now with the giving defaults)
-- ---------------------------------------------------------------------------

-- The return columns grow, so the function is recreated (same name, same grants). Every column
-- the old version returned is still returned, in the same order.
drop function if exists public.points_config();
create function public.points_config()
returns table (
  points_enabled boolean,
  monthly_allowance integer,
  point_options integer[],
  leaderboard_enabled boolean,
  giving_enabled_default boolean,
  allowance_period text,
  allowance_reset_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.points_enabled, s.monthly_allowance, s.point_options, s.leaderboard_enabled,
         s.giving_enabled_default, s.allowance_period, s.allowance_reset_at
  from public.settings s
  where s.id
$$;

-- ---------------------------------------------------------------------------
-- Sending a Tremendous gift card's link: one sender at a time
-- ---------------------------------------------------------------------------

-- A Tremendous gift card is delivered by DMing its saved link; once the DM goes out it's marked
-- delivered. link_dm_at is when Kudos last started sending that DM: it's claimed before the DM
-- and cleared if the DM fails, so two clicks (or a click and auto-approve) can't both send it. A
-- claim older than two minutes is stale (the sender stopped) and can be taken again. Covered by
-- the existing redemptions select policy (the requester and admins); written only by these
-- service-role functions.
alter table public.redemptions add column if not exists link_dm_at timestamptz;

-- True for exactly one caller: the row lock makes a second, concurrent claim see the first one.
create or replace function public.claim_redemption_link_dm(p_redemption_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.redemptions x set link_dm_at = now(), updated_at = now()
  where x.id = p_redemption_id
    and x.status = 'shipped'
    and x.provider = 'tremendous'
    and x.provider_status = 'placed'
    and (x.link_dm_at is null or x.link_dm_at < now() - interval '2 minutes');
  return found;
end;
$$;

-- The DM didn't go out: let the next "Send the link" try again straight away.
create or replace function public.release_redemption_link_dm(p_redemption_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.redemptions x set link_dm_at = null, updated_at = now()
  where x.id = p_redemption_id and x.status = 'shipped'
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.points_config() from public, anon;
grant execute on function public.points_config() to authenticated, service_role;

revoke execute on function public.points_period_start(timestamptz, text, text) from public, anon, authenticated;
revoke execute on function public.points_period_phrase(text) from public, anon, authenticated;
grant execute on function public.points_period_start(timestamptz, text, text) to service_role;
grant execute on function public.points_period_phrase(text) to service_role;

revoke execute on function public.create_kudos_with_points(uuid, uuid[], integer[], uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_kudos_with_points(uuid, uuid[], integer[], uuid, text, text, text, text) to service_role;

revoke execute on function public.claim_redemption_link_dm(uuid) from public, anon, authenticated;
revoke execute on function public.release_redemption_link_dm(uuid) from public, anon, authenticated;
grant execute on function public.claim_redemption_link_dm(uuid) to service_role;
grant execute on function public.release_redemption_link_dm(uuid) to service_role;
