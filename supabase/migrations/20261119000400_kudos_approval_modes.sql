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
-- Like the giving limits, only super admins and owners change it: settings_giving_guard() covers
-- this column from 20261119000500_kudos_low_balance.sql on, which redefines the trigger once with
-- every guarded column (so running this file again never drops a later guard). Apply both.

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
