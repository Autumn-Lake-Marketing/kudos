/**
 * The starter shelf's five seed migrations (npm run seed:premium): the two applied ones never change; the
 * three of Dec 30, 2026 publish the 18 drafts, add 46 gifts and refresh the first 30. On a fresh database
 * and on one like staging was that day (the first 30 published, with uploaded photos), run once and again,
 * around an admin's own edits. PGlite, the real migrations.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADDED_SHELF, EXPANSION_SHELF, FIRST_SHELF, premiumShelfRows, SHELF_MIGRATIONS, SHELF_PLACEHOLDER_IMAGE, shelfPhoto, STARTER_SHELF, type ShelfItem } from "@/lib/seed/premium-shelf";
import { publishFirstShelf } from "./first-shelf";
import { readMigrations, stripComments, SUPABASE_DIR } from "./migrations";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

const FILES = Object.keys(SHELF_MIGRATIONS);
const [FIRST_FILE, ADDED_FILE, DRAFTS, EXPANSION, REFRESH] = FILES as [string, string, string, string, string];
const TYPES_FILE = "20261229000100_kudos_product_types.sql";
const sqlOf = (file: string) => readFileSync(path.join(SUPABASE_DIR, "migrations", file), "utf8");
const MEMBER = "maya.cohen@example.com";
const HIDDEN = ["ember-mug-2-10-oz", "nintendo-switch-2-mario-kart-world-bundle"];
const REPRICED: Record<string, [regular: number, points: number]> = {
  "yankee-candle-22-oz-large-jar": [3499, 375],
  "apple-airpods-pro-3": [24900, 2665],
  "apple-ipad-11-inch-a16": [44900, 4805],
  "nintendo-switch-2-mario-kart-world-bundle": [54999, 5885],
};
const NO_BACKUP = ["lululemon-everywhere-belt-bag-1l", "jbl-endurance-peak-3", "ember-mug-2-10-oz", "jbl-flip-7", "amazon-kindle-16gb-newest-model", "weber-q-1200n-portable-gas-grill", "bose-quietcomfort-ultra-earbuds-2nd-gen", "dyson-v10-konical", "dyson-v15-detect"];

interface Row {
  key: string;
  id: string;
  name: string;
  description: string;
  brand: string;
  product_type: string;
  point_cost: number;
  sale_point_cost: number | null;
  is_published: boolean;
  is_archived: boolean;
  stock_hidden: boolean;
  questions: unknown;
  sort_order: number;
  buy_url: string;
  supplier: string;
  backup_buy_url: string | null;
  backup_supplier: string | null;
  buy_note: string | null;
  tier: string;
  regular_cost_cents: number;
  current_cost_cents: number;
  price_source: string;
  stock_status: string;
  on_sale: boolean;
  notes: string | null;
  images: { url: string | null; storage_path: string | null; alt: string }[];
  checks: number;
}
async function shelfOf(db: PGlite): Promise<Map<string, Row>> {
  await actAsSuperuser(db);
  const { rows } = await db.query<Row>(`
    select s.seed_key as key, z.id, z.name, z.description, z.brand, z.product_type, z.point_cost, z.sale_point_cost, z.is_published, z.is_archived, z.stock_hidden, z.questions, z.sort_order,
      s.buy_url, s.supplier, s.backup_buy_url, s.backup_supplier, s.buy_note, s.tier, s.regular_cost_cents, s.current_cost_cents, s.price_source, s.stock_status, s.on_sale, s.notes,
      (select coalesce(jsonb_agg(jsonb_build_object('url', i.url, 'storage_path', i.storage_path, 'alt', i.alt) order by i.sort_order), '[]') from public.prize_images i where i.prize_id = z.id) as images,
      (select count(*)::int from public.prize_price_checks c where c.prize_id = z.id) as checks
    from public.prize_sourcing s join public.prizes z on z.id = s.prize_id where s.seed_key is not null order by z.sort_order`);
  return new Map(rows.map((r) => [r.key, r]));
}
/** Everything the three migrations could touch, to compare before and after a second run. */
async function everything(db: PGlite) {
  await actAsSuperuser(db);
  const tables = ["prizes", "prize_images", "prize_sourcing", "prize_price_checks", "prize_price_reviews", "redemptions", "points_ledger"];
  return Promise.all(tables.map(async (t) => (await db.query(`select to_jsonb(x) as x from public.${t} x order by to_jsonb(x)::text`)).rows));
}
/** What a row should say after every migration, straight from the shelf file. */
const wanted = (i: ShelfItem) => ({
  name: i.name,
  brand: i.brand,
  product_type: i.product_type,
  point_cost: i.points,
  buy_url: i.buy_url,
  supplier: i.supplier,
  backup_buy_url: i.backup_buy_url ?? null,
  backup_supplier: i.backup_supplier ?? null,
  buy_note: i.variant,
  tier: i.tier,
  regular_cost_cents: i.regular_cents,
  current_cost_cents: i.today_cents,
  price_source: i.price_source,
  stock_status: i.stock_status ?? "in_stock",
  on_sale: i.on_sale,
  notes: i.note,
});

