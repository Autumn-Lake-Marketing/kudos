/**
 * Spot awards and challenges in Postgres (PGlite): the migration's shape; groups (counted people
 * only, a group in use can't be deleted); awards (super admins only, budgets per period in the
 * time zone, who may give, self / guests / bots refused, the reward row, points off = no ledger
 * row, a repeat key, grants append-only); challenges (points only by super admins, the claim
 * window and audience on the database clock, required evidence, the per-person limit, one review
 * per claim, reject pays nothing, no self-review, withdraw); and row level security (no anon;
 * members read awards and grants, only the challenges they're in the audience of, only their own
 * claims and evidence files).
 */
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { awardWindow } from "@/lib/awards/rules";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `8c000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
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
  [ALICE]: "alice.award@example.com",
  [BOB]: "bob.award@example.com",
  [CARA]: "cara.award@example.com",
  [DAN]: "dan.award@example.com",
  [HEAD]: "head.award@example.com",
  [BOSS]: "boss.award@example.com",
};
const OWNER = PLACEHOLDER_OWNER_EMAILS[0]!;
const TZ = "Asia/Hebron";

const MIGRATIONS = readMigrations();
const FILE = "20261130000200_kudos_awards_challenges.sql";
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;

describe("awards and challenges migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the one new migration, after the surveys one and every other (only the QR recognition, celebrations and export, security pass, Slack sign-in, Rewards store and kudos types builds' follow it)", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-17)!.file).toBe(FILE);
    expect(MIGRATIONS.at(-18)!.file).toBe("20261130000100_kudos_surveys.sql");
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

  it("creates only kudos_* tables, functions, indexes, policies and triggers", () => {
    const tables = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)].map((m) => m[1]!);
    expect(tables.sort()).toEqual([
      "kudos_award_givers",
      "kudos_award_grants",
      "kudos_awards",
      "kudos_challenge_admin_messages",
      "kudos_challenge_claims",
      "kudos_challenge_groups",
      "kudos_challenges",
      "kudos_group_members",
      "kudos_groups",
    ]);
    for (const f of [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\(/gi)].map((m) => m[1]!)) expect(f).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)|create\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)/gi)) expect(m[1] ?? m[2]).toMatch(/^kudos_/);
    for (const p of [...sql.matchAll(/create\s+policy\s+(\w+)/gi)].map((m) => m[1]!)) expect(p).toMatch(/^kudos_/);
    for (const t of [...sql.matchAll(/create\s+trigger\s+(\w+)/gi)].map((m) => m[1]!)) expect(t).toMatch(/^kudos_/);
    expect(sql).toMatch(/'kudos-challenge-evidence'/);
  });

  it("is additive: no drops, no changes to the ledger's constraints, only one settings column", () => {
    expect(sql).not.toMatch(/\bdrop\s+(table|column|function|index|view|schema|constraint)\b/i);
    expect(sql).not.toMatch(/^\s*truncate\b/im);
    for (const m of sql.matchAll(/\bupdate\s+public\.(\w+)/gi)) expect(m[1]).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/\bdelete\s+from\s+public\.(\w+)/gi)) expect(m[1]).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/\balter\s+table\s+public\.(\w+)/gi)) expect(m[1] === "settings" || m[1]!.startsWith("kudos_")).toBe(true);
    expect([...sql.matchAll(/add column if not exists (\w+)/gi)].map((m) => m[1])).toEqual(["last_challenges_date"]);
    expect(sql).not.toMatch(/alter table public\.points_ledger/i);
  });

  it("grants nothing to anon; giving, claiming and reviewing are service role only", () => {
    expect(sql).not.toMatch(/grant[^;]*\bto\b[^;]*\banon\b/i);
    for (const fn of [
      "kudos_give_award(uuid, uuid, uuid, text, text, text)",
      "kudos_submit_challenge_claim(uuid, uuid, text, text, text, text, text)",
      "kudos_review_challenge_claim(uuid, uuid, text, text, text)",
      "kudos_withdraw_challenge_claim(uuid, uuid)",
      "kudos_end_due_challenges()",
    ]) {
      const name = fn.replace(/[()]/g, "\\$&");
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.${name} from public, anon, authenticated;`));
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name} to service_role;`));
    }
  });
});

describe("awards and challenges in Postgres (PGlite)", () => {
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
  let keys = 0;
  const key = () => `test-key-${(keys += 1).toString().padStart(6, "0")}`;

  async function saveAward(p: Record<string, unknown>, id: string | null = null) {
    await asService();
    return (await one<{ id: string }>("select public.kudos_save_award($1, $2::jsonb) as id", [id, JSON.stringify({ name: "Culture Champion", emoji: ":star:", description: "", points: 50, budgetCount: 2, period: "quarterly", active: true, ...p })])).id;
  }
  type Given = { given: boolean; grant: { id: string; points: number; award_id: string; period_start: string | null }; budgetLeft: number | null };
  async function give(award: string, giver: string, recipient: string, k = key(), message = "For leading the launch") {
    await asService();
    return (await one<{ r: Given }>("select public.kudos_give_award($1, $2, $3, $4, $5, $6) as r", [award, giver, recipient, message, k, TZ])).r;
  }
  async function saveChallenge(p: Record<string, unknown>, id: string | null = null) {
    await asService();
    return (await one<{ id: string }>("select public.kudos_save_challenge($1, $2::jsonb) as id", [id, JSON.stringify({ title: "Step challenge", description: "Walk 10k steps", points: 30, evidence: "none", evidencePrompt: "", audience: "everyone", maxClaimsPerPerson: 1, announce: false, postCompletions: false, ...p })])).id;
  }
  async function status(id: string, s: string) {
    await asService();
    return (await one<{ r: { changed: boolean } }>("select public.kudos_set_challenge_status($1, $2) as r", [id, s])).r;
  }
  type Claimed = { submitted: boolean; claim: { id: string; status: string } };
  async function claim(challenge: string, person: string, over: { note?: string; url?: string | null; path?: string | null; key?: string } = {}) {
    await asService();
    return (await one<{ r: Claimed }>("select public.kudos_submit_challenge_claim($1, $2, $3, $4, $5, $6, $7) as r", [challenge, person, over.note ?? "Done!", over.url ?? null, over.path ?? null, over.path ? "proof.png" : null, over.key ?? key()])).r;
  }
  type Reviewed = { acted: boolean; claim: { id: string; status: string; points: number; reviewed_by_person_id: string | null } };
  async function review(claimId: string, admin: string, decision: string, note: string | null = null) {
    await asService();
    return (await one<{ r: Reviewed }>("select public.kudos_review_challenge_claim($1, $2, $3, $4) as r", [claimId, admin, decision, note])).r;
  }
  const ledger = async (source: string, sourceId: string) => su<{ person_id: string; amount: number; kind: string }>("select person_id, amount, kind from public.points_ledger where source = $1 and source_id = $2", [source, sourceId]);

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_guest, is_bot) values
        ($1, $10, 'Alice', true, false, false), ($2, $11, 'Bob', true, false, false), ($3, $12, 'Cara', true, false, false),
        ($4, $13, 'Dan', true, false, false), ($5, 'guest.award@example.com', 'Guest', true, true, false),
        ($6, null, 'Bot', true, false, true), ($7, 'gone.award@example.com', 'Gone', false, false, false),
        ($8, $14, 'Head', true, false, false), ($9, $15, 'Boss', true, false, false)`,
      [ALICE, BOB, CARA, DAN, GUEST, BOT, GONE, HEAD, BOSS, EMAIL[ALICE], EMAIL[BOB], EMAIL[CARA], EMAIL[DAN], EMAIL[HEAD], EMAIL[BOSS]],
    );
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin'), ($2, 'super_admin')", [HEAD, BOSS]);
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
    for (const t of ["kudos_award_grants", "kudos_challenge_claims", "points_ledger"]) {
      await db.exec(`alter table public.${t} disable trigger user; delete from public.${t}; alter table public.${t} enable trigger user`);
    }
    await db.exec("delete from public.kudos_challenge_groups; delete from public.kudos_challenges; delete from public.kudos_award_givers; delete from public.kudos_awards; delete from public.kudos_group_members; delete from public.kudos_groups");
    await db.exec("delete from storage.objects where bucket_id = 'kudos-challenge-evidence'");
    await db.exec("update public.settings set points_enabled = true");
  });

  describe("groups", () => {
    it("hold counted teammates only, names are unique ignoring case, and a group a challenge uses can't be deleted", async () => {
      await asService();
      const g = (await one<{ id: string }>("select public.kudos_save_group(null, $1::jsonb) as id", [JSON.stringify({ name: "Sales", memberIds: [ALICE, BOB] })])).id;
      for (const bad of [GUEST, BOT, GONE]) {
        await expect(db.query("select public.kudos_save_group($1, $2::jsonb)", [g, JSON.stringify({ name: "Sales", memberIds: [ALICE, bad] })])).rejects.toThrow(/Only active teammates/);
      }
      await expect(db.query("select public.kudos_save_group(null, $1::jsonb)", [JSON.stringify({ name: " sales " })])).rejects.toThrow(/already a group called sales/);
      await db.query("select public.kudos_save_group($1, $2::jsonb)", [g, JSON.stringify({ name: "Sales team", memberIds: [BOB, CARA] })]);
      expect((await su<{ person_id: string }>("select person_id from public.kudos_group_members where group_id = $1 order by person_id", [g])).map((r) => r.person_id)).toEqual([BOB, CARA]);
      const c = await saveChallenge({ audience: "groups", groupIds: [g] });
      await asService();
      await expect(db.query("select public.kudos_delete_group($1)", [g])).rejects.toThrow(/"Step challenge" is aimed at this group/);
      await su("delete from public.kudos_challenge_groups where challenge_id = $1", [c]);
      await asService();
      expect((await one<{ d: boolean }>("select public.kudos_delete_group($1) as d", [g])).d).toBe(true);
    });

    it("a group whose only challenges are archived can be deleted (archived challenges let go of it)", async () => {
      await asService();
      const g = (await one<{ id: string }>("select public.kudos_save_group(null, $1::jsonb) as id", [JSON.stringify({ name: "Old team", memberIds: [ALICE] })])).id;
      const c = await saveChallenge({ audience: "groups", groupIds: [g] });
      await status(c, "live");
      await asService();
      await expect(db.query("select public.kudos_delete_group($1)", [g])).rejects.toThrow(/is aimed at this group/);
      await status(c, "archived");
      await asService();
      expect((await one<{ d: boolean }>("select public.kudos_delete_group($1) as d", [g])).d).toBe(true);
      expect(await su("select 1 from public.kudos_challenge_groups where challenge_id = $1", [c])).toEqual([]);
    });

    it("are changed by admins only (their own session)", async () => {
      await actAs(db, EMAIL[ALICE]!);
      await expect(db.query("select public.kudos_save_group(null, $1::jsonb)", [JSON.stringify({ name: "Mine" })])).rejects.toThrow(/Only Kudos admins/);
      await actAs(db, EMAIL[HEAD]!);
      expect((await one<{ id: string }>("select public.kudos_save_group(null, $1::jsonb) as id", [JSON.stringify({ name: "Ops", memberIds: [ALICE] })])).id).toBeTruthy();
      await expect(db.query("insert into public.kudos_groups (name) values ('Direct')")).rejects.toThrow(/permission denied/);
    });
  });

  describe("spot awards", () => {
    it("are created and changed by super admins and owners only", async () => {
      const p = JSON.stringify({ name: "Rocket", emoji: ":rocket:", description: "", points: 10, budgetCount: null, period: "monthly", active: true });
      await actAs(db, EMAIL[HEAD]!);
      await expect(db.query("select public.kudos_save_award(null, $1::jsonb)", [p])).rejects.toThrow(/Only super admins can change awards/);
      await actAs(db, EMAIL[ALICE]!);
      await expect(db.query("select public.kudos_save_award(null, $1::jsonb)", [p])).rejects.toThrow(/Only super admins can change awards/);
      await actAs(db, EMAIL[BOSS]!);
      const id = (await one<{ id: string }>("select public.kudos_save_award(null, $1::jsonb) as id", [p])).id;
      await actAs(db, OWNER);
      await db.query("select public.kudos_save_award($1, $2::jsonb)", [id, JSON.stringify({ name: "Rocket", emoji: ":rocket:", description: "Fast", points: 20, budgetCount: 3, period: "yearly", active: true })]);
      await actAs(db, EMAIL[HEAD]!);
      await expect(db.query("select public.kudos_set_award_state($1, 'archive')", [id])).rejects.toThrow(/Only super admins/);
      await expect(db.query("update public.kudos_awards set points = 99999 where id = $1", [id])).rejects.toThrow(/permission denied/);
    });

    it("check their fields like awardProblem()", async () => {
      await expect(saveAward({ points: 100_001 })).rejects.toThrow(/whole number from 0 to 100,000/);
      await expect(saveAward({ points: 1.5 })).rejects.toThrow(/whole number from 0 to 100,000/);
      await expect(saveAward({ budgetCount: 0 })).rejects.toThrow(/budget is a whole number/);
      await expect(saveAward({ period: "weekly" })).rejects.toThrow(/monthly, quarterly, yearly or manual/);
      await expect(saveAward({ name: "  " })).rejects.toThrow(/Give the award a name/);
      await saveAward({});
      await expect(saveAward({ name: "culture champion" })).rejects.toThrow(/already an award called culture champion/);
      await expect(saveAward({ name: "Guest giver", giverIds: [GUEST] })).rejects.toThrow(/Only active teammates/);
    });

    it("are given by delegated givers, admins, super admins and owners; anyone else is refused", async () => {
      const id = await saveAward({ budgetCount: null, giverIds: [ALICE] });
      expect((await give(id, ALICE, BOB)).given).toBe(true);
      expect((await give(id, HEAD, BOB)).given).toBe(true);
      expect((await give(id, BOSS, BOB)).given).toBe(true);
      await expect(give(id, CARA, BOB)).rejects.toThrow(/You can't give the Culture Champion award/);
      // A delegated giver who left (inactive), a guest or a bot can't give.
      for (const who of [GONE, GUEST, BOT]) await expect(give(id, who, BOB)).rejects.toThrow(/Only teammates can give awards/);
      // An owner with a person row (allowlisted email) can always give. Signing in as an owner
      // (Slack, since 20261213000100) already gave them one; otherwise add it.
      const ownerRow = async () => (await su<{ id: string }>("select id from public.people where lower(email) = lower($1)", [OWNER]))[0]?.id;
      const added = !(await ownerRow());
      if (added) await su("insert into public.people (id, email, display_name) values ($1, $2, 'Owner')", [P(50), OWNER]);
      expect((await give(id, (await ownerRow())!, BOB)).given).toBe(true);
      if (added) await su("delete from public.people where id = $1", [P(50)]).catch(() => undefined);
    });

    it("refuse giving to yourself, to guests, bots and people who left, and an empty message", async () => {
      const id = await saveAward({ budgetCount: null });
      await expect(give(id, HEAD, HEAD)).rejects.toThrow(/can't give an award to yourself/);
      for (const who of [GUEST, BOT, GONE]) await expect(give(id, HEAD, who)).rejects.toThrow(/active teammates only/);
      await expect(give(id, HEAD, BOB, key(), "   ")).rejects.toThrow(/Say why they're getting it/);
      await expect(give(id, HEAD, BOB, key(), "x".repeat(1001))).rejects.toThrow(/Say why they're getting it/);
      expect(await su("select 1 from public.kudos_award_grants")).toEqual([]);
    });

    it("pay one reward row (source award, source_id = the grant) to the recipient; points off pays none", async () => {
      const id = await saveAward({ points: 75, budgetCount: null });
      const r = await give(id, HEAD, BOB);
      expect(r).toMatchObject({ given: true, budgetLeft: null, grant: { points: 75, award_id: id } });
      expect(await ledger("award", r.grant.id)).toEqual([{ person_id: BOB, amount: 75, kind: "reward" }]);
      expect((await one<{ n: number }>("select public.points_available($1) as n", [BOB])).n).toBe(75);
      await su("update public.settings set points_enabled = false");
      const off = await give(id, HEAD, CARA);
      expect(off).toMatchObject({ given: true, grant: { points: 0 } });
      expect(await ledger("award", off.grant.id)).toEqual([]);
      expect(await su("select 1 from public.points_ledger where person_id = $1", [CARA])).toEqual([]);
      // Recognition only (0 points): a grant, no ledger row.
      await su("update public.settings set points_enabled = true");
      const zero = await saveAward({ name: "High five", points: 0, budgetCount: null });
      const z = await give(zero, HEAD, DAN);
      expect(await ledger("award", z.grant.id)).toEqual([]);
    });

    it("the same key again returns the first grant and writes nothing (budget unchanged)", async () => {
      const id = await saveAward({ budgetCount: 2 });
      const first = await give(id, HEAD, BOB, "same-key-000001");
      expect(first).toMatchObject({ given: true, budgetLeft: 1 });
      const again = await give(id, HEAD, BOB, "same-key-000001");
      expect(again).toMatchObject({ given: false, budgetLeft: 1, grant: { id: first.grant.id } });
      await expect(give(id, ALICE, BOB, "same-key-000001")).rejects.toThrow(/out of date/);
      expect(await su("select 1 from public.kudos_award_grants")).toHaveLength(1);
      expect(await su("select 1 from public.points_ledger")).toHaveLength(1);
    });

    it("stop at the period's budget, counted in the company time zone (a quarter boundary)", async () => {
      const id = await saveAward({ budgetCount: 2, period: "quarterly" });
      // A grant made just before this quarter started (local midnight in Asia/Hebron) doesn't count.
      const start = await one<{ s: string }>("select public.kudos_award_period_start(now(), $1, 'quarterly', null) as s", [TZ]);
      await su(
        "insert into public.kudos_award_grants (award_id, recipient_id, giver_id, message, points, request_key, created_at) values ($1, $2, $3, 'Old', 0, 'old-key-000001', $4::timestamptz - interval '1 second')",
        [id, BOB, HEAD, start.s],
      );
      expect((await give(id, HEAD, BOB)).budgetLeft).toBe(1);
      expect((await give(id, HEAD, CARA)).budgetLeft).toBe(0);
      await expect(give(id, HEAD, DAN)).rejects.toThrow(/No Culture Champion awards left this quarter/);
      expect(await su("select 1 from public.kudos_award_grants where award_id = $1", [id])).toHaveLength(3);
    });

    it("kudos_award_period_start() matches awardWindow() across month, quarter and year boundaries in Asia/Hebron", async () => {
      const instants = [
        "2026-12-31T21:59:59Z",
        "2026-12-31T22:00:00Z", // Jan 1 00:00 local (UTC+2): a new month, quarter and year
        "2027-03-31T20:59:59Z",
        "2027-03-31T21:00:00Z", // Apr 1 00:00 local (UTC+3 after the spring change)
        "2026-09-30T20:59:59Z",
        "2026-09-30T21:00:00Z",
        "2026-06-15T12:00:00Z",
      ];
      await actAsSuperuser(db);
      for (const at of instants) {
        for (const period of ["monthly", "quarterly", "yearly"] as const) {
          const sql = await one<{ s: Date }>("select public.kudos_award_period_start($1::timestamptz, $2, $3, null) as s", [at, TZ, period]);
          expect(new Date(sql.s).toISOString(), `${period} at ${at}`).toBe(awardWindow(new Date(at), TZ, period).start!.toISOString());
        }
      }
      const reset = "2026-11-02T10:00:00Z";
      expect(new Date((await one<{ s: Date }>("select public.kudos_award_period_start(now(), $1, 'manual', $2::timestamptz) as s", [TZ, reset])).s).toISOString()).toBe(new Date(reset).toISOString());
      expect((await one<{ s: string }>("select public.kudos_award_period_start(now(), $1, 'manual', null)::text as s", [TZ])).s).toBe("-infinity");
    });

    it("switching a budget to manual starts it then (earlier grants don't count)", async () => {
      const id = await saveAward({ budgetCount: 1, period: "quarterly" });
      await give(id, HEAD, BOB);
      await expect(give(id, HEAD, CARA)).rejects.toThrow(/left this quarter/);
      await saveAward({ budgetCount: 1, period: "manual" }, id);
      expect((await give(id, HEAD, CARA)).budgetLeft).toBe(0);
      // Saving it again as manual doesn't start it over.
      await saveAward({ budgetCount: 1, period: "manual", description: "Again" }, id);
      await expect(give(id, HEAD, DAN)).rejects.toThrow(/until it's reset/);
    });

    it("a manual budget counts from the last reset (super admins reset it)", async () => {
      const id = await saveAward({ budgetCount: 1, period: "manual" });
      expect((await give(id, HEAD, BOB)).budgetLeft).toBe(0);
      await expect(give(id, HEAD, CARA)).rejects.toThrow(/No Culture Champion awards left until it's reset/);
      await actAs(db, EMAIL[HEAD]!);
      await expect(db.query("select public.kudos_set_award_state($1, 'reset_budget')", [id])).rejects.toThrow(/Only super admins/);
      await actAs(db, EMAIL[BOSS]!);
      await db.query("select public.kudos_set_award_state($1, 'reset_budget')", [id]);
      expect((await give(id, HEAD, CARA)).budgetLeft).toBe(0);
      const monthly = await saveAward({ name: "Monthly star", period: "monthly" });
      await asService();
      await expect(db.query("select public.kudos_set_award_state($1, 'reset_budget')", [monthly])).rejects.toThrow(/Only a manual budget/);
    });

    it("an inactive or archived award can't be given; archived ones can't be edited", async () => {
      const id = await saveAward({ active: false });
      await expect(give(id, HEAD, BOB)).rejects.toThrow(/isn't being given right now/);
      await saveAward({ active: true }, id);
      expect((await give(id, HEAD, BOB)).given).toBe(true);
      await asService();
      expect((await one<{ r: { changed: boolean } }>("select public.kudos_set_award_state($1, 'archive') as r", [id])).r.changed).toBe(true);
      await expect(give(id, HEAD, CARA)).rejects.toThrow(/isn't being given right now/);
      await expect(saveAward({ name: "Renamed" }, id)).rejects.toThrow(/archived/);
      // An archived award's name can be used again.
      expect(await saveAward({})).toBeTruthy();
    });

    it("grants are append-only: only the Slack card is added, once; never deleted", async () => {
      const id = await saveAward({ budgetCount: null });
      const g = (await give(id, HEAD, BOB)).grant.id;
      await asService();
      await db.query("update public.kudos_award_grants set slack_channel_id = 'C0KUDOS1', slack_message_ts = '1700000000.000100' where id = $1", [g]);
      await expect(db.query("update public.kudos_award_grants set slack_message_ts = '1700000000.000200' where id = $1", [g])).rejects.toThrow(/never changed/);
      await expect(db.query("update public.kudos_award_grants set points = 999 where id = $1", [g])).rejects.toThrow(/never changed/);
      await expect(db.query("delete from public.kudos_award_grants where id = $1", [g])).rejects.toThrow();
      // One reward per grant, whatever happens upstream.
      await expect(db.query("insert into public.points_ledger (kind, person_id, amount, source, source_id) values ('reward', $1, 5, 'award', $2)", [BOB, g])).rejects.toThrow(/kudos_points_ledger_one_award_reward_idx/);
    });
  });

  describe("challenges and claims", () => {
    it("points on a challenge are set by super admins and owners only; admins make challenges without points", async () => {
      const base = { title: "Training cert", description: "", evidence: "required", evidencePrompt: "Link the certificate", audience: "everyone", maxClaimsPerPerson: 1, announce: true, postCompletions: false };
      await actAs(db, EMAIL[HEAD]!);
      const id = (await one<{ id: string }>("select public.kudos_save_challenge(null, $1::jsonb) as id", [JSON.stringify(base)])).id;
      await expect(db.query("select public.kudos_save_challenge($1, $2::jsonb)", [id, JSON.stringify({ ...base, points: 40 })])).rejects.toThrow(/Only super admins can put points/);
      await expect(db.query("select public.kudos_save_challenge(null, $1::jsonb)", [JSON.stringify({ ...base, points: 40 })])).rejects.toThrow(/Only super admins can put points/);
      // Sending the same points again (0) is fine.
      await db.query("select public.kudos_save_challenge($1, $2::jsonb)", [id, JSON.stringify({ ...base, points: 0, title: "Training certificate" })]);
      await actAs(db, EMAIL[BOSS]!);
      await db.query("select public.kudos_save_challenge($1, $2::jsonb)", [id, JSON.stringify({ ...base, points: 40 })]);
      // An admin can edit the rest; leaving points out keeps them.
      await actAs(db, EMAIL[HEAD]!);
      await db.query("select public.kudos_save_challenge($1, $2::jsonb)", [id, JSON.stringify({ ...base, title: "Cert" })]);
      expect(await su("select title, points from public.kudos_challenges where id = $1", [id])).toEqual([{ title: "Cert", points: 40 }]);
      await actAs(db, EMAIL[ALICE]!);
      await expect(db.query("select public.kudos_save_challenge(null, $1::jsonb)", [JSON.stringify(base)])).rejects.toThrow(/Only Kudos admins/);
      await expect(db.query("select public.kudos_set_challenge_status($1, 'live')", [id])).rejects.toThrow(/Only Kudos admins/);
    });

    it("a draft can be archived without going live; live and ended need a go-live time", async () => {
      const draft = await saveChallenge({ title: "Never mind" });
      expect(await status(draft, "archived")).toEqual({ changed: true, status: "archived" });
      expect(await su("select status, live_at from public.kudos_challenges where id = $1", [draft])).toEqual([{ status: "archived", live_at: null }]);
      await expect(su("update public.kudos_challenges set status = 'ended' where id = $1", [draft])).rejects.toThrow(/check/);
    });

    it("claims are taken only while it's live and inside its dates (database clock)", async () => {
      const draft = await saveChallenge({});
      await expect(claim(draft, ALICE)).rejects.toThrow(/isn't open for claims/);
      const later = await saveChallenge({ title: "Later", startsAt: new Date(Date.now() + 86_400_000).toISOString() });
      await status(later, "live");
      await expect(claim(later, ALICE)).rejects.toThrow(/hasn't started yet/);
      const past = await saveChallenge({ title: "Past", startsAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString() });
      await status(past, "live");
      // The end passes (moved by hand here): refused before any cron ran.
      await su("update public.kudos_challenges set ends_at = now() - interval '1 second' where id = $1", [past]);
      await expect(claim(past, ALICE)).rejects.toThrow(/has ended/);
      // The daily run ends it.
      await asService();
      expect((await one<{ ids: string[] }>("select public.kudos_end_due_challenges() as ids")).ids).toEqual([past]);
      expect((await one<{ ids: string[] }>("select public.kudos_end_due_challenges() as ids")).ids).toEqual([]);
      await expect(claim(past, ALICE)).rejects.toThrow(/isn't open for claims/);
      // Going live with an end date already passed is refused.
      const stale = await saveChallenge({ title: "Stale", startsAt: new Date(Date.now() - 3 * 86_400_000).toISOString(), endsAt: new Date(Date.now() - 86_400_000).toISOString() });
      await expect(status(stale, "live")).rejects.toThrow(/end date has passed/);
      const open = await saveChallenge({ title: "Open" });
      await status(open, "live");
      expect((await claim(open, ALICE)).submitted).toBe(true);
    });

    it("only people in the audience can claim (everyone, or members of its groups); guests, bots and people who left never", async () => {
      await asService();
      const g = (await one<{ id: string }>("select public.kudos_save_group(null, $1::jsonb) as id", [JSON.stringify({ name: "Walkers", memberIds: [ALICE] })])).id;
      const c = await saveChallenge({ audience: "groups", groupIds: [g] });
      await status(c, "live");
      expect((await claim(c, ALICE)).submitted).toBe(true);
      await expect(claim(c, BOB)).rejects.toThrow(/isn't open to you/);
      for (const who of [GUEST, BOT, GONE]) await expect(claim(c, who)).rejects.toThrow(/Only teammates can claim/);
      const noGroups = await saveChallenge({ title: "No groups yet", audience: "groups", groupIds: [] });
      await expect(status(noGroups, "live")).rejects.toThrow(/Pick at least one group/);
      await expect(saveChallenge({ audience: "groups", groupIds: [] }, c)).rejects.toThrow(/Pick at least one group/);
    });

    it("required evidence needs a link or a file; links are https; files only under the claimant's own folder; no evidence when it takes none", async () => {
      const c = await saveChallenge({ evidence: "required", maxClaimsPerPerson: 5 });
      await status(c, "live");
      await expect(claim(c, ALICE)).rejects.toThrow(/needs evidence/);
      await expect(claim(c, ALICE, { url: "http://example.com/cert" })).rejects.toThrow(/starts with https/);
      await expect(claim(c, ALICE, { url: "javascript:alert(1)" })).rejects.toThrow(/starts with https/);
      expect((await claim(c, ALICE, { url: "https://example.com/cert" })).submitted).toBe(true);
      const mine = `claims/${ALICE}/0b5f1d3e-7c2a-4c1b-9a6e-1f2d3c4b5a69.png`;
      expect((await claim(c, ALICE, { path: mine })).submitted).toBe(true);
      await expect(claim(c, ALICE, { path: `claims/${BOB}/0b5f1d3e-7c2a-4c1b-9a6e-1f2d3c4b5a69.png` })).rejects.toThrow(/isn't yours/);
      await expect(claim(c, ALICE, { path: `claims/${ALICE}/../x.png` })).rejects.toThrow(/isn't yours/);
      const none = await saveChallenge({ title: "No evidence", evidence: "none" });
      await status(none, "live");
      await expect(claim(none, ALICE, { url: "https://example.com" })).rejects.toThrow(/doesn't take evidence/);
      expect((await claim(none, ALICE)).submitted).toBe(true);
    });

    it("the per-person limit counts waiting and approved claims; a rejected or withdrawn one frees a place; a repeat key returns the first", async () => {
      const c = await saveChallenge({ maxClaimsPerPerson: 2 });
      await status(c, "live");
      const a = await claim(c, ALICE, { key: "claim-key-000001" });
      expect(await claim(c, ALICE, { key: "claim-key-000001" })).toMatchObject({ submitted: false, claim: { id: a.claim.id } });
      const b = await claim(c, ALICE);
      await expect(claim(c, ALICE)).rejects.toThrow(/already claimed this challenge 2 times/);
      await review(a.claim.id, HEAD, "reject", "No proof");
      expect((await claim(c, ALICE)).submitted).toBe(true);
      await expect(claim(c, ALICE)).rejects.toThrow(/already claimed/);
      await asService();
      expect((await one<{ r: { withdrawn: boolean } }>("select public.kudos_withdraw_challenge_claim($1, $2) as r", [b.claim.id, ALICE])).r.withdrawn).toBe(true);
      expect((await one<{ r: { withdrawn: boolean } }>("select public.kudos_withdraw_challenge_claim($1, $2) as r", [b.claim.id, ALICE])).r.withdrawn).toBe(false);
      await expect(db.query("select public.kudos_withdraw_challenge_claim($1, $2)", [a.claim.id, BOB])).rejects.toThrow(/Only the person who claimed it/);
      expect((await claim(c, ALICE)).submitted).toBe(true);
      const once = await saveChallenge({ title: "Once" });
      await status(once, "live");
      await claim(once, BOB);
      await expect(claim(once, BOB)).rejects.toThrow(/You've already claimed this challenge$/);
    });

    it("a claim is reviewed once: a second approve changes nothing and pays nothing (who acted is returned)", async () => {
      const c = await saveChallenge({ points: 30 });
      await status(c, "live");
      const x = (await claim(c, ALICE)).claim.id;
      const first = await review(x, HEAD, "approve");
      expect(first).toMatchObject({ acted: true, claim: { status: "approved", points: 30, reviewed_by_person_id: HEAD } });
      const second = await review(x, BOSS, "approve");
      expect(second).toMatchObject({ acted: false, claim: { status: "approved", reviewed_by_person_id: HEAD } });
      expect(await review(x, BOSS, "reject", "Changed my mind")).toMatchObject({ acted: false, claim: { status: "approved" } });
      expect(await ledger("challenge", x)).toEqual([{ person_id: ALICE, amount: 30, kind: "reward" }]);
      // Decided once, whatever writes it.
      await asService();
      await expect(db.query("update public.kudos_challenge_claims set status = 'submitted' where id = $1", [x])).rejects.toThrow(/already decided/);
      await expect(db.query("insert into public.points_ledger (kind, person_id, amount, source, source_id) values ('reward', $1, 5, 'challenge', $2)", [ALICE, x])).rejects.toThrow(/kudos_points_ledger_one_challenge_reward_idx/);
      await expect(db.query("update public.kudos_challenge_claims set points = 0, reviewed_by_person_id = null where id = $1", [x])).rejects.toThrow(/already decided/);
    });

    it("deleting a reviewer's person row clears it on the decided claim (and nothing else changes)", async () => {
      const c = await saveChallenge({ points: 0 });
      await status(c, "live");
      const x = (await claim(c, ALICE)).claim.id;
      await su("insert into public.people (id, email, display_name) values ($1, 'temp.reviewer@example.com', 'Temp')", [P(60)]);
      await su("insert into public.people_giving_settings (person_id, role) values ($1, 'admin')", [P(60)]);
      await review(x, P(60), "approve");
      await su("delete from public.people_giving_settings where person_id = $1", [P(60)]);
      await su("delete from public.people where id = $1", [P(60)]);
      expect(await su("select status, reviewed_by_person_id, reviewed_by from public.kudos_challenge_claims where id = $1", [x])).toEqual([{ status: "approved", reviewed_by_person_id: null, reviewed_by: "temp.reviewer@example.com" }]);
    });

    it("reject pays nothing and needs a reason; points off pays nothing on approve; members and the claimant can't review", async () => {
      const c = await saveChallenge({ points: 30, maxClaimsPerPerson: 5 });
      await status(c, "live");
      const r = (await claim(c, ALICE)).claim.id;
      await expect(review(r, HEAD, "reject")).rejects.toThrow(/Say why/);
      expect(await review(r, HEAD, "reject", "No proof")).toMatchObject({ acted: true, claim: { status: "rejected", points: 0 } });
      expect(await ledger("challenge", r)).toEqual([]);
      const m = (await claim(c, ALICE)).claim.id;
      await expect(review(m, BOB, "approve")).rejects.toThrow(/Only Kudos admins can review/);
      await expect(review(m, GONE, "approve")).rejects.toThrow(/Only Kudos admins can review/);
      const own = (await claim(c, HEAD)).claim.id;
      await expect(review(own, HEAD, "approve")).rejects.toThrow(/can't review your own claim/);
      await su("update public.settings set points_enabled = false");
      expect(await review(m, HEAD, "approve")).toMatchObject({ acted: true, claim: { status: "approved", points: 0 } });
      expect(await ledger("challenge", m)).toEqual([]);
    });
  });

  describe("row level security", () => {
    it("anon reads nothing", async () => {
      await actAsAnon(db);
      for (const t of ["kudos_groups", "kudos_group_members", "kudos_awards", "kudos_award_givers", "kudos_award_grants", "kudos_challenges", "kudos_challenge_groups", "kudos_challenge_claims", "kudos_challenge_admin_messages"]) {
        await expect(db.query(`select * from public.${t}`), t).rejects.toThrow(/permission denied/);
      }
    });

    it("members read awards and grants (public), their own giver rows, only the live challenges they're in the audience of, and their own claims", async () => {
      await asService();
      const g = (await one<{ id: string }>("select public.kudos_save_group(null, $1::jsonb) as id", [JSON.stringify({ name: "Walkers", memberIds: [ALICE] })])).id;
      const award = await saveAward({ budgetCount: null, giverIds: [ALICE, CARA] });
      await give(award, HEAD, BOB);
      const forAll = await saveChallenge({ title: "For all", maxClaimsPerPerson: 3 });
      const forWalkers = await saveChallenge({ title: "For walkers", audience: "groups", groupIds: [g] });
      await saveChallenge({ title: "Still a draft" });
      await status(forAll, "live");
      await status(forWalkers, "live");
      await claim(forAll, ALICE);
      await claim(forAll, BOB);

      await actAs(db, EMAIL[BOB]!);
      expect(await rows("select name from public.kudos_awards")).toEqual([{ name: "Culture Champion" }]);
      expect(await rows("select recipient_id from public.kudos_award_grants")).toEqual([{ recipient_id: BOB }]);
      expect(await rows("select * from public.kudos_award_givers")).toEqual([]);
      expect((await rows<{ title: string }>("select title from public.kudos_challenges order by title")).map((r) => r.title)).toEqual(["For all"]);
      expect((await rows<{ person_id: string }>("select person_id from public.kudos_challenge_claims")).map((r) => r.person_id)).toEqual([BOB]);
      expect(await rows("select * from public.kudos_groups")).toEqual([]);
      await expect(db.query("select * from public.kudos_challenge_admin_messages")).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_give_award($1, $2, $3, 'Hi', 'forged-key-0001', 'UTC')", [award, BOB, CARA])).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_submit_challenge_claim($1, $2, '', null, null, null, 'forged-key-0002')", [forAll, BOB])).rejects.toThrow(/permission denied/);
      await expect(db.query("insert into public.kudos_challenge_claims (challenge_id, person_id, request_key) values ($1, $2, 'direct-key-0001')", [forAll, BOB])).rejects.toThrow(/permission denied/);

      await actAs(db, EMAIL[ALICE]!);
      expect((await rows<{ title: string }>("select title from public.kudos_challenges order by title")).map((r) => r.title)).toEqual(["For all", "For walkers"]);
      expect((await rows<{ person_id: string }>("select person_id from public.kudos_award_givers")).map((r) => r.person_id)).toEqual([ALICE]);
      expect((await rows<{ name: string }>("select name from public.kudos_groups")).map((r) => r.name)).toEqual(["Walkers"]);
      expect((await rows<{ person_id: string }>("select person_id from public.kudos_group_members")).map((r) => r.person_id)).toEqual([ALICE]);

      await actAs(db, EMAIL[HEAD]!);
      expect((await rows<{ title: string }>("select title from public.kudos_challenges order by title")).map((r) => r.title)).toEqual(["For all", "For walkers", "Still a draft"]);
      expect(await rows("select 1 from public.kudos_challenge_claims")).toHaveLength(2);
      // The admins' Slack messages are the service role's only.
      await expect(db.query("select * from public.kudos_challenge_admin_messages")).rejects.toThrow(/permission denied/);
    });

    it("outsiders read no challenges: a signed-in account with no person row, a guest, someone who left", async () => {
      const everyone = await saveChallenge({ title: "Open to all" });
      await status(everyone, "live");
      await su("update public.people set email = 'guest.award@example.com' where id = $1", [GUEST]);
      for (const email of ["stranger@example.com", "guest.award@example.com", "gone.award@example.com"]) {
        await actAs(db, email);
        expect(await rows("select id from public.kudos_challenges"), email).toEqual([]);
        expect(await rows("select challenge_id from public.kudos_challenge_groups"), email).toEqual([]);
      }
      await actAs(db, EMAIL[ALICE]!);
      expect((await rows<{ title: string }>("select title from public.kudos_challenges")).map((r) => r.title)).toEqual(["Open to all"]);
    });

    it("evidence files: private bucket (5 MB, png / jpeg / webp / pdf); the claimant and admins read a file, other members don't; members never upload directly", async () => {
      const bucket = (await su<{ public: boolean; file_size_limit: number; allowed_mime_types: string[] }>("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'kudos-challenge-evidence'"))[0];
      expect(bucket).toEqual({ public: false, file_size_limit: 5_242_880, allowed_mime_types: ["image/png", "image/jpeg", "image/webp", "application/pdf"] });
      const c = await saveChallenge({ evidence: "optional" });
      await status(c, "live");
      const path = `claims/${ALICE}/0b5f1d3e-7c2a-4c1b-9a6e-1f2d3c4b5a69.png`;
      await su("insert into storage.objects (bucket_id, name) values ('kudos-challenge-evidence', $1)", [path]);
      await claim(c, ALICE, { path });

      await actAs(db, EMAIL[ALICE]!);
      expect((await rows<{ name: string }>("select name from storage.objects where bucket_id = 'kudos-challenge-evidence'")).map((r) => r.name)).toEqual([path]);
      await expect(db.query("insert into storage.objects (bucket_id, name) values ('kudos-challenge-evidence', $1)", [`claims/${ALICE}/1b5f1d3e-7c2a-4c1b-9a6e-1f2d3c4b5a69.png`])).rejects.toThrow(/row-level security/);
      await actAs(db, EMAIL[BOB]!);
      expect(await rows("select name from storage.objects where bucket_id = 'kudos-challenge-evidence'")).toEqual([]);
      await actAs(db, EMAIL[HEAD]!);
      expect(await rows("select name from storage.objects where bucket_id = 'kudos-challenge-evidence'")).toHaveLength(1);
      await actAsAnon(db);
      expect(await rows("select name from storage.objects where bucket_id = 'kudos-challenge-evidence'")).toEqual([]);
    });
  });
});
