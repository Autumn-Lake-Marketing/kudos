/**
 * The starter shelf (src/lib/seed/starter-shelf.json), the store's 94 physical gifts as the catalog stands
 * after every migration: the first 30 (round 1 price research), 18 added on Dec 28, 2026 and 46 on Dec 30.
 * `npm run seed:premium` renders it as five idempotent seed migrations, and MemoryStore loads it for the
 * demo. The first two are already applied, so their files never change:
 *   20261125000200_kudos_premium_shelf_seed.sql and 20261229000200_kudos_starter_shelf_more.sql, which
 *   added the first two batches as drafts with a placeholder picture. What changed since is each gift's
 *   `seeded`: the values those files were made with.
 * The other three are the Dec 30 catalog check:
 *   20261230000100_kudos_catalog_drafts.sql     the 18 drafts, with photos, published
 *   20261230000200_kudos_catalog_expansion.sql  the 46 new gifts, with photos, published
 *   20261230000300_kudos_catalog_refresh.sql    the first 30: backup links, four prices, two out of stock
 * Pictures: the 64 later gifts have theirs in the repo (shelfPhoto()); the first 30 have photos an admin
 * uploaded (Gift shelf > Import photos), which stay in Storage and are never committed.
 */
import type { PriceCheck, Prize, PrizeQuestion, PrizeSourcing, ProductType } from "@/lib/domain/types";
import { zonedToUtc } from "@/lib/points/premium";
import shelf from "./starter-shelf.json";

export interface ShelfItem {
  key: string;
  /** When it joined the shelf: see the top of this file. */
  batch: "first" | "added" | "expansion";
  tier: string;
  name: string;
  /** What exactly to buy (prize_sourcing.buy_note, admin-only). */
  variant: string | null;
  brand: string;
  /** The store's product type (the first 30 get theirs from 20261229000100_kudos_product_types.sql). */
  product_type: ProductType;
  /** The member copy: text, a blank line, "- " highlights. */
  description: string;
  /** Asked when it's redeemed: the size, for clothing that has one. */
  questions?: PrizeQuestion[];
  /**
   * The first 30 only: the short line their seed migration was generated with. The gift photo import
   * writes `description`.
   */
  seed_description?: string;
  buy_url: string;
  supplier: string;
  /** Another store to buy it from (never Amazon). None = we couldn't confirm one. */
  backup_buy_url?: string;
  backup_supplier?: string;
  regular_cents: number;
  today_cents: number;
  price_source: string;
  on_sale: boolean;
  /** Missing = in stock. Out of stock = hidden from members until an admin records it in stock. */
  stock_status?: "out_of_stock";
  points: number;
  sale_points: number | null;
  compare_coins: number | null;
  checked: string;
  note: string | null;
  /** The values its applied seed migration has, where they changed since (null = it had none). */
  seeded?: { [K in keyof ShelfItem]?: ShelfItem[K] | null };
}

export const STARTER_SHELF: readonly ShelfItem[] = shelf.items as ShelfItem[];
export const FIRST_SHELF: readonly ShelfItem[] = STARTER_SHELF.filter((i) => i.batch === "first");
export const ADDED_SHELF: readonly ShelfItem[] = STARTER_SHELF.filter((i) => i.batch === "added");
export const EXPANSION_SHELF: readonly ShelfItem[] = STARTER_SHELF.filter((i) => i.batch === "expansion");

/** The gift's photo in the repo (public/), or null for the first 30 (theirs are uploaded, in Storage). */
export function shelfPhoto(item: Pick<ShelfItem, "key" | "batch">): string | null {
  return item.batch === "first" ? null : `/prize-photos/${item.key}/01.jpg`;
}