describe("the files", () => {
  it("are up to date with the generator (run `npm run seed:premium`), in order, last", () => {
    for (const file of FILES) expect(sqlOf(file), file).toBe(SHELF_MIGRATIONS[file]!());
    const files = readMigrations().map((m) => m.file);
    expect(files.indexOf(FIRST_FILE)).toBe(files.indexOf("20261125000100_kudos_premium_gifts.sql") + 1);
    expect(files.slice(-5)).toEqual([TYPES_FILE, ADDED_FILE, DRAFTS, EXPANSION, REFRESH]);
  });

  it("the two applied ones are byte for byte what was applied", () => {
    const sha = (file: string) => createHash("sha256").update(sqlOf(file)).digest("hex");
    expect([sha(FIRST_FILE), sha(ADDED_FILE)]).toEqual(["9d164b1dd8e4984883c458bd6d858bf8899c581693b7253d896c59ea42c1d48f", "e2ad6664009cc0d1f6971ad50db44b6a2dac5221d51ba3498540e6cdf356bfe4"]);
  });

  it("the new ones say they're repo files, safe to run twice, and touch only Kudos tables: no policy, grant, function or order", () => {
    for (const file of [DRAFTS, EXPANSION, REFRESH]) {
      const sql = sqlOf(file);
      for (const words of ["Repo file only", "Kudos tables only", "Safe to run twice"]) expect(sql.replace(/\n-- /g, " "), `${file}: ${words}`).toContain(words);
      const code = stripComments(sql);
      expect(code, file).not.toMatch(/\b(create|alter|drop|grant|revoke|truncate)\s/i);
      const tables = new Set([...code.matchAll(/\b(?:insert into|update|delete from)\s+public\.(\w+)/g)].map((m) => m[1]));
      for (const t of tables) expect(["prizes", "prize_images", "prize_sourcing", "prize_price_checks", "prize_price_reviews"], `${file}: ${t}`).toContain(t);
    }
  });
});

