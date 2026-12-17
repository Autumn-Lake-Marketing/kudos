import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { ALL_TABLES } from "./tables";

// Test-only rows (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `73000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const PRIZE = P(100);
const DENOM = P(101);
const ALICE = P(1);
const BOB = P(2);
const admin = PLACEHOLDER_OWNER_EMAILS[0]!;

const MIGRATION = readMigrations().find((m) => m.file.includes("tremendous_fulfillment"))!;

describe("Tremendous migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is additive: no new tables, no drops, no policy or grant changes for signed-in users", () => {
    expect(sql).not.toMatch(/create\s+table/i);
    expect(sql).not.toMatch(/\bdrop\s+/i);
    expect(sql).not.toMatch(/create\s+policy|alter\s+policy|disable\s+row\s+level/i);
    expect(sql).not.toMatch(/grant\s+[^;]*\bto\s+(public|anon|authenticated)\b/i);
  });

  it("only touches Kudos tables", () => {
    const touched = [...sql.matchAll(/alter\s+table\s+public\.(\w+)/gi), ...sql.matchAll(/\bon\s+public\.(\w+)/gi)].map((m) => m[1]!);
    expect(touched.length).toBeGreaterThan(0);
    for (const table of touched) expect(ALL_TABLES, table).toContain(table);
  });
});

