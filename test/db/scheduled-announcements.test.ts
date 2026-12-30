import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_PENDING_DRAFTS_PER_BOT, MAX_SCHEDULE_DAYS, POST_CLAIM_MINUTES, SCHEDULED_POSTS_PER_RUN } from "@/lib/coach/limits";
import { BUILTIN_KEYS, DEFAULT_HOLIDAY_SETS, HOLIDAY_SETS } from "@/lib/dates/special";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

// The scheduled announcements and holiday sets build's one migration: schedule columns, checks and
// an index on kudos_coach_drafts (+ proposed_send_at), the trigger that ends a schedule on a claim
// or a decision, the service-role schedule / reschedule / unschedule / cron-claim functions,
// kudos_coach_create_draft() storing proposed_send_at, settings.holiday_sets and the wider
// builtin_key check. Additive, re-runnable, Kudos objects only, nothing for anon.

const FILE = "20261220000100_kudos_scheduled_announcements.sql";
const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;

const P = (n: number) => `97500000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const HEAD = P(1); // admin
const MEMBER = P(2);
const EMAIL: Record<string, string> = { [HEAD]: "sa.head@example.com", [MEMBER]: "sa.member@example.com" };
const TOKEN = "97510000-0000-4000-8000-000000000001";
const SERVICE_FUNCTIONS = [
  "kudos_coach_schedule_post(uuid, text, timestamp with time zone)",
  "kudos_coach_reschedule_post(uuid, text, timestamp with time zone)",
  "kudos_coach_unschedule_post(uuid)",
  "kudos_coach_claim_scheduled(integer)",
  "kudos_coach_create_draft(uuid, jsonb)",
];
const SQL_SIGNATURES = [
  "kudos_coach_schedule_post(uuid, text, timestamptz)",
  "kudos_coach_reschedule_post(uuid, text, timestamptz)",
  "kudos_coach_unschedule_post(uuid)",
  "kudos_coach_claim_scheduled(integer)",
  "kudos_coach_create_draft(uuid, jsonb)",
];

describe("scheduled announcements migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is right after the Coach connector's (then only the V1 launch hardening one)", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-8)!.file).toBe(FILE);
    // Then the V1 launch hardening one (policies rewritten with the same conditions, new columns).
    expect(MIGRATIONS.at(-7)!.file).toBe("20261221000100_kudos_v1_launch_hardening.sql");
    // Then the order tracking build's.
    expect(MIGRATIONS.at(-6)!.file).toBe("20261228000100_kudos_order_tracking.sql");
    // Then the store upgrade build's two (product types, more starter shelf gifts).
    expect(MIGRATIONS.at(-5)!.file).toBe("20261229000100_kudos_product_types.sql");
    expect(MIGRATIONS.at(-4)!.file).toBe("20261229000200_kudos_starter_shelf_more.sql");
    expect(MIGRATIONS.at(-9)!.file).toBe("20261218000100_kudos_coach_connector.sql");
  });

  it("says it's applied by hand before the code that uses it is deployed", () => {
    expect(MIGRATION.sql).toMatch(/apply it by hand[\s\S]*BEFORE deploying the code that uses it/);
  });

  it("is additive: no new tables, no rows written outside its functions; drops only its own checks, trigger and the builtin_key check it re-adds", () => {
    expect(sql).not.toMatch(/create\s+table/i);
    expect(sql.replace(/\$\$[\s\S]*?\$\$/g, "")).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|truncate)\b/i);
    expect(sql).not.toMatch(/\bdrop\s+(table|column|function|index|policy)\b/i);
    expect(sql).not.toMatch(/\balter\s+table\s+public\.(?!(kudos_coach_drafts|settings|kudos_special_dates)\b)/i);
    const dropped = [...sql.matchAll(/\bdrop\s+(constraint|trigger)\s+if\s+exists\s+(\w+)/gi)].map((m) => `${m[1]!.toLowerCase()} ${m[2]}`);
    expect(dropped.sort()).toEqual(
      [
        "constraint kudos_coach_drafts_schedule_check",
        "constraint kudos_coach_drafts_scheduled_by_check",
        "constraint kudos_coach_drafts_send_at_check",
        "constraint kudos_settings_holiday_sets_check",
        "constraint kudos_special_dates_builtin_key_check",
        "trigger kudos_coach_drafts_schedule_end",
      ].sort(),
    );
    // Every drop is followed by the add of the same name (re-runnable).
    for (const d of dropped.filter((x) => x.startsWith("constraint "))) expect(sql).toContain(`add constraint ${d.slice("constraint ".length)}`);
    // Columns are added only if missing; the index only if missing.
    expect(sql.match(/add\s+column\s+(?!if\s+not\s+exists)/gi)).toBeNull();
    expect(sql).toContain("create index if not exists kudos_coach_drafts_scheduled_for_idx on public.kudos_coach_drafts (scheduled_for) where scheduled_for is not null;");
  });

  it("every function: a fixed search_path; the definer ones service role only, never public, anon or authenticated", () => {
    const fns = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)\(/gi)].map((m) => m[1]);
    expect(fns).toEqual(["kudos_coach_drafts_schedule_end", "kudos_coach_schedule_post", "kudos_coach_reschedule_post", "kudos_coach_unschedule_post", "kudos_coach_claim_scheduled", "kudos_coach_create_draft"]);
    expect(sql).toMatch(/function\s+public\.kudos_coach_drafts_schedule_end\(\)[\s\S]*?set\s+search_path\s*=\s*''/i);
    expect(sql).toContain("revoke execute on function public.kudos_coach_drafts_schedule_end() from public, anon, authenticated;");
    for (const sig of SQL_SIGNATURES) {
      const name = sig.slice(0, sig.indexOf("("));
      expect(sql).toMatch(new RegExp(`function\\s+public\\.${name}\\([^)]*\\)[\\s\\S]*?security\\s+definer\\s+set\\s+search_path\\s*=\\s*''`, "i"));
      expect(sql).toContain(`revoke execute on function public.${sig} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${sig} to service_role;`);
    }
    expect(sql).not.toMatch(/\bgrant\b[^;]*\b(anon|authenticated)\b/i);
  });

  it("the TS limits and defaults match the SQL (lease, a year ahead, the cron's batch, the holiday sets, the built-in keys)", () => {
    expect(sql.match(new RegExp(`interval '${POST_CLAIM_MINUTES} minutes'`, "g"))!.length).toBeGreaterThanOrEqual(3);
    expect(sql.match(new RegExp(`interval '${MAX_SCHEDULE_DAYS} days'`, "g"))).toHaveLength(2);
    expect(sql).toContain("p_limit < 1 or p_limit > 20");
    // The bot's waiting cap counts drafts that wait for an admin, not scheduled ones.
    expect(sql).toContain(`if pending >= ${MAX_PENDING_DRAFTS_PER_BOT} then`);
    expect(sql).toContain("where token_id = p_token and status = 'pending' and scheduled_for is null;");
    expect(SCHEDULED_POSTS_PER_RUN).toBeLessThanOrEqual(20);
    expect(sql).toContain(`holiday_sets text[] not null default '{${DEFAULT_HOLIDAY_SETS.join(",")}}'`);
    expect(sql).toContain(`holiday_sets <@ array[${HOLIDAY_SETS.map((s) => `'${s}'`).join(", ")}]::text[]`);
    const keys = /builtin_key is null or builtin_key in \(([^)]*)\)/.exec(sql)![1]!.match(/'([a-z_]+)'/g)!.map((s) => s.slice(1, -1));
    expect(keys.sort()).toEqual([...BUILTIN_KEYS].sort());
  });
});

describe("scheduled announcements (PGlite)", () => {
  let db: PGlite;

  async function rows<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    return (await db.query<T>(text, params)).rows;
  }
  async function asSuper<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    return rows<T>(text, params);
  }
  async function asService<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      return await rows<T>(text, params);
    } finally {
      await actAsSuperuser(db);
    }
  }
  async function errorOf(fn: () => Promise<unknown>): Promise<string> {
    try {
      await fn();
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    } finally {
      await actAsSuperuser(db);
    }
  }
  let keys = 0;
  const create = async (p: Record<string, unknown> = {}) =>
    (
      await asService<{ r: { id: string } }>("select public.kudos_coach_create_draft($1, $2::jsonb) as r", [
        TOKEN,
        JSON.stringify({ kind: "announcement", body: "A note for everyone", idempotency_key: `sched-key-${String((keys += 1)).padStart(6, "0")}`, ...p }),
      ])
    )[0]!.r.id;
  type ScheduleAnswer = { scheduled: boolean; reason: string | null; status: string; by: string | null; scheduled_for: string | null };
  const schedule = async (id: string, at: string, actor = EMAIL[HEAD]!) => (await asService<{ r: ScheduleAnswer }>("select public.kudos_coach_schedule_post($1, $2, $3::timestamptz) as r", [id, actor, at]))[0]!.r;
  const reschedule = async (id: string, at: string, actor = EMAIL[HEAD]!) => (await asService<{ r: ScheduleAnswer }>("select public.kudos_coach_reschedule_post($1, $2, $3::timestamptz) as r", [id, actor, at]))[0]!.r;
  const unschedule = async (id: string) => (await asService<{ r: { unscheduled: boolean; reason: string | null } }>("select public.kudos_coach_unschedule_post($1) as r", [id]))[0]!.r;
  const claimDue = async (limit = 5) => (await asService<{ r: { id: string; attempt: string; scheduled_for: string; scheduled_by: string }[] }>("select public.kudos_coach_claim_scheduled($1) as r", [limit]))[0]!.r;
  const row = async (id: string) =>
    (
      await asSuper<{ status: string; scheduled_for: Date | null; scheduled_by: string | null; scheduled_at: Date | null; posting_claimed_by: string | null; posting_attempt: string | null; decided_by: string | null; last_error: string | null; post_uncertain: boolean; title: string | null }>(
        "select status, scheduled_for, scheduled_by, scheduled_at, posting_claimed_by, posting_attempt, decided_by, last_error, post_uncertain, title from public.kudos_coach_drafts where id = $1",
        [id],
      )
    )[0]!;
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  /** Makes a scheduled draft due (only the database clock decides; the schedule functions refuse a past time). */
  const makeDue = (id: string) => asSuper("update public.kudos_coach_drafts set scheduled_for = now() - interval '1 minute' where id = $1", [id]);

  beforeAll(async () => {
    db = await createDatabase();
    // Applied a second time: nothing changes, nothing fails.
    await db.exec(MIGRATION.sql);
    await asSuper(`insert into public.people (id, email, display_name, is_active, is_guest) values ($1, $3, 'Hila Head', true, false), ($2, $4, 'Mia Member', true, false)`, [
      HEAD,
      MEMBER,
      EMAIL[HEAD],
      EMAIL[MEMBER],
    ]);
    await asSuper(`insert into public.people_giving_settings (person_id, role) values ($1, 'admin')`, [HEAD]);
    await asService(`insert into public.kudos_bot_tokens (id, name, token_prefix, token_hash, scopes, created_by) values ($1, 'Coach', 'kudos_coach_SaSaSa', $2, '{read,draft}', 'sa.head@example.com')`, [TOKEN, "d".repeat(64)]);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  describe("columns, grants and row level security", () => {
    it("a draft starts unscheduled; settings start with Secular and Jewish on", async () => {
      const id = await create();
      expect(await row(id)).toMatchObject({ status: "pending", scheduled_for: null, scheduled_by: null, scheduled_at: null });
      expect((await asSuper<{ holiday_sets: string[] }>("select holiday_sets from public.settings"))[0]!.holiday_sets).toEqual(["secular", "jewish"]);
    });

    it("anon and signed-in sessions can't run the new functions; the service role can", async () => {
      const id = await create();
      for (const fn of SERVICE_FUNCTIONS) {
        const [privileges] = await asSuper<{ anon: boolean; authed: boolean; service: boolean }>(
          `select has_function_privilege('anon', 'public.${fn}', 'execute') as anon, has_function_privilege('authenticated', 'public.${fn}', 'execute') as authed, has_function_privilege('service_role', 'public.${fn}', 'execute') as service`,
        );
        expect({ fn, ...privileges }).toEqual({ fn, anon: false, authed: false, service: true });
      }
      await actAs(db, EMAIL[HEAD]!);
      expect(await errorOf(() => rows("select public.kudos_coach_schedule_post($1, 'x@example.com', now() + interval '1 day')", [id]))).toMatch(/permission denied/);
      await actAsAnon(db);
      expect(await errorOf(() => rows("select public.kudos_coach_claim_scheduled(1)"))).toMatch(/permission denied/);
    });

    it("admins read the schedule columns; members read no drafts", async () => {
      const id = await create();
      await schedule(id, inHours(5));
      await actAs(db, EMAIL[HEAD]!);
      const seen = await rows<{ scheduled_by: string }>("select scheduled_by from public.kudos_coach_drafts where id = $1", [id]);
      expect(seen).toEqual([{ scheduled_by: EMAIL[HEAD] }]);
      await actAs(db, EMAIL[MEMBER]!);
      expect(await rows("select * from public.kudos_coach_drafts")).toEqual([]);
      await actAsSuperuser(db);
    });
  });

  describe("schedule, reschedule, unschedule", () => {
    it("schedules a waiting announcement: the time, who and when; nothing is claimed or decided; an old error is cleared", async () => {
      const id = await create();
      await asSuper("update public.kudos_coach_drafts set last_error = 'Slack refused the post (x). Nothing was posted.' where id = $1", [id]);
      const at = inHours(24);
      const r = await schedule(id, at, "  SA.Head@Example.com ");
      expect(r).toMatchObject({ scheduled: true, reason: null, status: "pending", by: EMAIL[HEAD] });
      expect(new Date(r.scheduled_for!).toISOString()).toBe(at);
      const d = await row(id);
      expect(d).toMatchObject({ status: "pending", scheduled_by: EMAIL[HEAD], posting_claimed_by: null, decided_by: null, last_error: null });
      expect(d.scheduled_for!.toISOString()).toBe(at);
      expect(d.scheduled_at).not.toBeNull();
      // Scheduling again isn't a reschedule: it says who scheduled it, and nothing changes.
      expect(await schedule(id, inHours(30))).toMatchObject({ scheduled: false, reason: "scheduled", by: EMAIL[HEAD] });
      expect((await row(id)).scheduled_for!.toISOString()).toBe(at);
    });

    it("refuses a time in the past or more than 366 days ahead, a proposal, and an unknown draft", async () => {
      const id = await create();
      expect(await errorOf(() => schedule(id, new Date(Date.now() - 60_000).toISOString()))).toMatch(/Pick a time in the future/);
      expect(await errorOf(() => schedule(id, new Date(Date.now() + (MAX_SCHEDULE_DAYS + 1) * 86_400_000).toISOString()))).toMatch(/Pick a time within a year/);
      expect(await schedule(id, new Date(Date.now() + (MAX_SCHEDULE_DAYS - 1) * 86_400_000).toISOString())).toMatchObject({ scheduled: true });
      const proposal = await create({ kind: "giveaway", title: "Raffle" });
      expect(await errorOf(() => schedule(proposal, inHours(2)))).toMatch(/Only an announcement can be scheduled/);
      expect(await errorOf(() => schedule("97590000-0000-4000-8000-000000000001", inHours(2)))).toMatch(/doesn't exist/);
      expect(await errorOf(() => schedule(id, inHours(2), " "))).toMatch(/Who is scheduling/);
    });

    it("never on a decided draft, one being posted, or a held one (an abandoned claim is held first)", async () => {
      const declined = await create();
      await asService("select public.kudos_coach_decide_draft($1, 'decline', 'sa.head@example.com', null)", [declined]);
      expect(await schedule(declined, inHours(2))).toMatchObject({ scheduled: false, reason: "decided", status: "declined", by: EMAIL[HEAD] });

      const busy = await create();
      await asService("select public.kudos_coach_claim_post($1, 'other@example.com')", [busy]);
      expect(await schedule(busy, inHours(2))).toMatchObject({ scheduled: false, reason: "busy", by: "other@example.com" });

      await asSuper(`update public.kudos_coach_drafts set posting_claimed_at = now() - interval '${POST_CLAIM_MINUTES + 1} minutes' where id = $1`, [busy]);
      expect(await schedule(busy, inHours(2))).toMatchObject({ scheduled: false, reason: "uncertain" });
      expect(await row(busy)).toMatchObject({ post_uncertain: true, posting_claimed_by: null, scheduled_for: null });
      expect(await schedule(busy, inHours(2))).toMatchObject({ scheduled: false, reason: "uncertain" });
    });

    it("reschedule: only a scheduled one, a new time and who set it; unschedule: back to a plain waiting draft", async () => {
      const id = await create();
      expect(await reschedule(id, inHours(3))).toMatchObject({ scheduled: false, reason: "not_scheduled" });
      await schedule(id, inHours(3));
      const later = inHours(48);
      expect(await reschedule(id, later, "boss@example.com")).toMatchObject({ scheduled: true, by: "boss@example.com" });
      expect(await row(id)).toMatchObject({ scheduled_by: "boss@example.com", status: "pending" });
      expect((await row(id)).scheduled_for!.toISOString()).toBe(later);
      expect(await errorOf(() => reschedule(id, new Date(Date.now() - 1000).toISOString()))).toMatch(/Pick a time in the future/);
      expect(await unschedule(id)).toEqual({ unscheduled: true, reason: null, status: "pending", by: null });
      expect(await row(id)).toMatchObject({ status: "pending", scheduled_for: null, scheduled_by: null, scheduled_at: null });
      expect(await unschedule(id)).toMatchObject({ unscheduled: false, reason: "not_scheduled" });
    });
  });

  describe("the schedule's life: edit keeps it; a claim, a hold or a decision ends it", () => {
    it("an edit keeps the schedule", async () => {
      const id = await create();
      await schedule(id, inHours(6));
      expect((await asService<{ r: boolean }>("select public.kudos_coach_edit_draft($1, $2::jsonb, 'sa.head@example.com') as r", [id, JSON.stringify({ title: "New title", body: "New text" })]))[0]!.r).toBe(true);
      expect(await row(id)).toMatchObject({ title: "New title", scheduled_by: EMAIL[HEAD] });
      expect((await row(id)).scheduled_for).not.toBeNull();
    });

    it("declining ends it", async () => {
      const id = await create();
      await schedule(id, inHours(6));
      await asService("select public.kudos_coach_decide_draft($1, 'decline', 'boss@example.com', 'Not now')", [id]);
      expect(await row(id)).toMatchObject({ status: "declined", scheduled_for: null, scheduled_by: null, scheduled_at: null });
    });

    it("Post now (an admin's claim) ends it; the post then finishes as today, approved by that admin", async () => {
      const id = await create();
      await schedule(id, inHours(6));
      const claim = (await asService<{ r: { claimed: boolean; attempt: string } }>("select public.kudos_coach_claim_post($1, 'boss@example.com') as r", [id]))[0]!.r;
      expect(claim.claimed).toBe(true);
      expect(await row(id)).toMatchObject({ scheduled_for: null, posting_claimed_by: "boss@example.com" });
      // The cron finds nothing to post.
      await makeDue(id).catch(() => undefined);
      expect((await claimDue()).map((c) => c.id)).not.toContain(id);
      await asService("select public.kudos_coach_finish_post($1, $2, 'C0KUDOS', '1800000000.000100')", [id, claim.attempt]);
      expect(await row(id)).toMatchObject({ status: "approved", decided_by: "boss@example.com", scheduled_for: null });
    });

    it("the table refuses a schedule on a proposal, half a schedule, or one beside a claim or a hold", async () => {
      const proposal = await create({ kind: "incentive", title: "Walk" });
      expect(await errorOf(() => asSuper("update public.kudos_coach_drafts set scheduled_for = now() + interval '1 day', scheduled_by = 'x@example.com', scheduled_at = now() where id = $1", [proposal]))).toMatch(
        /kudos_coach_drafts_schedule_check/,
      );
      const id = await create();
      expect(await errorOf(() => asSuper("update public.kudos_coach_drafts set scheduled_for = now() + interval '1 day' where id = $1", [id]))).toMatch(/kudos_coach_drafts_schedule_check/);
      // A schedule set together with a hold is ended by the trigger (never left beside it).
      await asSuper("update public.kudos_coach_drafts set scheduled_for = now() + interval '1 day', scheduled_by = 'x@example.com', scheduled_at = now(), post_uncertain = true where id = $1", [id]);
      expect(await row(id)).toMatchObject({ post_uncertain: true, scheduled_for: null });
    });
  });

  describe("the cron's claim", () => {
    it("claims due scheduled announcements once each, soonest first, up to the limit; the claim is the scheduler's and ends the schedule", async () => {
      // Clear anything due from earlier tests.
      while ((await claimDue(20)).length > 0);
      const [a, b, c, future] = [await create(), await create(), await create(), await create()];
      for (const id of [a, b, c, future]) await schedule(id, inHours(1), id === b ? "boss@example.com" : EMAIL[HEAD]!);
      await asSuper("update public.kudos_coach_drafts set scheduled_for = now() - interval '3 minutes' where id = $1", [b]);
      await asSuper("update public.kudos_coach_drafts set scheduled_for = now() - interval '2 minutes' where id = $1", [a]);
      await asSuper("update public.kudos_coach_drafts set scheduled_for = now() - interval '1 minutes' where id = $1", [c]);
      const first = await claimDue(2);
      expect(first.map((x) => x.id)).toEqual([b, a]);
      expect(first[0]!.scheduled_by).toBe("boss@example.com");
      expect(new Set(first.map((x) => x.attempt)).size).toBe(2);
      expect(await row(b)).toMatchObject({ scheduled_for: null, posting_claimed_by: "boss@example.com", posting_attempt: first[0]!.attempt, status: "pending" });
      // The next run gets only what's left and due; then nothing.
      expect((await claimDue(5)).map((x) => x.id)).toEqual([c]);
      expect(await claimDue(5)).toEqual([]);
      expect((await row(future)).scheduled_for).not.toBeNull();
      // The claim posts like any other: confirm, then finish; the scheduler is recorded as who approved it.
      expect((await asService<{ r: boolean }>("select public.kudos_coach_confirm_post($1, $2) as r", [b, first[0]!.attempt]))[0]!.r).toBe(true);
      expect((await asService<{ r: boolean }>("select public.kudos_coach_finish_post($1, $2, 'C0KUDOS', '1800000000.000200') as r", [b, first[0]!.attempt]))[0]!.r).toBe(true);
      expect(await row(b)).toMatchObject({ status: "approved", decided_by: "boss@example.com", scheduled_for: null });
    });

    it("a refused scheduled post waits again as a plain draft with the error (never picked again by itself); an unconfirmed one is held", async () => {
      const [refused, unsure] = [await create(), await create()];
      for (const id of [refused, unsure]) {
        await schedule(id, inHours(1));
        await makeDue(id);
      }
      const claims = await claimDue(5);
      const of = (id: string) => claims.find((x) => x.id === id)!.attempt;
      await asService("select public.kudos_coach_release_post($1, $2, 'Scheduled post failed: Slack refused the post (not_in_channel). Nothing was posted.', false)", [refused, of(refused)]);
      await asService("select public.kudos_coach_release_post($1, $2, 'Scheduled post not confirmed: Slack didn''t confirm the post (http_503).', true)", [unsure, of(unsure)]);
      expect(await row(refused)).toMatchObject({ status: "pending", scheduled_for: null, post_uncertain: false, last_error: expect.stringMatching(/^Scheduled post failed:/) });
      expect(await row(unsure)).toMatchObject({ status: "pending", scheduled_for: null, post_uncertain: true });
      expect(await claimDue(5)).toEqual([]);
      // The held one can't be scheduled again until an admin resolves it.
      expect(await schedule(unsure, inHours(2))).toMatchObject({ scheduled: false, reason: "uncertain" });
    });

    it("refuses a batch size outside 1–20", async () => {
      for (const n of [0, 21, -1]) expect(await errorOf(() => claimDue(n))).toMatch(/Claim 1 to 20/);
    });
  });

  describe("proposed_send_at, the waiting cap, holiday sets and the built-in keys", () => {
    it("a bot's 50-waiting cap leaves out scheduled drafts (they were approved for later)", async () => {
      const OTHER = "97510000-0000-4000-8000-000000000002";
      await asService(`insert into public.kudos_bot_tokens (id, name, token_prefix, token_hash, scopes, created_by) values ($1, 'Second', 'kudos_coach_SaSaSb', $2, '{draft}', 'sa.head@example.com')`, [OTHER, "9".repeat(64)]);
      const make = async (n: number) =>
        (await asService<{ r: { id: string } }>("select public.kudos_coach_create_draft($1, $2::jsonb) as r", [OTHER, JSON.stringify({ kind: "announcement", body: `Cap ${n}` })]))[0]!.r.id;
      const ids: string[] = [];
      for (let i = 0; i < MAX_PENDING_DRAFTS_PER_BOT; i++) ids.push(await make(i));
      expect(await errorOf(() => make(99))).toMatch(/already has 50 drafts waiting/);
      await schedule(ids[0]!, inHours(4));
      expect(await make(100)).toMatch(/^[0-9a-f-]{36}$/);
      expect(await errorOf(() => make(101))).toMatch(/already has 50 drafts waiting/);
    });

    it("create_draft stores an announcement's proposed time; never on a proposal; never far past or over a year ahead", async () => {
      const at = inHours(26);
      const id = await create({ proposed_send_at: at });
      expect((await asSuper<{ proposed_send_at: Date }>("select proposed_send_at from public.kudos_coach_drafts where id = $1", [id]))[0]!.proposed_send_at.toISOString()).toBe(at);
      expect(await errorOf(() => create({ kind: "giveaway", title: "Raffle", proposed_send_at: at }))).toMatch(/kudos_coach_drafts_send_at_check/);
      expect(await errorOf(() => create({ proposed_send_at: new Date(Date.now() - 3_600_000).toISOString() }))).toMatch(/from now to a year ahead/);
      expect(await errorOf(() => create({ proposed_send_at: new Date(Date.now() + 400 * 86_400_000).toISOString() }))).toMatch(/from now to a year ahead/);
    });

    it("admins change the holiday sets with their own session; members can't; only the three sets", async () => {
      await actAs(db, EMAIL[HEAD]!);
      await rows("update public.settings set holiday_sets = '{jewish,other_religious}'");
      await actAsSuperuser(db);
      expect((await asSuper<{ holiday_sets: string[] }>("select holiday_sets from public.settings"))[0]!.holiday_sets).toEqual(["jewish", "other_religious"]);
      await actAs(db, EMAIL[MEMBER]!);
      await rows("update public.settings set holiday_sets = '{}'");
      await actAsSuperuser(db);
      expect((await asSuper<{ holiday_sets: string[] }>("select holiday_sets from public.settings"))[0]!.holiday_sets).toEqual(["jewish", "other_religious"]);
      expect(await errorOf(() => asSuper("update public.settings set holiday_sets = '{secular,christmas}'"))).toMatch(/kudos_settings_holiday_sets_check/);
      expect(await errorOf(() => asSuper("update public.settings set holiday_sets = null"))).toMatch(/null/);
      await asSuper("update public.settings set holiday_sets = '{}'");
      await asSuper("update public.settings set holiday_sets = '{secular,jewish}'");
    });

    it("the built-in key check takes the new Jewish holidays (one check, the old 15-key one is gone)", async () => {
      await asService("insert into public.kudos_special_dates (name, builtin_key, hidden) values ('Tu BiShvat', 'tu_bishvat', true)");
      expect(await errorOf(() => asService("insert into public.kudos_special_dates (name, builtin_key, hidden) values ('Groundhog Day', 'groundhog_day', true)"))).toMatch(/kudos_special_dates_builtin_key_check/);
      const checks = await asSuper<{ conname: string }>(
        "select conname from pg_constraint where conrelid = 'public.kudos_special_dates'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%builtin_key = ANY%'",
      );
      expect(checks.map((c) => c.conname)).toEqual(["kudos_special_dates_builtin_key_check"]);
    });
  });
});