export const SHELF_TIMEZONE = "Asia/Hebron";
/** The Black Friday sale points end here (2026-12-01 23:59 Asia/Hebron = 21:59 UTC). */
export const SHELF_SALE_ENDS_AT = zonedToUtc(2026, 12, 1, 23, 59, SHELF_TIMEZONE);
export const SHELF_PLACEHOLDER_IMAGE = "/prize-placeholders/premium-gift.svg";
/** Who the seeded price checks are from. */
export const SHELF_ACTOR = "starter shelf";
/** The day the whole catalog was checked again (the three later migrations). */
export const CATALOG_CHECKED = shelf.expanded;

const lit = (value: string | number | boolean | null) =>
  value === null ? "null" : typeof value === "string" ? `'${value.replace(/'/g, "''")}'` : String(value);

/** Items as the dollar-quoted JSON of a seed migration (a "$" in a note is escaped). */
const sqlJson = (items: readonly object[]) => JSON.stringify(items, null, 1).replace(/\$/g, "\\u0024");

/** An item as its applied migration had it: the values that changed since put back, and nothing newer. */
function asSeeded({ batch: _batch, seeded, ...item }: ShelfItem): Omit<ShelfItem, "batch" | "seeded"> {
  return { ...item, ...seeded } as Omit<ShelfItem, "batch" | "seeded">;
}

/** The first seed migration: adds each gift once (matched by prize_sourcing.seed_key), so a rerun adds nothing. */
export function renderPremiumShelfSql(): string {
  // As it was generated: the short descriptions (seed_description), no product types, backup links or stock (not there yet).
  const json = sqlJson(
    FIRST_SHELF.map(asSeeded).map(({ seed_description, product_type: _type, backup_buy_url: _url, backup_supplier: _supplier, stock_status: _stock, ...item }) => ({ ...item, description: seed_description })),
  );
  return `-- Kudos round 1: the premium gift starter shelf (30 gifts). Repo file only: apply it by hand on
-- staging when Avi says so (see the README), after 20261125000100_kudos_premium_gifts.sql.
-- GENERATED by \`npm run seed:premium\` from src/lib/seed/starter-shelf.json; don't edit by hand.
--
-- Every gift is an unpublished draft (admins add a photo and publish it on Admin > Rewards > Gift
-- shelf) with a generic placeholder image. Its buying details go in the admin-only prize_sourcing
-- table and the price it was checked at in prize_price_checks. The sale points end on their own at
-- 2026-12-01 23:59 Asia/Hebron. Idempotent: a gift whose seed_key is already there is skipped, so
-- running this again adds nothing and never changes a gift an admin edited.

do $seed$
declare
  item jsonb;
  new_id uuid;
  next_order integer;
  sale_end timestamptz := ${lit("2026-12-01 23:59:00")}::timestamp at time zone ${lit(SHELF_TIMEZONE)};
  checked_at timestamptz;
begin
  for item in select value from jsonb_array_elements($json$${json}$json$::jsonb) loop
    if exists (select 1 from public.prize_sourcing s where s.seed_key = item ->> 'key') then
      continue;
    end if;
    new_id := gen_random_uuid();
    select coalesce(max(z.sort_order) + 1, 0) into next_order from public.prizes z;
    checked_at := ((item ->> 'checked')::date::timestamp + interval '12 hours') at time zone ${lit(SHELF_TIMEZONE)};
    insert into public.prizes (id, type, category, name, description, brand, point_cost, is_published, sort_order, sale_point_cost, sale_ends_at)
    values (
      new_id, 'premium_gift', 'premium_gifts', item ->> 'name', item ->> 'description', item ->> 'brand',
      (item ->> 'points')::integer, false, next_order,
      (item ->> 'sale_points')::integer, case when item ->> 'sale_points' is null then null else sale_end end
    );
    insert into public.prize_images (prize_id, url, alt, sort_order)
    values (new_id, ${lit(SHELF_PLACEHOLDER_IMAGE)}, item ->> 'name', 0);
    insert into public.prize_sourcing (
      prize_id, seed_key, buy_url, supplier, buy_note, tier, regular_cost_cents, current_cost_cents, price_source,
      stock_status, on_sale, last_checked_at, compare_coins, notes, updated_by
    ) values (
      new_id, item ->> 'key', item ->> 'buy_url', item ->> 'supplier', item ->> 'variant', item ->> 'tier',
      (item ->> 'regular_cents')::integer, (item ->> 'today_cents')::integer, item ->> 'price_source',
      'in_stock', (item ->> 'on_sale')::boolean, checked_at, (item ->> 'compare_coins')::integer, item ->> 'note', ${lit(SHELF_ACTOR)}
    );
    insert into public.prize_price_checks (prize_id, checked_at, observed_cents, regular_cents, stock_status, on_sale, source, checked_by, actor)
    values (
      new_id, checked_at, (item ->> 'today_cents')::integer, (item ->> 'regular_cents')::integer, 'in_stock',
      (item ->> 'on_sale')::boolean, item ->> 'price_source', 'admin', ${lit(SHELF_ACTOR)}
    );
  end loop;
end
$seed$;
`;
}

