import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

// Test-only people, prizes and options (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `77000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const PRIZE = (n: number) => `77100000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const OPT = (n: number) => `77200000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

const MIGRATION = readMigrations().find((m) => m.file.includes("round3_mark_redeemed"))!;

describe("mark-redeemed migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("adds one service-role function and touches no tables", () => {
    expect(MIGRATION.file).toMatch(/^20261115\d{6}_round3_mark_redeemed\.sql$/);
    expect(sql).not.toMatch(/create\s+table|alter\s+table|drop\s|create\s+policy|\bdelete\s+from\b|\bupdate\s+public\.|\binsert\s+into\b/i);
    expect([...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)/gi)].map((m) => m[1])).toEqual(["redeem_redemption"]);
    expect(sql).toMatch(/revoke execute on function public\.redeem_redemption\(uuid, text, text\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.redeem_redemption\(uuid, text, text\) to service_role;/);
  });

  it("moves the redemption only through transition_redemption() (the one place points are spent)", () => {
    expect(sql).not.toMatch(/points_ledger/);
    expect(sql).toMatch(/returns jsonb/);
    expect([...sql.matchAll(/public\.transition_redemption\(r\.id, '(\w+)'/g)].map((m) => m[1])).toEqual(["ordered", "delivered"]);
    // The row is locked before anything is read or changed.
    expect(sql.indexOf("for update")).toBeLessThan(sql.indexOf("transition_redemption"));
  });
});

