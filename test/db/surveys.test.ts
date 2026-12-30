/**
 * Surveys in Postgres (PGlite): the migration's shape, the reward ledger kind, saving and
 * launching, the guards (rounds, invites), answering once, the anonymity rules that live in the
 * database (rule 1: an anonymous response has no person or time; rule 2: results stay locked until
 * the round is closed with enough responses; rule 3: the reward row says only round + points) and
 * row level security (members never read responses; nobody signed in selects anonymous rows).
 */
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `8b000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const ALICE = P(1);
const BOB = P(2);
const CARA = P(3);
const DAN = P(4);
const GUEST = P(5);
const BOT = P(6);
const GONE = P(7);
const HEAD = P(8); // admin role
const BOSS = P(9); // super_admin role
const EMAIL: Record<string, string> = {
  [ALICE]: "alice.survey@example.com",
  [BOB]: "bob.survey@example.com",
  [CARA]: "cara.survey@example.com",
  [DAN]: "dan.survey@example.com",
  [HEAD]: "head.survey@example.com",
  [BOSS]: "boss.survey@example.com",
};
const OWNER = PLACEHOLDER_OWNER_EMAILS[0]!;

const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file.includes("kudos_surveys"))!;

describe("surveys migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is the one new migration, named 20261130000100_kudos_surveys.sql, after every other (only the awards and challenges, QR recognition, celebrations and export, security pass, Slack sign-in, Rewards store and kudos types builds' follow it)", () => {
    expect(MIGRATION.file).toBe("20261130000100_kudos_surveys.sql");
    expect(MIGRATIONS.at(-18)!.file).toBe(MIGRATION.file);
    expect(MIGRATIONS.at(-17)!.file).toBe("20261130000200_kudos_awards_challenges.sql");
    expect(MIGRATIONS.at(-16)!.file).toBe("20261130000300_kudos_qr_recognition.sql");
    expect(MIGRATIONS.at(-15)!.file).toBe("20261201000300_kudos_celebrations_export.sql");
    expect(MIGRATIONS.at(-14)!.file).toBe("20261209000100_kudos_security_pass.sql");
    expect(MIGRATIONS.at(-13)!.file).toBe("20261213000100_kudos_slack_signin.sql");
    // Then the Rewards store build's featured flag (one column on public.prizes).
    expect(MIGRATIONS.at(-12)!.file).toBe("20261215000100_kudos_rewards_featured.sql");
    // Then the kudos types and GIFs build's.
    expect(MIGRATIONS.at(-11)!.file).toBe("20261216000100_kudos_types_messages_gifs.sql");
    // Then the admin layout build's (the Rewards manager role, request notifications).
    expect(MIGRATIONS.at(-10)!.file).toBe("20261217000100_kudos_rewards_manager.sql");
    // Then the Kudos Coach connector build's.
    expect(MIGRATIONS.at(-9)!.file).toBe("20261218000100_kudos_coach_connector.sql");
    // Then the scheduled announcements and holiday sets build's.
    expect(MIGRATIONS.at(-8)!.file).toBe("20261220000100_kudos_scheduled_announcements.sql");
    // Then the V1 launch hardening one (policies rewritten with the same conditions, new columns).
    expect(MIGRATIONS.at(-7)!.file).toBe("20261221000100_kudos_v1_launch_hardening.sql");
    // Then the order tracking build's.
    expect(MIGRATIONS.at(-6)!.file).toBe("20261228000100_kudos_order_tracking.sql");
    // Then the store upgrade build's two (product types, more starter shelf gifts).
    expect(MIGRATIONS.at(-5)!.file).toBe("20261229000100_kudos_product_types.sql");
    expect(MIGRATIONS.at(-4)!.file).toBe("20261229000200_kudos_starter_shelf_more.sql");
  });

  it("creates only kudos_* tables and functions; the only others it touches are the ledger's balance functions (same signatures)", () => {
    const tables = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)].map((m) => m[1]!);
    expect(tables.length).toBe(8);
    for (const t of tables) expect(t).toMatch(/^kudos_/);
    const functions = [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\(/gi)].map((m) => m[1]!);
    expect(functions.filter((f) => !f.startsWith("kudos_")).sort()).toEqual(["points_available", "points_balances"]);
    const indexes = [...sql.matchAll(/create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)|create\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)/gi)].map((m) => m[1] ?? m[2]!);
    for (const i of indexes) expect(i).toMatch(/^kudos_/);
    const policies = [...sql.matchAll(/create\s+policy\s+(\w+)/gi)].map((m) => m[1]!);
    for (const p of policies) expect(p).toMatch(/^kudos_/);
    const triggers = [...sql.matchAll(/create\s+trigger\s+(\w+)/gi)].map((m) => m[1]!);
    for (const t of triggers) expect(t).toMatch(/^kudos_/);
  });

  it("is additive: no drops of tables or columns, no deletes, truncates or row updates outside its own tables", () => {
    expect(sql).not.toMatch(/\bdrop\s+(table|column|function|index|view|schema)\b/i);
    expect(sql).not.toMatch(/^\s*truncate\b/im);
    for (const m of sql.matchAll(/\bupdate\s+public\.(\w+)/gi)) expect(m[1]).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/\bdelete\s+from\s+public\.(\w+)/gi)) expect(m[1]).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/\balter\s+table\s+public\.(\w+)/gi)) expect(["settings", "points_ledger"].includes(m[1]!) || m[1]!.startsWith("kudos_")).toBe(true);
    // Constraints it drops are its own, or the ledger's kind check, replaced by name.
    for (const m of sql.matchAll(/drop\s+constraint\s+if\s+exists\s+(\w+)/gi)) expect(m[1] === "points_ledger_kind_check" || m[1]!.startsWith("kudos_")).toBe(true);
    expect(sql).toMatch(/alter table public\.points_ledger drop constraint if exists points_ledger_kind_check;/);
  });

  it("grants nothing to anon, and answering is service role only", () => {
    expect(sql).not.toMatch(/grant[^;]*\bto\b[^;]*\banon\b/i);
    expect(sql).toMatch(/revoke execute on function public\.kudos_submit_survey_response\(uuid, uuid, jsonb, text\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.kudos_submit_survey_response\(uuid, uuid, jsonb, text\) to service_role;/);
  });

  it("never selects the anonymous rows for anyone: the only response / answer policies require person_id", () => {
    expect(sql).toMatch(/create policy kudos_survey_responses_select_attributed on public\.kudos_survey_responses\s+for select to authenticated using \(public\.is_admin\(\) and person_id is not null\);/);
    expect([...sql.matchAll(/create\s+policy\s+\w+\s+on\s+public\.kudos_survey_responses/gi)]).toHaveLength(1);
    expect([...sql.matchAll(/create\s+policy\s+\w+\s+on\s+public\.kudos_survey_answers/gi)]).toHaveLength(1);
  });
});

describe("surveys in Postgres (PGlite)", () => {
  let db: PGlite;

  const asService = async () => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  };
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const rows = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;
  const su = async <T>(text: string, params: unknown[] = []) => {
    await actAsSuperuser(db);
    return rows<T>(text, params);
  };

  const QUESTIONS = [
    { type: "enps", prompt: "How likely are you to recommend working here to a friend?", options: [], required: true, category: null },
    { type: "scale", prompt: "My work gets noticed.", options: [], required: true, category: "Recognition" },
    { type: "single", prompt: "Pick one", options: ["Red", "Blue"], required: false, category: null },
    { type: "multi", prompt: "Pick any", options: ["A", "B", "C"], required: false, category: null },
    { type: "text", prompt: "Anything else?", options: [], required: false, category: null },
  ];

  async function save(id: string | null, p: Record<string, unknown>) {
    return (await one<{ id: string }>("select public.kudos_save_survey($1, $2::jsonb) as id", [id, JSON.stringify(p)])).id;
  }
  const base = (over: Record<string, unknown> = {}) => ({
    kind: "custom",
    title: "Team check",
    intro: "",
    anonymity: "anonymous",
    audience: "everyone",
    closeAfterDays: 7,
    announce: false,
    questions: QUESTIONS,
    ...over,
  });

  /** A live survey with an open round (as the service role), its questions by type and the round id. */
  async function liveRound(over: Record<string, unknown> = {}, opts: { roundKey?: string; personId?: string | null } = {}) {
    await asService();
    const surveyId = await save(null, base(over));
    await one("select public.kudos_set_survey_status($1, 'live')", [surveyId]);
    const qs = await rows<{ id: string; type: string }>("select id, type from public.kudos_survey_questions where survey_id = $1 order by position", [surveyId]);
    const round = await one<{ id: string }>(
      "insert into public.kudos_survey_rounds (survey_id, round_key, person_id, opens_at, closes_at) values ($1, $2, $3, now() - interval '1 hour', now() + interval '7 days') returning id",
      [surveyId, opts.roundKey ?? "once", opts.personId ?? null],
    );
    const q = Object.fromEntries(qs.map((x) => [x.type, x.id])) as Record<string, string>;
    return { surveyId, roundId: round.id, q };
  }

  async function submit(roundId: string, personId: string, answers: Record<string, unknown>, key = `key-${Math.random().toString(36).slice(2, 12)}`) {
    await asService();
    return (await one<{ r: { submitted: boolean; rewardPoints: number } }>(
      "select public.kudos_submit_survey_response($1, $2, $3::jsonb, $4) as r",
      [roundId, personId, JSON.stringify(answers), key],
    )).r;
  }
  const full = (q: Record<string, string>, over: Record<string, unknown> = {}) => ({ [q.enps!]: 9, [q.scale!]: 4, [q.single!]: "Blue", [q.multi!]: ["C", "A"], [q.text!]: "  More snacks  ", ...over });

  async function invite(roundId: string, personId: string) {
    await asService();
    await db.query("insert into public.kudos_survey_invites (round_id, person_id) values ($1, $2)", [roundId, personId]);
  }
  async function close(roundId: string) {
    await asService();
    return (await one<{ closed: boolean }>("select public.kudos_close_survey_round($1) as closed", [roundId])).closed;
  }
  async function results(roundId: string) {
    await asService();
    return (await one<{ r: Record<string, unknown> }>("select public.kudos_survey_results($1) as r", [roundId])).r;
  }

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_guest, is_bot) values
        ($1, $10, 'Alice', true, false, false), ($2, $11, 'Bob', true, false, false), ($3, $12, 'Cara', true, false, false),
        ($4, $13, 'Dan', true, false, false), ($5, 'guest.survey@example.com', 'Guest', true, true, false),
        ($6, null, 'Bot', true, false, true), ($7, 'gone.survey@example.com', 'Gone', false, false, false),
        ($8, $14, 'Head', true, false, false), ($9, $15, 'Boss', true, false, false)`,
      [ALICE, BOB, CARA, DAN, GUEST, BOT, GONE, HEAD, BOSS, EMAIL[ALICE], EMAIL[BOB], EMAIL[CARA], EMAIL[DAN], EMAIL[HEAD], EMAIL[BOSS]],
    );
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin'), ($2, 'super_admin')", [HEAD, BOSS]);
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
    for (const t of ["kudos_survey_answers", "kudos_survey_responses", "kudos_survey_completions"]) {
      await db.exec(`alter table public.${t} disable trigger user`);
      await db.exec(`delete from public.${t}`);
      await db.exec(`alter table public.${t} enable trigger user`);
    }
    await db.exec("delete from public.kudos_survey_invites; delete from public.kudos_survey_rounds; delete from public.kudos_survey_audience; delete from public.kudos_surveys");
    await db.exec("alter table public.points_ledger disable trigger user; delete from public.points_ledger; alter table public.points_ledger enable trigger user");
    await db.exec("update public.settings set points_enabled = true, surveys_enabled = true, survey_min_responses = 3");
  });

  describe("the reward ledger kind", () => {
    it("needs a source and its id, a positive amount, and counts in points_available() and points_balances(), not the leaderboard", async () => {
      await actAsSuperuser(db);
      await expect(db.query("insert into public.points_ledger (kind, person_id, amount) values ('reward', $1, 10)", [ALICE])).rejects.toThrow(/kudos_points_ledger_reward_source_check/);
      await expect(db.query("insert into public.points_ledger (kind, person_id, amount, source, source_id) values ('reward', $1, -10, 'survey', gen_random_uuid())", [ALICE])).rejects.toThrow(/check/);
      await expect(db.query("insert into public.points_ledger (kind, person_id, amount, source, source_id) values ('reward', $1, 10, 'lottery', gen_random_uuid())", [ALICE])).rejects.toThrow(/kudos_points_ledger_source_check/);
      // Other kinds never carry a source.
      await expect(db.query("insert into public.points_ledger (kind, person_id, amount, reason, source, source_id) values ('adjust', $1, 10, 'Because', 'survey', gen_random_uuid())", [ALICE])).rejects.toThrow(/kudos_points_ledger_reward_source_check/);
      for (const source of ["survey", "award", "challenge"]) {
        await db.query("insert into public.points_ledger (kind, person_id, amount, source, source_id) values ('reward', $1, 20, $2, gen_random_uuid())", [ALICE, source]);
      }
      await db.query("insert into public.points_ledger (kind, person_id, amount, reason) values ('adjust', $1, 5, 'Hello')", [ALICE]);
      expect((await one<{ n: number }>("select public.points_available($1) as n", [ALICE])).n).toBe(65);
      expect(await one("select earned, held, spent, available from public.points_balances() where person_id = $1", [ALICE])).toEqual({ earned: 65, held: 0, spent: 0, available: 65 });
      expect(await rows("select * from public.points_leaderboard(null, null, 10)")).toEqual([]);
    });

    it("allows one survey reward per person per round", async () => {
      await actAsSuperuser(db);
      const round = "8b000000-0000-4000-8000-0000000000aa";
      await db.query("insert into public.points_ledger (kind, person_id, amount, source, source_id) values ('reward', $1, 20, 'survey', $2)", [ALICE, round]);
      await expect(db.query("insert into public.points_ledger (kind, person_id, amount, source, source_id) values ('reward', $1, 20, 'survey', $2)", [ALICE, round])).rejects.toThrow(/kudos_points_ledger_one_survey_reward_idx/);
    });
  });

  describe("saving and launching", () => {
    it("an owner saves and launches; a member can't save, launch, close or read results", async () => {
      await actAs(db, OWNER);
      const id = await save(null, base());
      expect((await one<{ r: { changed: boolean } }>("select public.kudos_set_survey_status($1, 'live') as r", [id])).r).toEqual({ changed: true, status: "live" });
      await actAs(db, EMAIL[ALICE]!);
      await expect(save(null, base())).rejects.toThrow(/Only Kudos admins/);
      await expect(db.query("select public.kudos_set_survey_status($1, 'archived')", [id])).rejects.toThrow(/Only Kudos admins/);
      await actAsAnon(db);
      await expect(save(null, base())).rejects.toThrow(/permission denied/);
    });

    it("trusts only the service role, never a signed-in session that lacks a user id", async () => {
      await actAsSuperuser(db);
      await db.query("select set_config('request.jwt.claim.sub', '', false)");
      await db.exec("set role authenticated");
      await expect(save(null, base())).rejects.toThrow(/Only Kudos admins/);
      await expect(db.query("select public.kudos_close_survey_round(gen_random_uuid())")).rejects.toThrow(/Only Kudos admins/);
      await expect(db.query("select public.kudos_survey_results(gen_random_uuid())")).rejects.toThrow(/Only Kudos admins/);
      expect((await db.query("select * from public.kudos_surveys_config()")).rows).toEqual([]);
      // The service role through its JWT claim works, as for points_config().
      await actAsSuperuser(db);
      await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role: "service_role" })]);
      await db.exec("set role authenticated");
      expect(await save(null, base())).toBeTruthy();
      await actAsSuperuser(db);
      await db.query("select set_config('request.jwt.claims', '', false)");
    });

    it("only super admins and owners set or change the reward; a regular admin's save keeps it", async () => {
      await actAs(db, EMAIL[HEAD]!);
      await expect(save(null, base({ rewardPoints: 25 }))).rejects.toThrow(/Only super admins can set a survey reward/);
      const id = await save(null, base());
      await actAs(db, EMAIL[BOSS]!);
      await save(id, base({ rewardPoints: 25 }));
      await actAs(db, EMAIL[HEAD]!);
      await save(id, { ...base({ title: "Renamed" }) });
      await expect(save(id, base({ rewardPoints: 40 }))).rejects.toThrow(/Only super admins/);
      expect(await su("select title, reward_points from public.kudos_surveys where id = $1", [id])).toEqual([{ title: "Renamed", reward_points: 25 }]);
      await actAs(db, OWNER);
      await save(id, base({ rewardPoints: 0 }));
      expect((await su<{ reward_points: number }>("select reward_points from public.kudos_surveys where id = $1", [id]))[0]!.reward_points).toBe(0);
    });

    it("checks questions: 15 at most, one eNPS, choices for choice questions only, prompt length", async () => {
      await asService();
      const q = (type: string, extra: Record<string, unknown> = {}) => ({ type, prompt: "A question", options: [], required: true, category: null, ...extra });
      await expect(save(null, base({ questions: Array.from({ length: 16 }, () => q("text")) }))).rejects.toThrow(/at most 15 questions/);
      await expect(save(null, base({ questions: [q("enps"), q("enps")] }))).rejects.toThrow(/at most one eNPS/);
      await expect(save(null, base({ questions: [q("single", { options: ["Only"] })] }))).rejects.toThrow(/give 2 to 10 choices/);
      await expect(save(null, base({ questions: [q("single", { options: ["A", "A"] })] }))).rejects.toThrow(/no two are the same/);
      await expect(save(null, base({ questions: [q("text", { options: ["A", "B"] })] }))).rejects.toThrow(/only choice questions have choices/);
      await expect(save(null, base({ questions: [q("text", { prompt: "x".repeat(301) })] }))).rejects.toThrow(/up to 300 characters/);
      await expect(save(null, base({ questions: Array.from({ length: 15 }, () => q("text")) }))).resolves.toBeTruthy();
      // The table's own index holds even without the function.
      await actAsSuperuser(db);
      const id = (await one<{ id: string }>("insert into public.kudos_surveys (kind, title, anonymity) values ('custom', 'x', 'anonymous') returning id")).id;
      await db.query("insert into public.kudos_survey_questions (survey_id, position, type, prompt) values ($1, 0, 'enps', 'a')", [id]);
      await expect(db.query("insert into public.kudos_survey_questions (survey_id, position, type, prompt) values ($1, 1, 'enps', 'b')", [id])).rejects.toThrow(/kudos_survey_questions_one_enps_idx/);
    });

    it("onboarding check-ins are always attributed, even asked for anonymous (and the table refuses otherwise)", async () => {
      await asService();
      const id = await save(null, base({ kind: "onboarding", onboardingDay: 30, anonymity: "anonymous" }));
      expect(await su("select anonymity, onboarding_day, close_after_days from public.kudos_surveys where id = $1", [id])).toEqual([{ anonymity: "attributed", onboarding_day: 30, close_after_days: 7 }]);
      await expect(su("insert into public.kudos_surveys (kind, title, anonymity, onboarding_day) values ('onboarding', 'x', 'anonymous', 7)")).rejects.toThrow(/check/);
    });

    it("launching needs a question; archiving closes open rounds; a draft or archived survey opens no round", async () => {
      await asService();
      const empty = await save(null, base({ questions: [] }));
      await expect(db.query("select public.kudos_set_survey_status($1, 'live')", [empty])).rejects.toThrow(/at least one question/);
      await expect(db.query("insert into public.kudos_survey_rounds (survey_id, round_key, opens_at, closes_at) values ($1, 'once', now(), now() + interval '1 day')", [empty])).rejects.toThrow(/Only a live survey/);
      const { surveyId, roundId } = await liveRound();
      await asService();
      await one("select public.kudos_set_survey_status($1, 'archived')", [surveyId]);
      expect((await su<{ closed_at: string | null }>("select closed_at from public.kudos_survey_rounds where id = $1", [roundId]))[0]!.closed_at).not.toBeNull();
      await asService();
      await expect(save(surveyId, base())).rejects.toThrow(/archived/);
    });
  });

  describe("invites", () => {
    it("never invite guests, bots or people who left; an onboarding round goes to its own person only; picked people only", async () => {
      const { roundId } = await liveRound();
      for (const who of [GUEST, BOT, GONE]) await expect(invite(roundId, who)).rejects.toThrow(/Only teammates/);
      await invite(roundId, ALICE);
      const onb = await liveRound({ kind: "onboarding", onboardingDay: 7 }, { roundKey: `p:${ALICE}:d7`, personId: ALICE });
      await expect(invite(onb.roundId, BOB)).rejects.toThrow(/its own person/);
      await invite(onb.roundId, ALICE);
      const picked = await liveRound({ audience: "people", audienceIds: [CARA] });
      await expect(invite(picked.roundId, ALICE)).rejects.toThrow(/audience/);
      await invite(picked.roundId, CARA);
    });
  });

  describe("answering", () => {
    it("rule 1: an anonymous response has no person, no time and no key; the completion says who finished; nothing links them", async () => {
      const { roundId, q } = await liveRound({ rewardPoints: 30 });
      await invite(roundId, ALICE);
      expect(await submit(roundId, ALICE, full(q), "form-key-12345")).toEqual({ submitted: true, rewardPoints: 30 });
      const responses = await su<Record<string, unknown>>("select * from public.kudos_survey_responses");
      expect(responses).toHaveLength(1);
      expect(Object.keys(responses[0]!).sort()).toEqual(["id", "person_id", "round_id", "submitted_at"]);
      expect(responses[0]!.person_id).toBeNull();
      expect(responses[0]!.submitted_at).toBeNull();
      const columns = (await su<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'public' and table_name in ('kudos_survey_responses', 'kudos_survey_answers')")).map((c) => c.column_name);
      for (const c of columns) expect(c).not.toMatch(/slack|key|created|time|date|completion|invite|ledger|event|person_id_hash/);
      // The answers keep what was said, cleaned up (trimmed, choices in the question's order).
      const answers = await su<{ question_id: string; number: number | null; choices: string[] | null; text: string | null }>("select question_id, number, choices, text from public.kudos_survey_answers");
      expect(answers.find((a) => a.question_id === q.multi)!.choices).toEqual(["A", "C"]);
      expect(answers.find((a) => a.question_id === q.text)!.text).toBe("More snacks");
      // The completion holds who (and the key); the ledger holds round + points only.
      expect(await su("select person_id, request_key from public.kudos_survey_completions")).toEqual([{ person_id: ALICE, request_key: "form-key-12345" }]);
      expect(await su("select kind, person_id, amount, source, source_id, reason, created_by, kudos_id, redemption_id from public.points_ledger")).toEqual([
        { kind: "reward", person_id: ALICE, amount: 30, source: "survey", source_id: roundId, reason: null, created_by: null, kudos_id: null, redemption_id: null },
      ]);
      // An anonymous row with a person (or a time) is refused by the table itself.
      await actAsSuperuser(db);
      await expect(db.query("insert into public.kudos_survey_responses (round_id, person_id, submitted_at) values ($1, $2, now())", [roundId, BOB])).rejects.toThrow(/anonymous survey response never stores/);
      await expect(db.query("update public.kudos_survey_responses set round_id = round_id")).rejects.toThrow(/append-only/);
      await expect(db.query("delete from public.kudos_survey_completions")).rejects.toThrow(/append-only/);
    });

    it("an attributed response keeps who and when", async () => {
      const { roundId, q } = await liveRound({ anonymity: "attributed" });
      await submit(roundId, ALICE, full(q));
      const [r] = await su<{ person_id: string; submitted_at: string | null }>("select person_id, submitted_at from public.kudos_survey_responses");
      expect(r!.person_id).toBe(ALICE);
      expect(r!.submitted_at).not.toBeNull();
    });

    it("once per person per round: a repeat (any key) writes nothing and pays no second reward", async () => {
      const { roundId, q } = await liveRound({ rewardPoints: 10 });
      expect(await submit(roundId, ALICE, full(q))).toEqual({ submitted: true, rewardPoints: 10 });
      expect(await submit(roundId, ALICE, full(q))).toEqual({ submitted: false, rewardPoints: 0 });
      expect(await submit(roundId, ALICE, { nonsense: 1 })).toEqual({ submitted: false, rewardPoints: 0 });
      expect(await su("select count(*)::int as n from public.kudos_survey_responses")).toEqual([{ n: 1 }]);
      expect(await su("select count(*)::int as n from public.kudos_survey_completions")).toEqual([{ n: 1 }]);
      expect(await su("select count(*)::int as n from public.points_ledger")).toEqual([{ n: 1 }]);
    });

    it("no reward with points off or a reward of 0, and rewards never touch anyone's giving allowance", async () => {
      const { roundId, q } = await liveRound({ rewardPoints: 10 });
      await actAsSuperuser(db);
      await db.exec("update public.settings set points_enabled = false");
      expect(await submit(roundId, ALICE, full(q))).toEqual({ submitted: true, rewardPoints: 0 });
      const zero = await liveRound({ rewardPoints: 0 });
      expect(await submit(zero.roundId, ALICE, full(zero.q))).toEqual({ submitted: true, rewardPoints: 0 });
      expect(await su("select count(*)::int as n from public.points_ledger")).toEqual([{ n: 0 }]);
      await actAsSuperuser(db);
      await db.exec("update public.settings set points_enabled = true");
      const paid = await liveRound({ rewardPoints: 10 });
      await submit(paid.roundId, BOB, full(paid.q));
      expect(await su("select count(*)::int as n from public.points_ledger where kind = 'give' or giver_id is not null")).toEqual([{ n: 0 }]);
    });

    it("checks the answers like the app does, naming the question's number and never the answer", async () => {
      const { roundId, q } = await liveRound();
      const bad: [Record<string, unknown>, RegExp][] = [
        [{ ...full(q), [q.enps!]: null }, /Question 1 needs an answer/],
        [{ ...full(q), [q.enps!]: 11 }, /Question 1: pick a number from 0 to 10/],
        [{ ...full(q), [q.enps!]: "9" }, /Question 1: pick a number from 0 to 10/],
        [{ ...full(q), [q.scale!]: 0 }, /Question 2: pick a number from 1 to 5/],
        [{ ...full(q), [q.scale!]: 3.5 }, /Question 2: pick a number from 1 to 5/],
        [{ ...full(q), [q.single!]: "Green" }, /Question 3: pick one of the choices/],
        [{ ...full(q), [q.multi!]: ["A", "A"] }, /Question 4: pick from the choices/],
        [{ ...full(q), [q.multi!]: ["Z"] }, /Question 4: pick from the choices/],
        [{ ...full(q), [q.text!]: "x".repeat(2001) }, /Question 5: keep it to 2,000 characters/],
        [{ ...full(q), [q.text!]: 5 }, /Question 5: write your answer as text/],
        [{ ...full(q), "8b000000-0000-4000-8000-0000000000ff": 1 }, /survey changed/],
      ];
      for (const [answers, message] of bad) {
        const error = await submit(roundId, ALICE, answers).catch((e: Error) => e);
        expect(error, String(message)).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(message);
        expect((error as Error).message).not.toMatch(/Green|xxxx|Snacks/i);
      }
      expect(await su("select count(*)::int as n from public.kudos_survey_completions")).toEqual([{ n: 0 }]);
      // Optional questions may be left out.
      expect((await submit(roundId, ALICE, { [q.enps!]: 0, [q.scale!]: 5, [q.text!]: "   " })).submitted).toBe(true);
    });

    it("refuses closed rounds, people not asked, guests and bots, a bad key and surveys turned off", async () => {
      const { roundId, q } = await liveRound({ audience: "people", audienceIds: [ALICE] });
      await expect(submit(roundId, BOB, full(q))).rejects.toThrow(/isn't for you/);
      await expect(submit(roundId, GUEST, full(q))).rejects.toThrow(/Only teammates/);
      await expect(submit(roundId, BOT, full(q))).rejects.toThrow(/Only teammates/);
      await expect(submit(roundId, GONE, full(q))).rejects.toThrow(/Only teammates/);
      await expect(submit(roundId, ALICE, full(q), "bad key!")).rejects.toThrow(/out of date/);
      await actAsSuperuser(db);
      await db.exec("update public.settings set surveys_enabled = false");
      await expect(submit(roundId, ALICE, full(q))).rejects.toThrow(/turned off/);
      await actAsSuperuser(db);
      await db.exec("update public.settings set surveys_enabled = true");
      expect(await close(roundId)).toBe(true);
      expect(await close(roundId)).toBe(false);
      await expect(submit(roundId, ALICE, full(q))).rejects.toThrow(/has closed/);
      const onb = await liveRound({ kind: "onboarding", onboardingDay: 7 }, { roundKey: `p:${ALICE}:d7`, personId: ALICE });
      await expect(submit(onb.roundId, BOB, full(onb.q))).rejects.toThrow(/isn't for you/);
      await asService();
      await db.query("update public.kudos_survey_rounds set closes_at = now() - interval '1 second', opens_at = now() - interval '2 days' where id = $1", [onb.roundId]);
      await expect(submit(onb.roundId, ALICE, full(onb.q))).rejects.toThrow(/has closed/);
    });

    it("keeps the questions (and their ids) when a save sends the same ones, even after answers; a live survey keeps a question and its people", async () => {
      const { surveyId, roundId, q } = await liveRound({ audience: "people", audienceIds: [ALICE] });
      await asService();
      await save(surveyId, base({ title: "Renamed", audience: "people", audienceIds: [ALICE] }));
      const after = Object.fromEntries((await rows<{ id: string; type: string }>("select id, type from public.kudos_survey_questions where survey_id = $1", [surveyId])).map((x) => [x.type, x.id]));
      expect(after).toEqual(q);
      expect((await rows<{ options: string[] }>("select options from public.kudos_survey_questions where id = $1", [q.multi])).map((x) => x.options)).toEqual([["A", "B", "C"]]);
      await expect(save(surveyId, base({ questions: [], audience: "people", audienceIds: [ALICE] }))).rejects.toThrow(/A live survey needs at least one question/);
      await expect(save(surveyId, base({ audience: "people", audienceIds: [] }))).rejects.toThrow(/Pick at least one person/);
      await submit(roundId, ALICE, full(q));
      await asService();
      await save(surveyId, base({ title: "Same questions after an answer", audience: "people", audienceIds: [ALICE] }));
      expect(await su("select title from public.kudos_surveys where id = $1", [surveyId])).toEqual([{ title: "Same questions after an answer" }]);
    });

    it("refuses a stale form even with nothing answered: every question it showed is sent, unknown ids are refused", async () => {
      const { surveyId, roundId } = await liveRound({ questions: QUESTIONS.map((x) => ({ ...x, required: false })) });
      const old = (await su<{ id: string }>("select id from public.kudos_survey_questions where survey_id = $1", [surveyId])).map((x) => x.id);
      await asService();
      await save(surveyId, base({ questions: QUESTIONS.map((x) => ({ ...x, required: false, prompt: `${x.prompt} (edited)` })) }));
      await expect(submit(roundId, ALICE, Object.fromEntries(old.map((id) => [id, null])))).rejects.toThrow(/survey changed/);
      expect(await su("select count(*)::int as n from public.kudos_survey_completions")).toEqual([{ n: 0 }]);
      // With a required question in the new set, it still says the survey changed (checked first).
      await asService();
      await save(surveyId, base({ questions: QUESTIONS }));
      await expect(submit(roundId, ALICE, Object.fromEntries(old.map((id) => [id, null])))).rejects.toThrow(/survey changed/);
    });

    it("locks anonymity once the survey has been sent (a round exists), and questions once someone answered; the title still changes", async () => {
      // Before any round: anonymity can change.
      await asService();
      const draft = await save(null, base());
      await save(draft, base({ anonymity: "attributed" }));
      expect(await su("select anonymity from public.kudos_surveys where id = $1", [draft])).toEqual([{ anonymity: "attributed" }]);
      // Sent (a round exists, nobody answered yet): the DM and form already said who sees the answers.
      const { surveyId, roundId, q } = await liveRound();
      await asService();
      await expect(save(surveyId, base({ anonymity: "attributed", questions: undefined }))).rejects.toThrow(/has been sent, so it can't change between anonymous and attributed/);
      // Questions can still change until someone answers.
      await save(surveyId, base({ questions: QUESTIONS.slice(0, 2) }));
      const fresh = await rows<{ id: string; type: string }>("select id, type from public.kudos_survey_questions where survey_id = $1", [surveyId]);
      expect(fresh).toHaveLength(2);
      const ids = Object.fromEntries(fresh.map((x) => [x.type, x.id]));
      expect(q.enps).not.toBe(ids.enps);
      await submit(roundId, ALICE, { [ids.enps!]: 8, [ids.scale!]: 3 });
      await asService();
      await expect(save(surveyId, base())).rejects.toThrow(/questions can't change/);
      const { questions: _q, ...rest } = base({ title: "Still fine" });
      await save(surveyId, rest);
      expect(await su("select title, anonymity from public.kudos_surveys where id = $1", [surveyId])).toEqual([{ title: "Still fine", anonymity: "anonymous" }]);
    });
  });

  describe("results", () => {
    async function answerAll(roundId: string, q: Record<string, string>, people: string[], scores: number[]) {
      for (const [i, person] of people.entries()) await submit(roundId, person, full(q, { [q.enps!]: scores[i], [q.text!]: `note ${i}` }));
    }

    it("rule 2: an anonymous round is locked while open (even with enough answers), past its time until it's closed, and when closed with too few", async () => {
      const { roundId, q } = await liveRound();
      await answerAll(roundId, q, [ALICE, BOB, CARA], [10, 9, 3]);
      expect(await results(roundId)).toEqual({ locked: true, reason: "open", anonymity: "anonymous", responses: 3, minResponses: 3, closed: false });
      // Its time ran out, but nobody closed it yet (an answer that started before may still be saving).
      await asService();
      await db.query("update public.kudos_survey_rounds set closes_at = now() - interval '1 second', opens_at = now() - interval '2 days' where id = $1", [roundId]);
      expect(await results(roundId)).toMatchObject({ locked: true, reason: "open", closed: false });
      await actAsSuperuser(db);
      await db.exec("update public.settings set survey_min_responses = 4");
      await close(roundId);
      expect(await results(roundId)).toEqual({ locked: true, reason: "few", anonymity: "anonymous", responses: 3, minResponses: 4, closed: true });
      await actAsSuperuser(db);
      await expect(db.exec("update public.settings set survey_min_responses = 2")).rejects.toThrow(/kudos_settings_survey_min_responses_check/);
    });

    it("unlocks a closed anonymous round with enough answers: aggregates only, text in no fixed order, no people", async () => {
      const { roundId, q } = await liveRound();
      await answerAll(roundId, q, [ALICE, BOB, CARA, DAN], [10, 9, 7, 3]);
      await close(roundId);
      const r = (await results(roundId)) as { locked: boolean; responses: number; people?: unknown; questions: Record<string, unknown>[] };
      expect(r.locked).toBe(false);
      expect(r.responses).toBe(4);
      expect(r.people).toBeUndefined();
      const byType = Object.fromEntries(r.questions.map((x) => [x.type, x]));
      expect(byType.enps!.distribution).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1]);
      expect(byType.scale!.distribution).toEqual([0, 0, 0, 4, 0]);
      expect(byType.single!.counts).toEqual([0, 4]);
      expect(byType.multi!.counts).toEqual([4, 0, 4]);
      expect((byType.text!.texts as string[]).sort()).toEqual(["note 0", "note 1", "note 2", "note 3"]);
      expect(JSON.stringify(r)).not.toMatch(new RegExp([ALICE, BOB, CARA, DAN].join("|")));
      // Over many reads the text order changes (random), so it never mirrors who answered first.
      const orders = new Set<string>();
      for (let i = 0; i < 25; i += 1) orders.add(JSON.stringify(((await results(roundId)) as { questions: { type: string; texts?: string[] }[] }).questions.find((x) => x.type === "text")!.texts));
      expect(orders.size).toBeGreaterThan(1);
    });

    it("an attributed round shows totals and each person's answers, open or closed", async () => {
      const { roundId, q } = await liveRound({ anonymity: "attributed" });
      await submit(roundId, ALICE, full(q));
      const r = (await results(roundId)) as { locked: boolean; people: { personId: string; answers: Record<string, unknown> }[] };
      expect(r.locked).toBe(false);
      expect(r.people.map((p) => p.personId)).toEqual([ALICE]);
      expect(r.people[0]!.answers[q.enps!]).toBe(9);
      expect(r.people[0]!.answers[q.multi!]).toEqual(["A", "C"]);
    });
  });

  describe("row level security", () => {
    it("members never read responses or answers; nobody signed in selects anonymous rows; admins read attributed ones", async () => {
      const anon = await liveRound({ rewardPoints: 5 });
      const attr = await liveRound({ anonymity: "attributed" }, { roundKey: "once" });
      await invite(anon.roundId, ALICE);
      await submit(anon.roundId, ALICE, full(anon.q));
      await submit(attr.roundId, BOB, full(attr.q));
      for (const email of [EMAIL[ALICE]!, EMAIL[BOB]!]) {
        await actAs(db, email);
        expect(await rows("select * from public.kudos_survey_responses")).toEqual([]);
        expect(await rows("select * from public.kudos_survey_answers")).toEqual([]);
        await expect(db.query("select public.kudos_survey_results($1)", [anon.roundId])).rejects.toThrow(/Only Kudos admins/);
        await expect(db.query("select public.kudos_submit_survey_response($1, $2, '{}'::jsonb, 'some-key-123')", [anon.roundId, ALICE])).rejects.toThrow(/permission denied/);
        await expect(db.query("insert into public.kudos_survey_completions (round_id, person_id) values ($1, $2)", [anon.roundId, CARA])).rejects.toThrow(/permission denied/);
      }
      for (const email of [OWNER, EMAIL[HEAD]!, EMAIL[BOSS]!]) {
        await actAs(db, email);
        const visible = await rows<{ round_id: string; person_id: string }>("select round_id, person_id from public.kudos_survey_responses");
        expect(visible).toEqual([{ round_id: attr.roundId, person_id: BOB }]);
        const answers = await rows<{ response_id: string }>("select response_id from public.kudos_survey_answers");
        expect(answers.length).toBeGreaterThan(0);
        expect(new Set(answers.map((a) => a.response_id)).size).toBe(1);
        // Participation: admins read completions and invites.
        expect((await rows("select * from public.kudos_survey_completions")).length).toBe(2);
      }
      await actAsAnon(db);
      for (const t of ["kudos_surveys", "kudos_survey_questions", "kudos_survey_rounds", "kudos_survey_invites", "kudos_survey_completions", "kudos_survey_responses", "kudos_survey_answers", "kudos_survey_audience"]) {
        await expect(db.query(`select * from public.${t}`), t).rejects.toThrow(/permission denied/);
      }
    });

    it("a member who answered without an invite (the channel post) still reads that survey and round", async () => {
      const { surveyId, roundId, q } = await liveRound();
      await submit(roundId, DAN, full(q));
      await actAs(db, EMAIL[DAN]!);
      expect((await rows<{ id: string }>("select id from public.kudos_surveys")).map((r) => r.id)).toContain(surveyId);
      expect((await rows<{ id: string }>("select id from public.kudos_survey_rounds")).map((r) => r.id)).toContain(roundId);
      expect(await rows("select * from public.kudos_survey_responses")).toEqual([]);
    });

    it("a member reads only the surveys, questions, rounds, invites and completions that are theirs", async () => {
      const mine = await liveRound({ rewardPoints: 15 });
      const other = await liveRound({ title: "Not for Alice", rewardPoints: 20 });
      await invite(mine.roundId, ALICE);
      await invite(other.roundId, BOB);
      await submit(mine.roundId, ALICE, full(mine.q));
      await submit(other.roundId, BOB, full(other.q));
      await actAs(db, EMAIL[ALICE]!);
      expect((await rows<{ id: string }>("select id from public.kudos_surveys")).map((r) => r.id)).toEqual([mine.surveyId]);
      expect((await rows<{ survey_id: string }>("select distinct survey_id from public.kudos_survey_questions")).map((r) => r.survey_id)).toEqual([mine.surveyId]);
      expect((await rows<{ id: string }>("select id from public.kudos_survey_rounds")).map((r) => r.id)).toEqual([mine.roundId]);
      expect((await rows<{ person_id: string }>("select person_id from public.kudos_survey_invites")).map((r) => r.person_id)).toEqual([ALICE]);
      expect((await rows<{ person_id: string }>("select person_id from public.kudos_survey_completions")).map((r) => r.person_id)).toEqual([ALICE]);
      expect(await rows("select * from public.kudos_survey_audience")).toEqual([]);
      expect(await rows("select surveys_enabled, survey_min_responses from public.kudos_surveys_config()")).toEqual([{ surveys_enabled: true, survey_min_responses: 3 }]);
      // Their own reward shows in their own balance (and only theirs: the ledger's RLS).
      expect(await rows("select person_id, earned, available from public.points_balances()")).toEqual([{ person_id: ALICE, earned: 15, available: 15 }]);
    });
  });
});
