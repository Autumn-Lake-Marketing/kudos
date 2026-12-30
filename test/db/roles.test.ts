import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { ALL_TABLES } from "./tables";

// Test-only people (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `80000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const BOSS = P(1); // super_admin
const HEAD = P(2); // admin (department head)
const MEMBER = P(3); // member
const ALICE = P(4);
const BOB = P(5);
const GONE = P(6); // left Slack
const GUEST = P(7);
const BOSS_EMAIL = "bo.boss@example.com";
const HEAD_EMAIL = "hd.head@example.com";
const MEMBER_EMAIL = "mo.member@example.com";
const GONE_EMAIL = "gi.gone@example.com";
const GUEST_EMAIL = "gu.guest@example.com";
const TZ = "Asia/Hebron";
/** Avi's own person row (live data): the migration must never touch it. */
const AVI_PERSON_ID = "e2a58517-a314-4602-ad30-4b0d23ee8029";

const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file.includes("kudos_roles_and_giving_mode"))!;

describe("roles and giving mode migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("has the live name kudos_roles_and_giving_mode and runs after the super admins migration", () => {
    expect(MIGRATION.file).toMatch(/^\d{14}_kudos_roles_and_giving_mode\.sql$/);
    const files = MIGRATIONS.map((m) => m.file);
    expect(files.indexOf(MIGRATION.file)).toBeGreaterThan(files.indexOf("20261117000200_kudos_super_admins.sql"));
    // Later builds add migrations after it (the Slack approvals ones, 20261119…; prize order, 20261122…; super give, 20261123…; round 1, 20261125…; the gift card catalog, 20261126…; surveys, 20261130…; celebrations and export, 20261201…; the security pass, 20261209…; Slack sign-in, 20261213…; the Rewards store, 20261215…; kudos types, 20261216…; the admin layout build, 20261217…; the Kudos Coach connector, 20261218…; scheduled announcements, 20261220…; the V1 launch hardening, 20261221…).
    expect(files.filter((f) => f > MIGRATION.file).every((f) => /^2026(11(19|22|23|25|26|30)|12(01|09|13|15|16|17|18|20|21|28|29|30))\d{6}_kudos_\w+\.sql$/.test(f))).toBe(true);
  });

  it("is safe to run twice: columns and checks are added only if missing", () => {
    expect(sql).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
    // Constraints only inside an "if not exists" check; policies and triggers dropped first.
    for (const m of sql.matchAll(/add\s+constraint\s+(\w+)/gi)) expect(sql, m[1]).toMatch(new RegExp(`conname\\s*=\\s*'${m[1]}'`));
    for (const m of sql.matchAll(/create\s+(policy|trigger)\s+(\w+)/gi)) expect(sql, m[2]).toMatch(new RegExp(`drop\\s+${m[1]}\\s+if\\s+exists\\s+${m[2]}\\b`, "i"));
  });

  it("drops only the old flag column (after copying it) and never deletes rows or touches Avi's row", () => {
    const drops = [...sql.matchAll(/drop\s+(table|column)\s+(?:if\s+exists\s+)?(\w+)/gi)].map((m) => m[2]);
    expect(drops).toEqual(["is_super_admin"]);
    expect(sql.indexOf("set role = ''super_admin'' where is_super_admin")).toBeLessThan(sql.indexOf("drop column is_super_admin"));
    expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\binsert\s+into\s+public\.people_giving_settings/i);
    expect(MIGRATION.sql).not.toContain(AVI_PERSON_ID);
    for (const email of PLACEHOLDER_OWNER_EMAILS) expect(MIGRATION.sql.toLowerCase()).not.toContain(email);
  });

  it("only touches Kudos tables", () => {
    const touched = [...sql.matchAll(/alter\s+table\s+public\.(\w+)/gi), ...sql.matchAll(/\bon\s+(?:column\s+)?public\.(\w+)/gi)].map((m) => m[1]!);
    expect(touched.length).toBeGreaterThan(0);
    for (const table of touched) expect(ALL_TABLES, table).toContain(table);
  });

  it("keeps the per-giver lock ('for no key update') before the giving row is read", () => {
    const body = sql.slice(sql.indexOf("function public.create_kudos_with_points("));
    const locks = [...body.matchAll(/from public\.people p where[^;]*for (no key )?update/g)];
    expect(locks).toHaveLength(1);
    expect(locks[0]![1]).toBe("no key ");
    expect(body.indexOf("for no key update")).toBeLessThan(body.indexOf("from public.people_giving_settings g"));
  });

  it("security definer functions keep an empty search_path (is_admin, is_super_admin_user, points_config)", () => {
    for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\([\s\S]*?\$\$/gi)) {
      if (/security\s+definer/i.test(m[0])) expect(m[0], m[1]).toMatch(/set\s+search_path\s*=\s*''/i);
    }
    for (const fn of ["is_admin", "is_super_admin_user", "points_config"]) {
      expect(sql).toMatch(new RegExp(`function\\s+public\\.${fn}\\(\\)[\\s\\S]*?security\\s+definer\\s+set\\s+search_path\\s*=\\s*''`, "i"));
    }
  });
});

