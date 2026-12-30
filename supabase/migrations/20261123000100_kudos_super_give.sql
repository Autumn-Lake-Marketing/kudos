-- Kudos: super admins give any number of points. Repo file only: apply it by hand when Avi says
-- so (see the README); its live name is kudos_super_give. Safe to run more than once; it only
-- replaces one function and changes no rows.
--
-- create_kudos_with_points() (and so create_kudos_once(), the Slack entry point) used to accept
-- only the preset amounts (settings.point_options) from everyone. Now:
--   super_admin (counted: an active, non-guest, non-bot teammate): any whole number from 1 to
--     100,000 per person (the same limit as the point options' own check), still unlimited;
--   admin and member: only the preset amounts, exactly as before.
-- The role is read here, under the giver's lock, from people_giving_settings and the people row:
-- never from anything the Slack form sent. Everything else (signature, checks, lock order,
-- allowance, giving mode, grants) is the same as in kudos_roles_and_giving_mode.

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
    if giver_role = 'super_admin' then
      -- Any whole number, up to the limit per person (so a typo can't create millions of points).
      if exists (select 1 from unnest(p_points) a where a > 100000) then
        raise exception 'You can give up to 100,000 points per person';
      end if;
    elsif exists (select 1 from unnest(p_points) a where a > 0 and not (a = any (cfg.point_options))) then
      raise exception 'Points must be one of the allowed amounts (%)', array_to_string(cfg.point_options, ', ');
    end if;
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
