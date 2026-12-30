/**
 * The catalog a member can end up with, checked row by row after every migration, on a database like
 * staging's (the first 30 gifts published with their uploaded photos). The split:
 *
 * - Things we ship (premium gifts, with sized clothing): a real photo, a product type, and for premium
 *   gifts points = regular price x 1.07, rounded up to 5. That includes the two hidden for stock, which an
 *   admin can bring back at any moment. A photo is a file in the repo (public/prize-photos, checked here)
 *   or one an admin uploaded, which is in Storage, never in the repo.
 * - Gift cards: no product type (they have a subcategory), points = face value at 10 points = $1.
 * - Everything else (experiences, donations): made up by admins, so no photo or price rule; only that they
 *   cost something and don't carry a product type or a sale.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES } from "@/lib/points/prize-form";
import { sniffImageType } from "@/lib/points/prize-photos";
import { isProductType } from "@/lib/points/product-types";
import { shelfPhoto, STARTER_SHELF } from "@/lib/seed/premium-shelf";
import { publishFirstShelf } from "./first-shelf";
import { readMigrations } from "./migrations";
import { actAsSuperuser, createDatabase } from "./pglite";

const PUBLIC = path.join(import.meta.dirname, "..", "..", "public");
const FIRST_NEW = "20261230000100_kudos_catalog_drafts.sql";

interface Row {
  name: string;
  type: string;
  product_type: string | null;
  point_cost: number | null;
  rule_points: number | null;
  stock_hidden: boolean;
  sale_point_cost: number | null;
  urls: string[];
  uploads: number;
  denominations: { value: number; points: number }[];
}

describe("the published catalog", () => {
  let db: PGlite;
  let rows: Row[];
  beforeAll(async () => {
    db = await createDatabase({ seed: true, before: FIRST_NEW });
    await actAsSuperuser(db);
    await publishFirstShelf(db);
    for (const m of readMigrations()) if (m.file >= FIRST_NEW) await db.exec(m.sql);
    rows = (
      await db.query<Row>(`
        select z.name, z.type, z.product_type, z.point_cost, z.stock_hidden, z.sale_point_cost,
          public.kudos_points_for_cost(s.regular_cost_cents, 1.07, 0.1) as rule_points,
          (select coalesce(jsonb_agg(i.url) filter (where i.url is not null), '[]') from public.prize_images i where i.prize_id = z.id) as urls,
          (select count(*)::int from public.prize_images i where i.prize_id = z.id and i.storage_path is not null) as uploads,
          (select coalesce(jsonb_agg(jsonb_build_object('value', d.value_cents, 'points', d.point_cost)), '[]') from public.prize_denominations d where d.prize_id = z.id and d.is_active) as denominations
        from public.prizes z left join public.prize_sourcing s on s.prize_id = z.id
        where z.is_published and not z.is_archived order by z.sort_order`)
    ).rows;
  }, 60_000);
  afterAll(async () => db?.close());

  it("has all 94 gifts, two of them hidden for stock", () => {
    const gifts = rows.filter((r) => r.type === "premium_gift");
    expect(gifts.map((r) => r.name).sort()).toEqual(STARTER_SHELF.map((i) => i.name).sort());
    expect(gifts.filter((r) => r.stock_hidden).map((r) => r.name).sort()).toEqual(["Ember Mug 2, 10 oz", "Nintendo Switch 2 + Mario Kart World Bundle"]);
  });

  it("every premium gift: a real photo, a product type, points by the rule", () => {
    for (const r of rows.filter((x) => x.type === "premium_gift")) {
      expect(r.urls.length + r.uploads, `${r.name}: photo`).toBeGreaterThan(0);
      for (const url of r.urls) {
        expect(url, r.name).toMatch(/^\/prize-photos\/[a-z0-9-]+\/\d{2}\.jpg$/);
        expect(existsSync(path.join(PUBLIC, url)), url).toBe(true);
      }
      expect(isProductType(r.product_type), `${r.name}: ${r.product_type}`).toBe(true);
      expect(r.point_cost, r.name).toBe(r.rule_points);
    }
  });

  it("gift cards, sized clothing and the rest follow their own rules", () => {
    const others = rows.filter((x) => x.type !== "premium_gift");
    expect(new Set(others.map((r) => r.type))).toEqual(new Set(["gift_card", "apparel", "custom", "donation"]));
    for (const r of others) {
      expect(r.product_type, r.name).toBeNull();
      expect(r.sale_point_cost, r.name).toBeNull();
      if (r.type === "gift_card") {
        expect(r.denominations.length, r.name).toBeGreaterThan(0);
        for (const d of r.denominations) expect(d.points, `${r.name} ${d.value}`).toBe(Math.ceil(d.value / 10));
      } else expect(r.point_cost, r.name).toBeGreaterThan(0);
    }
  });
});

describe("the photos in public/prize-photos", () => {
  const files = readdirSync(path.join(PUBLIC, "prize-photos"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));

  it("one per gift added since Dec 28, and no other file", () => {
    const wanted = STARTER_SHELF.map(shelfPhoto).filter((p) => p !== null);
    expect(wanted).toHaveLength(64);
    expect(files.map((f) => `/${path.relative(PUBLIC, f).split(path.sep).join("/")}`).sort()).toEqual([...wanted].sort());
  });

  it("each is really a JPEG, whole, and 2 MB at most", () => {
    for (const file of files) {
      const bytes = readFileSync(file);
      expect(sniffImageType(bytes.subarray(0, 16)), file).toBe("image/jpeg");
      expect([...bytes.subarray(-2)], `${file} is cut short`).toEqual([0xff, 0xd9]);
      expect(statSync(file).size, file).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
      expect(statSync(file).size, file).toBeGreaterThan(5_000);
    }
  });
});
