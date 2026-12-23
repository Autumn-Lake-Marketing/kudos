import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

// The Tremendous catalog sync: one additive column (prizes.gift_card_group) and the existing
// stock_hidden switch, on a real Postgres (PGlite).

const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file.includes("kudos_gift_card_catalog"))!;

const P = (n: number) => `83000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const MEMBER = P(1);
const MEMBER_EMAIL = "catalog.member@example.com";
const CARD = "84000000-0000-4000-8000-000000000001";
const GONE = "84000000-0000-4000-8000-000000000002";
const TUMBLER = "84000000-0000-4000-8000-000000000003";

describe("gift card catalog migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is a dated kudos_ migration after kudos types, the latest one", () => {
    expect(MIGRATION.file).toBe("20261126000100_kudos_gift_card_catalog.sql");
    const files = MIGRATIONS.map((m) => m.file);
    expect(files.indexOf(MIGRATION.file)).toBeGreaterThan(files.indexOf("20261125000400_kudos_types.sql"));
  });

  it("is additive and touches only kudos tables: one column on public.prizes and one new function", () => {
    expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bdrop\s+(table|column|policy|function)\b/i);
    const tables = [...sql.matchAll(/alter\s+table\s+(public\.\w+)/gi)].map((m) => m[1]);
    expect(new Set(tables)).toEqual(new Set(["public.prizes"]));
    const written = [...sql.matchAll(/\b(?:update|insert\s+into)\s+(public\.\w+)/gi)].map((m) => m[1]);
    expect(new Set(written)).toEqual(new Set(["public.prizes", "public.prize_images"]));
    const functions = [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\(/gi)].map((m) => m[1]);
    expect(functions).toEqual(["kudos_sync_gift_card"]);
  });

  it("kudos_sync_gift_card() runs as its caller with an empty search_path, for the service role only", () => {
    expect(sql).toMatch(/function public\.kudos_sync_gift_card\(p_prize_id uuid, p_patch jsonb\)\s+returns boolean\s+language plpgsql\s+security invoker\s+set search_path = ''/i);
    expect(sql).toMatch(/revoke execute on function public\.kudos_sync_gift_card\(uuid, jsonb\) from public, anon, authenticated;/i);
    expect(sql).toMatch(/grant execute on function public\.kudos_sync_gift_card\(uuid, jsonb\) to service_role;/i);
    expect(sql).not.toMatch(/grant[^;]*kudos_sync_gift_card[^;]*\b(anon|authenticated)\b/i);
    // It never sets the publish switch, archive, points, amounts or order.
    const body = sql.slice(sql.indexOf("create or replace function public.kudos_sync_gift_card"));
    expect(body).not.toMatch(/^\s*(is_published|is_archived|point_cost|sort_order|amount_mode)\s*=/im);
    // stock_hidden only through "hide" / "show_again".
    expect(body).toMatch(/when coalesce\(\(p_patch ->> 'hide'\)::boolean, false\) then true\s+when coalesce\(\(p_patch ->> 'show_again'\)::boolean, false\) then false\s+else p\.stock_hidden/);
  });
});

describe("gift card catalog (PGlite)", () => {
  let db: PGlite;

  async function svc<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      return await db.query<T>(text, params);
    } finally {
      await actAsSuperuser(db);
    }
  }

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
    await db.query(`insert into public.people (id, email, display_name, is_active) values ($1, $2, 'Cat Member', true)`, [MEMBER, MEMBER_EMAIL]);
    await svc(
      `insert into public.prizes (id, type, category, name, description, brand, is_published, amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id) values
        ($1, 'gift_card', 'gift_cards', 'Example Coffee eGift', 'Coffee.', 'Example Coffee', true, 'any', 500, 10000, 'FAKECOFFEE1'),
        ($2, 'gift_card', 'gift_cards', 'Gone card', 'Gone.', 'Gone', true, 'any', 500, 5000, 'FAKEGONE01')`,
      [CARD, GONE],
    );
    await svc(`insert into public.prizes (id, type, category, name, description, point_cost, is_published) values ($1, 'premium_gift', 'premium_gifts', 'Tumbler', 'Hot.', 375, true)`, [TUMBLER]);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("the sync (service role) sets a gift card's subcategory; the check refuses other types and odd values", async () => {
    await svc("update public.prizes set gift_card_group = 'food_and_drink' where id = $1", [CARD]);
    expect((await svc<{ g: string }>("select gift_card_group as g from public.prizes where id = $1", [CARD])).rows[0]!.g).toBe("food_and_drink");
    await expect(svc("update public.prizes set gift_card_group = 'food_and_drink' where id = $1", [TUMBLER])).rejects.toThrow(/prizes_gift_card_group_check/);
    await expect(svc("update public.prizes set gift_card_group = 'Food & Drink' where id = $1", [CARD])).rejects.toThrow(/prizes_gift_card_group_check/);
    await expect(svc("update public.prizes set gift_card_group = $2 where id = $1", [CARD, "x".repeat(61)])).rejects.toThrow(/prizes_gift_card_group_check/);
  });

  it("a card hidden by the sync is invisible to members (row, amounts, picture) and comes back when shown again", async () => {
    await svc("insert into public.prize_images (prize_id, url, alt, sort_order) values ($1, 'https://images.example.com/fake/gone.png', 'Gone', 0)", [GONE]);
    await svc("update public.prizes set stock_hidden = true where id = $1 and type = 'gift_card' and not is_archived", [GONE]);
    await actAs(db, MEMBER_EMAIL);
    const names = (await db.query<{ name: string; gift_card_group: string | null }>("select name, gift_card_group from public.prizes order by name")).rows;
    expect(names.map((r) => r.name)).toContain("Example Coffee eGift");
    expect(names.map((r) => r.name)).not.toContain("Gone card");
    // Members may read the subcategory (it's the shop's filter, not a cost or a link).
    expect(names.find((r) => r.name === "Example Coffee eGift")!.gift_card_group).toBe("food_and_drink");
    expect((await db.query("select 1 from public.prize_images where prize_id = $1", [GONE])).rows).toHaveLength(0);
    await svc("update public.prizes set stock_hidden = false where id = $1", [GONE]);
    await actAs(db, MEMBER_EMAIL);
    expect((await db.query("select 1 from public.prizes where id = $1", [GONE])).rows).toHaveLength(1);
    await actAsSuperuser(db);
  });

  it("members and anonymous visitors can't change the subcategory or the hide switch", async () => {
    // Refused outright or zero rows changed (RLS): either way nothing changes.
    const tryUpdate = async () => {
      const res = await db.query("update public.prizes set gift_card_group = 'fashion', stock_hidden = true where id = $1 returning id", [CARD]).catch((e: Error) => e);
      if (res instanceof Error) expect(res.message).toMatch(/permission denied/);
      else expect(res.rows).toHaveLength(0);
    };
    await actAs(db, MEMBER_EMAIL);
    await tryUpdate();
    await actAsAnon(db);
    await tryUpdate();
    await actAsSuperuser(db);
    const row = (await db.query<{ g: string; h: boolean }>("select gift_card_group as g, stock_hidden as h from public.prizes where id = $1", [CARD])).rows[0]!;
    expect(row).toEqual({ g: "food_and_drink", h: false });
  });

  describe("kudos_sync_gift_card()", () => {
    const SYNCED = "84000000-0000-4000-8000-000000000020";
    const FIXED = "84000000-0000-4000-8000-000000000021";
    const sync = async (id: string, patch: unknown) => (await svc<{ r: boolean }>("select public.kudos_sync_gift_card($1, $2::jsonb) as r", [id, JSON.stringify(patch)])).rows[0]!.r;
    const row = async (id: string) =>
      (await svc<Record<string, unknown>>("select name, brand, description, gift_card_group, amount_min_cents, amount_max_cents, is_published, is_archived, point_cost, sort_order from public.prizes where id = $1", [id])).rows[0]!;
    const images = async (id: string) => (await svc<{ url: string | null; storage_path: string | null; alt: string }>("select url, storage_path, alt from public.prize_images where prize_id = $1 order by sort_order, id", [id])).rows;

    beforeAll(async () => {
      await svc(
        `insert into public.prizes (id, type, category, name, description, brand, is_published, sort_order, amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id) values
          ($1, 'gift_card', 'gift_cards', 'Old', 'Old blurb', 'Old', false, 42, 'any', 500, 5000, 'FAKESYNC001'),
          ($2, 'gift_card', 'gift_cards', 'Fixed', '', 'Fixed', true, 43, 'fixed', null, null, null)`,
        [SYNCED, FIXED],
      );
    });

    it("updates only the catalogue columns; never the publish switch, points or place", async () => {
      expect(await sync(SYNCED, { name: " New name ", brand: " New brand ", description: "New blurb", gift_card_group: "fashion", amount_min_cents: 100, amount_max_cents: 9000 })).toBe(true);
      expect(await row(SYNCED)).toEqual({ name: "New name", brand: "New brand", description: "New blurb", gift_card_group: "fashion", amount_min_cents: 100, amount_max_cents: 9000, is_published: false, is_archived: false, point_cost: null, sort_order: 42 });
      // Keys left out stay as they are.
      expect(await sync(SYNCED, { brand: "Example" })).toBe(true);
      expect(await row(SYNCED)).toMatchObject({ name: "New name", brand: "Example", gift_card_group: "fashion" });
    });

    it("a range only on a card that takes any amount", async () => {
      expect(await sync(FIXED, { amount_min_cents: 100, amount_max_cents: 200 })).toBe(true);
      expect(await row(FIXED)).toMatchObject({ amount_min_cents: null, amount_max_cents: null });
    });

    it("adds the picture only while the card has none (twice = one), replaces a URL picture in place, never an uploaded photo", async () => {
      const add = { image: { replace_id: null, url: "https://images.example.com/fake/a.png", alt: "A" } };
      expect(await sync(SYNCED, add)).toBe(true);
      expect(await sync(SYNCED, { image: { replace_id: null, url: "https://images.example.com/fake/b.png", alt: "B" } })).toBe(true);
      expect(await images(SYNCED)).toEqual([{ url: "https://images.example.com/fake/a.png", storage_path: null, alt: "A" }]);
      const id = (await svc<{ id: string }>("select id from public.prize_images where prize_id = $1", [SYNCED])).rows[0]!.id;
      await sync(SYNCED, { image: { replace_id: id, url: "https://images.example.com/fake/c.png", alt: "C" } });
      expect(await images(SYNCED)).toEqual([{ url: "https://images.example.com/fake/c.png", storage_path: null, alt: "C" }]);
      await svc("insert into public.prize_images (prize_id, storage_path, alt, sort_order) values ($1, 'fixed/photo.png', 'Photo', 0)", [FIXED]);
      const photo = (await svc<{ id: string }>("select id from public.prize_images where prize_id = $1", [FIXED])).rows[0]!.id;
      await sync(FIXED, { image: { replace_id: photo, url: "https://images.example.com/fake/d.png", alt: "D" } });
      await sync(FIXED, add);
      expect(await images(FIXED)).toEqual([{ url: null, storage_path: "fixed/photo.png", alt: "Photo" }]);
      // Another prize's picture id does nothing.
      await sync(FIXED, { image: { replace_id: id, url: "https://images.example.com/fake/e.png", alt: "E" } });
      expect((await images(SYNCED))[0]!.url).toBe("https://images.example.com/fake/c.png");
    });

    it("show_again clears stock_hidden in the same step as the rest; it never hides; a null picture is ignored", async () => {
      await svc("update public.prizes set stock_hidden = true where id = $1", [SYNCED]);
      expect(await sync(SYNCED, { amount_min_cents: 2000, amount_max_cents: 6000, show_again: true, image: null })).toBe(true);
      expect((await svc<{ h: boolean; min: number }>("select stock_hidden as h, amount_min_cents as min from public.prizes where id = $1", [SYNCED])).rows[0]).toEqual({ h: false, min: 2000 });
      expect(await sync(SYNCED, { show_again: false })).toBe(true);
      expect((await svc<{ h: boolean }>("select stock_hidden as h from public.prizes where id = $1", [SYNCED])).rows[0]!.h).toBe(false);
      // Hide, only while the planned product still holds.
      expect(await sync(SYNCED, { hide: true, expect_product: "FAKEOTHER01", expect_mode: "any" })).toBe(false);
      expect((await svc<{ h: boolean }>("select stock_hidden as h from public.prizes where id = $1", [SYNCED])).rows[0]!.h).toBe(false);
      expect(await sync(SYNCED, { hide: true, expect_product: "FAKESYNC001", expect_mode: "any" })).toBe(true);
      expect((await svc<{ h: boolean }>("select stock_hidden as h from public.prizes where id = $1", [SYNCED])).rows[0]!.h).toBe(true);
      await svc("update public.prizes set stock_hidden = false where id = $1", [SYNCED]);
    });

    it("expect_product / expect_mode: only while the card still sells that product in that mode", async () => {
      const before = await row(SYNCED);
      expect(await sync(SYNCED, { name: "Moved", expect_product: "FAKEOTHER01", expect_mode: "any" })).toBe(false);
      expect(await sync(SYNCED, { name: "Moved", expect_product: "FAKESYNC001", expect_mode: "fixed" })).toBe(false);
      expect(await row(SYNCED)).toEqual(before);
      expect(await sync(SYNCED, { name: "Still it", expect_product: "FAKESYNC001", expect_mode: "any" })).toBe(true);
      expect((await row(SYNCED)).name).toBe("Still it");
      // A fixed card: the product all its active amounts share.
      await svc("insert into public.prize_denominations (prize_id, value_cents, point_cost, is_active, sort_order, tremendous_product_id) values ($1, 1000, 100, true, 0, 'FAKEFIXED01'), ($1, 2500, 250, true, 1, 'FAKEFIXED01')", [FIXED]);
      expect(await sync(FIXED, { gift_card_group: "fashion", expect_product: "FAKEFIXED01", expect_mode: "fixed" })).toBe(true);
      await svc("insert into public.prize_denominations (prize_id, value_cents, point_cost, is_active, sort_order, tremendous_product_id) values ($1, 5000, 500, true, 2, 'FAKEOTHER01')", [FIXED]);
      expect(await sync(FIXED, { gift_card_group: "food_and_drink", expect_product: "FAKEFIXED01", expect_mode: "fixed" })).toBe(false);
      expect((await row(FIXED)).gift_card_group).toBe("fashion");
    });

    it("an archived card, another type or a missing id: false and nothing changes", async () => {
      await svc("update public.prizes set is_archived = true where id = $1", [GONE]);
      const before = await row(GONE);
      expect(await sync(GONE, { name: "Nope", image: { replace_id: null, url: "https://images.example.com/fake/x.png", alt: "X" } })).toBe(false);
      expect(await row(GONE)).toEqual(before);
      expect((await svc("select 1 from public.prize_images where prize_id = $1", [GONE])).rows).toHaveLength(1);
      expect(await sync(TUMBLER, { name: "Nope" })).toBe(false);
      expect((await svc<{ name: string }>("select name from public.prizes where id = $1", [TUMBLER])).rows[0]!.name).toBe("Tumbler");
      expect(await sync("84000000-0000-4000-8000-0000000000ff", { name: "Nope" })).toBe(false);
      await svc("update public.prizes set is_archived = false where id = $1", [GONE]);
    });

    it("members and anonymous visitors can't run it", async () => {
      await actAs(db, MEMBER_EMAIL);
      await expect(db.query("select public.kudos_sync_gift_card($1, '{}'::jsonb)", [SYNCED])).rejects.toThrow(/permission denied/);
      await actAsAnon(db);
      await expect(db.query("select public.kudos_sync_gift_card($1, '{}'::jsonb)", [SYNCED])).rejects.toThrow(/permission denied/);
      await actAsSuperuser(db);
    });
  });

  it("save_prize() (how the sync adds a card) still works and leaves the new column empty", async () => {
    const id = "84000000-0000-4000-8000-000000000009";
    const plan = {
      prize: { type: "gift_card", category: "gift_cards", name: "Example Books Card", description: "Books.", brand: "Example Books", point_cost: null, stock: null, is_published: true, amount_mode: "any", amount_min_cents: 1000, amount_max_cents: 5000, tremendous_product_id: "FAKEBOOKS01", questions: [] },
      denominations: { update: [], insert: [], deactivate: [] },
      variants: { update: [], insert: [], deactivate: [] },
      images: [{ storage_path: null, url: "https://images.example.com/fake/books-card.png", alt: "Example Books gift card" }],
    };
    await svc("select public.save_prize($1, true, $2::jsonb)", [id, JSON.stringify(plan)]);
    // The same id again (a second sync at the same moment) is refused by the primary key.
    await expect(svc("select public.save_prize($1, true, $2::jsonb)", [id, JSON.stringify(plan)])).rejects.toThrow(/prizes_pkey|duplicate key/);
    const row = (await svc<{ g: string | null; n: number }>("select gift_card_group as g, (select count(*)::int from public.prize_images i where i.prize_id = p.id) as n from public.prizes p where id = $1", [id])).rows[0]!;
    expect(row).toEqual({ g: null, n: 1 });
  });
});
