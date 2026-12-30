/**
 * Celebrations, the weekly reminder, analytics segments and the export log in Postgres (PGlite):
 * the migration's shape (additive, kudos_* names, no anon grants, service-role-only writers);
 * birthday privacy (existing birth years cleared, then refused); the self-service birthday (the
 * signed-in teammate's own row only, Feb 29, never another person's dates); opt-outs; the
 * settings columns and the celebration points guard (super admins and owners only); celebration
 * rewards (once per person, kind and year; nothing while points are off; service role only;
 * append-only); segments (admins only, groups must exist, unique names); the export log
 * (append-only, typed filters, admins read); and anon reads nothing.
 */
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `9c000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const ALICE = P(1);
const BOB = P(2);
const GUEST = P(3);
const BOT = P(4);
const GONE = P(5);
const HEAD = P(6); // role admin
const BOSS = P(7); // role super_admin
const OWNER_ID = P(8);
const EMAIL: Record<string, string> = {
  [ALICE]: "alice.cel@example.com",
  [BOB]: "bob.cel@example.com",
  [GUEST]: "guest.cel@example.com",
  [GONE]: "gone.cel@example.com",
  [HEAD]: "head.cel@example.com",
  [BOSS]: "boss.cel@example.com",
};
const OWNER = PLACEHOLDER_OWNER_EMAILS[0]!;
const THIS_YEAR = new Date().getUTCFullYear();

const MIGRATIONS = readMigrations();
const FILE = "20261201000300_kudos_celebrations_export.sql";
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;

describe("celebrations and export migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the one new migration, after the QR recognition one and every other (only the security pass, Slack sign-in, Rewards store and kudos types builds' follow it)", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-15)!.file).toBe(FILE);
    expect(MIGRATIONS.at(-16)!.file).toBe("20261130000300_kudos_qr_recognition.sql");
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

  it("creates only kudos_* tables, functions, indexes, policies, triggers and constraints", () => {
    const tables = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)].map((m) => m[1]!);
    expect(tables.sort()).toEqual(["kudos_analytics_segments", "kudos_celebration_days", "kudos_celebration_prefs", "kudos_celebration_rewards", "kudos_export_log", "kudos_reminder_dms"]);
    for (const f of [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\(/gi)].map((m) => m[1]!)) expect(f).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)|create\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)/gi)) expect(m[1] ?? m[2]).toMatch(/^kudos_/);
    for (const p of [...sql.matchAll(/create\s+policy\s+(\w+)/gi)].map((m) => m[1]!)) expect(p).toMatch(/^kudos_/);
    for (const t of [...sql.matchAll(/create\s+trigger\s+(\w+)/gi)].map((m) => m[1]!)) expect(t).toMatch(/^kudos_/);
    for (const c of [...sql.matchAll(/add\s+constraint\s+(\w+)/gi)].map((m) => m[1]!)) expect(c).toMatch(/^kudos_/);
    for (const c of [...sql.matchAll(/constraint\s+(\w+)\s+unique/gi)].map((m) => m[1]!)) expect(c).toMatch(/^kudos_/);
  });

  it("is additive: drops only kudos_* checks it re-adds by name; eleven settings columns; one birth-year update", () => {
    const drops = [...sql.matchAll(/\bdrop\s+(table|column|function|index|view|schema|constraint)\b[^;]*;/gi)].map((m) => m[0]);
    expect(drops).toEqual([
      "drop constraint if exists kudos_celebrations_birthday_no_year_check;",
      "drop constraint if exists kudos_settings_celebration_upcoming_days_check;",
      "drop constraint if exists kudos_settings_celebration_points_check;",
      "drop constraint if exists kudos_settings_kudos_reminder_weekday_check;",
      "drop constraint if exists kudos_settings_kudos_reminder_channel_check;",
      "drop constraint if exists kudos_points_ledger_source_check;",
    ]);
    for (const m of sql.matchAll(/\bdrop\s+(policy|trigger)\s+if\s+exists\s+(\w+)/gi)) expect(m[2]).toMatch(/^kudos_/);
    expect(sql).toMatch(/add constraint kudos_points_ledger_source_check\s+check \(source is null or source in \('survey', 'award', 'challenge', 'celebration'\)\)/);
    expect(sql).not.toMatch(/^\s*truncate\b/im);
    const updates = [...sql.matchAll(/\bupdate\s+public\.(\w+)\s+set/gi)].map((m) => m[1]!);
    expect(updates.filter((t) => !t.startsWith("kudos_"))).toEqual(["celebrations"]);
    expect(sql).toMatch(/update public\.celebrations set year = null where kind = 'birthday' and year is not null;/);
    for (const m of sql.matchAll(/\bdelete\s+from\s+public\.(\w+)/gi)) expect(["celebrations", "kudos_analytics_segments"]).toContain(m[1]);
    expect(sql).not.toMatch(/grant (all|insert|update|delete)[^;]*on table public\.kudos_(celebration_days|reminder_dms) to authenticated/i);
    for (const m of sql.matchAll(/\balter\s+table\s+public\.(\w+)/gi)) expect(["settings", "celebrations", "points_ledger"].includes(m[1]!) || m[1]!.startsWith("kudos_")).toBe(true);
    expect([...sql.matchAll(/add column if not exists (\w+)/gi)].map((m) => m[1])).toEqual([
      "celebration_dm_enabled",
      "celebration_upcoming_days",
      "birthday_points",
      "anniversary_points",
      "kudos_reminder_enabled",
      "kudos_reminder_weekday",
      "kudos_reminder_channel_id",
      "kudos_reminder_dm_enabled",
      "kudos_reminder_include_upcoming",
      "last_kudos_reminder_week_start",
      "last_kudos_reminder_dm_week_start",
    ]);
  });

  it("grants nothing to anon; rewards, the export log and Slack's opt-outs are service role only", () => {
    expect(sql).not.toMatch(/grant[^;]*\bto\b[^;]*\banon\b/i);
    for (const fn of [
      "kudos_grant_celebration_reward(uuid, text, integer, integer)",
      "kudos_log_export(uuid, text, text[], text, text, date, date, uuid, uuid[], integer)",
      "kudos_set_celebration_prefs_for(uuid, boolean, boolean)",
      "kudos_claim_reminder_dm(date, uuid)",
    ]) {
      const name = fn.replace(/[()[\]]/g, "\\$&");
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.${name} from public, anon, authenticated;`));
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name} to service_role;`));
    }
    for (const fn of ["kudos_my_counted_person()", "kudos_write_celebration_prefs(uuid, boolean, boolean)"]) {
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.${fn.replace(/[()]/g, "\\$&")} from public, anon, authenticated;`));
    }
    for (const fn of ["kudos_set_my_birthday(integer, integer)", "kudos_clear_my_birthday()", "kudos_my_celebrations()", "kudos_set_my_celebration_prefs(boolean, boolean)"]) {
      const name = fn.replace(/[()]/g, "\\$&");
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.${name} from public, anon;`));
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name} to authenticated;`));
    }
    // Every function pins its search path.
    const functions = [...sql.matchAll(/create\s+or\s+replace\s+function[\s\S]*?\$\$;/gi)].map((m) => m[0]);
    expect(functions.length).toBe(13);
    for (const f of functions) expect(f).toMatch(/security (definer|invoker)\s+set search_path = ''/);
  });
});

