-- The full Tremendous gift card catalog in Rewards (feat/kudos-tremendous-catalog).
--
-- Additive only, kudos tables only: one nullable column on public.prizes and one service-role
-- function that updates a synced gift card under its row lock.
--
--   prizes.gift_card_group  the Rewards subcategory filter for gift cards ("food_and_drink",
--                           "fashion", "visa_card", ...: Tremendous's subcategory for a store card,
--                           its category for a prepaid card). Written only by the catalog sync
--                           (service role, src/lib/fulfillment/tremendous/sync.ts); null for
--                           everything else. Members may read it like the rest of the prize row
--                           (the shop's existing policies decide which rows they see).
--
--   kudos_sync_gift_card(prize, patch)
--                           the sync's update of a card it already has, in one transaction under
--                           the prize's row lock: only a gift card that isn't archived (so an
--                           admin's Archive at the same moment wins); only the catalogue columns
--                           (name, brand, description, gift_card_group, and the range of an
--                           any-amount card), never is_published, points, amounts or order; and the
--                           catalogue picture: a picture by URL replaced in place (never an uploaded
--                           photo), or one added only while the card has no picture at all (two
--                           syncs at once can't add two); "hide" sets stock_hidden, and
--                           "show_again" clears it in the same step as any other change (a card
--                           coming back is never shown with its old range);
--                           "expect_product" / "expect_mode": only while the card still sells that
--                           product in that mode (an admin may have changed it since the plan).
--                           Service role only, like save_prize().
--
-- New cards are inserted through save_prize(); a card whose product is gone from Tremendous is
-- hidden with the existing prizes.stock_hidden through this function too (the member policies
-- already hide those rows, their amounts and pictures); nothing is ever deleted.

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

create or replace function public.kudos_sync_gift_card(p_prize_id uuid, p_patch jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  z public.prizes;
  img jsonb := p_patch -> 'image';
  shared text;
  has_amounts boolean;
begin
  select * into z from public.prizes p where p.id = p_prize_id for update;
  if not found or z.type <> 'gift_card' or z.is_archived then
    return false;
  end if;

  -- The product the card sells now (as savedGiftCardProduct() in src/lib/points/prize-form.ts):
  -- any amount: its product, else the one all its active amounts share; fixed: the one all its
  -- active amounts share, else (no amounts) its product.
  if p_patch ? 'expect_product' then
    select count(*) > 0, case when count(distinct coalesce(d.tremendous_product_id, '')) = 1 then max(d.tremendous_product_id) end
      into has_amounts, shared
    from public.prize_denominations d where d.prize_id = p_prize_id and d.is_active;
    if z.amount_mode is distinct from (p_patch ->> 'expect_mode')
      or (case
            when z.amount_mode = 'any' then coalesce(z.tremendous_product_id, shared)
            when has_amounts then shared
            else z.tremendous_product_id
          end) is distinct from (p_patch ->> 'expect_product') then
      return false;
    end if;
  end if;

  update public.prizes p set
    name = case when p_patch ? 'name' then btrim(p_patch ->> 'name') else p.name end,
    brand = case when p_patch ? 'brand' then nullif(btrim(p_patch ->> 'brand'), '') else p.brand end,
    description = case when p_patch ? 'description' then btrim(p_patch ->> 'description') else p.description end,
    gift_card_group = case when p_patch ? 'gift_card_group' then p_patch ->> 'gift_card_group' else p.gift_card_group end,
    -- A range only on a card that still takes any amount.
    amount_min_cents = case when p.amount_mode = 'any' and p_patch ? 'amount_min_cents' then (p_patch ->> 'amount_min_cents')::integer else p.amount_min_cents end,
    amount_max_cents = case when p.amount_mode = 'any' and p_patch ? 'amount_max_cents' then (p_patch ->> 'amount_max_cents')::integer else p.amount_max_cents end,
    -- Hidden from the shop (its product is gone, or its range can't be sold) or shown again.
    stock_hidden = case
      when coalesce((p_patch ->> 'hide')::boolean, false) then true
      when coalesce((p_patch ->> 'show_again')::boolean, false) then false
      else p.stock_hidden
    end
  where p.id = p_prize_id;

  if jsonb_typeof(img) = 'object' then
    if nullif(img ->> 'replace_id', '') is not null then
      update public.prize_images i set url = img ->> 'url', alt = coalesce(img ->> 'alt', '')
      where i.id = (img ->> 'replace_id')::uuid and i.prize_id = p_prize_id and i.storage_path is null;
    elsif not exists (select 1 from public.prize_images i where i.prize_id = p_prize_id) then
      insert into public.prize_images (prize_id, storage_path, url, alt, sort_order)
      values (p_prize_id, null, img ->> 'url', coalesce(img ->> 'alt', ''), 0);
    end if;
  end if;
  return true;
end;
$$;

revoke execute on function public.kudos_sync_gift_card(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_sync_gift_card(uuid, jsonb) to service_role;