describe("Tremendous columns, function and guard (PGlite)", () => {
  let db: PGlite;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;

  async function request(person: string) {
    // As if a minute had passed (the same prize again within 60 seconds is refused).
    await actAsSuperuser(db);
    await db.query("update public.redemptions set requested_at = requested_at - interval '61 seconds' where person_id = $1", [person]);
    await asService();
    return one<{ id: string }>("select id from public.request_redemption($1, $2, $3, null, null)", [person, PRIZE, DENOM]);
  }
  async function transition(id: string, to: string, extra: { code?: string; ref?: string } = {}) {
    await asService();
    return one<{ status: string; provider_ref: string | null }>(
      "select * from public.transition_redemption($1, $2, $3, null, null, $4, $5)",
      [id, to, admin, extra.code ?? null, extra.ref ?? null],
    );
  }
  async function record(id: string, status: string, ref: string | null, message: string | null) {
    await asService();
    return one<{ status: string; provider: string; provider_status: string; provider_ref: string | null; provider_message: string | null; provider_updated_at: string | null }>(
      "select * from public.record_redemption_provider($1, 'tremendous', $2, $3, $4)",
      [id, status, ref, message],
    );
  }
  async function ledger(id: string) {
    await actAsSuperuser(db);
    return (await db.query<{ kind: string }>("select kind from public.points_ledger where redemption_id = $1 order by created_at, kind", [id])).rows.map(
      (r) => r.kind,
    );
  }

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name) values ($1, 'alice.tremendous@example.com', 'Alice'), ($2, 'bob.tremendous@example.com', 'Bob')`,
      [ALICE, BOB],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee gift card', 'Corner Coffee', true)`,
      [PRIZE],
    );
    await db.query(`insert into public.prize_denominations (id, prize_id, value_cents, point_cost) values ($1, $2, 2500, 100)`, [DENOM, PRIZE]);
    for (const person of [ALICE, BOB]) {
      await db.query("select public.adjust_points($1, 10000, 'test credit', $2)", [person, admin]);
    }
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
  });

  it("adds an optional, validated Tremendous product id to gift-card amounts", async () => {
    expect(await one("select tremendous_product_id from public.prize_denominations where id = $1", [DENOM])).toEqual({ tremendous_product_id: null });
    await db.query("update public.prize_denominations set tremendous_product_id = 'TESTPROD01' where id = $1", [DENOM]);
    for (const bad of ["abc", "lower1234", "WITH SPACE", "A".repeat(21), "https://example.com"]) {
      await expect(db.query("update public.prize_denominations set tremendous_product_id = $2 where id = $1", [DENOM, bad]), bad).rejects.toThrow(
        /check constraint/,
      );
    }
  });

  it("lets admins (not members) set the product id through the existing policies", async () => {
    await actAs(db, "alice.tremendous@example.com");
    const memberUpdate = await db.query("update public.prize_denominations set tremendous_product_id = 'MEMBER0001' where id = $1", [DENOM]);
    expect(memberUpdate.affectedRows).toBe(0);
    await actAs(db, admin);
    const adminUpdate = await db.query("update public.prize_denominations set tremendous_product_id = 'ADMIN00001' where id = $1", [DENOM]);
    expect(adminUpdate.affectedRows).toBe(1);
    await actAsSuperuser(db);
    expect(await one("select tremendous_product_id from public.prize_denominations where id = $1", [DENOM])).toEqual({ tremendous_product_id: "ADMIN00001" });
  });

  it("record_redemption_provider is executable by the service role only", async () => {
    for (const fn of ["record_redemption_provider(uuid,text,text,text,text)", "redemptions_vendor_guard()"]) {
      const privileges = await one<{ service: boolean; authed: boolean; anon: boolean }>(
        `select has_function_privilege('service_role', $1, 'execute') as service,
                has_function_privilege('authenticated', $1, 'execute') as authed,
                has_function_privilege('anon', $1, 'execute') as anon`,
        [`public.${fn}`],
      );
      expect(privileges.authed, fn).toBe(false);
      expect(privileges.anon, fn).toBe(false);
      if (fn.startsWith("record")) expect(privileges.service, fn).toBe(true);
    }
    const r = await request(ALICE);
    await actAs(db, admin);
    await expect(db.query("select public.record_redemption_provider($1, 'tremendous', 'failed', null, 'x')", [r.id])).rejects.toThrow(/permission denied/);
    await actAsAnon(db);
    await expect(db.query("select public.record_redemption_provider($1, 'tremendous', 'failed', null, 'x')", [r.id])).rejects.toThrow(/permission denied/);
  });

  it("records attempts on approved or ordered redemptions only, without touching points or status", async () => {
    const r = await request(ALICE);
    await expect(record(r.id, "pending", null, null)).rejects.toThrow(/Only approved or ordered redemptions/);
    await transition(r.id, "approved");
    const failed = await record(r.id, "failed", null, "Tremendous refused the order: not enough funds (402)");
    expect(failed).toMatchObject({ status: "approved", provider: "tremendous", provider_status: "failed", provider_ref: null });
    expect(failed.provider_message).toMatch(/not enough funds/);
    expect(failed.provider_updated_at).not.toBeNull();
    const pending = await record(r.id, "pending", "ORDERID001", "PENDING APPROVAL");
    expect(pending).toMatchObject({ status: "approved", provider_status: "pending", provider_ref: "ORDERID001" });
    // An empty ref keeps the saved one; the message is replaced (cleared here).
    expect(await record(r.id, "pending", null, null)).toMatchObject({ provider_ref: "ORDERID001", provider_message: null });
    await expect(record(r.id, "done", null, null)).rejects.toThrow(/Unknown fulfillment provider status/);
    await asService();
    await expect(db.query("select public.record_redemption_provider($1, 'manual', 'failed', null, null)", [r.id])).rejects.toThrow(/Unknown fulfillment provider/);
    expect(await ledger(r.id)).toEqual(["hold"]);
  });

  it("refuses to decline or hand-order while a vendor order is open, then allows it once it failed", async () => {
    const r = await request(BOB);
    await transition(r.id, "approved");
    await record(r.id, "pending", "ORDERID002", "PENDING APPROVAL");
    await expect(transition(r.id, "declined")).rejects.toThrow(/A Tremendous order is open for this redemption, so it can't be declined yet/);
    await expect(transition(r.id, "ordered")).rejects.toThrow(/A Tremendous order is still pending/);
    await record(r.id, "failed", null, "Tremendous canceled order ORDERID002");
    expect(await transition(r.id, "declined")).toMatchObject({ status: "declined" });
    expect((await ledger(r.id)).sort()).toEqual(["hold", "release"]);
  });

  it("a placed (completed and paid) vendor order can't be declined, and never goes back to pending or failed", async () => {
    const r = await request(BOB);
    await transition(r.id, "approved");
    await record(r.id, "placed", "ORDERID004", null);
    await expect(transition(r.id, "declined")).rejects.toThrow(/can't be declined yet/);
    for (const status of ["failed", "pending"]) {
      await expect(record(r.id, status, null, "x")).rejects.toThrow(/That tremendous order was already completed, so it can't go back to/);
    }
    expect(await record(r.id, "placed", null, "Couldn't get the gift card link yet")).toMatchObject({ provider_status: "placed", provider_ref: "ORDERID004" });
    expect(await ledger(r.id)).toEqual(["hold"]);
  });

  it("a placed vendor order is marked ordered (one spend) and its link saved as the code", async () => {
    const r = await request(ALICE);
    await transition(r.id, "approved");
    await record(r.id, "placed", "ORDERID003", null);
    expect(await transition(r.id, "ordered", { ref: "ORDERID003" })).toMatchObject({ status: "ordered", provider_ref: "ORDERID003" });
    await expect(transition(r.id, "ordered")).rejects.toThrow(/Cannot move a redemption from ordered to ordered/);
    await transition(r.id, "shipped", { code: "https://testflight.tremendous.com/rewards/redeem/FAKELINK" });
    expect((await ledger(r.id)).sort()).toEqual(["hold", "spend"]);
    await actAsSuperuser(db);
    expect(await one("select code from public.redemption_codes where redemption_id = $1", [r.id])).toEqual({
      code: "https://testflight.tremendous.com/rewards/redeem/FAKELINK",
    });
    // The requester reads their own code; another member can't.
    await actAs(db, "alice.tremendous@example.com");
    expect((await db.query("select code from public.redemption_codes where redemption_id = $1", [r.id])).rows).toHaveLength(1);
    await actAs(db, "bob.tremendous@example.com");
    expect((await db.query("select code from public.redemption_codes where redemption_id = $1", [r.id])).rows).toHaveLength(0);
    expect((await db.query("select provider_message from public.redemptions where id = $1", [r.id])).rows).toHaveLength(0);
  });

  it("keeps manual redemptions free of vendor state", async () => {
    await actAsSuperuser(db);
    await expect(
      db.query("update public.redemptions set provider_status = 'failed' where provider = 'manual' and status = 'requested'"),
    ).rejects.toThrow(/check constraint/);
  });
});