describe("the migration clears birth years already saved", () => {
  it("birthdays lose their year; anniversaries keep theirs", async () => {
    const db = await createDatabase({ before: FILE });
    try {
      await db.query("insert into public.people (id, email, display_name, is_active) values ($1, 'old.cel@example.com', 'Old', true)", [P(50)]);
      await db.query("insert into public.celebrations (person_id, kind, month, day, year) values ($1, 'birthday', 3, 14, 1990), ($1, 'work_anniversary', 6, 1, 2019)", [P(50)]);
      await db.exec(MIGRATION.sql);
      const rows = (await db.query<{ kind: string; year: number | null }>("select kind, year from public.celebrations where person_id = $1 order by kind", [P(50)])).rows;
      expect(rows).toEqual([
        { kind: "birthday", year: null },
        { kind: "work_anniversary", year: 2019 },
      ]);
    } finally {
      await db.close();
    }
  }, 60_000);
});

describe("celebrations and export in Postgres (PGlite)", () => {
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
  type Grant = { granted: boolean; reason?: string; rewardId?: string; ledgerId?: string; points?: number };
  const grant = async (person: string, kind: string, year: number, points: number) => {
    await asService();
    return (await one<{ r: Grant }>("select public.kudos_grant_celebration_reward($1, $2, $3, $4) as r", [person, kind, year, points])).r;
  };

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_guest, is_bot) values
        ($1, $8, 'Alice', true, false, false), ($2, $9, 'Bob', true, false, false), ($3, $10, 'Guest', true, true, false),
        ($4, null, 'Bot', true, false, true), ($5, $11, 'Gone', false, false, false), ($6, $12, 'Head', true, false, false),
        ($7, $13, 'Boss', true, false, false)`,
      [ALICE, BOB, GUEST, BOT, GONE, HEAD, BOSS, EMAIL[ALICE], EMAIL[BOB], EMAIL[GUEST], EMAIL[GONE], EMAIL[HEAD], EMAIL[BOSS]],
    );
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin'), ($2, 'super_admin')", [HEAD, BOSS]);
    await db.query("insert into public.people (id, email, display_name, is_active) values ($1, $2, 'Owner', true)", [OWNER_ID, OWNER]);
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
    await db.exec("delete from public.celebrations; delete from public.kudos_celebration_prefs; delete from public.kudos_analytics_segments");
    await db.exec("delete from public.kudos_group_members; delete from public.kudos_groups");
    await db.exec("update public.settings set points_enabled = true, birthday_points = 0, anniversary_points = 0");
  });

  describe("birthday privacy", () => {
    it("a birthday with a year is refused by the database; an anniversary needs one", async () => {
      await actAsSuperuser(db);
      await expect(db.query("insert into public.celebrations (person_id, kind, month, day, year) values ($1, 'birthday', 3, 14, 1990)", [ALICE])).rejects.toThrow(/kudos_celebrations_birthday_no_year_check/);
      await db.query("insert into public.celebrations (person_id, kind, month, day, year) values ($1, 'birthday', 3, 14, null)", [ALICE]);
      await expect(db.query("update public.celebrations set year = 1990 where person_id = $1 and kind = 'birthday'", [ALICE])).rejects.toThrow(/kudos_celebrations_birthday_no_year_check/);
      await expect(db.query("insert into public.celebrations (person_id, kind, month, day, year) values ($1, 'work_anniversary', 6, 1, null)", [ALICE])).rejects.toThrow(/check constraint/);
    });
  });

  describe("self-service birthday", () => {
    it("a member sets, changes and clears their own birthday (month and day, never a year)", async () => {
      await actAs(db, EMAIL[ALICE]!);
      expect((await one<{ r: unknown }>("select public.kudos_set_my_birthday(3, 14) as r")).r).toEqual({ month: 3, day: 14 });
      expect(await rows("select * from public.kudos_my_celebrations()")).toEqual([{ birthday_month: 3, birthday_day: 14, has_start_date: false, birthday_post: true, anniversary_post: true }]);
      await one("select public.kudos_set_my_birthday(2, 29)");
      expect(await su("select person_id, month, day, year from public.celebrations")).toEqual([{ person_id: ALICE, month: 2, day: 29, year: null }]);
      await actAs(db, EMAIL[ALICE]!);
      expect((await one<{ r: boolean }>("select public.kudos_clear_my_birthday() as r")).r).toBe(true);
      expect(await su("select * from public.celebrations")).toEqual([]);
    });

    it("refuses days that don't exist", async () => {
      await actAs(db, EMAIL[ALICE]!);
      for (const [m, d] of [
        [2, 30],
        [4, 31],
        [13, 1],
        [0, 5],
        [6, 0],
      ]) {
        await expect(db.query("select public.kudos_set_my_birthday($1, $2)", [m, d]), `${m}-${d}`).rejects.toThrow(/Pick a/);
      }
    });

    it("only touches the caller's row; members never read anyone's dates directly", async () => {
      await actAsSuperuser(db);
      await db.query("insert into public.celebrations (person_id, kind, month, day, year) values ($1, 'birthday', 7, 2, null), ($1, 'work_anniversary', 5, 1, 2018)", [BOB]);
      await actAs(db, EMAIL[ALICE]!);
      await one("select public.kudos_set_my_birthday(1, 9)");
      expect(await rows("select * from public.celebrations")).toEqual([]);
      expect(await rows("select birthday_month, birthday_day from public.kudos_my_celebrations()")).toEqual([{ birthday_month: 1, birthday_day: 9 }]);
      await expect(db.query("insert into public.celebrations (person_id, kind, month, day) values ($1, 'birthday', 1, 1)", [BOB])).rejects.toThrow();
      await expect(db.query("update public.celebrations set month = 1 where person_id = $1", [BOB])).resolves.toMatchObject({ affectedRows: 0 });
      await actAs(db, EMAIL[BOB]!);
      expect(await rows("select birthday_month, birthday_day, has_start_date from public.kudos_my_celebrations()")).toEqual([{ birthday_month: 7, birthday_day: 2, has_start_date: true }]);
      expect(await su("select person_id, month, day from public.celebrations where kind = 'birthday' order by month")).toEqual([
        { person_id: ALICE, month: 1, day: 9 },
        { person_id: BOB, month: 7, day: 2 },
      ]);
    });

    it("guests, people who left and strangers can't set one; anon can't call it", async () => {
      for (const email of [EMAIL[GUEST]!, EMAIL[GONE]!, "stranger@example.com"]) {
        await actAs(db, email);
        await expect(db.query("select public.kudos_set_my_birthday(3, 14)"), email).rejects.toThrow(/Only active teammates/);
        expect(await rows("select * from public.kudos_my_celebrations()")).toEqual([]);
      }
      await actAsAnon(db);
      await expect(db.query("select public.kudos_set_my_birthday(3, 14)")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.kudos_my_celebrations()")).rejects.toThrow(/permission denied/);
    });
  });

  describe("opt-outs", () => {
    it("a member changes their own switches; null keeps one; they read only their own row", async () => {
      await actAs(db, EMAIL[ALICE]!);
      expect((await one<{ r: unknown }>("select public.kudos_set_my_celebration_prefs(false, null) as r")).r).toEqual({ birthdayPost: false, anniversaryPost: true });
      expect((await one<{ r: unknown }>("select public.kudos_set_my_celebration_prefs(null, false) as r")).r).toEqual({ birthdayPost: false, anniversaryPost: false });
      await asService();
      await one("select public.kudos_set_celebration_prefs_for($1, true, null)", [BOB]);
      await actAs(db, EMAIL[ALICE]!);
      expect(await rows("select person_id, birthday_post, anniversary_post from public.kudos_celebration_prefs")).toEqual([{ person_id: ALICE, birthday_post: false, anniversary_post: false }]);
      await expect(db.query("insert into public.kudos_celebration_prefs (person_id) values ($1)", [BOB])).rejects.toThrow(/permission denied/);
      await expect(db.query("update public.kudos_celebration_prefs set birthday_post = true")).rejects.toThrow(/permission denied/);
      await actAs(db, EMAIL[HEAD]!);
      expect((await rows<{ person_id: string }>("select person_id from public.kudos_celebration_prefs order by person_id")).map((r) => r.person_id)).toEqual([ALICE, BOB]);
    });

    it("only the service role sets someone else's; only counted teammates", async () => {
      await actAs(db, EMAIL[HEAD]!);
      await expect(db.query("select public.kudos_set_celebration_prefs_for($1, false, false)", [BOB])).rejects.toThrow(/permission denied/);
      await asService();
      for (const p of [GUEST, BOT, GONE]) await expect(db.query("select public.kudos_set_celebration_prefs_for($1, false, false)", [p]), p).rejects.toThrow(/Only active teammates/);
      await actAs(db, EMAIL[GUEST]!);
      await expect(db.query("select public.kudos_set_my_celebration_prefs(false, false)")).rejects.toThrow(/Only active teammates/);
    });
  });

  describe("settings", () => {
    it("defaults: DM off, 7 days, no points, the reminder on for Thursday with the upcoming lines, no DMs", async () => {
      expect(
        await su("select celebration_dm_enabled, celebration_upcoming_days, kudos_reminder_enabled, kudos_reminder_weekday, kudos_reminder_channel_id, kudos_reminder_dm_enabled, kudos_reminder_include_upcoming, last_kudos_reminder_week_start from public.settings"),
      ).toEqual([
        {
          celebration_dm_enabled: false,
          celebration_upcoming_days: 7,
          kudos_reminder_enabled: true,
          kudos_reminder_weekday: 4,
          kudos_reminder_channel_id: null,
          kudos_reminder_dm_enabled: false,
          kudos_reminder_include_upcoming: true,
          last_kudos_reminder_week_start: null,
        },
      ]);
    });

    it("checks the ranges and the channel id", async () => {
      await actAsSuperuser(db);
      for (const bad of [
        "celebration_upcoming_days = 0",
        "celebration_upcoming_days = 31",
        "birthday_points = -1",
        "anniversary_points = 10001",
        "kudos_reminder_weekday = 7",
        "kudos_reminder_weekday = -1",
        "kudos_reminder_channel_id = 'general'",
        "kudos_reminder_channel_id = 'C12'",
      ]) {
        await expect(db.query(`update public.settings set ${bad}`), bad).rejects.toThrow(/check constraint/);
      }
      await db.query("update public.settings set kudos_reminder_channel_id = 'C0REMIND1', kudos_reminder_weekday = 0, celebration_upcoming_days = 30, birthday_points = 10000");
      await db.query("update public.settings set kudos_reminder_channel_id = null, kudos_reminder_weekday = 4, celebration_upcoming_days = 7, birthday_points = 0");
    });

    it("regular admins change the reminder and celebration settings, never the celebration points", async () => {
      await actAs(db, EMAIL[HEAD]!);
      await db.query("update public.settings set kudos_reminder_weekday = 2, celebration_dm_enabled = true, kudos_reminder_dm_enabled = true");
      await expect(db.query("update public.settings set birthday_points = 50")).rejects.toThrow(/Only super admins can change celebration points/);
      await expect(db.query("update public.settings set anniversary_points = 50")).rejects.toThrow(/Only super admins can change celebration points/);
      await actAs(db, EMAIL[BOSS]!);
      await db.query("update public.settings set birthday_points = 50, anniversary_points = 100");
      await actAs(db, OWNER);
      await db.query("update public.settings set birthday_points = 0, anniversary_points = 0, kudos_reminder_weekday = 4, celebration_dm_enabled = false, kudos_reminder_dm_enabled = false");
      await actAs(db, EMAIL[ALICE]!);
      expect((await db.query("update public.settings set kudos_reminder_weekday = 1")).affectedRows).toBe(0);
      expect((await su<{ kudos_reminder_weekday: number }>("select kudos_reminder_weekday from public.settings"))[0]!.kudos_reminder_weekday).toBe(4);
    });
  });

  describe("celebration rewards", () => {
    beforeEach(async () => {
      await actAsSuperuser(db);
      await db.query("insert into public.celebrations (person_id, kind, month, day, year) values ($1, 'birthday', 3, 14, null), ($1, 'work_anniversary', 6, 1, 2019), ($2, 'birthday', 1, 1, null), ($3, 'birthday', 1, 1, null)", [ALICE, GUEST, GONE]);
    });

    it("pays once per person, kind and year: a retry finds the first", async () => {
      const first = await grant(ALICE, "birthday", THIS_YEAR, 25);
      expect(first).toMatchObject({ granted: true, points: 25 });
      expect(await grant(ALICE, "birthday", THIS_YEAR, 25)).toMatchObject({ granted: false, reason: "already", rewardId: first.rewardId, ledgerId: first.ledgerId });
      expect(await grant(ALICE, "birthday", THIS_YEAR, 40)).toMatchObject({ granted: false, reason: "already", points: 25 });
      expect(await grant(ALICE, "work_anniversary", THIS_YEAR, 100)).toMatchObject({ granted: true });
      expect(await grant(ALICE, "birthday", THIS_YEAR + 1, 25)).toMatchObject({ granted: true });
      const ledger = await su<{ kind: string; amount: number; source: string; source_id: string }>("select kind, amount, source, source_id from public.points_ledger where person_id = $1 order by created_at, amount", [ALICE]);
      expect(ledger.map((l) => [l.kind, l.source, l.amount])).toEqual([
        ["reward", "celebration", 25],
        ["reward", "celebration", 100],
        ["reward", "celebration", 25],
      ]);
      expect(ledger[0]!.source_id).toBe(first.rewardId);
      expect(await su("select person_id, kind, year, points from public.kudos_celebration_rewards where id = $1", [first.rewardId])).toEqual([{ person_id: ALICE, kind: "birthday", year: THIS_YEAR, points: 25 }]);
      // Counted like any reward: the balance includes it.
      expect((await su<{ n: number }>("select public.points_available($1) as n", [ALICE]))[0]!.n).toBe(150);
    });

    it("nothing while points are off, for 0 points, without that date, or for guests, bots and people who left", async () => {
      await actAsSuperuser(db);
      await db.query("update public.settings set points_enabled = false");
      expect(await grant(BOB, "birthday", THIS_YEAR, 25)).toEqual({ granted: false, reason: "points_off" });
      await actAsSuperuser(db);
      await db.query("update public.settings set points_enabled = true");
      expect(await grant(BOB, "birthday", THIS_YEAR, 0)).toEqual({ granted: false, reason: "no_points" });
      expect(await grant(BOB, "birthday", THIS_YEAR, 25)).toEqual({ granted: false, reason: "no_date" });
      expect(await grant(GUEST, "birthday", THIS_YEAR, 25)).toEqual({ granted: false, reason: "not_counted" });
      expect(await grant(GONE, "birthday", THIS_YEAR, 25)).toEqual({ granted: false, reason: "not_counted" });
      expect(await grant(BOT, "birthday", THIS_YEAR, 25)).toEqual({ granted: false, reason: "not_counted" });
      expect(await su("select * from public.points_ledger where person_id in ($1, $2, $3, $4)", [BOB, GUEST, GONE, BOT])).toEqual([]);
    });

    it("refuses nonsense: an unknown kind, another year, too many points", async () => {
      await asService();
      await expect(db.query("select public.kudos_grant_celebration_reward($1, 'promotion', $2, 5)", [ALICE, THIS_YEAR])).rejects.toThrow(/Unknown celebration/);
      await expect(db.query("select public.kudos_grant_celebration_reward($1, 'birthday', $2, 5)", [ALICE, THIS_YEAR - 5])).rejects.toThrow(/isn't this year/);
      await expect(db.query("select public.kudos_grant_celebration_reward($1, 'birthday', $2, 10001)", [ALICE, THIS_YEAR])).rejects.toThrow(/0 to 10,000/);
    });

    it("only the service role pays (admins and super admins can't call it); the guard rows are append-only", async () => {
      for (const email of [EMAIL[ALICE]!, EMAIL[HEAD]!, EMAIL[BOSS]!, OWNER]) {
        await actAs(db, email);
        await expect(db.query("select public.kudos_grant_celebration_reward($1, 'birthday', $2, 5)", [ALICE, THIS_YEAR]), email).rejects.toThrow(/permission denied/);
      }
      const r = await grant(ALICE, "birthday", THIS_YEAR + 1, 5);
      expect(r.granted || r.reason === "already").toBe(true);
      await asService();
      await expect(db.query("update public.kudos_celebration_rewards set points = 999")).rejects.toThrow(/append-only/);
      await expect(db.query("delete from public.kudos_celebration_rewards")).rejects.toThrow(/append-only/);
      // A member reads only their own reward rows.
      await actAs(db, EMAIL[BOB]!);
      expect(await rows("select * from public.kudos_celebration_rewards")).toEqual([]);
      await actAs(db, EMAIL[ALICE]!);
      expect((await rows("select * from public.kudos_celebration_rewards")).length).toBeGreaterThan(0);
    });

    it("the ledger accepts 'celebration' as a reward source and still refuses unknown ones", async () => {
      await actAsSuperuser(db);
      await expect(db.query("insert into public.points_ledger (kind, person_id, amount, source, source_id) values ('reward', $1, 5, 'birthday', gen_random_uuid())", [BOB])).rejects.toThrow(/kudos_points_ledger_source_check/);
    });
  });

  describe("segments", () => {
    async function group(name: string, members: string[] = []) {
      await asService();
      return (await one<{ id: string }>("select public.kudos_save_group(null, $1::jsonb) as id", [JSON.stringify({ name, memberIds: members })])).id;
    }

    it("admins save, rename and delete segments through their own session", async () => {
      const eng = await group("Engineering", [ALICE]);
      const ops = await group("Ops", [BOB]);
      await actAs(db, EMAIL[HEAD]!);
      const id = (await one<{ id: string }>("select public.kudos_save_segment(null, $1::jsonb) as id", [JSON.stringify({ name: "Builders", groupIds: [eng, ops, eng], actor: EMAIL[HEAD] })])).id;
      expect(await rows("select name, group_ids, include_inactive, created_by from public.kudos_analytics_segments")).toEqual([
        { name: "Builders", group_ids: expect.arrayContaining([eng, ops]), include_inactive: false, created_by: EMAIL[HEAD] },
      ]);
      expect((await rows<{ group_ids: string[] }>("select group_ids from public.kudos_analytics_segments"))[0]!.group_ids).toHaveLength(2);
      await one("select public.kudos_save_segment($1, $2::jsonb)", [id, JSON.stringify({ name: "Makers", groupIds: [eng], includeInactive: true })]);
      expect(await rows("select name, include_inactive from public.kudos_analytics_segments")).toEqual([{ name: "Makers", include_inactive: true }]);
      expect((await one<{ r: boolean }>("select public.kudos_delete_segment($1) as r", [id])).r).toBe(true);
      expect(await rows("select * from public.kudos_analytics_segments")).toEqual([]);
    });

    it("refuses an empty name, no groups, an unknown group, a duplicate name; members can't", async () => {
      const eng = await group("Engineering");
      await actAs(db, EMAIL[HEAD]!);
      const save = (p: unknown) => db.query("select public.kudos_save_segment(null, $1::jsonb)", [JSON.stringify(p)]);
      await expect(save({ name: " ", groupIds: [eng] })).rejects.toThrow(/Give the segment a name/);
      await expect(save({ name: "x".repeat(61), groupIds: [eng] })).rejects.toThrow(/Give the segment a name/);
      await expect(save({ name: "None", groupIds: [] })).rejects.toThrow(/Pick at least one group/);
      await expect(save({ name: "None" })).rejects.toThrow(/Pick at least one group/);
      await expect(save({ name: "Ghost", groupIds: [P(99)] })).rejects.toThrow(/doesn't exist anymore/);
      await expect(save({ name: "Bad", groupIds: ["not-a-uuid"] })).rejects.toThrow(/doesn't exist anymore/);
      await save({ name: "Builders", groupIds: [eng] });
      await expect(save({ name: "  builders ", groupIds: [eng] })).rejects.toThrow(/already a segment called/);
      await actAs(db, EMAIL[ALICE]!);
      await expect(save({ name: "Mine", groupIds: [eng] })).rejects.toThrow(/Only Kudos admins/);
      expect(await rows("select * from public.kudos_analytics_segments")).toEqual([]);
      await expect(db.query("insert into public.kudos_analytics_segments (name, group_ids) values ('x', $1)", [[eng]])).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_delete_segment($1)", [P(1)])).rejects.toThrow(/Only Kudos admins/);
    });
  });

  describe("export log", () => {
    const log = async (datasets: string[], format = "xlsx", rowCount = 12) => {
      await asService();
      return (
        await one<{ id: string }>("select public.kudos_log_export($1, $2, $3, $4, '3m', '2026-09-01', '2026-12-01', null, $5, $6) as id", [HEAD, ` ${EMAIL[HEAD]!.toUpperCase()} `, datasets, format, [P(77)], rowCount])
      ).id;
    };

    it("the server writes a row with typed filters only; it can't be changed or deleted", async () => {
      const id = await log(["people", "kudos", "surveys"]);
      expect(await su("select admin_id, admin_email, datasets, format, filters, row_count from public.kudos_export_log where id = $1", [id])).toEqual([
        { admin_id: HEAD, admin_email: EMAIL[HEAD], datasets: ["people", "kudos", "surveys"], format: "xlsx", filters: { range: "3m", from: "2026-09-01", to: "2026-12-01", groups: [P(77)] }, row_count: 12 },
      ]);
      await asService();
      await expect(db.query("update public.kudos_export_log set row_count = 0")).rejects.toThrow(/append-only/);
      await expect(db.query("delete from public.kudos_export_log")).rejects.toThrow(/append-only/);
    });

    it("refuses unknown datasets, formats and ranges", async () => {
      await expect(log(["secrets"])).rejects.toThrow(/check constraint/);
      await expect(log([])).rejects.toThrow(/check constraint/);
      await expect(log(["people"], "pdf")).rejects.toThrow(/check constraint/);
      await asService();
      await expect(db.query("select public.kudos_log_export($1, 'a@example.com', '{people}', 'csv', 'forever', null, null, null, null, 1)", [HEAD])).rejects.toThrow(/Unknown range/);
    });

    it("admins read it; members and admins can't write it", async () => {
      await log(["kudos"], "csv", 3);
      await actAs(db, EMAIL[HEAD]!);
      expect((await rows("select * from public.kudos_export_log")).length).toBeGreaterThan(0);
      await expect(db.query("select public.kudos_log_export($1, 'a@example.com', '{people}', 'csv', '3m', null, null, null, null, 1)", [HEAD])).rejects.toThrow(/permission denied/);
      await expect(db.query("insert into public.kudos_export_log (admin_email, datasets, format, row_count) values ('a@example.com', '{people}', 'csv', 1)")).rejects.toThrow(/permission denied/);
      await actAs(db, EMAIL[ALICE]!);
      expect(await rows("select * from public.kudos_export_log")).toEqual([]);
    });
  });

  describe("posted days and reminder DM claims", () => {
    it("a posted day is recorded once with what it owes, and can't be changed; only the service role writes", async () => {
      await asService();
      await db.query("insert into public.kudos_celebration_days (day, due) values ('2026-12-03', $1::jsonb) on conflict do nothing", [JSON.stringify([{ personId: ALICE, kind: "birthday", points: 25 }])]);
      await db.query("insert into public.kudos_celebration_days (day, due) values ('2026-12-03', '[]'::jsonb) on conflict do nothing");
      expect(await rows("select day::text, due from public.kudos_celebration_days where day = '2026-12-03'")).toEqual([{ day: "2026-12-03", due: [{ personId: ALICE, kind: "birthday", points: 25 }] }]);
      await expect(db.query("update public.kudos_celebration_days set due = '[]'::jsonb")).rejects.toThrow(/append-only/);
      await expect(db.query("delete from public.kudos_celebration_days")).rejects.toThrow(/append-only/);
      await expect(db.query("insert into public.kudos_celebration_days (day, due) values ('2026-12-04', '{}'::jsonb)")).rejects.toThrow(/check constraint/);
      await actAs(db, EMAIL[HEAD]!);
      expect((await rows("select * from public.kudos_celebration_days")).length).toBeGreaterThan(0);
      await expect(db.query("insert into public.kudos_celebration_days (day) values ('2026-12-05')")).rejects.toThrow(/permission denied/);
      await actAs(db, EMAIL[ALICE]!);
      expect(await rows("select * from public.kudos_celebration_days")).toEqual([]);
    });

    it("a reminder DM is claimed with a 5-minute lease, sent once; a given-back or expired lease can be claimed again", async () => {
      await asService();
      const claim = async () => (await one<{ r: boolean }>("select public.kudos_claim_reminder_dm('2026-11-29', $1) as r", [ALICE])).r;
      expect(await claim()).toBe(true);
      expect(await claim()).toBe(false); // leased
      await db.query("update public.kudos_reminder_dms set claimed_at = '-infinity' where week_start = '2026-11-29' and person_id = $1 and sent_at is null", [ALICE]);
      expect(await claim()).toBe(true); // given back
      await db.query("update public.kudos_reminder_dms set claimed_at = now() - interval '6 minutes' where person_id = $1", [ALICE]);
      expect(await claim()).toBe(true); // expired
      await db.query("update public.kudos_reminder_dms set sent_at = now() where person_id = $1", [ALICE]);
      await db.query("update public.kudos_reminder_dms set claimed_at = '-infinity' where person_id = $1", [ALICE]);
      expect(await claim()).toBe(false); // sent: never again
      await actAs(db, EMAIL[HEAD]!);
      await expect(db.query("select public.kudos_claim_reminder_dm('2026-11-29', $1)", [ALICE])).rejects.toThrow(/permission denied/);
      await actAs(db, EMAIL[ALICE]!);
      expect(await rows("select * from public.kudos_reminder_dms")).toEqual([]);
      await expect(db.query("insert into public.kudos_reminder_dms (week_start, person_id) values ('2026-12-06', $1)", [ALICE])).rejects.toThrow(/permission denied/);
      await actAs(db, EMAIL[HEAD]!);
      expect((await rows("select * from public.kudos_reminder_dms")).length).toBe(1);
    });
  });

  it("anon reads nothing and calls nothing", async () => {
    await actAsAnon(db);
    for (const t of ["kudos_celebration_prefs", "kudos_celebration_rewards", "kudos_analytics_segments", "kudos_export_log", "kudos_celebration_days", "kudos_reminder_dms"]) {
      await expect(db.query(`select * from public.${t}`), t).rejects.toThrow(/permission denied/);
    }
    for (const call of ["select public.kudos_clear_my_birthday()", "select public.kudos_set_my_celebration_prefs(false, false)", "select public.kudos_delete_segment(gen_random_uuid())"]) {
      await expect(db.query(call), call).rejects.toThrow(/permission denied/);
    }
  });
});
