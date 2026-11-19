import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const P = (n: number) => `79500000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const PRIZE = "79510000-0000-4000-8000-000000000001";
const ANY = "79510000-0000-4000-8000-000000000002";
const KEY = (n: number) => `slack-pg-key-${n.toString().padStart(10, "0")}`;
const ADMIN = "avweinreb@autumnlakemarketing.com";

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * Two admins clicking Approve / Decline on the same request at the same moment (each on its own
 * connection, so they really wait on the row lock): exactly one acts, one refund or none.
 */
describe.skipIf(!TEST_DATABASE_URL)("Slack approvals under real concurrency (Postgres, many connections)", () => {
  let db: TestDatabase;
  let next = 0;
  let keys = 0;

  async function person(points: number): Promise<string> {
    const id = P((next += 1));
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, $4)", [id, `UAP${next}`, `ap.person${next}@example.com`, `Person ${next}`]);
    await db.service("select public.adjust_points($1, $2, 'test credit', $3)", [id, points, ADMIN]);
    return id;
  }
  async function request(personId: string, prize = PRIZE, amount: string | null = null): Promise<string> {
    keys += 1;
    const res = await db.service<{ r: { redemption: { id: string } } }>("select public.kudos_request_redemption($1, $2, null, null, null, $3, $4) as r", [personId, prize, KEY(keys), amount]);
    return res.rows[0]!.r.redemption.id;
  }
  const act = (id: string, action: string, actor: string) =>
    db.service<{ r: { acted: boolean; redemption: { status: string; decided_by: string } } }>("select public.kudos_act_on_redemption($1, $2, $3) as r", [id, action, actor]).then((r) => r.rows[0]!.r);
  const ledger = async (id: string) =>
    (await db.service<{ kind: string }>("select kind from public.points_ledger where redemption_id = $1 order by kind", [id])).rows.map((r) => r.kind);
  const stock = async () => (await db.service<{ stock: number }>("select stock from public.prizes where id = $1", [PRIZE])).rows[0]!.stock;

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.service("update public.settings set points_enabled = true, dollars_per_point = 0.10");
    await db.service("insert into public.prizes (id, type, category, name, point_cost, stock, is_published) values ($1, 'custom', 'experiences', 'Team lunch', 100, 50, true)", [PRIZE]);
    await db.service(
      `insert into public.prizes (id, type, category, name, brand, is_published, amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id)
       values ($1, 'gift_card', 'gift_cards', 'Any card', 'Example', true, 'any', 500, 10000, 'ANYC0001')`,
      [ANY],
    );
  }, 120_000);
  afterAll(async () => db?.close());

  it("Approve and Decline at once: exactly one acts; the other sees the result", async () => {
    for (let round = 0; round < 5; round++) {
      const who = await person(1000);
      const id = await request(who);
      const results = await Promise.all([act(id, "approve", "head@example.com"), act(id, "decline", "boss@example.com")]);
      expect(results.filter((r) => r.acted)).toHaveLength(1);
      const winner = results.find((r) => r.acted)!;
      const loser = results.find((r) => !r.acted)!;
      // The second one waited on the row lock and then read the first one's result.
      expect(loser.redemption.status).toBe(winner.redemption.status);
      expect(loser.redemption.decided_by).toBe(winner.redemption.decided_by);
      expect(await ledger(id)).toEqual(winner.redemption.status === "declined" ? ["hold", "release"] : ["hold"]);
    }
  });

  it("many Declines at once refund once and return one unit of stock", async () => {
    const who = await person(1000);
    const before = await stock();
    const id = await request(who);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => act(id, "decline", `admin${i}@example.com`)));
    expect(results.filter((r) => r.acted)).toHaveLength(1);
    expect(await ledger(id)).toEqual(["hold", "release"]);
    expect(await stock()).toBe(before);
  });

  it("the requester cancelling while an admin approves: one wins, the points come back at most once", async () => {
    for (let round = 0; round < 5; round++) {
      const who = await person(1000);
      const id = await request(who);
      const [approved, cancelled] = await Promise.all([
        act(id, "approve", "head@example.com"),
        db.service<{ r: { cancelled: boolean } }>("select public.kudos_cancel_redemption_for($1, $2) as r", [id, who]).then((r) => r.rows[0]!.r),
      ]);
      expect(Number(approved.acted) + Number(cancelled.cancelled)).toBe(1);
      expect(await ledger(id)).toEqual(cancelled.cancelled ? ["hold", "release"] : ["hold"]);
    }
  });

  it("the same custom-amount checkout sent twice at once makes one redemption and one hold", async () => {
    const who = await person(1000);
    keys += 1;
    const key = KEY(keys);
    const place = () => db.service<{ r: { created: boolean; redemption: { id: string; points: number } } }>("select public.kudos_request_redemption($1, $2, null, null, null, $3, 25) as r", [who, ANY, key]).then((r) => r.rows[0]!.r);
    const results = await Promise.all([place(), place(), place()]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.redemption.id)).size).toBe(1);
    expect(results[0]!.redemption.points).toBe(250);
    expect(await ledger(results[0]!.redemption.id)).toEqual(["hold"]);
  });

  it("two low-balance readings at once alert once", async () => {
    await db.service("update public.settings set low_balance_threshold = 100, low_balance_alerted_at = null");
    const results = await Promise.all(Array.from({ length: 5 }, () => db.service<{ r: string }>("select public.kudos_low_balance_check(10) ->> 'result' as r").then((r) => r.rows[0]!.r)));
    expect(results.filter((r) => r === "alert")).toHaveLength(1);
    expect(results.filter((r) => r === "below")).toHaveLength(4);
  });
});
