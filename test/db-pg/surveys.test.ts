import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const P = (n: number) => `83000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * Surveys on a real Postgres (CI's postgres:16 service), every call on its own connection: a
 * double submit at once makes one completion, one response and one reward; a close waits for an
 * answer being saved and nothing lands after it; signed-in members never read responses and
 * admins never select anonymous rows (RLS as real sessions).
 */
describe.skipIf(!TEST_DATABASE_URL)("surveys (Postgres, many connections)", () => {
  let db: TestDatabase;
  let next = 0;
  let users = 0;

  async function person(): Promise<string> {
    const id = P((next += 1));
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, $4)", [id, `USV${next}`, `sv.person${next}@example.com`, `Person ${next}`]);
    return id;
  }

  /** A live survey with an open round; its question ids by type. */
  async function liveRound(over: Record<string, unknown> = {}) {
    const p = {
      kind: "custom",
      title: "Race check",
      anonymity: "anonymous",
      audience: "everyone",
      closeAfterDays: 7,
      rewardPoints: 25,
      questions: [
        { type: "enps", prompt: "Recommend?", options: [], required: true, category: null },
        { type: "text", prompt: "Anything else?", options: [], required: false, category: null },
      ],
      ...over,
    };
    const surveyId = (await db.service<{ id: string }>("select public.kudos_save_survey(null, $1::jsonb) as id", [JSON.stringify(p)])).rows[0]!.id;
    await db.service("select public.kudos_set_survey_status($1, 'live')", [surveyId]);
    const roundId = (
      await db.service<{ id: string }>(
        "insert into public.kudos_survey_rounds (survey_id, round_key, opens_at, closes_at) values ($1, 'once', now() - interval '1 minute', now() + interval '7 days') returning id",
        [surveyId],
      )
    ).rows[0]!.id;
    const qs = (await db.service<{ id: string; type: string }>("select id, type from public.kudos_survey_questions where survey_id = $1", [surveyId])).rows;
    return { surveyId, roundId, q: Object.fromEntries(qs.map((x) => [x.type, x.id])) as Record<string, string> };
  }

  async function submit(roundId: string, personId: string, answers: Record<string, unknown>, key: string, client?: pg.PoolClient) {
    const sql = "select public.kudos_submit_survey_response($1, $2, $3::jsonb, $4) as r";
    const params = [roundId, personId, JSON.stringify(answers), key];
    type Row = { r: { submitted: boolean; rewardPoints: number } };
    const res = client ? await client.query<Row>(sql, params) : await db.service<Row>(sql, params);
    return res.rows[0]!.r;
  }
  const count = async (text: string, params: unknown[] = []) => (await db.service<{ n: number }>(text, params)).rows[0]!.n;

  /** A connection signed in as `email` (Google), like a PostgREST request with that user's JWT. */
  async function signedIn(email: string): Promise<pg.PoolClient> {
    const client = await db.pool.connect();
    const id = `99999999-0000-4000-8000-${(users += 1).toString().padStart(12, "0")}`;
    await client.query("reset role");
    await client.query("insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values ($1, $2, now(), $3)", [id, email, JSON.stringify({ provider: "google", providers: ["google"] })]);
    await client.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    await client.query("set role authenticated");
    return client;
  }

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.service("update public.settings set points_enabled = true, surveys_enabled = true, survey_min_responses = 3");
  }, 120_000);
  afterAll(async () => db?.close());

  it("8 submits at once by one person: one completion, one response, one reward", async () => {
    const { roundId, q } = await liveRound();
    const me = await person();
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => submit(roundId, me, { [q.enps!]: 9 }, `race-key-${i}-abcdef`)));
    expect(results.filter((r) => r.submitted)).toEqual([{ submitted: true, rewardPoints: 25 }]);
    expect(results.filter((r) => !r.submitted)).toHaveLength(7);
    expect(await count("select count(*)::int as n from public.kudos_survey_completions where round_id = $1", [roundId])).toBe(1);
    expect(await count("select count(*)::int as n from public.kudos_survey_responses where round_id = $1", [roundId])).toBe(1);
    expect(await count("select count(*)::int as n from public.points_ledger where kind = 'reward' and source_id = $1", [roundId])).toBe(1);
    expect(await count("select public.points_available($1) as n", [me])).toBe(25);
  });

  it("many people at once each get their one answer and reward, with no deadlock against a hand adjustment", async () => {
    const { roundId, q } = await liveRound({ rewardPoints: 10 });
    const people = await Promise.all(Array.from({ length: 6 }, () => person()));
    const results = await Promise.allSettled([
      ...people.flatMap((p, i) => [submit(roundId, p, { [q.enps!]: i }, `many-key-${i}-a-xyz`), submit(roundId, p, { [q.enps!]: i }, `many-key-${i}-b-xyz`)]),
      ...people.map((p) => db.service("select public.adjust_points($1, 5, 'Race test', 'test')", [p])),
    ]);
    expect(results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason))).toEqual([]);
    expect(await count("select count(*)::int as n from public.kudos_survey_responses where round_id = $1", [roundId])).toBe(6);
    expect(await count("select count(*)::int as n from public.points_ledger where kind = 'reward' and source_id = $1", [roundId])).toBe(6);
    for (const p of people) expect(await count("select public.points_available($1) as n", [p])).toBe(15);
  });

  it("closing waits for an answer being saved, and nothing lands after the close", async () => {
    const { roundId, q } = await liveRound();
    const [a, b] = [await person(), await person()];
    const writer = await db.connect();
    try {
      await writer.query("begin");
      expect(await submit(roundId, a, { [q.enps!]: 7 }, "slow-key-123456", writer)).toEqual({ submitted: true, rewardPoints: 25 });
      let closed: boolean | null = null;
      const closing = db.service<{ c: boolean }>("select public.kudos_close_survey_round($1) as c", [roundId]).then((r) => (closed = r.rows[0]!.c));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(closed).toBeNull();
      await writer.query("commit");
      await closing;
      expect(closed).toBe(true);
    } finally {
      writer.release();
    }
    expect(await count("select count(*)::int as n from public.kudos_survey_responses where round_id = $1", [roundId])).toBe(1);
    await expect(submit(roundId, b, { [q.enps!]: 7 }, "late-key-123456")).rejects.toThrow(/has closed/);
  });

  it("a save of the questions waits for an answer being saved, then refuses (someone answered)", async () => {
    const { surveyId, roundId, q } = await liveRound({ title: "Lock check" });
    const me = await person();
    const writer = await db.connect();
    let saved: "saved" | "refused" | null = null;
    try {
      await writer.query("begin");
      await submit(roundId, me, { [q.enps!]: 6 }, "lock-key-1234567", writer);
      const p = { kind: "custom", title: "Lock check", anonymity: "anonymous", audience: "everyone", closeAfterDays: 7, questions: [{ type: "text", prompt: "New question", options: [], required: false, category: null }] };
      const saving = db
        .service("select public.kudos_save_survey($1, $2::jsonb)", [surveyId, JSON.stringify(p)])
        .then(() => (saved = "saved"), (error: Error) => (saved = /questions can't change/.test(error.message) ? "refused" : "saved"));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(saved).toBeNull();
      await writer.query("commit");
      await saving;
    } finally {
      writer.release();
    }
    expect(saved).toBe("refused");
    expect(await count("select count(*)::int as n from public.kudos_survey_questions where survey_id = $1 and type = 'enps'", [surveyId])).toBe(1);
  });

  it("RLS: members never read responses or answers, nor run the submit; admins never select anonymous rows, but read attributed ones", async () => {
    const anon = await liveRound();
    const attr = await liveRound({ anonymity: "attributed", title: "Attributed" });
    const member = await person();
    const email = `sv.person${next}@example.com`;
    await db.service("insert into public.kudos_survey_invites (round_id, person_id) values ($1, $2)", [anon.roundId, member]);
    await submit(anon.roundId, member, { [anon.q.enps!]: 3, [anon.q.text!]: "private words" }, "rls-key-1234567");
    await submit(attr.roundId, member, { [attr.q.enps!]: 10 }, "rls-key-7654321");

    const asMember = await signedIn(email);
    try {
      expect((await asMember.query("select * from public.kudos_survey_responses")).rows).toEqual([]);
      expect((await asMember.query("select * from public.kudos_survey_answers")).rows).toEqual([]);
      expect((await asMember.query("select person_id from public.kudos_survey_completions")).rows).toEqual([{ person_id: member }, { person_id: member }]);
      await expect(asMember.query("select public.kudos_submit_survey_response($1, $2, '{}'::jsonb, 'some-key-123456')", [anon.roundId, member])).rejects.toThrow(/permission denied/);
      await expect(asMember.query("select public.kudos_survey_results($1)", [anon.roundId])).rejects.toThrow(/Only Kudos admins/);
    } finally {
      asMember.release(true);
    }

    const asOwner = await signedIn(ADMIN_EMAILS[0]!);
    try {
      const rows = (await asOwner.query<{ round_id: string; person_id: string }>("select round_id, person_id from public.kudos_survey_responses order by round_id")).rows;
      expect(rows.every((r) => r.person_id !== null)).toBe(true);
      expect(rows.map((r) => r.round_id)).not.toContain(anon.roundId);
      expect(rows.map((r) => r.round_id)).toContain(attr.roundId);
      const answers = (await asOwner.query<{ text: string | null }>("select a.text from public.kudos_survey_answers a")).rows;
      expect(answers.map((a) => a.text)).not.toContain("private words");
      // Results: the anonymous round is locked while open; the attributed one isn't.
      const locked = (await asOwner.query<{ r: { locked: boolean; reason: string } }>("select public.kudos_survey_results($1) as r", [anon.roundId])).rows[0]!.r;
      expect(locked).toMatchObject({ locked: true, reason: "open" });
      const open = (await asOwner.query<{ r: { locked: boolean; people: { personId: string }[] } }>("select public.kudos_survey_results($1) as r", [attr.roundId])).rows[0]!.r;
      expect(open.locked).toBe(false);
      expect(open.people.map((p) => p.personId)).toEqual([member]);
    } finally {
      asOwner.release(true);
    }
  });
});