describe("redeem_redemption() (PGlite)", () => {
  let db: PGlite;
  const admin = PLACEHOLDER_OWNER_EMAILS[0]!;
  const ALICE = P(1);
  const rows = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  /** A request for `prize`, approved by an admin (earlier requests moved a minute back, past the duplicate check). */
  async function approved(prize: string, denom: string | null = null): Promise<string> {
    await aMinuteLater();
    await asService();
    const [r] = await rows<{ id: string }>("select (public.request_redemption($1, $2, $3, null, null)).id as id", [ALICE, prize, denom]);
    await db.query("select public.transition_redemption($1, 'approved', $2, null, null, null, null)", [r!.id, admin]);
    return r!.id;
  }
  async function aMinuteLater() {
    await actAsSuperuser(db);
    await db.query("update public.redemptions set requested_at = requested_at - interval '61 seconds' where person_id = $1", [ALICE]);
  }
  type Row = { status: string; ordered_at: string | null; delivered_at: string | null; provider_ref: string | null };
  /** The row it ends with (`redeemed`: whether this call did it). */
  async function redeemCall(id: string, ref: string | null = null) {
    await asService();
    return (await rows<{ r: { redeemed: boolean; redemption: Row } }>("select public.redeem_redemption($1, $2, $3) as r", [id, admin, ref]))[0]!.r;
  }
  async function redeem(id: string, ref: string | null = null): Promise<Row> {
    const { redemption: r } = await redeemCall(id, ref);
    return { status: r.status, ordered_at: r.ordered_at, delivered_at: r.delivered_at, provider_ref: r.provider_ref };
  }
  async function ledger(id: string) {
    await actAsSuperuser(db);
    return (await rows<{ kind: string }>("select kind from public.points_ledger where redemption_id = $1 order by created_at, id", [id])).map((e) => e.kind);
  }

  beforeAll(async () => {
    db = await createDatabase();
    // Safe to apply twice.
    await db.exec(MIGRATION.sql);
    await db.query(`insert into public.prizes (id, type, category, name, point_cost, is_published) values ($1, 'custom', 'experiences', 'Team lunch', 100, true)`, [PRIZE(1)]);
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, point_cost, is_published) values ($1, 'donation', 'give_back', 'Donate to a food bank', 'Example Food Bank', 50, true)`,
      [PRIZE(2)],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee card', 'Corner Coffee', true)`,
      [PRIZE(3)],
    );
    await db.query(`insert into public.prize_denominations (id, prize_id, value_cents, point_cost, is_active) values ($1, $2, 1000, 100, true)`, [OPT(1), PRIZE(3)]);
    await db.query("insert into public.people (id, email, display_name) values ($1, 'alice.adams@example.com', 'Alice')", [ALICE]);
    await asService();
    await db.query("select public.adjust_points($1, 5000, 'test credit', $2)", [ALICE, admin]);
  }, 60_000);

  afterAll(async () => db?.close());

  it("an approved custom prize ends delivered in one call, spending the held points once", async () => {
    const id = await approved(PRIZE(1));
    const done = await redeem(id, " RECEIPT-42 ");
    expect(done).toMatchObject({ status: "delivered", provider_ref: "RECEIPT-42" });
    expect(done.ordered_at).not.toBeNull();
    expect(done.delivered_at).not.toBeNull();
    expect(await ledger(id)).toEqual(["hold", "spend"]);
  });

  it("a repeat (double click, second tab) changes nothing, spends nothing more, and says so", async () => {
    const id = await approved(PRIZE(1));
    const first = await redeemCall(id);
    const again = await redeemCall(id);
    expect(first.redeemed).toBe(true);
    expect(again.redeemed).toBe(false);
    expect(again.redemption).toEqual(first.redemption);
    expect(await ledger(id)).toEqual(["hold", "spend"]);
  });

  it("works for donations, and finishes an older request that was already marked ordered", async () => {
    expect((await redeem(await approved(PRIZE(2)))).status).toBe("delivered");
    const old = await approved(PRIZE(1));
    await asService();
    await db.query("select public.transition_redemption($1, 'ordered', $2, null, null, null, null)", [old, admin]);
    expect((await redeem(old)).status).toBe("delivered");
    expect(await ledger(old)).toEqual(["hold", "spend"]);
  });

  it("refuses gift cards (they keep their own steps), requests not yet approved, and declined ones", async () => {
    const card = await approved(PRIZE(3), OPT(1));
    await expect(redeem(card)).rejects.toThrow(/Only custom prizes and donations are marked redeemed in one step/);
    expect(await ledger(card)).toEqual(["hold"]);

    await aMinuteLater();
    await asService();
    const [requested] = await rows<{ id: string }>("select (public.request_redemption($1, $2, null, null, null)).id as id", [ALICE, PRIZE(2)]);
    await expect(redeem(requested!.id)).rejects.toThrow(/Only approved requests can be marked redeemed \(this one is requested\)/);
    await asService();
    await db.query("select public.transition_redemption($1, 'declined', $2, null, null, null, null)", [requested!.id, admin]);
    await expect(redeem(requested!.id)).rejects.toThrow(/this one is declined/);
    expect(await ledger(requested!.id)).toEqual(["hold", "release"]);
  });

  it("all or nothing: if the second step fails, the spend is rolled back too", async () => {
    const id = await approved(PRIZE(1));
    await actAsSuperuser(db);
    // A guard that refuses the final step, to prove both steps share one transaction.
    await db.exec(`
      create function public.test_block_delivered() returns trigger language plpgsql as $$
      begin if new.status = 'delivered' then raise exception 'blocked for the test'; end if; return new; end $$;
      create trigger test_block_delivered before update on public.redemptions for each row execute function public.test_block_delivered();
    `);
    try {
      await expect(redeem(id)).rejects.toThrow(/blocked for the test/);
      expect(await ledger(id)).toEqual(["hold"]);
      await actAsSuperuser(db);
      expect((await rows<{ status: string }>("select status from public.redemptions where id = $1", [id]))[0]!.status).toBe("approved");
    } finally {
      await actAsSuperuser(db);
      await db.exec("drop trigger test_block_delivered on public.redemptions; drop function public.test_block_delivered();");
    }
  });

  it("signed-in users (even admins) can't call it directly; only the server's service role can", async () => {
    const id = await approved(PRIZE(1));
    await actAs(db, admin);
    await expect(db.query("select public.redeem_redemption($1, $2, null)", [id, admin])).rejects.toThrow(/permission denied/);
    expect(await ledger(id)).toEqual(["hold"]);
  });
});