/**
 * The second seed migration: the gifts added on Dec 28, 2026, the same way as the first (a draft with
 * the placeholder picture, its buying details, its first price check), with a product type and a
 * backup link. No sale points.
 */
export function renderAddedShelfSql(): string {
  return `-- Kudos starter shelf: ${ADDED_SHELF.length} more gifts (feat/store-upgrade-catalog, Avi Dec 28, 2026). Repo file only:
-- apply it by hand in the SQL editor, right after 20261229000100_kudos_product_types.sql (it needs
-- prizes.product_type; the backup link columns are from 20261228000100_kudos_order_tracking.sql).
-- GENERATED by \`npm run seed:premium\` from src/lib/seed/starter-shelf.json; don't edit by hand.
--
-- Every gift is an unpublished draft with a generic placeholder picture, at the end of the admins'
-- list: admins add photos (Gift shelf > Import photos matches them by seed key) and publish it. Its
-- buying details, with a backup link that is never Amazon, go in the admin-only prize_sourcing table
-- and the price it was checked at in prize_price_checks. Kudos tables only. Safe to run twice: a gift
-- whose seed_key is already there is skipped, so running this again adds nothing and never changes a
-- gift an admin edited.

do $seed$
declare
  item jsonb;
  new_id uuid;
  next_order integer;
  checked_at timestamptz;
begin
  for item in select value from jsonb_array_elements($json$${sqlJson(ADDED_SHELF.map(asSeeded))}$json$::jsonb) loop
    if exists (select 1 from public.prize_sourcing s where s.seed_key = item ->> 'key') then
      continue;
    end if;
    new_id := gen_random_uuid();
    select coalesce(max(z.sort_order) + 1, 0) into next_order from public.prizes z;
    checked_at := ((item ->> 'checked')::date::timestamp + interval '12 hours') at time zone ${lit(SHELF_TIMEZONE)};
    insert into public.prizes (id, type, category, name, description, brand, product_type, point_cost, is_published, sort_order)
    values (
      new_id, 'premium_gift', 'premium_gifts', item ->> 'name', item ->> 'description', item ->> 'brand', item ->> 'product_type',
      (item ->> 'points')::integer, false, next_order
    );
    insert into public.prize_images (prize_id, url, alt, sort_order)
    values (new_id, ${lit(SHELF_PLACEHOLDER_IMAGE)}, item ->> 'name', 0);
    insert into public.prize_sourcing (
      prize_id, seed_key, buy_url, supplier, backup_buy_url, backup_supplier, buy_note, tier, regular_cost_cents, current_cost_cents,
      price_source, stock_status, on_sale, last_checked_at, notes, updated_by
    ) values (
      new_id, item ->> 'key', item ->> 'buy_url', item ->> 'supplier', item ->> 'backup_buy_url', item ->> 'backup_supplier',
      item ->> 'variant', item ->> 'tier', (item ->> 'regular_cents')::integer, (item ->> 'today_cents')::integer,
      item ->> 'price_source', 'in_stock', (item ->> 'on_sale')::boolean, checked_at, item ->> 'note', ${lit(SHELF_ACTOR)}
    );
    insert into public.prize_price_checks (prize_id, checked_at, observed_cents, regular_cents, stock_status, on_sale, source, checked_by, actor)
    values (
      new_id, checked_at, (item ->> 'today_cents')::integer, (item ->> 'regular_cents')::integer, 'in_stock',
      (item ->> 'on_sale')::boolean, item ->> 'price_source', 'admin', ${lit(SHELF_ACTOR)}
    );
  end loop;
end
$seed$;
`;
}

