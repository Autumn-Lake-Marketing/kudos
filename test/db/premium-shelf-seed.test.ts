import { readFileSync } from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADDED_SHELF, FIRST_SHELF, renderAddedShelfSql, renderPremiumShelfSql, SHELF_PLACEHOLDER_IMAGE, STARTER_SHELF } from "@/lib/seed/premium-shelf";
import { readMigrations, SUPABASE_DIR } from "./migrations";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

const FILE = "20261125000200_kudos_premium_shelf_seed.sql";
const ADDED_FILE = "20261229000200_kudos_starter_shelf_more.sql";
const TYPES_FILE = "20261229000100_kudos_product_types.sql";

describe("the starter shelf seed migrations", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("is up to date with the generator (run `npm run seed:premium`) and comes right after the premium gifts migration", () => {
    expect(readFileSync(path.join(SUPABASE_DIR, "migrations", FILE), "utf8")).toBe(renderPremiumShelfSql());
    const files = readMigrations().map((m) => m.file);
    expect(files.indexOf(FILE)).toBe(files.indexOf("20261125000100_kudos_premium_gifts.sql") + 1);
    // The gifts added later have their own file, after the product types they need.
    expect(readFileSync(path.join(SUPABASE_DIR, "migrations", ADDED_FILE), "utf8")).toBe(renderAddedShelfSql());
    expect(files.indexOf(ADDED_FILE)).toBe(files.indexOf(TYPES_FILE) + 1);
  });

  it("loads the 49 gifts as unpublished drafts with a placeholder image and admin-only buying details", async () => {
    await actAsSuperuser(db);
    const gifts = (await db.query<{ id: string; name: string; point_cost: number; sale_point_cost: number | null; sale_ends_at: Date | null; is_published: boolean; is_archived: boolean; brand: string }>(
      "select * from public.prizes where type = 'premium_gift' order by sort_order",
    )).rows;
    expect(FIRST_SHELF.length + ADDED_SHELF.length).toBe(49);
    expect(gifts).toHaveLength(49);
    // The added ones go to the end of the admins' list, in the file's order.
    expect(gifts.slice(-ADDED_SHELF.length).map((g) => g.name)).toEqual(ADDED_SHELF.map((i) => i.name));
    expect(gifts.every((g) => !g.is_published && !g.is_archived)).toBe(true);
    for (const item of STARTER_SHELF) {
      const g = gifts.find((x) => x.name === item.name)!;
      expect(g, item.name).toBeDefined();
      expect(g.point_cost).toBe(item.points);
      expect(g.sale_point_cost).toBe(item.sale_points);
      if (item.sale_points === null) expect(g.sale_ends_at).toBeNull();
      else expect(new Date(g.sale_ends_at!).toISOString()).toBe("2026-12-01T21:59:00.000Z");
      // The database's own rule agrees with the file's points.
      const rule = await db.query<{ n: number }>("select public.kudos_points_for_cost($1, 1.07, 0.1) as n", [item.regular_cents]);
      expect(rule.rows[0]!.n, item.name).toBe(item.points);
    }
    const images = await db.query<{ url: string }>("select i.url from public.prize_images i join public.prizes p on p.id = i.prize_id where p.type = 'premium_gift'");
    expect(images.rows).toHaveLength(49);
    expect(new Set(images.rows.map((r) => r.url))).toEqual(new Set([SHELF_PLACEHOLDER_IMAGE]));
    const src = await db.query<{ n: number }>("select count(*)::int as n from public.prize_sourcing where seed_key is not null and buy_url like 'https://%' and regular_cost_cents > 0");
    expect(src.rows[0]!.n).toBe(49);
    const checks = await db.query<{ n: number }>("select count(*)::int as n from public.prize_price_checks c join public.prize_sourcing s on s.prize_id = c.prize_id where s.seed_key is not null");
    expect(checks.rows[0]!.n).toBe(49);
    const withCoins = await db.query<{ n: number }>("select count(*)::int as n from public.prize_sourcing where compare_coins is not null");
    expect(withCoins.rows[0]!.n).toBe(STARTER_SHELF.filter((i) => i.compare_coins !== null).length);
  });

  it("members don't see the drafts", async () => {
    await actAs(db, "maya.cohen@example.com");
    expect((await db.query("select * from public.prizes where type = 'premium_gift'")).rows).toHaveLength(0);
    await actAsSuperuser(db);
  });

  it("running it again adds nothing and leaves an admin's edits alone", async () => {
    await actAsSuperuser(db);
    await db.query("update public.prizes set point_cost = 1999, is_published = true where name = 'JBL Charge 6'");
    await db.query("update public.prizes set name = 'Our own mouse', product_type = null where name = 'Logitech MX Master 4 Wireless Mouse'");
    await db.exec(renderPremiumShelfSql());
    await db.exec(renderAddedShelfSql());
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.prizes where type = 'premium_gift'")).rows[0]!.n).toBe(49);
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.prize_price_checks")).rows[0]!.n).toBe(49);
    const mouse = await db.query("select product_type from public.prizes where name = 'Our own mouse'");
    expect(mouse.rows).toEqual([{ product_type: null }]);
    const jbl = (await db.query<{ point_cost: number; is_published: boolean }>("select * from public.prizes where name = 'JBL Charge 6'")).rows[0]!;
    expect(jbl).toEqual(expect.objectContaining({ point_cost: 1999, is_published: true }));
  });
});
