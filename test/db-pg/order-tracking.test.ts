import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DELIVERY_JSON, TOKEN } from "../delivery";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const id = (n: number) => `8b000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const GIFT = id(1);
const LUNCH = id(2);

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * The Order queue with everyone clicking at once, each on their own connection so they really wait on
 * the order's row lock: one claim, one purchase, one spend, one DM, one saved address, no deadlock.
 */
describe.skipIf(!TEST_DATABASE_URL)("order tracking under real concurrency (Postgres, many connections)", () => {
  let db: TestDatabase;
  let n = 100;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a function's jsonb answer
  const call = async (text: string, params: unknown[] = []): Promise<any> => (await db.service<{ r: unknown }>(`select ${text} as r`, params)).rows[0]!.r;
  const buyer = (i: number) => `buyer${i}@example.com`;
  async function person(points = 5000): Promise<string> {
    const who = id((n += 1));
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, 'Pat')", [who, `UOT${n}`, `ot${n}@example.com`]);
    await db.service("select public.adjust_points($1, $2, 'test credit', 't@example.com')", [who, points]);
    return who;
  }
  const place = (who: string, prize: string, line1: string, save = false) =>
    call("public.kudos_place_redemption($1, $2, null, null, $3::jsonb, $4, null, null, $5)", [who, prize, JSON.stringify({ ...DELIVERY_JSON, line1 }), `order-tracking-pg-${(n += 1)}`, save]);
  async function approved(): Promise<string> {
    const { redemption } = await place(await person(), GIFT, "1 Example Street");
    await call("public.kudos_act_on_redemption($1, 'approve', 'a@example.com')", [redemption.id]);
    return redemption.id;
  }
  const claim = (order: string, i: number) => call("public.kudos_claim_order('request', $1, $2, null)", [order, buyer(i)]);
  const buy = (order: string, i: number, number = "A-1") => call("public.kudos_record_purchase('request', $1, 'Shop', $2, 100, false, $3, $4)", [order, number, TOKEN((n += 1)), buyer(i)]);
  const settle = async <T,>(work: Promise<T>[]) => {
    const done = await Promise.allSettled(work);
    return { ok: done.flatMap((d) => (d.status === "fulfilled" ? [d.value] : [])), errors: done.flatMap((d) => (d.status === "rejected" ? [String((d.reason as Error).message)] : [])) };
  };
  const count = async (sql: string, params: unknown[]) => (await db.service<{ c: number }>(`select count(*)::int as c from ${sql}`, params)).rows[0]!.c;

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.service("insert into public.prizes (id, type, category, name, brand, point_cost, is_published) values ($1, 'premium_gift', 'premium_gifts', 'Tumbler', 'Example', 100, true), ($2, 'premium_gift', 'premium_gifts', 'Mug', 'Example', 50, true)", [GIFT, LUNCH]);
  }, 120_000);
  afterAll(async () => db?.close());

  it("eight people claim at once: exactly one gets it and the rest are told who", async () => {
    for (let round = 0; round < 5; round++) {
      const order = await approved();
      const { ok, errors } = await settle(Array.from({ length: 8 }, (_, i) => claim(order, i)));
      expect(errors).toEqual([]);
      const winner = ok.filter((r) => r.claimed);
      expect(winner).toHaveLength(1);
      for (const r of ok) expect(r.claim.claimed_by).toBe(winner[0].claim.claimed_by);
      expect(await count("public.kudos_order_claims where redemption_id = $1 and released_at is null", [order])).toBe(1);
    }
  });

  it("the claimant recording it many times at once: one purchase, one spend, one status link", async () => {
    const order = await approved();
    await claim(order, 1);
    const { ok, errors } = await settle(Array.from({ length: 8 }, (_, i) => buy(order, 1, `A-${i}`)));
    expect(errors).toEqual([]);
    expect(ok.filter((r) => r.ordered)).toHaveLength(1);
    expect(new Set(ok.map((r) => r.order.order_number)).size).toBe(1);
    expect(await count("public.points_ledger where redemption_id = $1 and kind = 'spend'", [order])).toBe(1);
    expect(await count("public.kudos_status_links where redemption_id = $1 and revoked_at is null", [order])).toBe(1);
  });

  it("claim against decline, and purchase against release: one wins, never both", async () => {
    for (let round = 0; round < 6; round++) {
      const order = await approved();
      await settle([claim(order, 1), db.service("select * from public.transition_redemption($1, 'declined', 'a', null, null, null, null)", [order])]);
      const [row] = (await db.service<{ status: string }>("select status from public.redemptions where id = $1", [order])).rows;
      const claims = await count("public.kudos_order_claims where redemption_id = $1 and released_at is null", [order]);
      expect([row!.status, claims]).toEqual(row!.status === "declined" ? ["declined", 0] : ["approved", 1]);

      const other = await approved();
      await claim(other, 1);
      await settle([buy(other, 1), call("public.kudos_release_order('request', $1, $2, false, true)", [other, buyer(1)])]);
      const bought = await count("public.gift_orders where redemption_id = $1", [other]);
      expect(await count("public.kudos_order_claims where redemption_id = $1 and released_at is null", [other])).toBe(bought);
      expect(await count("public.points_ledger where redemption_id = $1 and kind = 'spend'", [other])).toBe(bought);
    }
  });

  it("a claim against the recipient changing the address: the buyer sees the address it was bought for", async () => {
    for (let round = 0; round < 6; round++) {
      const who = await person();
      const make = async () => (await call("public.kudos_create_direct_gift($1, $2, $3::jsonb, null, 'a@example.com', null, $4)", [who, GIFT, JSON.stringify(DELIVERY_JSON), `order-tracking-pg-${(n += 1)}`])).gift.id as string;
      const gift = await make();
      const [claimed, moved] = await Promise.all([
        call("public.kudos_claim_order('direct', $1, $2, null)", [gift, buyer(1)]),
        call("public.kudos_confirm_gift_delivery($1, $2, $3::jsonb, false)", [gift, who, JSON.stringify({ ...DELIVERY_JSON, line1: "2 Moved Street" })]),
      ]);
      expect(claimed.claimed).toBe(true);
      const [row] = (await db.service<{ ship_line1: string }>("select ship_line1 from public.direct_gifts where id = $1", [gift])).rows;
      expect(row!.ship_line1).toBe(moved.confirmed ? "2 Moved Street" : DELIVERY_JSON.line1);
    }
  });

  it("two first orders at once save one address, whole, from one of them", async () => {
    for (let round = 0; round < 5; round++) {
      const who = await person();
      const { ok, errors } = await settle([place(who, GIFT, "1 First Street"), place(who, LUNCH, "2 Second Street")]);
      expect(errors).toEqual([]);
      expect(ok.filter((r) => r.address_saved)).toHaveLength(1);
      const saved = (await db.service<{ ship_line1: string }>("select ship_line1 from public.kudos_saved_addresses where person_id = $1", [who])).rows;
      expect(saved).toEqual([{ ship_line1: ok.find((r) => r.address_saved).redemption.ship_line1 }]);
    }
  });

  it("a stage's DM is taken by one of many; so is its retry", async () => {
    const order = await approved();
    await claim(order, 1);
    await buy(order, 1);
    const take = (retry: boolean) => Promise.all(Array.from({ length: 8 }, () => call("public.kudos_claim_order_dm('request', $1, 'ordered', $2)", [order, retry])));
    const first = (await take(false)).filter(Boolean);
    expect(first).toHaveLength(1);
    await call("public.kudos_finish_order_dm($1, 'no')", [first[0]]);
    expect((await take(true)).filter(Boolean)).toHaveLength(1);
  });

  it("address checks at once don't go past the limit", async () => {
    const answers = await Promise.all(Array.from({ length: 10 }, () => call("public.kudos_start_address_check('person:busy', true, 3, 100)")));
    expect(answers.filter((a) => a.google)).toHaveLength(3);
  });
});