/** The moment the Dec 30 check counts from: also how a second run knows a gift was done. */
const CHECKED_AT_SQL = `timestamp ${lit(`${CATALOG_CHECKED} 12:00:00`)} at time zone ${lit(SHELF_TIMEZONE)}`;
const PLACEHOLDER_LIKE = lit("/prize-placeholders/%");

const header = (title: string, after: string, body: string) => `-- Kudos catalog: ${title} (feat/store-finish, Avi Dec 30, 2026).
-- Repo file only: apply it by hand in the SQL editor, after
-- ${after}.
-- GENERATED by \`npm run seed:premium\` from src/lib/seed/starter-shelf.json; don't edit by hand.
--
${body}
`;

/**
 * The 18 drafts of the second seed migration, checked and published: what changed in their buying details,
 * their photo, the Dec 30 price check. Once per gift, and only where an admin hasn't changed it.
 */
export function renderDraftsSql(): string {
  const CHANGED = ["buy_url", "supplier", "backup_buy_url", "backup_supplier", "variant", "note", "price_source"] as const;
  const items = ADDED_SHELF.map((i) => ({
    key: i.key,
    photo: shelfPhoto(i),
    regular_cents: i.regular_cents,
    today_cents: i.today_cents,
    was_today_cents: i.seeded?.today_cents ?? i.today_cents,
    on_sale: i.on_sale,
    price_source: i.price_source,
    now: Object.fromEntries(CHANGED.filter((k) => i.seeded && k in i.seeded).map((k) => [k, i[k]])),
    was: Object.fromEntries(CHANGED.filter((k) => i.seeded && k in i.seeded).map((k) => [k, i.seeded![k]])),
  }));
  /** Only the seeded value is replaced, never an admin's own. A store's name goes with its link. */
  const swap = (column: string, key: (typeof CHANGED)[number], [guard, guardKey]: [string, string] = [column, key]) =>
    `${column} = case when item -> 'now' ? '${key}' and s.${guard} is not distinct from item -> 'was' ->> '${guardKey}' then item -> 'now' ->> '${key}' else s.${column} end`;
  return `${header(
    `the ${items.length} draft gifts, checked and published`,
    "20261229000200_kudos_starter_shelf_more.sql",
    `-- It needs the photos in public/prize-photos: apply it after the deploy that has them (before it, these
-- gifts show a broken picture until that deploy is live).
--
-- Every price was confirmed at its regular price, so no points change. Per gift: the photo in place of the
-- placeholder (a real photo an admin added stays, and nothing is added next to it), the buying details that
-- changed (three backup links, the Stanley bottle's color, the Carhartt beanie's store and backup), one
-- price check, then published. An archived gift is left alone.
--
-- Kudos tables only (prizes, prize_images, prize_sourcing, prize_price_checks). Safe to run twice: a gift
-- that already has this check is skipped, so a second run never publishes a gift an admin took down,
-- brings a photo back or undoes an edit; the first run keeps what an admin changed before it.`,
  )}
do $catalog$
declare
  item jsonb;
  v_id uuid;
  v_checked constant timestamptz := ${CHECKED_AT_SQL};
begin
  for item in select value from jsonb_array_elements($json$${sqlJson(items)}$json$::jsonb) loop
    select s.prize_id into v_id from public.prize_sourcing s where s.seed_key = item ->> 'key';
    continue when v_id is null;
    perform 1 from public.prizes z where z.id = v_id and not z.is_archived for update;
    continue when not found;
    continue when exists (
      select 1 from public.prize_price_checks c where c.prize_id = v_id and c.actor = ${lit(SHELF_ACTOR)} and c.checked_at = v_checked
    );

    if not exists (
      select 1 from public.prize_images i where i.prize_id = v_id and (i.storage_path is not null or i.url not like ${PLACEHOLDER_LIKE})
    ) then
      delete from public.prize_images i where i.prize_id = v_id;
      insert into public.prize_images (prize_id, url, alt, sort_order)
      select z.id, item ->> 'photo', z.name, 0 from public.prizes z where z.id = v_id;
    end if;

    update public.prize_sourcing s set
      ${[
        swap("buy_url", "buy_url"),
        swap("supplier", "supplier", ["buy_url", "buy_url"]),
        swap("backup_buy_url", "backup_buy_url"),
        swap("backup_supplier", "backup_supplier", ["backup_buy_url", "backup_buy_url"]),
        swap("buy_note", "variant"),
        swap("notes", "note"),
        swap("price_source", "price_source"),
        "on_sale = case when s.current_cost_cents is not distinct from (item ->> 'was_today_cents')::integer then (item ->> 'on_sale')::boolean else s.on_sale end",
        "current_cost_cents = case when s.current_cost_cents is not distinct from (item ->> 'was_today_cents')::integer then (item ->> 'today_cents')::integer else s.current_cost_cents end",
        "last_checked_at = greatest(s.last_checked_at, v_checked)",
        `updated_by = ${lit(SHELF_ACTOR)}`,
      ].join(",\n      ")}
    where s.prize_id = v_id;
    insert into public.prize_price_checks (prize_id, checked_at, observed_cents, regular_cents, stock_status, on_sale, source, checked_by, actor)
    select v_id, v_checked, (item ->> 'today_cents')::integer, (item ->> 'regular_cents')::integer, s.stock_status,
      (item ->> 'on_sale')::boolean, item ->> 'price_source', 'admin', ${lit(SHELF_ACTOR)}
    from public.prize_sourcing s where s.prize_id = v_id;

    update public.prizes z set is_published = true where z.id = v_id;
  end loop;
end
$catalog$;
`;
}

