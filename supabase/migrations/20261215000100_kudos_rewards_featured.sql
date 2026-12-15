-- The Rewards store: the admins' "Featured" flag on a reward (feat/kudos-rewards-store).
--
-- Additive only, one column on this repo's own public.prizes table:
--
--   prizes.is_featured  set by an admin on Admin > Prizes (Feature / Unfeature), through the
--                       admin's own session and the existing prizes_update_admins policy. The
--                       Rewards home's "Featured and new" row shows featured rewards first, and
--                       their cards carry a "Featured" badge. Members read it like the rest of the
--                       row (the existing policies decide which rows they see).
--
-- No policy, grant, function or trigger changes: save_prize() and the gift card catalog sync name
-- their columns, so they never set it (a new reward or a copy starts unfeatured, an edit keeps it).
-- Existing rows start unfeatured. Safe to run twice.

alter table public.prizes
  add column if not exists is_featured boolean not null default false;