describe("the upgrade from the super admins flag", () => {
  it("flagged people become super admins, everyone else members, the flag column goes, and the mode starts as everyone", async () => {
    const db = await createDatabase({ before: MIGRATION.file });
    try {
      await db.query(
        `insert into public.people (id, email, display_name) values ($1, $3, 'Bo'), ($2, $4, 'Hd')`,
        [BOSS, HEAD, BOSS_EMAIL, HEAD_EMAIL],
      );
      await db.query("insert into public.people_giving_settings (person_id, is_super_admin, allowance) values ($1, true, 5), ($2, false, 40)", [BOSS, HEAD]);
      await db.exec(MIGRATION.sql);
      const rows = (await db.query("select person_id, role, allowance from public.people_giving_settings order by person_id")).rows;
      expect(rows).toEqual([
        { person_id: BOSS, role: "super_admin", allowance: 5 },
        { person_id: HEAD, role: "member", allowance: 40 },
      ]);
      const flag = await db.query("select 1 from information_schema.columns where table_name = 'people_giving_settings' and column_name = 'is_super_admin'");
      expect(flag.rows).toHaveLength(0);
      expect((await db.query<{ giving_mode: string }>("select giving_mode from public.settings")).rows).toEqual([{ giving_mode: "everyone" }]);

      // Running it again changes nothing.
      const before = (await db.query("select * from public.people_giving_settings order by person_id")).rows;
      await db.exec(MIGRATION.sql);
      await db.exec(MIGRATION.sql);
      expect((await db.query("select * from public.people_giving_settings order by person_id")).rows).toEqual(before);
    } finally {
      await db.close();
    }
  }, 60_000);
});