/** The 46 gifts added on Dec 30, 2026: published, with their photo, buying details and first price check. */
export function renderExpansionSql(): string {
  const items = EXPANSION_SHELF.map(({ batch: _batch, sale_points: _sale, compare_coins: _coins, ...item }) => ({ ...item, photo: shelfPhoto({ key: item.key, batch: "expansion" }) }));
  return `${header(
    `${items.length} more gifts, published`,
    "20261230000100_kudos_catalog_drafts.sql",
    `-- It needs the photos in public/prize-photos: apply it after the deploy that has them (before it, these
-- gifts show a broken picture until that deploy is live).
--
-- Each gift goes to the end of the admins' list, with its photo, a product type, points by the rule
-- (regular price x 1.07, rounded up to 5; 10 points = $1), its size question where it has sizes, and the
-- admin-only buying details and first price check. A gift with no backup link is one we couldn't confirm
-- at a second store.
--
-- Kudos tables only (prizes, prize_images, prize_sourcing, prize_price_checks). Safe to run twice: a gift
-- whose seed_key is already there is skipped, so running this again adds nothing and never changes,
-- publishes or restores a gift an admin edited, took down or archived.`,
  )}
do $catalog$
declare
  item jsonb;
  new_id uuid;
  next_order integer;
  v_checked constant timestamptz := ${CHECKED_AT_SQL};
begin
  for item in select value from jsonb_array_elements($json$${sqlJson(items)}$json$::jsonb) loop
    continue when exists (select 1 from public.prize_sourcing s where s.seed_key = item ->> 'key');
    new_id := gen_random_uuid();
    select coalesce(max(z.sort_order) + 1, 0) into next_order from public.prizes z;
    insert into public.prizes (id, type, category, name, description, brand, product_type, point_cost, questions, is_published, sort_order)
    values (
      new_id, 'premium_gift', 'premium_gifts', item ->> 'name', item ->> 'description', item ->> 'brand', item ->> 'product_type',
      (item ->> 'points')::integer, coalesce(item -> 'questions', '[]'::jsonb), true, next_order
    );
    insert into public.prize_images (prize_id, url, alt, sort_order)
    values (new_id, item ->> 'photo', item ->> 'name', 0);
    insert into public.prize_sourcing (
      prize_id, seed_key, buy_url, supplier, backup_buy_url, backup_supplier, buy_note, tier, regular_cost_cents, current_cost_cents,
      price_source, stock_status, on_sale, last_checked_at, notes, updated_by
    ) values (
      new_id, item ->> 'key', item ->> 'buy_url', item ->> 'supplier', item ->> 'backup_buy_url', item ->> 'backup_supplier',
      item ->> 'variant', item ->> 'tier', (item ->> 'regular_cents')::integer, (item ->> 'today_cents')::integer,
      item ->> 'price_source', 'in_stock', (item ->> 'on_sale')::boolean, v_checked, item ->> 'note', ${lit(SHELF_ACTOR)}
    );
    insert into public.prize_price_checks (prize_id, checked_at, observed_cents, regular_cents, stock_status, on_sale, source, checked_by, actor)
    values (
      new_id, v_checked, (item ->> 'today_cents')::integer, (item ->> 'regular_cents')::integer, 'in_stock',
      (item ->> 'on_sale')::boolean, item ->> 'price_source', 'admin', ${lit(SHELF_ACTOR)}
    );
  end loop;
end
$catalog$;
`;
}

