import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { MAX_PENDING_DRAFTS_PER_BOT, MAX_REFUSALS_LOGGED_PER_MINUTE, POST_CLAIM_MINUTES } from "@/lib/coach/limits";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { ALL_TABLES, COACH_TABLES } from "./tables";

// The Kudos Coach connector build's one migration: bot tokens (hash only), the call log, rate
// counters, special dates and coach drafts. Additive, re-runnable, RLS on every table, nothing for
// anon, admins read (never the hash), writes only through the service role.

const FILE = "20261218000100_kudos_coach_connector.sql";
const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;

const P = (n: number) => `97000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const HEAD = P(1); // admin
const MANAGER = P(2); // rewards manager
const MEMBER = P(3);
const GUEST = P(4);
const GONE = P(5);
const EMAIL: Record<string, string> = {
  [HEAD]: "cc.head@example.com",
  [MANAGER]: "cc.manager@example.com",
  [MEMBER]: "cc.member@example.com",
  [GUEST]: "cc.guest@example.com",
  [GONE]: "cc.gone@example.com",
};
const TOKEN = "97100000-0000-4000-8000-000000000001";
const READ_ONLY = "97100000-0000-4000-8000-000000000002";
const REVOKED = "97100000-0000-4000-8000-000000000003";
const GROUP = "97200000-0000-4000-8000-000000000001";
const AWARD = "97300000-0000-4000-8000-000000000001";
const ARCHIVED_AWARD = "97300000-0000-4000-8000-000000000002";
const HASH = (c: string) => c.repeat(64);
const SERVICE_FUNCTIONS = [
  "kudos_bot_auth(text)",
  "kudos_bot_take(uuid, integer, integer)",
  "kudos_bot_log_call(uuid, text, text, text, integer)",
  "kudos_coach_create_draft(uuid, jsonb)",
  "kudos_coach_edit_draft(uuid, jsonb, text)",
  "kudos_coach_decide_draft(uuid, text, text, text)",
  "kudos_coach_claim_post(uuid, text)",
  "kudos_coach_confirm_post(uuid, uuid)",
  "kudos_coach_finish_post(uuid, uuid, text, text)",
  "kudos_coach_release_post(uuid, uuid, text, boolean)",
  "kudos_coach_resolve_post(uuid, text, text)",
];

describe("Kudos Coach migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the one new migration, after every other (the admin layout build's is right before it)", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-9)!.file).toBe(FILE);
    // Then the scheduled announcements and holiday sets build's.
    expect(MIGRATIONS.at(-8)!.file).toBe("20261220000100_kudos_scheduled_announcements.sql");
    // Then the V1 launch hardening one (policies rewritten with the same conditions, new columns).
    expect(MIGRATIONS.at(-7)!.file).toBe("20261221000100_kudos_v1_launch_hardening.sql");
    // Then the order tracking build's.
    expect(MIGRATIONS.at(-6)!.file).toBe("20261228000100_kudos_order_tracking.sql");
    // Then the store upgrade build's two (product types, more starter shelf gifts).
    expect(MIGRATIONS.at(-5)!.file).toBe("20261229000100_kudos_product_types.sql");
    expect(MIGRATIONS.at(-4)!.file).toBe("20261229000200_kudos_starter_shelf_more.sql");
    expect(MIGRATIONS.at(-10)!.file).toBe("20261217000100_kudos_rewards_manager.sql");
  });

  it("creates only new kudos_* tables (if missing), changes no rows outside its functions, drops only its own policies and triggers", () => {
    const tables = [...sql.matchAll(/create\s+table\s+if\s+not\s+exists\s+public\.(\w+)/gi)].map((m) => m[1]!);
    expect(tables.sort()).toEqual([...COACH_TABLES].sort());
    expect(sql).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
    expect(sql.replace(/\$\$[\s\S]*?\$\$/g, "")).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|truncate)\b/i);
    expect(sql).not.toMatch(/\bdrop\s+(table|column|function|constraint)\b/i);
    expect(sql).not.toMatch(/\balter\s+table\s+public\.(?!kudos_(bot_tokens|bot_calls|bot_rate_events|special_dates|coach_drafts)\b)/i);
    const drops = [...sql.matchAll(/\bdrop\s+(\w+)\s+if\s+exists\s+(\w+)/gi)].map((m) => `${m[1]!.toLowerCase()} ${m[2]}`);
    for (const d of drops) expect(d).toMatch(/^(policy|trigger) kudos_(bot|coach|special)_/);
    for (const table of tables) expect(ALL_TABLES).toContain(table);
  });

  it("every new function: a fixed search_path; the definer ones service role only, never public, anon or authenticated", () => {
    const fns = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)\(/gi)].map((m) => m[1]);
    expect(fns).toEqual([
      "kudos_bot_tokens_guard",
      "kudos_coach_drafts_guard",
      "kudos_bot_auth",
      "kudos_bot_take",
      "kudos_bot_log_call",
      "kudos_coach_create_draft",
      "kudos_coach_edit_draft",
      "kudos_coach_decide_draft",
      "kudos_coach_claim_post",
      "kudos_coach_confirm_post",
      "kudos_coach_finish_post",
      "kudos_coach_release_post",
      "kudos_coach_resolve_post",
    ]);
    for (const sig of SERVICE_FUNCTIONS) {
      const name = sig.slice(0, sig.indexOf("("));
      expect(sql).toMatch(new RegExp(`function\\s+public\\.${name}\\([^)]*\\)[\\s\\S]*?security\\s+definer\\s+set\\s+search_path\\s*=\\s*''`, "i"));
      expect(sql).toContain(`revoke execute on function public.${sig} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${sig} to service_role;`);
    }
    expect(sql).not.toMatch(/\bgrant\b[^;]*\banon\b/i);
    expect(sql).not.toMatch(/grant\s+(insert|update|delete|all)[^;]*to\s+authenticated/i);
  });

  it("GIFs: only an announcement's optional gif_url (no GIF tables, no curated set)", () => {
    // Every GIF word in the file is the column (or "GIF" in a comment).
    expect([...sql.matchAll(/\b(gif\w*)/gi)].map((m) => m[1]!.toLowerCase()).filter((w) => w !== "gif_url" && w !== "gif")).toEqual([]);
    expect([...sql.matchAll(/create\s+table\s+if\s+not\s+exists\s+public\.(\w+)/gi)].map((m) => m[1]).filter((t) => /gif/i.test(t!))).toEqual([]);
    expect(sql).toContain("constraint kudos_coach_drafts_gif_check check (kind = 'announcement' or gif_url is null)");
  });

  it("the TS limits match the SQL (pending drafts per bot, refusals logged a minute, the posting lease)", () => {
    expect(sql).toContain(`if pending >= ${MAX_PENDING_DRAFTS_PER_BOT} then`);
    expect(sql).toContain(`if recent >= ${MAX_REFUSALS_LOGGED_PER_MINUTE} then`);
    expect(sql.match(new RegExp(`interval '${POST_CLAIM_MINUTES} minutes'`, "g"))!.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Kudos Coach migration (PGlite)", () => {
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
  const draft = (over: Record<string, unknown> = {}) => ({ kind: "announcement", title: "Hello", body: "A note for everyone", ...over });
  const create = async (token: string, p: Record<string, unknown>) =>
    (await asService<{ r: { created: boolean; id: string; status: string } }>("select public.kudos_coach_create_draft($1, $2::jsonb) as r", [token, JSON.stringify(p)]))[0]!.r;

  beforeAll(async () => {
    db = await createDatabase();
    // Applied a second time: nothing changes, nothing fails.
    await db.exec(MIGRATION.sql);
    await asSuper(
      `insert into public.people (id, email, display_name, is_active, is_guest) values
        ($1, $6, 'Hila Head', true, false), ($2, $7, 'Rami Manager', true, false), ($3, $8, 'Mia Member', true, false),
        ($4, $9, 'Gal Guest', true, true), ($5, $10, 'Gone Person', false, false)`,
      [HEAD, MANAGER, MEMBER, GUEST, GONE, EMAIL[HEAD], EMAIL[MANAGER], EMAIL[MEMBER], EMAIL[GUEST], EMAIL[GONE]],
    );
    await asSuper(`insert into public.people_giving_settings (person_id, role) values ($1, 'admin'), ($2, 'rewards_manager')`, [HEAD, MANAGER]);
    await asSuper("insert into public.kudos_groups (id, name) values ($1, 'Design')", [GROUP]);
    await asSuper(
      `insert into public.kudos_awards (id, name, points, active, archived_at) values ($1, 'Star', 50, true, null), ($2, 'Old', 10, false, now())`,
      [AWARD, ARCHIVED_AWARD],
    );
    await asService(
      `insert into public.kudos_bot_tokens (id, name, token_prefix, token_hash, scopes, created_by) values
        ($1, 'Coach', 'kudos_coach_AbCdEf', $4, '{read,draft}', 'cc.head@example.com'),
        ($2, 'Reader', 'kudos_coach_GhIjKl', $5, '{read}', 'cc.head@example.com'),
        ($3, 'Old bot', 'kudos_coach_MnOpQr', $6, '{read,draft}', 'cc.head@example.com')`,
      [TOKEN, READ_ONLY, REVOKED, HASH("a"), HASH("b"), HASH("c")],
    );
    await asService("update public.kudos_bot_tokens set revoked_at = now(), revoked_by = 'cc.head@example.com' where id = $1", [REVOKED]);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  describe("row level security", () => {
    it("RLS is on for every new table", async () => {
      const on = await asSuper<{ relname: string; relrowsecurity: boolean }>(
        "select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname = any($1)",
        [COACH_TABLES],
      );
      expect(on).toHaveLength(COACH_TABLES.length);
      for (const t of on) expect(t.relrowsecurity, t.relname).toBe(true);
    });

    it("anon reads nothing (a permission error on every table)", async () => {
      for (const table of COACH_TABLES) {
        await actAsAnon(db);
        expect(await errorOf(() => rows(`select * from public.${table}`)), table).toMatch(/permission denied/);
      }
    });

    it("members and rewards managers read none of the rows", async () => {
      await create(TOKEN, draft({ idempotency_key: "rls-check-0001" }));
      await asService("select public.kudos_bot_log_call($1, 'kudos_recent_activity', 'ok', 'days=7', 12)", [TOKEN]);
      await asService("insert into public.kudos_special_dates (name, month, day) values ('Founders day', 6, 1)");
      for (const who of [MEMBER, MANAGER]) {
        await actAs(db, EMAIL[who]!);
        for (const table of ["kudos_bot_calls", "kudos_special_dates", "kudos_coach_drafts"]) expect(await rows(`select * from public.${table}`), `${who} ${table}`).toEqual([]);
        expect(await rows("select id, name from public.kudos_bot_tokens"), who).toEqual([]);
        expect(await errorOf(() => rows("select * from public.kudos_bot_rate_events"))).toMatch(/permission denied/);
        await actAsSuperuser(db);
      }
    });

    it("admins read tokens (never the hash), the call log, special dates and drafts; they write nothing directly", async () => {
      await actAs(db, EMAIL[HEAD]!);
      expect((await rows<{ name: string }>("select name from public.kudos_bot_tokens order by name")).map((r) => r.name)).toEqual(["Coach", "Old bot", "Reader"]);
      expect(await errorOf(() => rows("select token_hash from public.kudos_bot_tokens"))).toMatch(/permission denied/);
      await actAs(db, EMAIL[HEAD]!);
      expect((await rows("select * from public.kudos_bot_calls")).length).toBeGreaterThan(0);
      expect((await rows("select * from public.kudos_special_dates")).length).toBeGreaterThan(0);
      expect((await rows("select * from public.kudos_coach_drafts")).length).toBeGreaterThan(0);
      for (const write of [
        "update public.kudos_coach_drafts set status = 'approved'",
        "insert into public.kudos_special_dates (name, month, day) values ('x', 1, 1)",
        "delete from public.kudos_special_dates",
        "update public.kudos_bot_tokens set revoked_at = null",
        "insert into public.kudos_bot_calls (tool, outcome) values ('x', 'ok')",
      ]) {
        await actAs(db, EMAIL[HEAD]!);
        expect(await errorOf(() => rows(write)), write).toMatch(/permission denied/);
      }
      // An owner (allowlisted) reads them too.
      await actAs(db, PLACEHOLDER_OWNER_EMAILS[0]!);
      expect((await rows("select id from public.kudos_coach_drafts")).length).toBeGreaterThan(0);
    });

    it("no session may run the service-role functions", async () => {
      for (const email of [EMAIL[MEMBER]!, EMAIL[HEAD]!, PLACEHOLDER_OWNER_EMAILS[0]!]) {
        await actAs(db, email);
        expect(await errorOf(() => rows("select public.kudos_bot_auth($1)", [HASH("a")])), email).toMatch(/permission denied/);
        await actAs(db, email);
        expect(await errorOf(() => rows("select public.kudos_coach_create_draft($1, $2::jsonb)", [TOKEN, JSON.stringify(draft())])), email).toMatch(/permission denied/);
      }
      await actAsAnon(db);
      expect(await errorOf(() => rows("select public.kudos_bot_take($1, 60, 1000)", [TOKEN]))).toMatch(/permission denied/);
    });
  });

  describe("tokens", () => {
    it("kudos_bot_auth: the token by its hash (with revoked), null for anything else; last use moves on", async () => {
      const { r } = (await asService<{ r: Record<string, unknown> }>("select public.kudos_bot_auth($1) as r", [HASH("a")]))[0]!;
      expect(r).toMatchObject({ id: TOKEN, name: "Coach", scopes: ["read", "draft"], token_hash: HASH("a"), revoked: false });
      expect((await asService<{ r: Record<string, unknown> }>("select public.kudos_bot_auth($1) as r", [HASH("c")]))[0]!.r).toMatchObject({ id: REVOKED, revoked: true });
      for (const h of [HASH("d"), "not-a-hash", HASH("A")]) expect((await asService<{ r: unknown }>("select public.kudos_bot_auth($1) as r", [h]))[0]!.r, h).toBeNull();
      expect((await asSuper<{ last_used_at: string | null }>("select last_used_at from public.kudos_bot_tokens where id = $1", [TOKEN]))[0]!.last_used_at).not.toBeNull();
      expect((await asSuper<{ last_used_at: string | null }>("select last_used_at from public.kudos_bot_tokens where id = $1", [REVOKED]))[0]!.last_used_at).toBeNull();
    });

    it("only a hash is stored; scopes are {read}, {draft} or {read,draft}; the hash is unique", async () => {
      const bad = [
        ["bad-hash", "{read}"],
        [HASH("e"), "{admin}"],
        [HASH("e"), "{}"],
        [HASH("e"), "{draft,read}"],
        [HASH("a"), "{read}"],
      ];
      for (const [hash, scopes] of bad) {
        expect(
          await errorOf(() => asService("insert into public.kudos_bot_tokens (name, token_prefix, token_hash, scopes, created_by) values ('x', 'kudos_coach_AbCdEf', $1, $2, 'a@example.com')", [hash, scopes])),
          `${hash} ${scopes}`,
        ).toMatch(/violates (check|unique) constraint/);
      }
    });

    it("a token can't be changed, and a revoked one stays revoked", async () => {
      expect(await errorOf(() => asService("update public.kudos_bot_tokens set scopes = '{read}' where id = $1", [TOKEN]))).toMatch(/can't be changed/);
      expect(await errorOf(() => asService("update public.kudos_bot_tokens set token_hash = $2 where id = $1", [TOKEN, HASH("f")]))).toMatch(/can't be changed/);
      expect(await errorOf(() => asService("update public.kudos_bot_tokens set revoked_at = null, revoked_by = null where id = $1", [REVOKED]))).toMatch(/stays revoked/);
    });
  });

  describe("rate limits and the call log", () => {
    it("kudos_bot_take counts per token and refuses past the minute limit, then the day limit", async () => {
      const take = async (perMinute: number, perDay: number) => (await asService<{ r: string | null }>("select public.kudos_bot_take($1, $2, $3) as r", [READ_ONLY, perMinute, perDay]))[0]!.r;
      expect(await take(2, 1000)).toBeNull();
      expect(await take(2, 1000)).toBeNull();
      expect(await take(2, 1000)).toBe("minute");
      // Older calls (last hour) count for the day only.
      await asSuper("update public.kudos_bot_rate_events set at = now() - interval '1 hour' where token_id = $1", [READ_ONLY]);
      expect(await take(2, 3)).toBeNull();
      expect(await take(2, 3)).toBe("day");
      // Counters older than 2 days are dropped on the way.
      await asSuper("update public.kudos_bot_rate_events set at = now() - interval '3 days' where token_id = $1", [READ_ONLY]);
      expect(await take(2, 3)).toBeNull();
      expect((await asSuper<{ n: number }>("select count(*)::int as n from public.kudos_bot_rate_events where token_id = $1", [READ_ONLY]))[0]!.n).toBe(1);
      expect(await errorOf(() => asService("select public.kudos_bot_take($1, 0, 10)", [READ_ONLY]))).toMatch(/per-minute/);
    });

    it("kudos_bot_log_call writes every call; refusals at most 20 a minute per token (and for no token)", async () => {
      await asSuper("delete from public.kudos_bot_calls");
      for (let i = 0; i < 25; i++) await asService("select public.kudos_bot_log_call(null, 'auth', 'unauthorized', 'unknown token', 1)");
      for (let i = 0; i < 25; i++) await asService("select public.kudos_bot_log_call($1, 'rate_limit', 'rate_limited', '', 1)", [TOKEN]);
      for (let i = 0; i < 25; i++) await asService("select public.kudos_bot_log_call($1, 'kudos_recent_activity', 'ok', 'days=7', 3)", [TOKEN]);
      const counts = await asSuper<{ outcome: string; n: number }>("select outcome, count(*)::int as n from public.kudos_bot_calls group by outcome order by outcome");
      expect(counts).toEqual([
        { outcome: "ok", n: 25 },
        { outcome: "rate_limited", n: 20 },
        { outcome: "unauthorized", n: 20 },
      ]);
      expect(await errorOf(() => asService("select public.kudos_bot_log_call(null, 'x', 'weird', '', 1)"))).toMatch(/violates check constraint/);
    });
  });

  describe("drafts", () => {
    it("a draft is inserted and nothing else (no kudos, ledger, award grants, challenges or settings change)", async () => {
      const counts = async () =>
        asSuper<Record<string, number>>(
          `select (select count(*)::int from public.kudos) as kudos, (select count(*)::int from public.points_ledger) as ledger,
                  (select count(*)::int from public.kudos_award_grants) as grants, (select count(*)::int from public.kudos_challenges) as challenges,
                  (select count(*)::int from public.kudos_awards) as awards, (select md5(row_to_json(s)::text) from public.settings s limit 1)::text as settings`,
        );
      const before = await counts();
      const r = await create(TOKEN, draft({ kind: "spot_award", title: "Star of the week", suggested_points: 50, award_id: AWARD, audience_person_ids: [MEMBER], audience_group_ids: [GROUP], proposed_date: "2026-12-20", rationale: "Quiet week" }));
      expect(r.created).toBe(true);
      expect(await counts()).toEqual(before);
      const [row] = await asSuper<Record<string, unknown>>("select * from public.kudos_coach_drafts where id = $1", [r.id]);
      expect(row).toMatchObject({ kind: "spot_award", status: "pending", suggested_points: 50, award_id: AWARD, audience_person_ids: [MEMBER], audience_group_ids: [GROUP], rationale: "Quiet week", decided_at: null });
    });

    it("the same idempotency key returns the first draft", async () => {
      const first = await create(TOKEN, draft({ idempotency_key: "same-key-0001", body: "First" }));
      const again = await create(TOKEN, draft({ idempotency_key: "same-key-0001", body: "Second" }));
      expect(again).toEqual({ created: false, id: first.id, status: "pending" });
      expect((await asSuper<{ body: string }>("select body from public.kudos_coach_drafts where id = $1", [first.id]))[0]!.body).toBe("First");
    });

    it("refuses: a revoked token, a token without draft, guests / people who left / unknown groups, an archived award, points on an announcement", async () => {
      expect(await errorOf(() => create(REVOKED, draft()))).toMatch(/can't draft/);
      expect(await errorOf(() => create(READ_ONLY, draft()))).toMatch(/can't draft/);
      for (const who of [GUEST, GONE, "97000000-0000-4000-8000-999999999999"]) expect(await errorOf(() => create(TOKEN, draft({ audience_person_ids: [who] }))), who).toMatch(/isn't an active teammate/);
      expect(await errorOf(() => create(TOKEN, draft({ audience_group_ids: ["97200000-0000-4000-8000-999999999999"] })))).toMatch(/group in the audience doesn't exist/);
      expect(await errorOf(() => create(TOKEN, draft({ kind: "spot_award", award_id: ARCHIVED_AWARD })))).toMatch(/isn't active/);
      expect(await errorOf(() => create(TOKEN, draft({ suggested_points: 10 })))).toMatch(/violates check constraint/);
      expect(await errorOf(() => create(TOKEN, draft({ kind: "giveaway", award_id: AWARD })))).toMatch(/violates check constraint/);
      expect(await errorOf(() => create(TOKEN, draft({ body: "" })))).toMatch(/violates check constraint/);
    });

    it(`at most ${MAX_PENDING_DRAFTS_PER_BOT} waiting drafts per bot`, async () => {
      const pending = (await asSuper<{ n: number }>("select count(*)::int as n from public.kudos_coach_drafts where token_id = $1 and status = 'pending'", [TOKEN]))[0]!.n;
      for (let i = pending; i < MAX_PENDING_DRAFTS_PER_BOT; i++) await create(TOKEN, draft({ body: `Note ${i}` }));
      expect(await errorOf(() => create(TOKEN, draft({ body: "One too many" })))).toMatch(/already has 50 drafts waiting/);
      // A retry with a known key still answers.
      expect((await create(TOKEN, draft({ idempotency_key: "same-key-0001" }))).created).toBe(false);
      await asSuper("delete from public.kudos_coach_drafts where token_id = $1 and body like 'Note %'", [TOKEN]);
    });

    it("decide: a proposal is approved (nothing else moves); a second click gets acted false; an announcement can't be approved without posting", async () => {
      const proposal = await create(TOKEN, draft({ kind: "giveaway", title: "Raffle", suggested_points: 100 }));
      const ledger = (await asSuper<{ n: number }>("select count(*)::int as n from public.points_ledger"))[0]!.n;
      const { r } = (await asService<{ r: Record<string, unknown> }>("select public.kudos_coach_decide_draft($1, 'approve', 'CC.Head@example.com', null) as r", [proposal.id]))[0]!;
      expect(r).toEqual({ acted: true, status: "approved", decided_by: "cc.head@example.com" });
      expect((await asSuper<{ n: number }>("select count(*)::int as n from public.points_ledger"))[0]!.n).toBe(ledger);
      const { r: again } = (await asService<{ r: Record<string, unknown> }>("select public.kudos_coach_decide_draft($1, 'decline', 'other@example.com', 'no') as r", [proposal.id]))[0]!;
      expect(again).toEqual({ acted: false, status: "approved", decided_by: "cc.head@example.com" });
      const ann = await create(TOKEN, draft());
      expect(await errorOf(() => asService("select public.kudos_coach_decide_draft($1, 'approve', 'a@example.com', null)", [ann.id]))).toMatch(/approved by posting it/);
      const { r: declined } = (await asService<{ r: Record<string, unknown> }>("select public.kudos_coach_decide_draft($1, 'decline', 'a@example.com', '  Not this week  ') as r", [ann.id]))[0]!;
      expect(declined).toMatchObject({ acted: true, status: "declined" });
      expect((await asSuper<{ decline_reason: string }>("select decline_reason from public.kudos_coach_drafts where id = $1", [ann.id]))[0]!.decline_reason).toBe("Not this week");
      // A decided draft never changes again (the guard trigger).
      expect(await errorOf(() => asService("update public.kudos_coach_drafts set body = 'changed' where id = $1", [ann.id]))).toMatch(/already decided/);
    });

    it("posting: claim (a lease, one attempt), confirm, finish only by that attempt (approved with the ts), release keeps it waiting with the error", async () => {
      const ann = await create(TOKEN, draft());
      const claim = async (actor: string) => (await asService<{ r: Record<string, unknown> }>("select public.kudos_coach_claim_post($1, $2) as r", [ann.id, actor]))[0]!.r;
      const confirm = async (attempt: unknown) => (await asService<{ r: boolean }>("select public.kudos_coach_confirm_post($1, $2) as r", [ann.id, attempt]))[0]!.r;
      const finish = async (attempt: unknown, ts: string) => (await asService<{ r: boolean }>("select public.kudos_coach_finish_post($1, $2, 'C0KUDOS', $3) as r", [ann.id, attempt, ts]))[0]!.r;
      const release = async (attempt: unknown, error: string) => (await asService<{ r: boolean }>("select public.kudos_coach_release_post($1, $2, $3, false) as r", [ann.id, attempt, error]))[0]!.r;
      const first = await claim("a@example.com");
      expect(first).toMatchObject({ claimed: true, attempt: expect.stringMatching(/^[0-9a-f-]{36}$/) });
      expect(await claim("b@example.com")).toMatchObject({ claimed: false, reason: "busy", decided_by: "a@example.com" });
      expect(await confirm(first.attempt)).toBe(true);
      const stranger = "97900000-0000-4000-8000-000000000001";
      expect(await confirm(stranger)).toBe(false);
      // No edit or decision while it's being posted.
      expect((await asService<{ r: boolean }>("select public.kudos_coach_edit_draft($1, $2::jsonb, 'b@example.com') as r", [ann.id, JSON.stringify({ body: "x" })]))[0]!.r).toBe(false);
      expect(await errorOf(() => asService("select public.kudos_coach_decide_draft($1, 'decline', 'b@example.com', null)", [ann.id]))).toMatch(/being posted/);
      // Another attempt can't finish or release it.
      expect(await finish(stranger, "1700000000.000001")).toBe(false);
      expect(await release(stranger, "x")).toBe(false);
      // Released: waiting again, with the error.
      expect(await release(first.attempt, "Slack refused the post (channel_not_found).")).toBe(true);
      expect((await asSuper<Record<string, unknown>>("select status, posting_claimed_at, last_error from public.kudos_coach_drafts where id = $1", [ann.id]))[0]).toEqual({
        status: "pending",
        posting_claimed_at: null,
        last_error: "Slack refused the post (channel_not_found).",
      });
      // A claim left past its lease (the server stopped mid-post) is never claimed again: it's held
      // until an admin says whether it's in the channel.
      const second = await claim("a@example.com");
      expect(second).toMatchObject({ claimed: true });
      await asSuper(`update public.kudos_coach_drafts set posting_claimed_at = now() - interval '${POST_CLAIM_MINUTES + 1} minutes' where id = $1`, [ann.id]);
      // A late attempt can't confirm (it never posts).
      expect(await confirm(second.attempt)).toBe(false);
      expect(await claim("b@example.com")).toEqual({ claimed: false, reason: "uncertain", status: "pending", decided_by: null });
      expect((await asSuper<Record<string, unknown>>("select post_uncertain, posting_claimed_at, last_error from public.kudos_coach_drafts where id = $1", [ann.id]))[0]).toEqual({
        post_uncertain: true,
        posting_claimed_at: null,
        last_error: "An earlier post was interrupted. It may be in the kudos channel.",
      });
      expect(await claim("b@example.com")).toMatchObject({ claimed: false, reason: "uncertain" });
      // Checked: it isn't there, so it can be posted.
      expect((await asService<{ r: boolean }>("select public.kudos_coach_resolve_post($1, 'b@example.com', 'not_posted') as r", [ann.id]))[0]!.r).toBe(true);
      const third = await claim("b@example.com");
      expect(third).toMatchObject({ claimed: true });
      // The older attempt (same draft, held and resolved since) can't finish on the newer claim.
      expect(await finish(second.attempt, "1700000000.000009")).toBe(false);
      expect(await finish(third.attempt, "1700000000.000002")).toBe(true);
      expect((await asSuper<Record<string, unknown>>("select status, decided_by, result_channel, result_ts, last_error from public.kudos_coach_drafts where id = $1", [ann.id]))[0]).toEqual({
        status: "approved",
        decided_by: "b@example.com",
        result_channel: "C0KUDOS",
        result_ts: "1700000000.000002",
        last_error: null,
      });
      expect(await claim("a@example.com")).toMatchObject({ claimed: false, reason: "decided", status: "approved" });
      // A proposal is never posted.
      const proposal = await create(TOKEN, draft({ kind: "incentive", title: "Step challenge" }));
      expect(await errorOf(() => asService("select public.kudos_coach_claim_post($1, 'a@example.com')", [proposal.id]))).toMatch(/Only an announcement/);
      // An approved announcement must have its post saved.
      expect(await errorOf(() => asSuper("update public.kudos_coach_drafts set status = 'approved', decided_at = now(), decided_by = 'x@example.com' where id = $1", [proposal.id]))).toBe("");
      const other = await create(TOKEN, draft());
      expect(await errorOf(() => asSuper("update public.kudos_coach_drafts set status = 'approved', decided_at = now(), decided_by = 'x@example.com' where id = $1", [other.id]))).toMatch(/kudos_coach_drafts_posted_check/);
    });

    it("edit: a waiting draft's text, audience and points (never an announcement's points); marked edited", async () => {
      const p = await create(TOKEN, draft({ kind: "incentive", title: "Walk more", suggested_points: 20 }));
      const ok = await asService<{ r: boolean }>("select public.kudos_coach_edit_draft($1, $2::jsonb, 'CC.Head@example.com') as r", [
        p.id,
        JSON.stringify({ title: "Walk more!", body: "New text", audience_person_ids: [MEMBER], audience_group_ids: [], suggested_points: "40" }),
      ]);
      expect(ok[0]!.r).toBe(true);
      expect((await asSuper<Record<string, unknown>>("select title, body, suggested_points, edited, edited_by, audience_person_ids from public.kudos_coach_drafts where id = $1", [p.id]))[0]).toEqual({
        title: "Walk more!",
        body: "New text",
        suggested_points: 40,
        edited: true,
        edited_by: "cc.head@example.com",
        audience_person_ids: [MEMBER],
      });
      expect(await errorOf(() => asService("select public.kudos_coach_edit_draft($1, $2::jsonb, 'a@example.com')", [p.id, JSON.stringify({ body: "x", audience_person_ids: [GUEST] })]))).toMatch(/isn't an active teammate/);
      const ann = await create(TOKEN, draft());
      await asService("select public.kudos_coach_edit_draft($1, $2::jsonb, 'a@example.com')", [ann.id, JSON.stringify({ body: "y", suggested_points: "10" })]);
      expect((await asSuper<{ suggested_points: number | null }>("select suggested_points from public.kudos_coach_drafts where id = $1", [ann.id]))[0]!.suggested_points).toBeNull();
    });
  });

  describe("GIF links and unconfirmed posts", () => {
    const GIF = "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif";

    it("an announcement may carry a gif_url on the allowed hosts (https, ≤ 2,048); a proposal never; edits set and clear it", async () => {
      const ok = await create(TOKEN, draft({ gif_url: GIF }));
      expect((await asSuper<{ gif_url: string }>("select gif_url from public.kudos_coach_drafts where id = $1", [ok.id]))[0]!.gif_url).toBe(GIF);
      for (const url of ["https://i.giphy.com/x.gif", "https://media3.giphy.com/media/x/giphy.webp", "https://media.tenor.com/abc/x.gif", "https://media1.tenor.com/m/x.gif", "https://static.klipy.com/ii/x.gif"]) {
        expect((await create(TOKEN, draft({ gif_url: url }))).created, url).toBe(true);
      }
      for (const url of [
        "http://media.giphy.com/media/x/giphy.gif",
        "https://evil.example.com/x.gif",
        "https://media.giphy.com.evil.example.com/x.gif",
        "https://user@media.giphy.com/x.gif",
        "https://media.giphy.com:8443/x.gif",
        "https://static1.klipy.com/x.gif",
        "https://media.giphy.com/x .gif",
        `https://media.giphy.com/${"a".repeat(2030)}`,
      ]) {
        expect(await errorOf(() => create(TOKEN, draft({ gif_url: url }))), url).toMatch(/violates check constraint/);
      }
      expect(await errorOf(() => create(TOKEN, draft({ kind: "giveaway", gif_url: GIF })))).toMatch(/kudos_coach_drafts_gif_check/);
      await asService("select public.kudos_coach_edit_draft($1, $2::jsonb, 'a@example.com')", [ok.id, JSON.stringify({ body: "Changed", gif_url: "https://media.tenor.com/abc/y.webp" })]);
      expect((await asSuper<{ gif_url: string | null }>("select gif_url from public.kudos_coach_drafts where id = $1", [ok.id]))[0]!.gif_url).toBe("https://media.tenor.com/abc/y.webp");
      await asService("select public.kudos_coach_edit_draft($1, $2::jsonb, 'a@example.com')", [ok.id, JSON.stringify({ body: "Changed", gif_url: "" })]);
      expect((await asSuper<{ gif_url: string | null }>("select gif_url from public.kudos_coach_drafts where id = $1", [ok.id]))[0]!.gif_url).toBeNull();
      const p = await create(TOKEN, draft({ kind: "incentive", title: "Walk" }));
      await asService("select public.kudos_coach_edit_draft($1, $2::jsonb, 'a@example.com')", [p.id, JSON.stringify({ title: "Walk", body: "x", gif_url: GIF })]);
      expect((await asSuper<{ gif_url: string | null }>("select gif_url from public.kudos_coach_drafts where id = $1", [p.id]))[0]!.gif_url).toBeNull();
      await asSuper("delete from public.kudos_coach_drafts where token_id = $1 and status = 'pending'", [TOKEN]);
    });

    it("a post Slack didn't confirm holds the draft: no claim until an admin resolves it; 'posted' approves it with no message, 'not_posted' lets it be posted", async () => {
      const ann = await create(TOKEN, draft());
      const claim = async () => (await asService<{ r: Record<string, unknown> }>("select public.kudos_coach_claim_post($1, 'a@example.com') as r", [ann.id]))[0]!.r;
      const first = await claim();
      expect(first).toMatchObject({ claimed: true });
      await asService("select public.kudos_coach_release_post($1, $2, 'Slack didn''t confirm the post.', true)", [ann.id, first.attempt]);
      expect((await asSuper<Record<string, unknown>>("select post_uncertain, posting_claimed_at from public.kudos_coach_drafts where id = $1", [ann.id]))[0]).toEqual({ post_uncertain: true, posting_claimed_at: null });
      expect(await claim()).toEqual({ claimed: false, reason: "uncertain", status: "pending", decided_by: null });
      // Even long after: there's no lease to run out.
      await asSuper("update public.kudos_coach_drafts set updated_at = now() - interval '2 days' where id = $1", [ann.id]);
      expect(await claim()).toMatchObject({ claimed: false, reason: "uncertain" });
      const resolve = async (r: string) => (await asService<{ r: boolean }>("select public.kudos_coach_resolve_post($1, 'CC.Head@example.com', $2) as r", [ann.id, r]))[0]!.r;
      expect(await resolve("not_posted")).toBe(true);
      expect(await resolve("not_posted")).toBe(false);
      const again = await claim();
      expect(again).toMatchObject({ claimed: true });
      await asService("select public.kudos_coach_release_post($1, $2, 'again', true)", [ann.id, again.attempt]);
      expect(await resolve("posted")).toBe(true);
      expect((await asSuper<Record<string, unknown>>("select status, decided_by, post_uncertain, result_ts from public.kudos_coach_drafts where id = $1", [ann.id]))[0]).toEqual({
        status: "approved",
        decided_by: "cc.head@example.com",
        post_uncertain: true,
        result_ts: null,
      });
      expect(await resolve("not_posted")).toBe(false);
      expect(await errorOf(() => asService("select public.kudos_coach_resolve_post($1, 'a@example.com', 'maybe')", [ann.id]))).toMatch(/Posted or not posted/);
      // Only an announcement can be held.
      const p = await create(TOKEN, draft({ kind: "giveaway", title: "Raffle" }));
      expect(await errorOf(() => asSuper("update public.kudos_coach_drafts set post_uncertain = true where id = $1", [p.id]))).toMatch(/kudos_coach_drafts_uncertain_check/);
    });

    it("a held draft can't be edited; an edit after a lease ran out holds the draft instead of clearing the claim; resolve takes an expired claim", async () => {
      const ann = await create(TOKEN, draft());
      const editIt = async () => (await asService<{ r: boolean }>("select public.kudos_coach_edit_draft($1, $2::jsonb, 'a@example.com') as r", [ann.id, JSON.stringify({ body: "Edited" })]))[0]!.r;
      await asService("select public.kudos_coach_claim_post($1, 'a@example.com')", [ann.id]);
      await asSuper(`update public.kudos_coach_drafts set posting_claimed_at = now() - interval '${POST_CLAIM_MINUTES + 1} minutes' where id = $1`, [ann.id]);
      expect(await editIt()).toBe(false);
      expect((await asSuper<Record<string, unknown>>("select body, post_uncertain, posting_claimed_at from public.kudos_coach_drafts where id = $1", [ann.id]))[0]).toEqual({
        body: "A note for everyone",
        post_uncertain: true,
        posting_claimed_at: null,
      });
      expect(await editIt()).toBe(false);
      // An expired claim nobody touched yet can be resolved directly.
      const other = await create(TOKEN, draft());
      await asService("select public.kudos_coach_claim_post($1, 'a@example.com')", [other.id]);
      expect((await asService<{ r: boolean }>("select public.kudos_coach_resolve_post($1, 'a@example.com', 'posted') as r", [other.id]))[0]!.r).toBe(false);
      await asSuper(`update public.kudos_coach_drafts set posting_claimed_at = now() - interval '${POST_CLAIM_MINUTES + 1} minutes' where id = $1`, [other.id]);
      expect((await asService<{ r: boolean }>("select public.kudos_coach_resolve_post($1, 'a@example.com', 'posted') as r", [other.id]))[0]!.r).toBe(true);
      expect((await asSuper<Record<string, unknown>>("select status, post_uncertain, posting_claimed_at from public.kudos_coach_drafts where id = $1", [other.id]))[0]).toEqual({
        status: "approved",
        post_uncertain: true,
        posting_claimed_at: null,
      });
    });

    it("a retried key answers with the draft's status now; the call log keeps 90 days", async () => {
      const first = await create(TOKEN, draft({ kind: "giveaway", title: "Raffle", idempotency_key: "status-key-0001" }));
      await asService("select public.kudos_coach_decide_draft($1, 'decline', 'a@example.com', null)", [first.id]);
      expect(await create(TOKEN, draft({ kind: "giveaway", title: "Raffle", idempotency_key: "status-key-0001" }))).toEqual({ created: false, id: first.id, status: "declined" });
      await asSuper("insert into public.kudos_bot_calls (token_id, tool, outcome, created_at) values ($1, 'old', 'ok', now() - interval '91 days'), ($1, 'recent', 'ok', now() - interval '89 days')", [TOKEN]);
      await asService("select public.kudos_bot_log_call($1, 'ping', 'ok', '', 1)", [TOKEN]);
      expect((await asSuper<{ tool: string }>("select tool from public.kudos_bot_calls where tool in ('old', 'recent')")).map((r) => r.tool)).toEqual(["recent"]);
    });
  });

  describe("special dates", () => {
    const add = (cols: string, values: string) => asService(`insert into public.kudos_special_dates (${cols}) values (${values})`);

    it("custom dates: a real day (Feb 29 when it repeats or in a leap year), a year exactly when it doesn't repeat, a note up to 300", async () => {
      await add("name, month, day", "'Leap day', 2, 29");
      await add("name, month, day, year, recurring_yearly", "'Launch', 2, 29, 2028, false");
      await add("name, month, day, note", `'Noted', 5, 5, '${"n".repeat(300)}'`);
      for (const [cols, values] of [
        ["name, month, day, year, recurring_yearly", "'Bad leap', 2, 29, 2027, false"],
        ["name, month, day", "'Bad', 4, 31"],
        ["name, month, day", "'Bad', 2, 30"],
        ["name, month, day", "'Bad', 13, 1"],
        ["name, month, day, year", "'Repeats with a year', 1, 1, 2027"],
        ["name, month, day, recurring_yearly", "'Once with no year', 1, 1, false"],
        ["name, month, day, hidden", "'Hidden custom', 1, 1, true"],
        ["name, month, day", "'   ', 1, 1"],
        ["name, month, day, note", `'Long', 1, 1, '${"n".repeat(301)}'`],
        ["name", "'No date'"],
      ]) {
        expect(await errorOf(() => add(cols!, values!)), values).toMatch(/violates check constraint/);
      }
    });

    it("built-ins: a known key only, no date of its own, one row each (hide / show)", async () => {
      await add("name, builtin_key, hidden", "'Halloween', 'halloween', true");
      expect(await errorOf(() => add("name, builtin_key, hidden", "'Halloween', 'halloween', false"))).toMatch(/kudos_special_dates_builtin_key_key/);
      expect(await errorOf(() => add("name, builtin_key", "'Unknown', 'groundhog_day'"))).toMatch(/violates check constraint/);
      expect(await errorOf(() => add("name, builtin_key, month, day", "'Xmas', 'christmas_day', 12, 25"))).toMatch(/violates check constraint/);
      await asService(
        "insert into public.kudos_special_dates (name, builtin_key, hidden) values ('Halloween', 'halloween', false) on conflict (builtin_key) do update set hidden = excluded.hidden",
      );
      expect((await asSuper<{ hidden: boolean }>("select hidden from public.kudos_special_dates where builtin_key = 'halloween'"))[0]!.hidden).toBe(false);
    });
  });

  it("running it again changes nothing", async () => {
    const snapshot = async () =>
      asSuper<Record<string, unknown>>(
        `select (select count(*)::int from public.kudos_coach_drafts) as drafts, (select count(*)::int from public.kudos_bot_tokens) as tokens,
                (select count(*)::int from public.kudos_special_dates) as dates, (select count(*)::int from pg_policies where tablename like 'kudos\\_%') as policies,
                (select count(*)::int from pg_indexes where tablename = any($1)) as indexes`,
        [COACH_TABLES],
      );
    const before = await snapshot();
    await actAsSuperuser(db);
    await db.exec(MIGRATION.sql);
    expect(await snapshot()).toEqual(before);
  });
});
