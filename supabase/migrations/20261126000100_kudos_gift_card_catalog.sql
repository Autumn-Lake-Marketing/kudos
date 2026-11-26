-- The full Tremendous gift card catalog in Rewards (feat/kudos-tremendous-catalog).
--
-- Additive only, kudos tables only: one nullable column on public.prizes.
--
--   prizes.gift_card_group  the Rewards subcategory filter for gift cards ("food_and_drink",
--                           "fashion", "visa_card", ...: Tremendous's subcategory for a store card,
--                           its category for a prepaid card). Written only by the catalog sync
--                           (service role, src/lib/fulfillment/tremendous/sync.ts); null for
--                           everything else. Members may read it like the rest of the prize row
--                           (the shop's existing policies decide which rows they see).
--
-- The sync itself needs nothing else: new cards are inserted through save_prize(), a card whose
-- product is gone from Tremendous is hidden with the existing prizes.stock_hidden (the member
-- policies already hide those rows, their amounts and pictures), and nothing is ever deleted.

alter table public.prizes
  add column if not exists gift_card_group text;

alter table public.prizes drop constraint if exists prizes_gift_card_group_check;
alter table public.prizes
  add constraint prizes_gift_card_group_check check (
    gift_card_group is null
    or (type = 'gift_card' and gift_card_group ~ '^[a-z0-9_]{1,60}$')
  );

comment on column public.prizes.gift_card_group is
  'Gift cards: the Rewards subcategory from the Tremendous catalog sync (e.g. food_and_drink); null otherwise.';
