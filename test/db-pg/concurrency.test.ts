import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const P = (n: number) => `79000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const KEY = (n: number) => `cccccccc-dddd-4eee-8fff-${n.toString().padStart(12, "0")}`;
const ADMIN = "avweinreb@autumnlakemarketing.com";
const TZ = "Asia/Hebron";

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * Real concurrency (review F15): every call below runs on its own connection at the same time,
 * so they wait on each other's row locks exactly as two Slack requests or two clicks would.
 */
describe.skipIf(!TEST_DATABASE_URL)("points functions under real concurrency (Postgres, many connections)", () => {
  let db: TestDatabase;
  let next = 100;

  async function person(points = 0): Promise<string> {
    const id = P((next += 1));
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, $4)", [id, `UPG${next}`, `pg.person${next}@example.com`, `Person ${next}`]);
    if (points) await db.service("select public.adjust_points($1, $2, 'test credit', $3)", [id, points, ADMIN]);
    return id;
  }
  const give = (from: string, to: string, points: number) =>
    db.service("select (public.create_kudos_with_points($1, $2::uuid[], $3::int[], null, 'thanks!', 'slash_command', null, $4)).id", [from, `{${to}}`, `{${points}}`, TZ]);
  const settle = <T>(calls: Promise<T>[]) => Promise.allSettled(calls);
  const ok = (results: PromiseSettledResult<unknown>[]) => results.filter((r) => r.status === "fulfilled").length;
  const reasons = (results: PromiseSettledResult<unknown>[]) =>
    results.flatMap((r) => (r.status === "rejected" ? [String((r.reason as Error).message)] : []));

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.service("update public.settings set points_enabled = true, monthly_allowance = 100, point_options = '{0,10,25,50}'");
  }, 120_000);
  afterAll(async () => db?.close());

  describe("F8: reciprocal gifts never deadlock", () => {
    it("A→B and B→A inside two open transactions both commit (the old 'for update' lock deadlocked here)", async () => {
      const [a, b, c] = [await person(), await person(), await person()];
      const one = await db.connect();
      const two = await db.connect();
      try {
        await one.query("begin");
        await two.query("begin");
        const kudos = "select (public.create_kudos_with_points($1, $2::uuid[], '{10}'::int[], null, 'thanks!', 'modal', null, $3)).id";
        // Each giver's row is now locked by its own transaction.
        await one.query(kudos, [a, `{${c}}`, TZ]);
        await two.query(kudos, [b, `{${c}}`, TZ]);
        // Now each thanks the other: the ledger row's foreign key needs a key-share lock on the
        // other giver's (locked) row. With "for update" one of these was aborted as a deadlock.
        const results = await settle([one.query(kudos, [a, `{${b}}`, TZ]), two.query(kudos, [b, `{${a}}`, TZ])]);
        expect(reasons(results)).toEqual([]);
        await Promise.all([one.query("commit"), two.query("commit")]);
      } finally {
        // Never hand an aborted transaction back to the pool.
        await Promise.all([one.query("rollback").catch(() => {}), two.query("rollback").catch(() => {})]);
        one.release();
        two.release();
      }
      const gives = await db.service<{ n: number }>("select count(*)::int as n from public.points_ledger where kind = 'give' and giver_id = any ($1::uuid[])", [`{${a},${b}}`]);
      expect(gives.rows[0]!.n).toBe(4);
    });

    it("many reciprocal gifts at once all succeed", async () => {
      const [a, b] = [await person(), await person()];
      const results = await settle(Array.from({ length: 8 }, (_, i) => (i % 2 ? give(a, b, 10) : give(b, a, 10))));
      expect(reasons(results)).toEqual([]);
    });

    it("a give during a bulk change for the same people doesn't deadlock", async () => {
      const [a, b] = [await person(), await person()];
      const results = await settle([
        give(a, b, 10),
        db.service("select count(*) from public.adjust_points_bulk($1::uuid[], 5, 'launch week', $2)", [`{${a},${b}}`, ADMIN]),
        give(b, a, 10),
      ]);
      expect(reasons(results)).toEqual([]);
    });
  });

  it("allowance: 8 gives of 25 at once from a 100-point allowance, exactly 4 succeed", async () => {
    const giver = await person();
    const to = await person();
    const results = await settle(Array.from({ length: 8 }, () => give(giver, to, 25)));
    expect(ok(results)).toBe(4);
    for (const reason of reasons(results)) expect(reason).toMatch(/Not enough points left this month/);
    const used = await db.service<{ n: number }>("select coalesce(sum(amount), 0)::int as n from public.points_ledger where kind = 'give' and giver_id = $1", [giver]);
    expect(used.rows[0]!.n).toBe(100);
  });

  it("checkout: 6 requests at once for different prizes with points for 2, exactly 2 are held", async () => {
    const buyer = await person(200);
    const prizes: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await db.service<{ id: string }>("insert into public.prizes (type, category, name, point_cost, is_published) values ('custom', 'experiences', $1, 100, true) returning id", [`PG prize ${next}-${i}`]);
      prizes.push(res.rows[0]!.id);
    }
    const results = await settle(prizes.map((prize, i) => db.service("select public.request_redemption_once($1, $2, null, null, null, $3)", [buyer, prize, KEY(next * 10 + i)])));
    expect(ok(results)).toBe(2);
    for (const reason of reasons(results)) expect(reason).toMatch(/Not enough points/);
    const held = await db.service<{ n: number }>("select coalesce(sum(amount), 0)::int as n from public.points_ledger where kind = 'hold' and person_id = $1", [buyer]);
    expect(held.rows[0]!.n).toBe(200);
  });

  it("stock: 8 people at once for a prize with 3 left, exactly 3 get one and stock ends at 0", async () => {
    const prize = (await db.service<{ id: string }>("insert into public.prizes (type, category, name, point_cost, stock, is_published) values ('custom', 'experiences', 'PG limited', 10, 3, true) returning id")).rows[0]!.id;
    const buyers = await Promise.all(Array.from({ length: 8 }, () => person(100)));
    const results = await settle(buyers.map((buyer, i) => db.service("select public.request_redemption_once($1, $2, null, null, null, $3)", [buyer, prize, KEY(900 + i)])));
    expect(ok(results)).toBe(3);
    for (const reason of reasons(results)) expect(reason).toMatch(/out of stock/);
    expect((await db.service<{ stock: number }>("select stock from public.prizes where id = $1", [prize])).rows[0]!.stock).toBe(0);
  });

  it("F1: the same Slack request twice at once makes one kudos and one set of points", async () => {
    const [giver, to] = [await person(), await person()];
    const call = () =>
      db.service<{ r: { created: boolean; kudos: { id: string } } }>(
        "select public.create_kudos_once('V0PGVIEW1', $1, $2::uuid[], '{25}'::int[], null, 'thanks!', 'modal', null, $3) as r",
        [giver, `{${to}}`, TZ],
      );
    const results = await Promise.all([call(), call(), call()]);
    const rows = results.map((r) => r.rows[0]!.r);
    expect(rows.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(rows.map((r) => r.kudos.id)).size).toBe(1);
    const gives = await db.service<{ n: number }>("select count(*)::int as n from public.points_ledger where giver_id = $1", [giver]);
    expect(gives.rows[0]!.n).toBe(1);
  });

  it("F12: the same admin form twice at once writes one adjustment", async () => {
    const who = await person();
    const call = () => db.service<{ r: { created: boolean } }>("select public.adjust_points_once($1, $2, 50, 'double click', $3) as r", [KEY(7777), who, ADMIN]);
    const results = await Promise.all([call(), call(), call()]);
    expect(results.filter((r) => r.rows[0]!.r.created)).toHaveLength(1);
    const n = await db.service<{ n: number }>("select count(*)::int as n from public.points_ledger where kind = 'adjust' and person_id = $1", [who]);
    expect(n.rows[0]!.n).toBe(1);
  });

  it("F16: the same Slack user saved from several places at once ends up as one row", async () => {
    const p = JSON.stringify({ slack_user_id: "U0RACE1", email: "race.person@example.com", display_name: "Race", is_active: true, is_bot: false });
    const results = await settle(Array.from({ length: 6 }, () => db.service("select public.upsert_person_from_slack($1::jsonb, true)", [p])));
    expect(reasons(results)).toEqual([]);
    const n = await db.service<{ n: number }>("select count(*)::int as n from public.people where slack_user_id = 'U0RACE1'");
    expect(n.rows[0]!.n).toBe(1);
  });
});
