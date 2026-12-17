-- Kudos: super admins. Repo file only: apply it by hand when Avi says so (see the README); its
-- live name is kudos_super_admins. Additive and safe to run more than once; keeps every row and
-- flags nobody (Avi turns his own flag on in Admin > People).
--
-- A super admin is a teammate an admin flagged in Admin > People:
--   1. people_giving_settings.is_super_admin (default false). It sits next to the per-person
--      giving switch, so it inherits that table's policies: admins write, a member reads only
--      their own row.
--   2. is_admin() is also true for the signed-in Google user whose confirmed email belongs to an
--      active, non-guest, non-bot teammate with the flag on (as well as admin_allowlist). Every
--      admin policy builds on is_admin(), so only admins (and super admins) can change the flag.
--   3. create_kudos_with_points() (and so the Slack entry point create_kudos_once(), which calls
--      it) gives a super admin unlimited points: no allowance, no reset period, and their giving
--      switch and the company default don't apply. Every other check stays: points on for the
--      company, an allowed amount per person, not to yourself, each recipient once, active
--      non-bot teammates, the request key and the per-giver lock. Their points go into the ledger
--      as usual.
-- Allowances are worked out by the app from people_giving_settings (src/lib/points/giving.ts),
-- so the "Unlimited" it shows comes from the same flag; points_config() is company-wide and
-- unchanged.

-- ---------------------------------------------------------------------------
-- The flag
-- ---------------------------------------------------------------------------

alter table public.people_giving_settings
  add column if not exists is_super_admin boolean not null default false;

comment on column public.people_giving_settings.is_super_admin is
  'Super admin: can give any number of points (no allowance or reset period) and has admin access. Set by admins only.';

-- ---------------------------------------------------------------------------
-- Admin access
-- ---------------------------------------------------------------------------

-- An admin is an allowlisted email, or a super admin: an active, non-guest, non-bot teammate
-- with the flag on whose email is the signed-in user's (auth_email(): confirmed, Google only).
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
    where g.is_super_admin
      and p.is_active
      and not p.is_guest
      and not p.is_bot
      and p.email is not null
      and lower(p.email) = public.auth_email()
  )
$$;

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Give kudos with points: unlimited for a super admin
-- ---------------------------------------------------------------------------

-- Same signature and checks as the review-fixes version, plus: a super admin (flag on, active,
-- not a guest) skips the giving switch and the allowance window; nobody else's rules change.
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
    -- One give at a time per giver, so two at once can't both use the same allowance. "No key
    -- update" still makes a second give by the same giver wait, but doesn't block the key-share
    -- lock a ledger row's foreign key takes, so A→B and B→A at once can't deadlock.
    perform 1 from public.people p where p.id = p_giver_id for no key update;
    if not found then
      raise exception 'Unknown giver';
    end if;
    -- No row: every field is null, so the defaults apply (and they aren't a super admin).
    select * into own from public.people_giving_settings g where g.person_id = p_giver_id;
    if not (
      coalesce(own.is_super_admin, false)
      and exists (select 1 from public.people p where p.id = p_giver_id and p.is_active and not p.is_guest and not p.is_bot)
    ) then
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
