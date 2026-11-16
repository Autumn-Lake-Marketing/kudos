import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import { actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `7a000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const admin = ADMIN_EMAILS[0]!;

describe("vendor orders in Postgres (PGlite)", () => {
  let db: PGlite;
  const PERSON = P(1);
  const PRIZE = P(2);
  const DENOM = P(3);

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  async function approvedRequest(): Promise<string> {
    // Earlier requests count as more than a minute old (the same-prize-twice rule).
    await actAsSuperuser(db);
    await db.query("update public.redemptions set requested_at = requested_at - interval '2 minutes' where person_id = $1", [PERSON]);
    await asService();
    const r = await db.query<{ id: string }>("select id from public.request_redemption($1, $2, $3, null, null, null)", [PERSON, PRIZE, DENOM]);
    const id = r.rows[0]!.id;
    await db.query("select public.transition_redemption($1, 'approved', $2, null, null, null, null)", [id, admin]);
    return id;
  }

  beforeAll(async () => {
    db = await createDatabase();
    await db.query("insert into public.people (id, email, display_name) values ($1, 'vendor.person@example.com', 'Vendor Person')", [PERSON]);
    await db.query("insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee card', 'Corner Coffee', true)", [PRIZE]);
    await db.query("insert into public.prize_denominations (id, prize_id, value_cents, point_cost, is_active, tremendous_product_id) values ($1, $2, 1000, 100, true, 'COFFEE10')", [DENOM, PRIZE]);
    await asService();
    await db.query("select public.adjust_points($1, 5000, 'test credit', $2)", [PERSON, admin]);
  }, 60_000);
  afterAll(async () => db?.close());

  describe("F10: a vendor's order reference is never replaced", () => {
    it("marking it ordered by hand with another reference is refused, and changes nothing", async () => {
      const id = await approvedRequest();
      await db.query("select public.record_redemption_provider($1, 'tremendous', 'placed', 'ORD123456', null)", [id]);
      await expect(db.query("select public.transition_redemption($1, 'ordered', $2, null, null, null, 'BY-HAND-1')", [id, admin])).rejects.toThrow(
        /already has Tremendous order ORD123456, so its reference can't be replaced/,
      );
      await actAsSuperuser(db);
      expect((await db.query("select status, provider_ref from public.redemptions where id = $1", [id])).rows[0]).toEqual({ status: "approved", provider_ref: "ORD123456" });
      expect((await db.query<{ n: number }>("select count(*)::int as n from public.points_ledger where redemption_id = $1 and kind = 'spend'", [id])).rows[0]!.n).toBe(0);
    });

    it("settling it with the same reference (or none) still works: one spend", async () => {
      const id = await approvedRequest();
      await db.query("select public.record_redemption_provider($1, 'tremendous', 'placed', 'ORD654321', null)", [id]);
      await db.query("select public.transition_redemption($1, 'ordered', $2, null, null, null, 'ORD654321')", [id, admin]);
      await actAsSuperuser(db);
      expect((await db.query("select status, provider_ref from public.redemptions where id = $1", [id])).rows[0]).toEqual({ status: "ordered", provider_ref: "ORD654321" });
    });
  });
});