/** The first 30 gifts after the Dec 30 check: backup links, four new prices, two hidden for stock. */
export function renderRefreshSql(): string {
  const backups = FIRST_SHELF.filter((i) => i.backup_buy_url).map((i) => ({ key: i.key, url: i.backup_buy_url, supplier: i.backup_supplier }));
  const prices = FIRST_SHELF.filter((i) => i.seeded?.points !== undefined).map((i) => ({
    key: i.key,
    was_regular_cents: i.seeded!.regular_cents,
    was_points: i.seeded!.points,
    regular_cents: i.regular_cents,
    today_cents: i.today_cents,
    points: i.points,
    on_sale: i.on_sale,
    price_source: i.price_source,
  }));
  const checks = FIRST_SHELF.filter((i) => i.checked === CATALOG_CHECKED).map((i) => ({
    key: i.key,
    today_cents: i.today_cents,
    regular_cents: i.regular_cents,
    on_sale: i.on_sale,
    price_source: i.price_source,
    stock_status: i.stock_status ?? "in_stock",
    // What the notes said, and what they say now (kept after an admin's own notes).
    ...(i.stock_status ? { was_note: i.seeded?.note ?? null, note: i.note } : {}),
  }));
  return `${header(
    `the first ${FIRST_SHELF.length} gifts, checked again`,
    "20261230000200_kudos_catalog_expansion.sql",
    `--
--   1. ${backups.length} backup links: confirmed, another page than the buy link, the same product and color. Only
--      where there's none yet. The other ${FIRST_SHELF.length - backups.length} gifts keep what they have (the link we found was the buy link
--      itself, or wasn't confirmed as the same product).
--   2. ${prices.length} new prices, where the store now asks more than the points are worth. Only while the regular
--      price and the points are still the seeded ones (else the check is only in the price history); a price
--      review waiting for the gift is superseded, as when an admin sets a price. Orders already made keep the points they were made at.
--   3. ${checks.filter((c) => c.stock_status === "out_of_stock").length} gifts out of stock: hidden from members (prizes.stock_hidden) with a note for admins. Recording a
--      price check as In stock on the gift's page shows one again.
--   4. The Dec 30 price check of those ${checks.length} gifts, in the price history.
--
-- Kudos tables only (prizes, prize_sourcing, prize_price_reviews, prize_price_checks); no order, request or
-- photo changes. Safe to run twice: it applies once (its price checks say it ran), so a second run never
-- hides a gift an admin brought back or undoes an edit.`.replace(/^--\n/, ""),
  )}
do $catalog$
declare
  item jsonb;
  v_id uuid;
  v_checked constant timestamptz := ${CHECKED_AT_SQL};
  v_checks constant jsonb := $json$${sqlJson(checks)}$json$;
begin
  if exists (
    select 1 from public.prize_price_checks c
    join public.prize_sourcing s on s.prize_id = c.prize_id
    where c.actor = ${lit(SHELF_ACTOR)} and c.checked_at = v_checked and s.seed_key in (select e ->> 'key' from jsonb_array_elements(v_checks) e)
  ) then
    raise notice 'Already applied: nothing changed';
    return;
  end if;

  -- 1. Backup links
  update public.prize_sourcing s set backup_buy_url = b.url, backup_supplier = b.supplier, updated_by = ${lit(SHELF_ACTOR)}
  from jsonb_to_recordset($json$${sqlJson(backups)}$json$::jsonb) as b (key text, url text, supplier text)
  where s.seed_key = b.key and s.backup_buy_url is null and s.backup_supplier is null and s.buy_url is distinct from b.url;

  -- 2. New prices
  for item in select value from jsonb_array_elements($json$${sqlJson(prices)}$json$::jsonb) loop
    select s.prize_id into v_id from public.prize_sourcing s where s.seed_key = item ->> 'key';
    continue when v_id is null;
    update public.prizes z set point_cost = (item ->> 'points')::integer
    from public.prize_sourcing s
    where z.id = v_id and s.prize_id = z.id
      and z.point_cost = (item ->> 'was_points')::integer and s.regular_cost_cents = (item ->> 'was_regular_cents')::integer;
    continue when not found;
    update public.prize_sourcing s set
      regular_cost_cents = (item ->> 'regular_cents')::integer,
      current_cost_cents = (item ->> 'today_cents')::integer,
      price_source = item ->> 'price_source',
      on_sale = (item ->> 'on_sale')::boolean,
      points_override_reason = null,
      updated_by = ${lit(SHELF_ACTOR)}
    where s.prize_id = v_id;
    update public.prize_price_reviews r set status = 'superseded' where r.prize_id = v_id and r.status = 'pending';
  end loop;

  -- 3 and 4. The price checks, and the stock they found
  for item in select value from jsonb_array_elements(v_checks) loop
    select s.prize_id into v_id from public.prize_sourcing s where s.seed_key = item ->> 'key';
    continue when v_id is null;
    insert into public.prize_price_checks (prize_id, checked_at, observed_cents, regular_cents, stock_status, on_sale, source, checked_by, actor)
    values (
      v_id, v_checked, (item ->> 'today_cents')::integer, (item ->> 'regular_cents')::integer, item ->> 'stock_status',
      (item ->> 'on_sale')::boolean, item ->> 'price_source', 'admin', ${lit(SHELF_ACTOR)}
    );
    update public.prize_sourcing s set last_checked_at = greatest(s.last_checked_at, v_checked) where s.prize_id = v_id;
    if item ->> 'stock_status' = 'out_of_stock' then
      update public.prizes z set stock_hidden = true where z.id = v_id;
      update public.prize_sourcing s set
        stock_status = case when s.stock_status = 'discontinued' then s.stock_status else 'out_of_stock' end,
        notes = case when s.notes is not distinct from item ->> 'was_note' then item ->> 'note' else left(concat_ws(E'\\n', nullif(btrim(s.notes), ''), item ->> 'note'), 2000) end,
        updated_by = ${lit(SHELF_ACTOR)}
      where s.prize_id = v_id;
    end if;
  end loop;
end
$catalog$;
`;
}

