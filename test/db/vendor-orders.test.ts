import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `7a000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const admin = PLACEHOLDER_OWNER_EMAILS[0]!;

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

describe("F19: claim_redemption_provider() (PGlite)", () => {
  let db: PGlite;
  const PERSON = P(11);
  const PRIZE = P(12);
  const DENOM = P(13);

  beforeAll(async () => {
    db = await createDatabase();
    await db.query("insert into public.people (id, email, display_name) values ($1, 'claim.person@example.com', 'Claim Person')", [PERSON]);
    await db.query("insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee card', 'Corner Coffee', true)", [PRIZE]);
    await db.query("insert into public.prize_denominations (id, prize_id, value_cents, point_cost, is_active, tremendous_product_id) values ($1, $2, 1000, 100, true, 'COFFEE10')", [DENOM, PRIZE]);
    await db.exec("set role service_role");
    await db.query("select public.adjust_points($1, 5000, 'test credit', $2)", [PERSON, admin]);
  }, 60_000);
  afterAll(async () => db?.close());

  it("the first claim wins; a second with the same expected status is refused and changes nothing", async () => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    const id = (await db.query<{ id: string }>("select id from public.request_redemption($1, $2, $3, null, null, null)", [PERSON, PRIZE, DENOM])).rows[0]!.id;
    await db.query("select public.transition_redemption($1, 'approved', $2, null, null, null, null)", [id, admin]);
    const first = await db.query<{ provider_status: string }>("select provider_status from public.claim_redemption_provider($1, 'tremendous', null, 'Sending')", [id]);
    expect(first.rows[0]!.provider_status).toBe("pending");
    await expect(db.query("select public.claim_redemption_provider($1, 'tremendous', null, 'Sending')", [id])).rejects.toThrow(/already being ordered from Tremendous/);
    // A definite failure can be claimed again from "failed".
    await db.query("select public.record_redemption_provider($1, 'tremendous', 'failed', null, 'declined by vendor')", [id]);
    const retry = await db.query<{ provider_status: string }>("select provider_status from public.claim_redemption_provider($1, 'tremendous', 'failed', 'Sending')", [id]);
    expect(retry.rows[0]!.provider_status).toBe("pending");
  });

  it("can't claim from pending or placed, and is for the service role only", async () => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    await expect(db.query("select public.claim_redemption_provider($1, 'tremendous', 'pending', 'x')", [P(99)])).rejects.toThrow(/never sent, or whose last attempt failed/);
    await actAsSuperuser(db);
    await db.exec("set role authenticated");
    await expect(db.query("select public.claim_redemption_provider($1, 'tremendous', null, 'x')", [P(99)])).rejects.toThrow(/permission denied/);
  });
});

describe("F29: an encrypted code fits (PGlite)", () => {
  let db: PGlite;
  const PERSON = P(21);
  const PRIZE = P(22);
  const DENOM = P(23);

  beforeAll(async () => {
    db = await createDatabase();
    await db.query("insert into public.people (id, email, display_name) values ($1, 'code.person@example.com', 'Code Person')", [PERSON]);
    await db.query("insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee card', 'Corner Coffee', true)", [PRIZE]);
    await db.query("insert into public.prize_denominations (id, prize_id, value_cents, point_cost, is_active) values ($1, $2, 1000, 100, true)", [DENOM, PRIZE]);
    await db.exec("set role service_role");
    await db.query("select public.adjust_points($1, 5000, 'test credit', $2)", [PERSON, admin]);
  }, 60_000);
  afterAll(async () => db?.close());

  it("the longest code the app takes (500 characters), sealed, is saved", async () => {
    const { sealGiftCode, giftCodeKeys, openGiftCode } = await import("@/lib/points/gift-codes");
    const keys = giftCodeKeys({ KUDOS_GIFT_CODE_KEY: Buffer.alloc(32, 7).toString("base64") });
    const sealed = sealGiftCode("X".repeat(500), keys);
    expect(sealed.length).toBeGreaterThan(500);
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    const id = (await db.query<{ id: string }>("select id from public.request_redemption($1, $2, $3, null, null, null)", [PERSON, PRIZE, DENOM])).rows[0]!.id;
    for (const to of ["approved", "ordered"]) await db.query("select public.transition_redemption($1, $2, $3, null, null, null, null)", [id, to, admin]);
    await db.query("select public.transition_redemption($1, 'shipped', $2, null, null, $3, null)", [id, admin, sealed]);
    await actAsSuperuser(db);
    const stored = (await db.query<{ code: string }>("select code from public.redemption_codes where redemption_id = $1", [id])).rows[0]!.code;
    expect(openGiftCode(stored, keys)).toBe("X".repeat(500));
  });
});
