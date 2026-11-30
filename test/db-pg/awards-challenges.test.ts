import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const P = (n: number) => `84000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const TZ = "Asia/Hebron";

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * Spot awards and challenges on a real Postgres (CI's postgres:16 service), every call on its own
 * connection: gives racing for the last of a period's budget make exactly as many grants as are
 * left (the award row is locked); two admins approving one claim at once pay one reward (the claim
 * row is locked; the other gets acted = false with who acted); one person's claims racing for a
 * one-claim challenge make one claim; gives, claims, reviews and hand adjustments at once never
 * deadlock; an end waits for a claim being saved.
 */
describe.skipIf(!TEST_DATABASE_URL)("awards and challenges (Postgres, many connections)", () => {
  let db: TestDatabase;
  let next = 0;
  let keys = 0;
  const key = () => `race-key-${(keys += 1).toString().padStart(8, "0")}`;

  async function person(role: "member" | "admin" | "super_admin" = "member"): Promise<string> {
    const id = P((next += 1));
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, $4)", [id, `UAW${next}`, `aw.person${next}@example.com`, `Person ${next}`]);
    if (role !== "member") await db.service("insert into public.people_giving_settings (person_id, role) values ($1, $2)", [id, role]);
    return id;
  }

  async function award(budget: number | null, givers: string[] = []): Promise<string> {
    const p = { name: `Race award ${(next += 1)}`, emoji: "", description: "", points: 20, budgetCount: budget, period: "quarterly", active: true, giverIds: givers };
    return (await db.service<{ id: string }>("select public.kudos_save_award(null, $1::jsonb) as id", [JSON.stringify(p)])).rows[0]!.id;
  }

  function give(awardId: string, giver: string, recipient: string, k = key(), client?: pg.PoolClient) {
    const sql = "select public.kudos_give_award($1, $2, $3, 'Thanks for the launch', $4, $5) as r";
    type Row = { r: { given: boolean; budgetLeft: number | null; grant: { id: string } } };
    return (client ? client.query<Row>(sql, [awardId, giver, recipient, k, TZ]) : db.service<Row>(sql, [awardId, giver, recipient, k, TZ])).then((res) => res.rows[0]!.r);
  }

  async function liveChallenge(over: Record<string, unknown> = {}): Promise<string> {
    const p = { title: `Race challenge ${(next += 1)}`, description: "", points: 15, evidence: "none", evidencePrompt: "", audience: "everyone", maxClaimsPerPerson: 1, announce: false, postCompletions: false, ...over };
    const id = (await db.service<{ id: string }>("select public.kudos_save_challenge(null, $1::jsonb) as id", [JSON.stringify(p)])).rows[0]!.id;
    await db.service("select public.kudos_set_challenge_status($1, 'live')", [id]);
    return id;
  }

  function claim(challengeId: string, personId: string, k = key(), client?: pg.PoolClient) {
    const sql = "select public.kudos_submit_challenge_claim($1, $2, 'Done', null, null, null, $3) as r";
    type Row = { r: { submitted: boolean; claim: { id: string } } };
    return (client ? client.query<Row>(sql, [challengeId, personId, k]) : db.service<Row>(sql, [challengeId, personId, k])).then((res) => res.rows[0]!.r);
  }

  function review(claimId: string, admin: string, decision: "approve" | "reject", note: string | null = null) {
    type Row = { r: { acted: boolean; claim: { status: string; reviewed_by_person_id: string } } };
    return db.service<Row>("select public.kudos_review_challenge_claim($1, $2, $3, $4) as r", [claimId, admin, decision, note]).then((res) => res.rows[0]!.r);
  }

  const count = async (text: string, params: unknown[] = []) => (await db.service<{ n: number }>(text, params)).rows[0]!.n;

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.service("update public.settings set points_enabled = true");
  }, 120_000);
  afterAll(async () => db?.close());

  it("8 gives at once for the last award of the period: exactly one is given, one reward, the rest are refused", async () => {
    const [admin, giver] = [await person("admin"), await person()];
    const id = await award(1, [giver]);
    const recipients = await Promise.all(Array.from({ length: 8 }, () => person()));
    const results = await Promise.allSettled(recipients.map((r, i) => give(id, i % 2 ? admin : giver, r)));
    const given = results.filter((r) => r.status === "fulfilled");
    expect(given).toHaveLength(1);
    expect((given[0] as PromiseFulfilledResult<{ given: boolean; budgetLeft: number }>).value).toMatchObject({ given: true, budgetLeft: 0 });
    for (const r of results.filter((x) => x.status === "rejected")) expect(String((r as PromiseRejectedResult).reason)).toMatch(/No Race award \d+ awards left this quarter/);
    expect(await count("select count(*)::int as n from public.kudos_award_grants where award_id = $1", [id])).toBe(1);
    expect(await count("select count(*)::int as n from public.points_ledger l join public.kudos_award_grants g on g.id = l.source_id where l.kind = 'reward' and l.source = 'award' and g.award_id = $1", [id])).toBe(1);
  });

  it("12 gives at once with 3 left: exactly 3 grants; the same form sent 4 times at once gives once", async () => {
    const admin = await person("admin");
    const id = await award(3);
    const recipients = await Promise.all(Array.from({ length: 12 }, () => person()));
    const results = await Promise.allSettled(recipients.map((r) => give(id, admin, r)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(await count("select count(*)::int as n from public.kudos_award_grants where award_id = $1", [id])).toBe(3);

    const other = await award(null);
    const target = await person();
    const same = await Promise.all(Array.from({ length: 4 }, () => give(other, admin, target, "same-form-key-0001")));
    expect(same.filter((r) => r.given)).toHaveLength(1);
    expect(new Set(same.map((r) => r.grant.id)).size).toBe(1);
    expect(await count("select count(*)::int as n from public.points_ledger where kind = 'reward' and source = 'award' and person_id = $1", [target])).toBe(1);
  });

  it("two admins approving one claim at once: one acts, the other is told who did; one reward", async () => {
    const [a, b, claimant] = [await person("admin"), await person("super_admin"), await person()];
    const challenge = await liveChallenge();
    const x = (await claim(challenge, claimant)).claim.id;
    const results = await Promise.all([review(x, a, "approve"), review(x, b, "approve"), review(x, a, "reject", "No"), review(x, b, "approve")]);
    const acted = results.filter((r) => r.acted);
    expect(acted).toHaveLength(1);
    const winner = acted[0]!.claim.reviewed_by_person_id;
    for (const r of results.filter((y) => !y.acted)) expect(r.claim.reviewed_by_person_id).toBe(winner);
    const rewards = await count("select count(*)::int as n from public.points_ledger where kind = 'reward' and source = 'challenge' and source_id = $1", [x]);
    expect(rewards).toBe(acted[0]!.claim.status === "approved" ? 1 : 0);
    expect(await count("select count(*)::int as n from public.points_ledger where kind = 'reward' and source = 'challenge' and source_id = $1", [x])).toBeLessThanOrEqual(1);
  });

  it("one person's 6 claims at once on a one-claim challenge: one claim", async () => {
    const me = await person();
    const challenge = await liveChallenge();
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => claim(challenge, me)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results.filter((x) => x.status === "rejected")) expect(String((r as PromiseRejectedResult).reason)).toMatch(/already claimed/);
    expect(await count("select count(*)::int as n from public.kudos_challenge_claims where challenge_id = $1 and person_id = $2", [challenge, me])).toBe(1);
  });

  it("gives, claims, reviews and hand adjustments for the same people at once never deadlock", async () => {
    const admin = await person("admin");
    const people = await Promise.all(Array.from({ length: 5 }, () => person()));
    const id = await award(null);
    const challenge = await liveChallenge({ maxClaimsPerPerson: 3 });
    const claims = await Promise.all(people.map((p) => claim(challenge, p)));
    const results = await Promise.allSettled([
      ...people.map((p) => give(id, admin, p)),
      ...people.map((p) => claim(challenge, p)),
      ...claims.map((c) => review(c.claim.id, admin, "approve")),
      ...people.map((p) => db.service("select public.adjust_points($1, 5, 'Race test', 'test')", [p])),
    ]);
    expect(results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason))).toEqual([]);
    for (const p of people) expect(await count("select public.points_available($1) as n", [p])).toBe(20 + 15 + 5);
  });

  it("ending a challenge waits for a claim being saved; nothing lands after the end", async () => {
    const [a, b] = [await person(), await person()];
    const challenge = await liveChallenge();
    const writer = await db.connect();
    try {
      await writer.query("begin");
      expect((await claim(challenge, a, key(), writer)).submitted).toBe(true);
      let ended: boolean | null = null;
      const ending = db.service<{ r: { changed: boolean } }>("select public.kudos_set_challenge_status($1, 'ended') as r", [challenge]).then((r) => (ended = r.rows[0]!.r.changed));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(ended).toBeNull();
      await writer.query("commit");
      await ending;
      expect(ended).toBe(true);
    } finally {
      writer.release();
    }
    expect(await count("select count(*)::int as n from public.kudos_challenge_claims where challenge_id = $1", [challenge])).toBe(1);
    await expect(claim(challenge, b)).rejects.toThrow(/isn't open for claims/);
  });
});