/** Every seed migration, by file (`npm run seed:premium`; test/db/premium-shelf-seed.test.ts keeps them the same). */
export const SHELF_MIGRATIONS: Readonly<Record<string, () => string>> = {
  "20261125000200_kudos_premium_shelf_seed.sql": renderPremiumShelfSql,
  "20261229000200_kudos_starter_shelf_more.sql": renderAddedShelfSql,
  "20261230000100_kudos_catalog_drafts.sql": renderDraftsSql,
  "20261230000200_kudos_catalog_expansion.sql": renderExpansionSql,
  "20261230000300_kudos_catalog_refresh.sql": renderRefreshSql,
};

/** The shelf as MemoryStore rows: drafts unless `published` lists their keys (the demo publishes them all). */
export function premiumShelfRows(options: { now?: Date; published?: readonly string[] | "all" } = {}): { prizes: Prize[]; sourcing: PrizeSourcing[]; checks: PriceCheck[] } {
  const now = options.now ?? new Date();
  const prizes: Prize[] = [];
  const sourcing: PrizeSourcing[] = [];
  const checks: PriceCheck[] = [];
  STARTER_SHELF.forEach((item, i) => {
    const id = `premium-${item.key}`;
    const [year, month, day] = item.checked.split("-").map(Number) as [number, number, number];
    const checkedAt = zonedToUtc(year, month, day, 12, 0, SHELF_TIMEZONE);
    prizes.push({
      id,
      type: "premium_gift",
      category: "premium_gifts",
      name: item.name,
      description: item.description,
      brand: item.brand,
      pointCost: item.points,
      stock: null,
      isPublished: options.published === "all" || (options.published?.includes(item.key) ?? false),
      isArchived: false,
      isExample: false,
      sortOrder: 100 + i,
      denominations: [],
      variants: [],
      images: [{ id: `${id}-image`, prizeId: id, storagePath: null, url: shelfPhoto(item) ?? SHELF_PLACEHOLDER_IMAGE, alt: item.name, sortOrder: 0 }],
      createdAt: now,
      salePointCost: item.sale_points,
      saleEndsAt: item.sale_points === null ? null : SHELF_SALE_ENDS_AT,
      stockHidden: item.stock_status === "out_of_stock",
      productType: item.product_type,
      questions: item.questions ?? [],
    });
    sourcing.push({
      prizeId: id,
      seedKey: item.key,
      buyUrl: item.buy_url,
      supplier: item.supplier,
      backupBuyUrl: item.backup_buy_url ?? null,
      backupSupplier: item.backup_supplier ?? null,
      buyNote: item.variant,
      tier: item.tier,
      regularCostCents: item.regular_cents,
      currentCostCents: item.today_cents,
      priceSource: item.price_source,
      stockStatus: item.stock_status ?? "in_stock",
      onSale: item.on_sale,
      lastCheckedAt: checkedAt,
      compareCoins: item.compare_coins,
      notes: item.note,
      pointsOverrideReason: null,
      updatedBy: SHELF_ACTOR,
      updatedAt: checkedAt,
    });
    checks.push({
      id: `${id}-check`,
      prizeId: id,
      checkedAt,
      observedCents: item.today_cents,
      regularCents: item.regular_cents,
      stockStatus: item.stock_status ?? "in_stock",
      onSale: item.on_sale,
      source: item.price_source,
      checkedBy: "admin",
      actor: SHELF_ACTOR,
      note: null,
    });
  });
  return { prizes, sourcing, checks };
}
