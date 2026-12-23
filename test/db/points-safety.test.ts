import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";
import { readMigrations, stripComments } from "./migrations";

const P = (n: number) => `77000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const KEY = (n: number) => `aaaaaaaa-bbbb-4ccc-8ddd-${n.toString().padStart(12, "0")}`;
const PRIZE = P(90);
const D10 = P(91);
const D25 = P(92);
const admin = PLACEHOLDER_OWNER_EMAILS[0]!;

const MIGRATION = readMigrations().find((m) => m.file.includes("points_safety"))!;

describe("points safety migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is additive and safe to run twice", () => {
    expect(sql).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/drop\s+(table|column|function)/i);
    for (const m of sql.matchAll(/create\s+policy\s+(\w+)\s/gi)) expect(sql, m[1]).toMatch(new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+${m[1]}\\s`, "i"));
  });

  it("F8: every person lock it defines is 'for no key update'", () => {
    const locks = [...sql.matchAll(/from public\.people p where[^;]*for (no key )?update/g)];
    expect(locks.length).toBe(4);
    for (const lock of locks) expect(lock[1], lock[0]).toBe("no key ");
  });
});

describe("one-time admin adjustments and gift-card snapshots (PGlite)", () => {
  let db: PGlite;
  const ALICE = P(1);
  const BOB = P(2);
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const n = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(text, params)).n;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const adjusts = async (person: string) => {
    await actAsSuperuser(db);
    return n("select count(*)::int as n from public.points_ledger where person_id = $1 and kind = 'adjust'", [person]);
  };

  beforeAll(async () => {
    db = await createDatabase();
    // Safe to apply a second time.
    await db.exec(MIGRATION.sql);
    await db.query("insert into public.people (id, email, display_name) values ($1, 'alice.safety@example.com', 'Alice'), ($2, 'bob.safety@example.com', 'Bob')", [ALICE, BOB]);
    await db.query("insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee card', 'Corner Coffee', true)", [PRIZE]);
    await db.query(
      "insert into public.prize_denominations (id, prize_id, value_cents, point_cost, is_active, tremendous_product_id) values ($1, $3, 1000, 100, true, 'COFFEE10'), ($2, $3, 2500, 250, true, null)",
      [D10, D25, PRIZE],
    );
  }, 60_000);
  afterAll(async () => db?.close());

  describe("F12: adjust_points_once() / adjust_points_bulk_once()", () => {
    it("the same key twice writes one adjust entry and returns it both times", async () => {
      await asService();
      const first = await one<{ r: { created: boolean; entries: { id: string; amount: number }[] } }>(
        "select public.adjust_points_once($1, $2, 500, 'test credit', $3) as r",
        [KEY(1), ALICE, admin],
      );
      const again = await one<{ r: { created: boolean; entries: { id: string }[] } }>("select public.adjust_points_once($1, $2, 500, 'test credit', $3) as r", [
        KEY(1),
        ALICE,
        admin,
      ]);
      expect(first.r).toMatchObject({ created: true, entries: [{ amount: 500 }] });
      expect(again.r).toEqual({ created: false, entries: [expect.objectContaining({ id: first.r.entries[0]!.id })] });
      expect(await adjusts(ALICE)).toBe(1);
      // A new key is a new entry.
      await asService();
      await db.query("select public.adjust_points_once($1, $2, 500, 'test credit', $3)", [KEY(2), ALICE, admin]);
      expect(await adjusts(ALICE)).toBe(2);
    });

    it("bulk: the same key twice writes one set of entries", async () => {
      await asService();
      const first = await one<{ r: { created: boolean; entries: unknown[] } }>("select public.adjust_points_bulk_once($1, $2::uuid[], 25, 'launch week', $3) as r", [
        KEY(3),
        `{${ALICE},${BOB}}`,
        admin,
      ]);
      const again = await one<{ r: { created: boolean; entries: unknown[] } }>("select public.adjust_points_bulk_once($1, $2::uuid[], 25, 'launch week', $3) as r", [
        KEY(3),
        `{${ALICE},${BOB}}`,
        admin,
      ]);
      expect(first.r.created).toBe(true);
      expect(first.r.entries).toHaveLength(2);
      expect(again.r).toEqual({ created: false, entries: first.r.entries });
      expect(await adjusts(BOB)).toBe(1);
    });

    it("a refused adjustment uses up nothing: the key can be sent again once it's fixed", async () => {
      await asService();
      await expect(db.query("select public.adjust_points_once($1, $2, -100000, 'too much', $3)", [KEY(4), BOB, admin])).rejects.toThrow(/below zero/);
      await asService();
      const ok = await one<{ r: { created: boolean } }>("select public.adjust_points_once($1, $2, 5, 'fixed', $3) as r", [KEY(4), BOB, admin]);
      expect(ok.r.created).toBe(true);
    });

    it("refuses a missing or malformed key, and signed-in users can't call it", async () => {
      await asService();
      await expect(db.query("select public.adjust_points_once('short', $1, 5, 'x x x', $2)", [ALICE, admin])).rejects.toThrow(/out of date/);
      await actAs(db, admin);
      await expect(db.query("select public.adjust_points_once($1, $2, 5, 'x x x', $3)", [KEY(5), ALICE, admin])).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.adjust_points_bulk_once($1, $2::uuid[], 5, 'x x x', $3)", [KEY(5), `{${ALICE}}`, admin])).rejects.toThrow(/permission denied/);
    });
  });

  describe("F13: the gift card is snapshotted when it's requested", () => {
    it("request_redemption() stores the product and face value; re-mapping later doesn't change it", async () => {
      await asService();
      const r = await one<{ id: string; tremendous_product_id: string; value_cents: number }>(
        "select id, tremendous_product_id, value_cents from public.request_redemption($1, $2, $3, null, null, null)",
        [ALICE, PRIZE, D10],
      );
      expect(r).toMatchObject({ tremendous_product_id: "COFFEE10", value_cents: 1000 });
      await actAsSuperuser(db);
      await db.query("update public.prize_denominations set tremendous_product_id = 'OTHER99' where id = $1", [D10]);
      expect(await one("select tremendous_product_id, value_cents from public.redemptions where id = $1", [r.id])).toEqual({ tremendous_product_id: "COFFEE10", value_cents: 1000 });
    });

    it("an amount not mapped yet is snapshotted as no product (the current mapping is used when it's ordered)", async () => {
      await asService();
      await db.query("select public.adjust_points($1, 500, 'test credit', $2)", [BOB, admin]);
      const r = await one<{ tremendous_product_id: string | null; value_cents: number }>(
        "select tremendous_product_id, value_cents from public.request_redemption($1, $2, $3, null, null, null)",
        [BOB, PRIZE, D25],
      );
      expect(r).toEqual({ tremendous_product_id: null, value_cents: 2500 });
    });

    it("the backfill fills open requests from the current mapping and leaves finished ones alone", async () => {
      await actAsSuperuser(db);
      // Two older requests from before the snapshot existed: one approved, one delivered.
      const old = await db.query<{ id: string; status: string }>(
        `insert into public.redemptions (person_id, prize_id, denomination_id, prize_name, option_label, points, status)
         values ($1, $3, $4, 'Coffee card', '$10', 100, 'approved'), ($2, $3, $4, 'Coffee card', '$10', 100, 'delivered')
         returning id, status`,
        [ALICE, BOB, PRIZE, D10],
      );
      await db.exec(MIGRATION.sql);
      const after = await db.query<{ id: string; tremendous_product_id: string | null; value_cents: number | null }>(
        "select id, tremendous_product_id, value_cents from public.redemptions where id = any ($1::uuid[]) order by status",
        [`{${old.rows.map((r) => r.id).join(",")}}`],
      );
      const byId = new Map(after.rows.map((r) => [r.id, r]));
      const approved = old.rows.find((r) => r.status === "approved")!;
      const delivered = old.rows.find((r) => r.status === "delivered")!;
      expect(byId.get(approved.id)).toMatchObject({ tremendous_product_id: "OTHER99", value_cents: 1000 });
      expect(byId.get(delivered.id)).toMatchObject({ tremendous_product_id: null, value_cents: null });
    });
  });
});