describe("a fresh database", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await createDatabase({ seed: true });
  }, 60_000);
  afterAll(async () => db?.close());

  it("has the 94 gifts once each, exactly as the shelf file says, the later ones at the end in its order", async () => {
    const shelf = await shelfOf(db);
    expect(shelf.size).toBe(94);
    expect((await db.query("select 1 from public.prizes where type = 'premium_gift'")).rows).toHaveLength(94);
    for (const item of STARTER_SHELF) expect(shelf.get(item.key), item.key).toMatchObject(wanted(item));
    expect([...shelf.keys()].slice(-64)).toEqual([...ADDED_SHELF, ...EXPANSION_SHELF].map((i) => i.key));
    // The database's own rule agrees with every price.
    const off = await db.query(
      "select s.seed_key from public.prize_sourcing s join public.prizes z on z.id = s.prize_id where s.seed_key is not null and z.point_cost <> public.kudos_points_for_cost(s.regular_cost_cents, 1.07, 0.1)",
    );
    expect(off.rows).toEqual([]);
  });

  it("the 64 later gifts are published with their own photo, member copy and size question; the first 30 are still an admin's to publish", async () => {
    const shelf = await shelfOf(db);
    for (const item of [...ADDED_SHELF, ...EXPANSION_SHELF]) {
      expect(shelf.get(item.key), item.key).toMatchObject({ is_published: true, is_archived: false, stock_hidden: false, description: item.description, questions: item.questions ?? [], sale_point_cost: null });
      expect(shelf.get(item.key)!.images, item.key).toEqual([{ url: shelfPhoto(item), storage_path: null, alt: item.name }]);
    }
    for (const item of FIRST_SHELF) {
      expect(shelf.get(item.key), item.key).toMatchObject({ is_published: false, description: item.seed_description, sale_point_cost: item.sale_points, stock_hidden: HIDDEN.includes(item.key) });
      expect(shelf.get(item.key)!.images.map((i) => i.url), item.key).toEqual([SHELF_PLACEHOLDER_IMAGE]);
    }
    // One price check per gift when it was added, and one more for each that was checked again.
    const checks = [...shelf.values()].map((r) => [r.key, r.checks] as const);
    const again = new Set([...ADDED_SHELF.map((i) => i.key), ...Object.keys(REPRICED), ...HIDDEN]);
    for (const [key, n] of checks) expect(n, key).toBe(again.has(key) ? 2 : 1);
  });

  it("the demo's catalog (MemoryStore) says the same", async () => {
    const shelf = await shelfOf(db);
    const demo = premiumShelfRows({ published: "all" });
    demo.prizes.forEach((p, n) => {
      const [s, row] = [demo.sourcing[n]!, shelf.get(demo.sourcing[n]!.seedKey!)!];
      expect([p.name, p.brand, p.productType, p.pointCost, p.salePointCost, p.stockHidden, p.questions], p.name).toEqual([row.name, row.brand, row.product_type, row.point_cost, row.sale_point_cost, row.stock_hidden, row.questions]);
      expect([s.buyUrl, s.supplier, s.backupBuyUrl, s.backupSupplier, s.buyNote, s.regularCostCents, s.currentCostCents, s.stockStatus, s.notes], p.name).toEqual([row.buy_url, row.supplier, row.backup_buy_url, row.backup_supplier, row.buy_note, row.regular_cost_cents, row.current_cost_cents, row.stock_status, row.notes]);
      expect(p.images.map((i) => i.url), p.name).toEqual(row.images.map((i) => i.url));
    });
  });

  it("a member sees the 64, and nothing of how any gift is bought", async () => {
    await actAs(db, MEMBER);
    expect((await db.query("select id from public.prizes where type = 'premium_gift'")).rows).toHaveLength(64);
    expect((await db.query("select i.id from public.prize_images i join public.prizes z on z.id = i.prize_id where z.type = 'premium_gift'")).rows).toHaveLength(64);
    for (const table of ["prize_sourcing", "prize_price_checks", "prize_price_reviews"]) expect((await db.query(`select 1 from public.${table}`)).rows, table).toEqual([]);
    await actAsSuperuser(db);
  });

  it("running all five again changes nothing", async () => {
    const before = await everything(db);
    for (const file of FILES) await db.exec(sqlOf(file));
    expect(await everything(db)).toEqual(before);
  });
});

