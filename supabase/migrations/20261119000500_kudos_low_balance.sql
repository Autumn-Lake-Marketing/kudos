-- Kudos: a Slack alert when the Tremendous funding balance runs low. Repo file only: apply it by
-- hand on staging when Avi says so (see the README), after 20261119000400_kudos_approval_modes.sql.
-- Additive and safe to run more than once.
--
--   settings.low_balance_threshold  US dollars; null = no alert. Super admins and owners only.
--   settings.low_balance_alerted_at when admins were last told; set when the balance drops below
--                                   the threshold, cleared once it's back at or above it (or the
--                                   threshold changes), so each drop alerts once.
--   kudos_low_balance_check(p_balance): records one balance reading under a lock on the settings
--   row and says what to do: 'alert' (just went below: DM the admins), 'below' (still below,
--   already told), 'ok', 'rearmed' (back up: the next drop alerts again) or 'off' (no threshold).
--   Two readings at once can't both alert. The service role only (the app checks after each gift
--   card order and in the daily cron, only while Tremendous is on).

alter table public.settings
  add column if not exists low_balance_threshold numeric(12, 2)
    check (low_balance_threshold is null or low_balance_threshold >= 0),
  add column if not exists low_balance_alerted_at timestamptz;

comment on column public.settings.low_balance_threshold is
  'Alert admins in Slack when the Tremendous funding balance drops below this many US dollars (null = off). Super admins and owners only.';
comment on column public.settings.low_balance_alerted_at is
  'When admins were told the balance went below the threshold (null = not alerted since it was last above).';

-- The giving columns, the approval mode, and now the low-balance alert.
create or replace function public.settings_giving_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  trusted boolean := coalesce((select r.rolsuper or r.rolbypassrls from pg_catalog.pg_roles r where r.rolname = current_user), false);
begin
  if (new.giving_mode, new.giving_enabled_default, new.monthly_allowance, new.allowance_period, new.allowance_reset_at)
       is distinct from
     (old.giving_mode, old.giving_enabled_default, old.monthly_allowance, old.allowance_period, old.allowance_reset_at)
     and not trusted
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change point limits or the giving mode' using errcode = '42501';
  end if;
  if new.redemption_approval_mode is distinct from old.redemption_approval_mode
     and not trusted
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change how prize requests are approved' using errcode = '42501';
  end if;
  if (new.low_balance_threshold, new.low_balance_alerted_at) is distinct from (old.low_balance_threshold, old.low_balance_alerted_at)
     and not trusted
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change the low balance alert' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.settings_giving_guard() from public, anon;

drop trigger if exists settings_giving_guard on public.settings;
create trigger settings_giving_guard before update on public.settings
  for each row execute function public.settings_giving_guard();

-- {"result": 'off' | 'ok' | 'alert' | 'below' | 'rearmed', "alerted_at": the claim this call wrote
-- (only with 'alert'), to the millisecond, so the app can give back exactly that claim if nobody
-- could be told}. Only this file creates the function, so it's dropped first (safe to run twice).
drop function if exists public.kudos_low_balance_check(numeric);
create function public.kudos_low_balance_check(p_balance numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cfg public.settings;
  claimed timestamptz;
begin
  if p_balance is null then
    raise exception 'A balance is required';
  end if;
  select * into cfg from public.settings s where s.id for update;
  if not found then
    raise exception 'Settings not found';
  end if;
  if cfg.low_balance_threshold is null then
    if cfg.low_balance_alerted_at is not null then
      update public.settings s set low_balance_alerted_at = null where s.id;
    end if;
    return jsonb_build_object('result', 'off', 'alerted_at', null);
  end if;
  if p_balance < cfg.low_balance_threshold then
    if cfg.low_balance_alerted_at is not null then
      return jsonb_build_object('result', 'below', 'alerted_at', null);
    end if;
    -- The moment it got the lock (not the transaction's start), so two claims never share a value.
    claimed := date_trunc('milliseconds', clock_timestamp());
    update public.settings s set low_balance_alerted_at = claimed where s.id;
    return jsonb_build_object('result', 'alert', 'alerted_at', claimed);
  end if;
  if cfg.low_balance_alerted_at is not null then
    update public.settings s set low_balance_alerted_at = null where s.id;
    return jsonb_build_object('result', 'rearmed', 'alerted_at', null);
  end if;
  return jsonb_build_object('result', 'ok', 'alerted_at', null);
end;
$$;

revoke all on function public.kudos_low_balance_check(numeric) from public, anon, authenticated;
grant execute on function public.kudos_low_balance_check(numeric) to service_role;
