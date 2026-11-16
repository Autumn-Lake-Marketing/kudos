import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `78000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const CARD = P(1);
const NEW_CARD = P(2);

const prize = (extra: Record<string, unknown> = {}) => ({
  type: "gift_card",
  category: "gift_cards",
  name: "Coffee card",
  description: "",
  brand: "Corner Coffee",
  point_cost: null,
  is_published: true,
  sort_order: 0,
  ...extra,
});

describe("F11: save_prize() saves a prize all at once (PGlite)", () => {
  let db: PGlite;
  const n = async (text: string, params: unknown[] = []) => (await db.query<{ n: number }>(text, params)).rows[0]!.n;

  async function save(id: string, isNew: boolean, plan: unknown) {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    return db.query("select public.save_prize($1, $2, $3::jsonb) as id", [id, isNew, JSON.stringify(plan)]);
  }

  beforeAll(async () => {
    db = await createDatabase();
    await save(CARD, true, {
      prize: prize(),
      denominations: { insert: [{ value_cents: 1000, point_cost: 100, is_active: true, sort_order: 0, tremendous_product_id: "COFFEE10" }] },
      images: [{ storage_path: null, url: "https://example.com/coffee.png", alt: "Coffee" }],
    });
  }, 60_000);
  afterAll(async () => db?.close());

  it("creates the prize, its amounts and photos together", async () => {
    await actAsSuperuser(db);
    expect(await n("select count(*)::int as n from public.prize_denominations where prize_id = $1", [CARD])).toBe(1);
    expect(await n("select count(*)::int as n from public.prize_images where prize_id = $1", [CARD])).toBe(1);
  });

  it("a failure part-way leaves an existing prize exactly as it was", async () => {
    await actAsSuperuser(db);
    const before = (await db.query("select name, is_published from public.prizes where id = $1", [CARD])).rows;
    const denomsBefore = (await db.query("select value_cents, point_cost, is_active from public.prize_denominations where prize_id = $1 order by value_cents", [CARD])).rows;
    await expect(
      save(CARD, false, {
        prize: prize({ name: "Renamed card", is_published: false }),
        denominations: {
          update: [{ id: (await db.query<{ id: string }>("select id from public.prize_denominations where prize_id = $1", [CARD])).rows[0]!.id, point_cost: 999, is_active: true, sort_order: 0 }],
          // Over the $1,000,000 cap: the database refuses it.
          insert: [{ value_cents: 100_000_100, point_cost: 5, is_active: true, sort_order: 1, tremendous_product_id: null }],
        },
        images: [{ storage_path: null, url: "https://example.com/new.png", alt: "New" }],
      }),
    ).rejects.toThrow(/value_cents/);
    await actAsSuperuser(db);
    expect((await db.query("select name, is_published from public.prizes where id = $1", [CARD])).rows).toEqual(before);
    expect((await db.query("select value_cents, point_cost, is_active from public.prize_denominations where prize_id = $1 order by value_cents", [CARD])).rows).toEqual(denomsBefore);
    expect(await n("select count(*)::int as n from public.prize_images where prize_id = $1", [CARD])).toBe(1);
  });

  it("a failed new prize isn't created at all (no half-saved, published prize)", async () => {
    await expect(
      save(NEW_CARD, true, {
        prize: prize({ name: "Big card" }),
        denominations: {
          insert: [
            { value_cents: 2500, point_cost: 250, is_active: true, sort_order: 0, tremendous_product_id: null },
            { value_cents: 100_000_001, point_cost: 9, is_active: true, sort_order: 1, tremendous_product_id: null },
          ],
        },
      }),
    ).rejects.toThrow(/value_cents/);
    await actAsSuperuser(db);
    expect(await n("select count(*)::int as n from public.prizes where id = $1", [NEW_CARD])).toBe(0);
    expect(await n("select count(*)::int as n from public.prize_denominations where prize_id = $1", [NEW_CARD])).toBe(0);
  });

  it("updates, retires and keeps a mapping or stock it wasn't told to change", async () => {
    await actAsSuperuser(db);
    const ten = (await db.query<{ id: string }>("select id from public.prize_denominations where prize_id = $1 and value_cents = 1000", [CARD])).rows[0]!.id;
    await save(CARD, false, {
      prize: prize(),
      denominations: { update: [{ id: ten, point_cost: 120, is_active: true, sort_order: 0 }], insert: [{ value_cents: 2500, point_cost: 250, is_active: true, sort_order: 1, tremendous_product_id: null }] },
    });
    await actAsSuperuser(db);
    expect((await db.query("select point_cost, tremendous_product_id from public.prize_denominations where id = $1", [ten])).rows[0]).toEqual({ point_cost: 120, tremendous_product_id: "COFFEE10" });
    await save(CARD, false, { prize: prize(), denominations: { deactivate: [ten] } });
    await actAsSuperuser(db);
    expect((await db.query("select is_active from public.prize_denominations where id = $1", [ten])).rows[0]).toEqual({ is_active: false });
  });

  it("is for the service role only", async () => {
    await actAs(db, "avweinreb@autumnlakemarketing.com");
    await expect(db.query("select public.save_prize($1, false, '{}'::jsonb)", [CARD])).rejects.toThrow(/permission denied/);
  });
});