describe("roles and giving mode in Postgres (PGlite)", () => {
  let db: PGlite;
  const owner = PLACEHOLDER_OWNER_EMAILS[0]!;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const n = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(text, params)).n;
  const isAdmin = async () => (await one<{ v: boolean }>("select public.is_admin() as v")).v;
  const isSuperAdmin = async () => (await one<{ v: boolean }>("select public.is_super_admin_user() as v")).v;

  async function give(giver: string, recipients: string[], points: number[]) {
    await asService();
    return one<{ id: string }>(
      "select (public.create_kudos_with_points($1, $2::uuid[], $3::int[], null, 'thanks!', 'slash_command', null, $4)).id as id",
      [giver, `{${recipients.join(",")}}`, `{${points.join(",")}}`, TZ],
    );
  }

  async function giveOnce(key: string, giver: string, recipients: string[], points: number[]) {
    await asService();
    return one<{ r: { created: boolean; kudos: { id: string } } }>(
      "select public.create_kudos_once($1, $2, $3::uuid[], $4::int[], null, 'thanks!', 'modal', null, $5) as r",
      [key, giver, `{${recipients.join(",")}}`, `{${points.join(",")}}`, TZ],
    );
  }

  async function setGiving(person: string, fields: { role?: string; can_give?: boolean | null; allowance?: number | null }) {
    await actAsSuperuser(db);
    await db.query(
      `insert into public.people_giving_settings (person_id, role, can_give, allowance)
       values ($1, $2, $3, $4)
       on conflict (person_id) do update set role = excluded.role, can_give = excluded.can_give, allowance = excluded.allowance`,
      [person, fields.role ?? "member", fields.can_give ?? null, fields.allowance ?? null],
    );
  }
  async function setMode(mode: "everyone" | "admins_only") {
    await actAsSuperuser(db);
    await db.query("update public.settings set giving_mode = $1", [mode]);
  }
  const roleOf = async (person: string) => {
    await actAsSuperuser(db);
    return (await db.query<{ role: string }>("select role from public.people_giving_settings where person_id = $1", [person])).rows[0]?.role ?? null;
  };
  const settingsRow = async () => {
    await actAsSuperuser(db);
    return one<{ giving_mode: string; monthly_allowance: number; giving_enabled_default: boolean; allowance_period: string; allowance_reset_at: string | null; kudos_channel_id: string | null; point_options: number[] }>(
      "select giving_mode, monthly_allowance, giving_enabled_default, allowance_period, allowance_reset_at, kudos_channel_id, point_options from public.settings",
    );
  };
  const givenBy = async (giver: string) => {
    await actAsSuperuser(db);
    return n("select coalesce(sum(amount), 0)::int as n from public.points_ledger where kind = 'give' and giver_id = $1", [giver]);
  };
  const kudosBy = async (giver: string) => {
    await actAsSuperuser(db);
    return n("select count(*)::int as n from public.kudos where giver_id = $1", [giver]);
  };

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_guest) values
        ($1, $8, 'Bo', true, false), ($2, $9, 'Hd', true, false), ($3, $10, 'Mo', true, false),
        ($4, 'al.adams@example.com', 'Al', true, false), ($5, 'be.brown@example.com', 'Be', true, false),
        ($6, $11, 'Gi', false, false), ($7, $12, 'Gu', true, true)`,
      [BOSS, HEAD, MEMBER, ALICE, BOB, GONE, GUEST, BOSS_EMAIL, HEAD_EMAIL, MEMBER_EMAIL, GONE_EMAIL, GUEST_EMAIL],
    );
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
    await db.exec("delete from public.people_giving_settings");
    await db.exec(
      "update public.settings set points_enabled = true, giving_mode = 'everyone', giving_enabled_default = true, monthly_allowance = 100, allowance_period = 'monthly', allowance_reset_at = null, point_options = '{0,10,25,50}', kudos_channel_id = null",
    );
    // Gives are append-only; start each test with a clean ledger and feed (superuser only).
    await db.exec("alter table public.points_ledger disable trigger user");
    await db.exec("delete from public.points_ledger");
    await db.exec("alter table public.points_ledger enable trigger user");
    await db.exec("delete from public.kudos_recipients");
    await db.exec("delete from public.kudos");
  });

  describe("the columns", () => {
    it("role defaults to member and takes only member / admin / super_admin; the mode only everyone / admins_only", async () => {
      await actAsSuperuser(db);
      await db.query("insert into public.people_giving_settings (person_id, allowance) values ($1, 40)", [MEMBER]);
      expect(await roleOf(MEMBER)).toBe("member");
      await expect(db.query("update public.people_giving_settings set role = 'owner' where person_id = $1", [MEMBER])).rejects.toThrow(/people_giving_settings_role_check/);
      await expect(db.query("update public.people_giving_settings set role = null where person_id = $1", [MEMBER])).rejects.toThrow(/null/);
      await expect(db.exec("update public.settings set giving_mode = 'nobody'")).rejects.toThrow(/settings_giving_mode_check/);
      expect((await settingsRow()).giving_mode).toBe("everyone");
    });

    it("points_config() tells a member the mode (and keeps every earlier column)", async () => {
      await setMode("admins_only");
      await actAs(db, MEMBER_EMAIL);
      expect(await one("select * from public.points_config()")).toEqual({
        points_enabled: true,
        monthly_allowance: 100,
        point_options: [0, 10, 25, 50],
        leaderboard_enabled: true,
        giving_enabled_default: true,
        allowance_period: "monthly",
        allowance_reset_at: null,
        giving_mode: "admins_only",
        // Added by the custom amounts migration (the point value prices any-amount gift cards).
        dollars_per_point: "0.1000",
      });
      // Still nothing for someone who isn't a member.
      await actAs(db, "stranger@example.com");
      expect((await db.query("select * from public.points_config()")).rows).toEqual([]);
    });
  });

  describe("everyone point giving (the default): today's behavior", () => {
    it("members give within their allowance and switch; admins too; super admins without limit", async () => {
      await setGiving(HEAD, { role: "admin", allowance: 60 });
      await setGiving(BOSS, { role: "super_admin", allowance: 5 });
      await give(MEMBER, [ALICE], [50]);
      await give(MEMBER, [BOB], [50]);
      await expect(give(MEMBER, [ALICE], [10])).rejects.toThrow(/Not enough points left this month: 100 of 100 used, 10 more requested/);
      await give(HEAD, [ALICE], [50]);
      await expect(give(HEAD, [ALICE], [25])).rejects.toThrow(/Not enough points left this month: 50 of 60 used, 25 more requested/);
      for (let i = 0; i < 4; i += 1) await give(BOSS, [ALICE, BOB], [50, 50]);
      expect(await givenBy(BOSS)).toBe(400);
      await setGiving(MEMBER, { can_give: false });
      await expect(give(MEMBER, [ALICE], [10])).rejects.toThrow(/Giving points is turned off for you/);
      // Plain kudos as before.
      await give(MEMBER, [ALICE], [0]);
      expect(await givenBy(MEMBER)).toBe(100);
    });
  });

  describe("admin-only point giving", () => {
    beforeEach(async () => setMode("admins_only"));

    it("refuses a member's points with a clear reason and writes nothing (no kudos, no ledger), but plain kudos still go through", async () => {
      await expect(give(MEMBER, [ALICE], [10])).rejects.toThrow(/Only admins can give points right now, so kudos cannot carry points\. Send it without points/);
      // No row at all, or an explicit "giving on": still a member.
      await setGiving(MEMBER, { can_give: true, allowance: 500 });
      await expect(give(MEMBER, [ALICE, BOB], [10, 0])).rejects.toThrow(/Only admins can give points right now/);
      expect(await kudosBy(MEMBER)).toBe(0);
      expect(await givenBy(MEMBER)).toBe(0);
      await give(MEMBER, [ALICE], [0]);
      await give(MEMBER, [ALICE, BOB], [0, 0]);
      expect(await kudosBy(MEMBER)).toBe(2);
      expect(await givenBy(MEMBER)).toBe(0);
    });

    it("the Slack entry point create_kudos_once() refuses a member's points too (the key stays unused) and takes their plain kudos", async () => {
      await expect(giveOnce("V-member-1", MEMBER, [ALICE], [25])).rejects.toThrow(/Only admins can give points right now/);
      expect(await kudosBy(MEMBER)).toBe(0);
      // The same key works for the plain kudos they send instead.
      expect((await giveOnce("V-member-1", MEMBER, [ALICE], [0])).r.created).toBe(true);
      expect(await kudosBy(MEMBER)).toBe(1);
    });

    it("an admin gives within their own allowance (or the company default) and keeps their switch", async () => {
      await setGiving(HEAD, { role: "admin", allowance: 60 });
      await give(HEAD, [ALICE], [50]);
      await expect(give(HEAD, [BOB], [25])).rejects.toThrow(/Not enough points left this month: 50 of 60 used, 25 more requested/);
      await expect(giveOnce("V-head", HEAD, [BOB], [25])).rejects.toThrow(/Not enough points left/);
      await setGiving(HEAD, { role: "admin" });
      await give(HEAD, [BOB], [50]);
      await expect(give(HEAD, [BOB], [10])).rejects.toThrow(/100 of 100 used, 10 more requested/);
      await setGiving(HEAD, { role: "admin", can_give: false });
      await expect(give(HEAD, [ALICE], [10])).rejects.toThrow(/Giving points is turned off for you/);
      expect(await givenBy(HEAD)).toBe(100);
    });

    it("a super admin is unlimited (their switch and amount don't apply)", async () => {
      await setGiving(BOSS, { role: "super_admin", can_give: false, allowance: 0 });
      for (let i = 0; i < 3; i += 1) await give(BOSS, [ALICE, BOB], [50, 50]);
      expect((await giveOnce("V-boss", BOSS, [ALICE], [50])).r.created).toBe(true);
      expect(await givenBy(BOSS)).toBe(350);
      // Every other check still applies.
      await expect(give(BOSS, [BOSS], [10])).rejects.toThrow(/yourself/);
      // Super give (20261123000100): any amount up to 100,000 per person; over it is refused.
      await expect(give(BOSS, [ALICE], [100001])).rejects.toThrow(/up to 100,000 points per person/);
      expect(await givenBy(BOSS)).toBe(350);
      await give(BOSS, [ALICE], [30]);
      expect(await givenBy(BOSS)).toBe(380);
    });

    it("a role counts only for an active, non-guest teammate: an admin who left or is a guest is a member here", async () => {
      await setGiving(GUEST, { role: "admin", allowance: 50 });
      await expect(give(GUEST, [ALICE], [10])).rejects.toThrow(/Only admins can give points right now/);
      await setGiving(GUEST, { role: "super_admin" });
      await expect(give(GUEST, [ALICE], [10])).rejects.toThrow(/Only admins can give points right now/);
      await setGiving(GONE, { role: "super_admin" });
      await expect(give(GONE, [ALICE], [10])).rejects.toThrow(/Only admins can give points right now/);
      expect(await givenBy(GUEST)).toBe(0);
    });

    it("switching back to everyone brings back exactly the old rules", async () => {
      await setMode("everyone");
      await give(MEMBER, [ALICE], [50]);
      expect(await givenBy(MEMBER)).toBe(50);
    });
  });

  describe("is_admin() and is_super_admin_user()", () => {
    it("owners are both; role super_admin is both; role admin is admin only; members are neither", async () => {
      await setGiving(BOSS, { role: "super_admin" });
      await setGiving(HEAD, { role: "admin" });
      await setGiving(MEMBER, { role: "member", allowance: 40 });
      const cases: [string, boolean, boolean][] = [
        [owner, true, true],
        [BOSS_EMAIL, true, true],
        [BOSS_EMAIL.toUpperCase(), true, true],
        [HEAD_EMAIL, true, false],
        [MEMBER_EMAIL, false, false],
        ["stranger@example.com", false, false],
      ];
      for (const [email, admin, superAdmin] of cases) {
        await actAs(db, email);
        expect(await isAdmin(), email).toBe(admin);
        expect(await isSuperAdmin(), email).toBe(superAdmin);
      }
    });

    it("an owner is a super admin for permissions, but their giving follows their own row (no unlimited)", async () => {
      // Since Slack sign-in (20261213000100) an owner is signed in only as a teammate on the team:
      // actAs() gives them that row (no role), the one they give from.
      await actAs(db, owner);
      expect(await isSuperAdmin()).toBe(true);
      await actAsSuperuser(db);
      const avi = (await db.query<{ id: string }>("select id from public.people where lower(email) = lower($1)", [owner])).rows[0]!.id;
      try {
        await give(avi, [ALICE], [50]);
        await give(avi, [ALICE], [50]);
        await expect(give(avi, [ALICE], [10])).rejects.toThrow(/Not enough points left/);
        // In admin-only mode an owner without a role is a member for giving.
        await setMode("admins_only");
        await expect(give(avi, [BOB], [10])).rejects.toThrow(/Only admins can give points right now/);
      } finally {
        await actAsSuperuser(db);
        await db.exec("alter table public.points_ledger disable trigger user");
        await db.query("delete from public.points_ledger where giver_id = $1", [avi]);
        await db.exec("alter table public.points_ledger enable trigger user");
        await db.query("delete from public.kudos_recipients where kudos_id in (select id from public.kudos where giver_id = $1)", [avi]);
        await db.query("delete from public.kudos where giver_id = $1", [avi]);
        await db.query("delete from public.people where id = $1", [avi]);
      }
    });

    it("neither counts for an unconfirmed email, another sign-in method, someone who left, a guest or an anonymous visitor", async () => {
      await setGiving(BOSS, { role: "super_admin" });
      await setGiving(GONE, { role: "super_admin" });
      await setGiving(GUEST, { role: "admin" });
      for (const [email, options] of [
        [BOSS_EMAIL, { confirmed: false }],
        [BOSS_EMAIL, { provider: "email" }],
        [GONE_EMAIL, {}],
        [GUEST_EMAIL, {}],
      ] as const) {
        await actAs(db, email, options);
        expect(await isAdmin(), `${email} ${JSON.stringify(options)}`).toBe(false);
        expect(await isSuperAdmin(), `${email} ${JSON.stringify(options)}`).toBe(false);
      }
      await actAsAnon(db);
      await expect(db.query("select public.is_super_admin_user()")).rejects.toThrow(/permission denied/);
    });

    it("an admin (role) can use the admin-only tables, e.g. read the settings and everyone's giving rows", async () => {
      await setGiving(HEAD, { role: "admin" });
      await setGiving(MEMBER, { allowance: 40 });
      await actAs(db, HEAD_EMAIL);
      expect((await db.query("select * from public.settings")).rows).toHaveLength(1);
      expect(await n("select count(*)::int as n from public.people_giving_settings")).toBe(2);
      // A member still sees only their own.
      await actAs(db, MEMBER_EMAIL);
      expect((await db.query("select person_id from public.people_giving_settings")).rows).toEqual([{ person_id: MEMBER }]);
      expect((await db.query("select * from public.settings")).rows).toHaveLength(0);
    });
  });

  describe("only super admins and owners change limits, roles and the mode", () => {
    it("a regular admin can't change anyone's giving row or role (insert refused; update and delete change nothing)", async () => {
      await setGiving(HEAD, { role: "admin" });
      await setGiving(MEMBER, { allowance: 40 });
      await actAs(db, HEAD_EMAIL);
      await expect(db.query("insert into public.people_giving_settings (person_id, allowance) values ($1, 500)", [ALICE])).rejects.toThrow(/row-level security/);
      await expect(db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'super_admin')", [BOB])).rejects.toThrow(/row-level security/);
      await db.query("update public.people_giving_settings set role = 'super_admin'");
      await db.query("update public.people_giving_settings set allowance = 100000, can_give = true, reset_period = 'manual', manual_reset_at = now()");
      await db.query("delete from public.people_giving_settings");
      await actAsSuperuser(db);
      expect((await db.query("select person_id, role, allowance, can_give, reset_period, manual_reset_at from public.people_giving_settings order by person_id")).rows).toEqual([
        { person_id: HEAD, role: "admin", allowance: null, can_give: null, reset_period: null, manual_reset_at: null },
        { person_id: MEMBER, role: "member", allowance: 40, can_give: null, reset_period: null, manual_reset_at: null },
      ]);
    });

    it("a regular admin can't change the mode, the company limits or reset everyone's allowance, but can still change the other settings", async () => {
      await setGiving(HEAD, { role: "admin" });
      const changes = [
        "giving_mode = 'admins_only'",
        "monthly_allowance = 5000",
        "giving_enabled_default = false",
        "allowance_period = 'weekly'",
        "allowance_reset_at = now()",
      ];
      for (const change of changes) {
        await actAs(db, HEAD_EMAIL);
        await expect(db.query(`update public.settings set ${change}`), change).rejects.toThrow(/Only super admins can change point limits or the giving mode/);
      }
      // Nothing changed, and the same update of an unchanged value is fine.
      expect(await settingsRow()).toMatchObject({ giving_mode: "everyone", monthly_allowance: 100, giving_enabled_default: true, allowance_period: "monthly", allowance_reset_at: null });
      await actAs(db, HEAD_EMAIL);
      await db.query("update public.settings set kudos_channel_id = 'C0HEADS1', point_options = '{0,5,10}', monthly_allowance = 100, giving_mode = 'everyone'");
      expect(await settingsRow()).toMatchObject({ kudos_channel_id: "C0HEADS1", point_options: [0, 5, 10], monthly_allowance: 100 });
    });

    it("a regular admin can't take or remove a super admin's role through the people rows (review round 1, F1)", async () => {
      await setGiving(BOSS, { role: "super_admin" });
      await setGiving(HEAD, { role: "admin" });
      const peopleRows = async () => {
        await actAsSuperuser(db);
        return (await db.query("select id, email, slack_user_id, is_active, is_guest, is_bot from public.people order by id")).rows;
      };
      const before = await peopleRows();
      const attempts = [
        // Swap emails so the admin's login matches the super admin's row.
        `update public.people set email = case when id = '${HEAD}' then 'hd.spare@example.com' else '${HEAD_EMAIL}' end where id in ('${HEAD}', '${BOSS}')`,
        // Put a second address they control on the super admin's row.
        `update public.people set email = 'hd.second@example.com' where id = '${BOSS}'`,
        // Take the super admin's Slack id.
        `update public.people set slack_user_id = 'UHEADSPARE' where id = '${BOSS}'`,
        // Lock the boss out.
        `update public.people set is_active = false where id = '${BOSS}'`,
        `update public.people set is_guest = true where id = '${BOSS}'`,
        `update public.people set is_bot = true where id = '${BOSS}'`,
        // Delete them (their role row would go with them).
        `delete from public.people where id = '${BOSS}'`,
      ];
      for (const sql of attempts) {
        await actAs(db, HEAD_EMAIL);
        await db.query(sql);
      }
      await actAs(db, HEAD_EMAIL);
      await expect(db.query("insert into public.people (id, email, display_name) values ($1, 'hd.new@example.com', 'Sneaky')", [P(91)])).rejects.toThrow(/row-level security/);
      expect(await peopleRows()).toEqual(before);
      expect(await roleOf(BOSS)).toBe("super_admin");
      await actAs(db, HEAD_EMAIL);
      expect(await isSuperAdmin()).toBe(false);
      await actAs(db, BOSS_EMAIL);
      expect(await isSuperAdmin()).toBe(true);
      // Admins still read the directory.
      await actAs(db, HEAD_EMAIL);
      expect(await n("select count(*)::int as n from public.people")).toBeGreaterThan(5);
    });

    it("owners and super admins can still edit people rows by hand", async () => {
      await setGiving(BOSS, { role: "super_admin" });
      await actAs(db, owner);
      expect((await db.query("update public.people set display_name = 'Al (owner)' where id = $1", [ALICE])).affectedRows).toBe(1);
      await actAs(db, BOSS_EMAIL);
      expect((await db.query("update public.people set display_name = 'Al' where id = $1", [ALICE])).affectedRows).toBe(1);
    });

    it("members and anonymous visitors can't change any of it either", async () => {
      await actAs(db, MEMBER_EMAIL);
      await expect(db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'super_admin')", [MEMBER])).rejects.toThrow(/row-level security/);
      await db.query("update public.settings set giving_mode = 'admins_only'");
      await actAsAnon(db);
      await expect(db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin')", [MEMBER])).rejects.toThrow(/row-level security|permission denied/);
      expect(await roleOf(MEMBER)).toBe(null);
      expect((await settingsRow()).giving_mode).toBe("everyone");
    });

    it("an owner changes roles, limits, resets and the mode", async () => {
      await actAs(db, owner);
      await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'super_admin'), ($2, 'admin')", [BOSS, HEAD]);
      await db.query("insert into public.people_giving_settings (person_id, allowance, can_give) values ($1, 30, true)", [MEMBER]);
      await db.query("update public.people_giving_settings set manual_reset_at = now() where person_id = $1", [MEMBER]);
      await db.query("update public.settings set giving_mode = 'admins_only', monthly_allowance = 70, giving_enabled_default = false, allowance_period = 'weekly', allowance_reset_at = now()");
      expect(await roleOf(BOSS)).toBe("super_admin");
      expect(await roleOf(HEAD)).toBe("admin");
      expect(await settingsRow()).toMatchObject({ giving_mode: "admins_only", monthly_allowance: 70, giving_enabled_default: false, allowance_period: "weekly" });
      await actAs(db, owner);
      await db.query("delete from public.people_giving_settings where person_id = $1", [HEAD]);
      expect(await roleOf(HEAD)).toBe(null);
    });

    it("a super admin (role) does the same, including naming another super admin and demoting themselves (then they can't)", async () => {
      await setGiving(BOSS, { role: "super_admin" });
      await actAs(db, BOSS_EMAIL);
      await db.query("insert into public.people_giving_settings (person_id, role, allowance) values ($1, 'admin', 80)", [HEAD]);
      await db.query("update public.settings set giving_mode = 'admins_only', monthly_allowance = 50");
      await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'super_admin')", [MEMBER]);
      expect(await roleOf(HEAD)).toBe("admin");
      expect(await roleOf(MEMBER)).toBe("super_admin");
      expect(await settingsRow()).toMatchObject({ giving_mode: "admins_only", monthly_allowance: 50 });
      await actAs(db, BOSS_EMAIL);
      await db.query("update public.people_giving_settings set role = 'admin' where person_id = $1", [BOSS]);
      await actAs(db, BOSS_EMAIL);
      expect(await isAdmin()).toBe(true);
      expect(await isSuperAdmin()).toBe(false);
      await expect(db.query("update public.settings set giving_mode = 'everyone'")).rejects.toThrow(/Only super admins/);
      await db.query("update public.people_giving_settings set role = 'member' where person_id = $1", [HEAD]);
      expect(await roleOf(HEAD)).toBe("admin");
    });

    it("the service role (server code after its own checks) isn't limited by the settings guard", async () => {
      await asService();
      await db.query("update public.settings set giving_mode = 'admins_only', monthly_allowance = 75");
      expect(await settingsRow()).toMatchObject({ giving_mode: "admins_only", monthly_allowance: 75 });
    });
  });
});