describe("a database like staging's on Dec 30, 2026: the first 30 published with uploaded photos, 18 drafts", () => {
  let db: PGlite;
  let redemption: string;
  const one = async (sql: string, params: unknown[] = []) => (await db.query<{ v: string }>(sql, params)).rows[0]!.v;
  const id = (key: string) => one("select prize_id as v from public.prize_sourcing where seed_key = $1", [key]);

  beforeAll(async () => {
    db = await createDatabase({ seed: true, before: DRAFTS });
    await actAsSuperuser(db);
    await publishFirstShelf(db);
    // Edits of their own before the migrations ran.
    await db.query("update public.prize_sourcing set backup_buy_url = 'https://shop.example.com/go', backup_supplier = 'Our shop' where seed_key = 'jbl-go-4'");
    await db.query("update public.prize_sourcing set buy_note = 'Navy only', notes = 'Ask Dana first' where seed_key = 'stanley-classic-legendary-bottle-1-5-qt'");
    // A price and stock an admin recorded by hand since the draft was added.
    await db.query("select public.kudos_record_price_check($1, 7499, 8999, 'out_of_stock', true, 'by hand', 'admin', 'owner-1@example.com', null)", [await id("anker-maggo-3-in-1-foldable-pad")]);
    await db.query("update public.prize_sourcing set notes = 'Ours to check' where seed_key = 'ember-mug-2-10-oz'");
    await db.query("delete from public.prize_images where prize_id = $1", [await id("hatch-restore-3")]);
    await db.query("insert into public.prize_images (prize_id, storage_path, alt, sort_order) values ($1, 'prizes/x/own.jpg', 'Our own photo', 0)", [await id("sonos-roam-2")]);
    await db.query("update public.prizes set is_archived = true where id = $1", [await id("logitech-litra-glow")]);
    await db.query("update public.prizes set point_cost = 3000 where id = $1", [await id("apple-airpods-pro-3")]);
    // The daily check had already seen the iPad's new price, and someone had asked for a candle at the old one.
    await db.query("insert into public.prize_price_reviews (prize_id, old_cost_cents, new_cost_cents, old_points, new_points) values ($1, 39900, 44900, 4270, 4805)", [await id("apple-ipad-11-inch-a16")]);
    redemption = await one(
      "insert into public.redemptions (person_id, prize_id, prize_name, points, status, request_key) select p.id, $1, 'Yankee Candle 22 oz Large Jar', 270, 'requested', 'candle-before-the-new-price' from public.people p where p.email = $2 returning id as v",
      [await id("yankee-candle-22-oz-large-jar"), MEMBER],
    );
    for (const file of [DRAFTS, EXPANSION, REFRESH]) await db.exec(sqlOf(file));
  }, 60_000);
  afterAll(async () => db?.close());

  it("every published gift has a real photo: the uploaded ones stay, the drafts get the bundled one, an admin's own is kept alone", async () => {
    const shelf = await shelfOf(db);
    for (const item of STARTER_SHELF) {
      const row = shelf.get(item.key)!;
      if (row.is_archived) continue;
      expect(row.is_published, item.key).toBe(true);
      const urls = row.images.map((i) => i.storage_path ?? i.url);
      expect(urls.length, item.key).toBeGreaterThan(0);
      expect(urls.some((u) => u!.startsWith("/prize-placeholders/")), item.key).toBe(item.key === "sonos-roam-2");
      if (item.batch === "first") expect(urls, item.key).toEqual([1, 2].map((n) => `prizes/${row.id}/${item.key}-0${n}.jpg`));
      else if (item.key !== "sonos-roam-2") expect(urls, item.key).toEqual([shelfPhoto(item)]);
    }
    expect(shelf.get("sonos-roam-2")!.images.map((i) => i.storage_path)).toContain("prizes/x/own.jpg");
    expect(shelf.get("sonos-roam-2")!.images.map((i) => i.url)).not.toContain(shelfPhoto({ key: "sonos-roam-2", batch: "added" }));
  });

  it("21 backup links where there was none, never the buy link; the other 9 and an admin's own stay", async () => {
    const shelf = await shelfOf(db);
    const got = FIRST_SHELF.filter((i) => shelf.get(i.key)!.backup_buy_url);
    expect(got).toHaveLength(21);
    expect(FIRST_SHELF.filter((i) => !shelf.get(i.key)!.backup_buy_url).map((i) => i.key).sort()).toEqual([...NO_BACKUP].sort());
    for (const i of got) expect(shelf.get(i.key)!.backup_buy_url, i.key).not.toBe(shelf.get(i.key)!.buy_url);
    expect(shelf.get("jbl-go-4")).toMatchObject({ backup_buy_url: "https://shop.example.com/go", backup_supplier: "Our shop" });
  });

  it("the new prices, only where the old ones were still there; no other gift's; an order keeps its points; a waiting review is superseded", async () => {
    const shelf = await shelfOf(db);
    for (const item of FIRST_SHELF) {
      const [regular, points] = REPRICED[item.key] ?? [item.regular_cents, item.points];
      if (item.key === "apple-airpods-pro-3") expect(shelf.get(item.key), "an admin's own points").toMatchObject({ regular_cost_cents: 19900, point_cost: 3000 });
      else expect(shelf.get(item.key), item.key).toMatchObject({ regular_cost_cents: regular, point_cost: points });
    }
    expect((await db.query("select points, status from public.redemptions where id = $1", [redemption])).rows).toEqual([{ points: 270, status: "requested" }]);
    expect((await db.query("select status from public.prize_price_reviews")).rows).toEqual([{ status: "superseded" }]);
  });

  it("the two out of stock: hidden from members with a note after an admin's own, and In stock on a price check brings one back", async () => {
    const shelf = await shelfOf(db);
    expect([...shelf.values()].filter((r) => r.stock_hidden).map((r) => r.key).sort()).toEqual(["anker-maggo-3-in-1-foldable-pad", ...HIDDEN]);
    for (const key of HIDDEN) expect(shelf.get(key), key).toMatchObject({ stock_status: "out_of_stock", is_published: true, is_archived: false, notes: expect.stringContaining("Check the stock by hand") });
    expect(shelf.get("ember-mug-2-10-oz")!.notes).toMatch(/^Ours to check\n/);
    const seen = async () => {
      await actAs(db, MEMBER);
      const n = (await db.query("select 1 from public.prizes where id = $1", [shelf.get("ember-mug-2-10-oz")!.id])).rows.length;
      await actAsSuperuser(db);
      return n;
    };
    expect(await seen()).toBe(0);
    await db.query("select public.kudos_record_price_check($1, 8999, 12995, 'in_stock', true, 'https://ember.com/products/ember-mug-2', 'admin', 'owner-1@example.com', null)", [shelf.get("ember-mug-2-10-oz")!.id]);
    expect(await seen()).toBe(1);
  });

  it("the drafts: the links and the color we settled on, but never over an admin's words; an archived one is left alone", async () => {
    const shelf = await shelfOf(db);
    for (const item of ADDED_SHELF) {
      if (["logitech-litra-glow", "stanley-classic-legendary-bottle-1-5-qt", "anker-maggo-3-in-1-foldable-pad"].includes(item.key)) continue;
      expect(shelf.get(item.key), item.key).toMatchObject(wanted(item));
    }
    expect(shelf.get("stanley-classic-legendary-bottle-1-5-qt")).toMatchObject({ buy_note: "Navy only", notes: "Ask Dana first", is_published: true });
    expect(shelf.get("anker-maggo-3-in-1-foldable-pad"), "the price and stock an admin recorded").toMatchObject({ current_cost_cents: 7499, on_sale: true, stock_status: "out_of_stock", stock_hidden: true, is_published: true });
    expect(shelf.get("carhartt-knit-cuffed-beanie-a18")).toMatchObject({ buy_url: "https://www.carhartt.com/product/A18-BLKOS", supplier: "carhartt.com" });
    expect(shelf.get("logitech-litra-glow")).toMatchObject({ is_archived: true, is_published: false, backup_supplier: "Best Buy", checks: 1 });
  });

  it("a second run undoes nothing an admin did after the first: taken down, brought back, a price, a photo, a link, a note", async () => {
    await db.query("update public.prizes set is_published = false where id = any($1)", [[await id("bellroy-tech-kit"), await id("sony-wh-1000xm6")]]);
    await db.query("delete from public.prize_images where prize_id = $1", [await id("chemex-six-cup-classic")]);
    await db.query("delete from public.prize_images where prize_id = $1", [await id("apple-airpods-5")]);
    await db.query("update public.prize_sourcing set backup_buy_url = null, backup_supplier = null, notes = null where seed_key in ('owala-freesip-24-oz-bottle', 'nintendo-switch-2-mario-kart-world-bundle', 'garmin-forerunner-165')");
    await db.query("update public.prizes set point_cost = 270 where id = $1", [await id("yankee-candle-22-oz-large-jar")]);
    await db.query("update public.prize_sourcing set regular_cost_cents = 2499 where seed_key = 'yankee-candle-22-oz-large-jar'");
    const before = await everything(db);
    for (const file of [DRAFTS, EXPANSION, REFRESH]) await db.exec(sqlOf(file));
    expect(await everything(db)).toEqual(before);
  });
});
