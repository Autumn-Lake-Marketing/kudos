-- Kudos: three ways prize requests are approved. Repo file only: apply it by hand on staging
-- when Avi says so (see the README), after 20261119000300_kudos_custom_amounts.sql. Additive and
-- safe to run more than once.
--
--   settings.redemption_approval_mode
--     manual       every request waits for an admin (each admin gets a Slack DM with Approve and
--                  Decline buttons)
--     auto_notify  approved right away; admins get a DM saying so (no buttons)
--     auto_silent  approved right away; no admin DM
--   Gift cards are approved on their own only while Tremendous ordering is on (otherwise they wait
--   for an admin, and the DM says why); other prizes are approved and wait for "Mark redeemed".
--
-- It replaces settings.gift_card_approval ('manual' | 'auto'), which the app no longer reads or
-- writes. The old column is kept (unchanged) so the app that's live now keeps working until the
-- new one is deployed. When the column is first added it takes the old setting: 'auto' becomes
-- 'auto_notify' (what auto did: approve and tell admins). Running this again changes nothing.
--
-- Like the giving limits, only super admins and owners change it: settings_giving_guard() now
-- also covers this column (the service role and migrations are trusted, as before).

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'settings' and column_name = 'redemption_approval_mode'
  ) then
    alter table public.settings add column if not exists redemption_approval_mode text not null default 'manual';
    update public.settings set redemption_approval_mode = 'auto_notify' where gift_card_approval = 'auto';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'settings_redemption_approval_mode_check' and conrelid = 'public.settings'::regclass
  ) then
    alter table public.settings
      add constraint settings_redemption_approval_mode_check
      check (redemption_approval_mode in ('manual', 'auto_notify', 'auto_silent'));
  end if;
end
$$;

comment on column public.settings.redemption_approval_mode is
  'manual: admins approve every request in Slack or on the site. auto_notify: approved right away, admins are told. auto_silent: approved right away, no admin DM. Gift cards auto-approve only while Tremendous is on. Super admins and owners only.';
comment on column public.settings.gift_card_approval is
  'Replaced by redemption_approval_mode (kept for the app version deployed before it; no longer read).';

-- The giving columns as before (same message), plus the approval mode.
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
  return new;
end;
$$;

revoke execute on function public.settings_giving_guard() from public, anon;

drop trigger if exists settings_giving_guard on public.settings;
create trigger settings_giving_guard before update on public.settings
  for each row execute function public.settings_giving_guard();
