import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const TOKEN = "79600000-0000-4000-8000-000000000001";
const ADMIN = "cs.head@example.com";

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * Scheduled Coach announcements under real concurrency (each call on its own connection, so they
 * really wait on, or skip, each other's row locks): two overlapping cron runs, or a cron run and an
 * admin's Post now, claim a due draft exactly once; a reschedule racing the cron either moves the
 * time before the claim or finds it claimed, never both.
 */
describe.skipIf(!TEST_DATABASE_URL)("scheduled Coach posts under real concurrency (Postgres, many connections)", () => {
  let db: TestDatabase;
  let keys = 0;

  async function dueDraft(): Promise<string> {
    keys += 1;
    const created = await db.service<{ r: { id: string } }>("select public.kudos_coach_create_draft($1, $2::jsonb) as r", [
      TOKEN,
      JSON.stringify({ kind: "announcement", body: `Note ${keys}`, idempotency_key: `pg-sched-${String(keys).padStart(8, "0")}` }),
    ]);
    const id = created.rows[0]!.r.id;
    await db.service("select public.kudos_coach_schedule_post($1, $2, now() + interval '1 hour')", [id, ADMIN]);
    // Only the clock makes a schedule due (the functions refuse a past time): moved back directly.
    await db.service("update public.kudos_coach_drafts set scheduled_for = now() - interval '1 minute' where id = $1", [id]);
    return id;
  }
  const claimDue = async () => (await db.service<{ r: { id: string; attempt: string }[] }>("select public.kudos_coach_claim_scheduled(20) as r")).rows[0]!.r;
  const claimNow = async (id: string, actor: string) => (await db.service<{ r: { claimed: boolean; reason: string | null } }>("select public.kudos_coach_claim_post($1, $2) as r", [id, actor])).rows[0]!.r;
  const stateOf = async (id: string) =>
    (await db.service<{ scheduled_for: Date | null; posting_attempt: string | null; posting_claimed_by: string | null }>("select scheduled_for, posting_attempt, posting_claimed_by from public.kudos_coach_drafts where id = $1", [id])).rows[0]!;

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.service("insert into public.kudos_bot_tokens (id, name, token_prefix, token_hash, scopes, created_by) values ($1, 'Coach', 'kudos_coach_PgSchd', $2, '{read,draft}', $3)", [TOKEN, "f".repeat(64), ADMIN]);
  }, 120_000);
  afterAll(async () => db?.close());

  it("overlapping cron runs: each due draft is claimed by exactly one run", async () => {
    for (let round = 0; round < 5; round++) {
      const ids = [await dueDraft(), await dueDraft(), await dueDraft()];
      const runs = await Promise.all(Array.from({ length: 4 }, () => claimDue()));
      const claimed = runs.flat().map((c) => c.id).filter((id) => ids.includes(id));
      expect(claimed.sort()).toEqual([...ids].sort());
      for (const id of ids) expect((await stateOf(id)).scheduled_for).toBeNull();
    }
  });

  it("a cron run and an admin's Post now at the same moment: exactly one claim", async () => {
    for (let round = 0; round < 8; round++) {
      const id = await dueDraft();
      const [run, click] = await Promise.all([claimDue(), claimNow(id, "boss@example.com")]);
      const cronGot = run.some((c) => c.id === id);
      expect(Number(cronGot) + Number(click.claimed), `round ${round}`).toBe(1);
      if (!click.claimed) expect(click.reason).toBe("busy");
      const s = await stateOf(id);
      expect(s.scheduled_for).toBeNull();
      expect(s.posting_claimed_by).toBe(cronGot ? ADMIN : "boss@example.com");
    }
  });

  it("a reschedule racing the cron: either the new time stands and nothing is claimed, or the claim stands and the reschedule is refused", async () => {
    for (let round = 0; round < 8; round++) {
      const id = await dueDraft();
      const [run, moved] = await Promise.all([
        claimDue(),
        db.service<{ r: { scheduled: boolean; reason: string | null } }>("select public.kudos_coach_reschedule_post($1, 'boss@example.com', now() + interval '2 hours') as r", [id]).then((r) => r.rows[0]!.r),
      ]);
      const cronGot = run.some((c) => c.id === id);
      expect(Number(cronGot) + Number(moved.scheduled), `round ${round}`).toBe(1);
      const s = await stateOf(id);
      if (cronGot) expect(s).toMatchObject({ scheduled_for: null, posting_claimed_by: ADMIN });
      else expect(s).toMatchObject({ posting_attempt: null, posting_claimed_by: null });
    }
  });
});
