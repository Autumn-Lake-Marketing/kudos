import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { ALL_TABLES } from "./tables";

// Test-only people (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `7c000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const SUPER = P(1);
const PLAIN = P(2);
const ALICE = P(3);
const BOB = P(4);
const GONE = P(5);
const GUEST = P(6);
const SUPER_EMAIL = "sam.super@example.com";
const PLAIN_EMAIL = "pat.plain@example.com";
const GONE_EMAIL = "gil.gone@example.com";
const GUEST_EMAIL = "gus.guest@example.com";
const TZ = "Asia/Hebron";
/** Avi's own person row (live data): the migration must never flag it. */
const AVI_PERSON_ID = "e2a58517-a314-4602-ad30-4b0d23ee8029";

const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file.includes("kudos_super_admins"))!;
/**
 * The roles migration moves the flag into people_giving_settings.role (and drops the column), so
 * the suites below run on the database as it was before it: this migration on its own.
 * test/db/roles.test.ts covers the same rules after the roles migration.
 */
const ROLES_MIGRATION = MIGRATIONS.find((m) => m.file.includes("kudos_roles_and_giving_mode"))!;

describe("super admins migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("has the live name kudos_super_admins and runs after the message templates migration", () => {
    expect(MIGRATION.file).toMatch(/^\d{14}_kudos_super_admins\.sql$/);
    const files = MIGRATIONS.map((m) => m.file);
    expect(files.indexOf(MIGRATION.file)).toBeGreaterThan(files.indexOf("20261117000100_message_templates.sql"));
  });

  it("is safe to run twice: the column is added only if missing and every function is replaced", () => {
    expect(sql).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/create\s+function\s/i);
    expect(sql).not.toMatch(/create\s+(policy|trigger)\s/i);
  });

  it("never drops a table or a column, never writes rows, and flags nobody (not even Avi)", () => {
    expect(sql).not.toMatch(/drop\s+(table|column|function)/i);
    expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bupdate\s+public\.|\binsert\s+into\s+public\.people_giving_settings/i);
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

  it("security definer functions keep an empty search_path", () => {
    for (const m of sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)\([\s\S]*?\$\$/gi)) {
      if (/security\s+definer/i.test(m[0])) expect(m[0], m[1]).toMatch(/set\s+search_path\s*=\s*''/i);
    }
    expect(sql).toMatch(/function\s+public\.is_admin\(\)[\s\S]*?security\s+definer\s+set\s+search_path\s*=\s*''/i);
  });
});

describe("super admins in Postgres (PGlite)", () => {
  let db: PGlite;
  const admin = PLACEHOLDER_OWNER_EMAILS[0]!;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const n = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(text, params)).n;
  const isAdmin = async () => (await one<{ v: boolean }>("select public.is_admin() as v")).v;
  const isMember = async () => (await one<{ v: boolean }>("select public.is_member() as v")).v;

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

  async function setGiving(person: string, fields: { is_super_admin?: boolean; can_give?: boolean | null; allowance?: number | null }) {
    await actAsSuperuser(db);
    await db.query(
      `insert into public.people_giving_settings (person_id, is_super_admin, can_give, allowance)
       values ($1, $2, $3, $4)
       on conflict (person_id) do update set is_super_admin = excluded.is_super_admin, can_give = excluded.can_give, allowance = excluded.allowance`,
      [person, fields.is_super_admin ?? false, fields.can_give ?? null, fields.allowance ?? null],
    );
  }

  const flagOf = async (person: string) => {
    await actAsSuperuser(db);
    return (await db.query<{ f: boolean }>("select is_super_admin as f from public.people_giving_settings where person_id = $1", [person])).rows[0]?.f ?? null;
  };
  const givenBy = async (giver: string) => {
    await actAsSuperuser(db);
    return n("select coalesce(sum(amount), 0)::int as n from public.points_ledger where kind = 'give' and giver_id = $1", [giver]);
  };

  beforeAll(async () => {
    db = await createDatabase({ before: ROLES_MIGRATION.file });
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_guest) values
        ($1, $7, 'Sam', true, false), ($2, $8, 'Pat', true, false),
        ($3, 'ali.adams@example.com', 'Ali', true, false), ($4, 'bea.brown@example.com', 'Bea', true, false),
        ($5, $9, 'Gil', false, false), ($6, $10, 'Gus', true, true)`,
      [SUPER, PLAIN, ALICE, BOB, GONE, GUEST, SUPER_EMAIL, PLAIN_EMAIL, GONE_EMAIL, GUEST_EMAIL],
    );
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
    await db.exec("delete from public.people_giving_settings");
    await db.exec(
      "update public.settings set points_enabled = true, giving_enabled_default = true, monthly_allowance = 100, allowance_period = 'monthly', allowance_reset_at = null, point_options = '{0,10,25,50}'",
    );
    // Gives are append-only; start each test with a clean ledger and feed (superuser only).
    await db.exec("alter table public.points_ledger disable trigger user");
    await db.exec("delete from public.points_ledger");
    await db.exec("alter table public.points_ledger enable trigger user");
    await db.exec("delete from public.kudos_recipients");
    await db.exec("delete from public.kudos");
  });

  describe("the flag", () => {
    it("defaults to off for everyone, existing rows included", async () => {
      await actAsSuperuser(db);
      await db.query("insert into public.people_giving_settings (person_id, allowance) values ($1, 40)", [PLAIN]);
      expect(await flagOf(PLAIN)).toBe(false);
      expect(
        await one("select data_type, is_nullable, column_default from information_schema.columns where table_name = 'people_giving_settings' and column_name = 'is_super_admin'"),
      ).toEqual({ data_type: "boolean", is_nullable: "NO", column_default: "false" });
    });

    it("running the migration again keeps every flag and setting", async () => {
      await setGiving(SUPER, { is_super_admin: true, allowance: 5 });
      await setGiving(PLAIN, { can_give: false });
      await actAsSuperuser(db);
      const before = (await db.query("select * from public.people_giving_settings order by person_id")).rows;
      await db.exec(MIGRATION.sql);
      await db.exec(MIGRATION.sql);
      expect((await db.query("select * from public.people_giving_settings order by person_id")).rows).toEqual(before);
      expect(
        await one(
          `select has_function_privilege('authenticated', 'public.is_admin()', 'execute') as admin_fn,
                  has_function_privilege('anon', 'public.is_admin()', 'execute') as anon_fn,
                  has_function_privilege('service_role', 'public.create_kudos_with_points(uuid,uuid[],integer[],uuid,text,text,text,text)', 'execute') as give,
                  has_function_privilege('authenticated', 'public.create_kudos_with_points(uuid,uuid[],integer[],uuid,text,text,text,text)', 'execute') as member_give`,
        ),
      ).toEqual({ admin_fn: true, anon_fn: false, give: true, member_give: false });
    });
  });

  describe("unlimited giving", () => {
    it("a super admin gives past their allowance (one give, then many); the points are in the ledger as usual", async () => {
      await setGiving(SUPER, { is_super_admin: true, allowance: 20 });
      await give(SUPER, [ALICE, BOB], [50, 50]);
      for (let i = 0; i < 4; i += 1) await give(SUPER, [ALICE], [50]);
      expect(await givenBy(SUPER)).toBe(300);
      await actAsSuperuser(db);
      expect(await n("select coalesce(sum(amount), 0)::int as n from public.points_ledger where kind = 'give' and person_id = $1", [ALICE])).toBe(250);
      expect(await n("select count(*)::int as n from public.points_ledger where kind = 'give' and giver_id = $1", [SUPER])).toBe(6);
    });

    it("the Slack entry point create_kudos_once() is unlimited for them too, and a repeat of the key still writes nothing", async () => {
      await setGiving(SUPER, { is_super_admin: true });
      const first = await giveOnce("V-super-1", SUPER, [ALICE, BOB], [50, 50]);
      const second = await giveOnce("V-super-2", SUPER, [ALICE, BOB], [50, 50]);
      expect(first.r.created).toBe(true);
      expect(second.r.created).toBe(true);
      const repeat = await giveOnce("V-super-2", SUPER, [ALICE, BOB], [50, 50]);
      expect(repeat.r).toMatchObject({ created: false, kudos: { id: second.r.kudos.id } });
      expect(await givenBy(SUPER)).toBe(200);
    });

    it("their giving switch and the company default don't stop them", async () => {
      await setGiving(SUPER, { is_super_admin: true, can_give: false, allowance: 0 });
      await actAsSuperuser(db);
      await db.exec("update public.settings set giving_enabled_default = false, monthly_allowance = 0");
      await give(SUPER, [ALICE], [25]);
      expect(await givenBy(SUPER)).toBe(25);
    });

    it("everyone else is still held to their allowance and switch", async () => {
      await setGiving(PLAIN, { allowance: 60 });
      await give(PLAIN, [ALICE], [50]);
      await expect(give(PLAIN, [BOB], [25])).rejects.toThrow(/Not enough points left this month: 50 of 60 used, 25 more requested/);
      // With no row at all: the company default (100 a month).
      await give(ALICE, [BOB], [50]);
      await give(ALICE, [BOB], [50]);
      await expect(give(ALICE, [BOB], [10])).rejects.toThrow(/Not enough points left this month: 100 of 100 used, 10 more requested/);
      await expect(giveOnce("V-plain", ALICE, [BOB], [10])).rejects.toThrow(/Not enough points left/);
      await setGiving(BOB, { can_give: false });
      await expect(give(BOB, [ALICE], [10])).rejects.toThrow(/Giving points is turned off for you/);
      // A flag that's off counts for nothing.
      await setGiving(PLAIN, { is_super_admin: false, allowance: 10 });
      await expect(give(PLAIN, [ALICE], [25])).rejects.toThrow(/Not enough points left/);
      expect(await givenBy(PLAIN)).toBe(50);
    });

    it("every other check still applies to a super admin", async () => {
      await setGiving(SUPER, { is_super_admin: true });
      await expect(give(SUPER, [SUPER], [10])).rejects.toThrow(/cannot give kudos or points to yourself/);
      await expect(give(SUPER, [ALICE], [30])).rejects.toThrow(/Points must be one of the allowed amounts \(0, 10, 25, 50\)/);
      await expect(give(SUPER, [ALICE], [-10])).rejects.toThrow(/cannot be negative/);
      await expect(give(SUPER, [ALICE, ALICE], [10, 10])).rejects.toThrow(/only be listed once/);
      await expect(give(SUPER, [GONE], [10])).rejects.toThrow(/only go to active teammates/);
      await actAsSuperuser(db);
      await db.exec("update public.settings set points_enabled = false");
      await expect(give(SUPER, [ALICE], [10])).rejects.toThrow(/Points are turned off/);
      // Plain kudos still work with points off.
      await give(SUPER, [ALICE], [0]);
      expect(await givenBy(SUPER)).toBe(0);
    });

    it("a flagged teammate who left (inactive) or is a guest gets no unlimited giving", async () => {
      await setGiving(GONE, { is_super_admin: true });
      await expect(give(GONE, [ALICE], [10])).rejects.toThrow(/Only active teammates can give kudos/);
      await setGiving(GUEST, { is_super_admin: true, allowance: 10 });
      // A guest is held to the normal rules (and refused by create_kudos as before, if inactive).
      await expect(give(GUEST, [ALICE], [25])).rejects.toThrow(/Not enough points left/);
      expect(await givenBy(GUEST)).toBe(0);
    });
  });

  describe("admin access through the flag", () => {
    it("is_admin() is true for a flagged teammate's confirmed Google sign-in, and members-only reads open up", async () => {
      await actAs(db, SUPER_EMAIL);
      expect(await isAdmin()).toBe(false);
      expect((await db.query("select * from public.settings")).rows).toHaveLength(0);
      await setGiving(SUPER, { is_super_admin: true });
      await actAs(db, SUPER_EMAIL);
      expect(await isAdmin()).toBe(true);
      expect(await isMember()).toBe(true);
      expect((await db.query("select * from public.settings")).rows).toHaveLength(1);
      expect(await n("select count(*)::int as n from public.admin_allowlist")).toBe(PLACEHOLDER_OWNER_EMAILS.length);
      // Case is ignored (auth_email() is lowercased, people.email may not be).
      await actAs(db, SUPER_EMAIL.toUpperCase());
      expect(await isAdmin()).toBe(true);
    });

    it("is false without a confirmed email, for another sign-in method, for anonymous visitors, and for someone else", async () => {
      await setGiving(SUPER, { is_super_admin: true });
      await actAs(db, SUPER_EMAIL, { confirmed: false });
      expect(await isAdmin()).toBe(false);
      await actAs(db, SUPER_EMAIL, { provider: "email" });
      expect(await isAdmin()).toBe(false);
      await actAs(db, PLAIN_EMAIL);
      expect(await isAdmin()).toBe(false);
      await actAs(db, "stranger@example.com");
      expect(await isAdmin()).toBe(false);
      await actAsAnon(db);
      await expect(db.query("select public.is_admin()")).rejects.toThrow(/permission denied/);
    });

    it("is false for a flagged teammate who left (inactive) or is a guest", async () => {
      await setGiving(GONE, { is_super_admin: true });
      await setGiving(GUEST, { is_super_admin: true });
      await actAs(db, GONE_EMAIL);
      expect(await isAdmin()).toBe(false);
      await actAs(db, GUEST_EMAIL);
      expect(await isAdmin()).toBe(false);
      expect(await isMember()).toBe(false);
    });

    it("allowlisted admins are admins as before, with or without a person row", async () => {
      await actAs(db, admin);
      expect(await isAdmin()).toBe(true);
    });
  });

  describe("only admins can set the flag", () => {
    it("a member can't flag themselves or anyone else (insert refused, update and delete change nothing)", async () => {
      await setGiving(PLAIN, { allowance: 40 });
      await actAs(db, PLAIN_EMAIL);
      await expect(db.query("insert into public.people_giving_settings (person_id, is_super_admin) values ($1, true)", [ALICE])).rejects.toThrow(/row-level security/);
      await db.query("update public.people_giving_settings set is_super_admin = true");
      await db.query("delete from public.people_giving_settings");
      // They can read their own row (to know their allowance), flag and all.
      expect((await db.query("select person_id, is_super_admin from public.people_giving_settings")).rows).toEqual([{ person_id: PLAIN, is_super_admin: false }]);
      expect(await isAdmin()).toBe(false);
      expect(await flagOf(PLAIN)).toBe(false);
      expect(await flagOf(ALICE)).toBe(null);
    });

    it("signed-in strangers and anonymous visitors can't either", async () => {
      await actAs(db, "stranger@example.com");
      await expect(db.query("insert into public.people_giving_settings (person_id, is_super_admin) values ($1, true)", [PLAIN])).rejects.toThrow(/row-level security/);
      await actAsAnon(db);
      await expect(db.query("insert into public.people_giving_settings (person_id, is_super_admin) values ($1, true)", [PLAIN])).rejects.toThrow(
        /row-level security|permission denied/,
      );
      expect(await flagOf(PLAIN)).toBe(null);
    });

    it("an allowlisted admin turns it on and off", async () => {
      await actAs(db, admin);
      await db.query("insert into public.people_giving_settings (person_id, is_super_admin) values ($1, true)", [SUPER]);
      expect(await flagOf(SUPER)).toBe(true);
      await actAs(db, admin);
      await db.query("update public.people_giving_settings set is_super_admin = false where person_id = $1", [SUPER]);
      expect(await flagOf(SUPER)).toBe(false);
    });

    it("a super admin can flag someone else, and can turn themselves off (then they're no longer an admin)", async () => {
      await setGiving(SUPER, { is_super_admin: true });
      await actAs(db, SUPER_EMAIL);
      await db.query("insert into public.people_giving_settings (person_id, is_super_admin) values ($1, true)", [PLAIN]);
      expect(await flagOf(PLAIN)).toBe(true);
      await actAs(db, SUPER_EMAIL);
      await db.query("update public.people_giving_settings set is_super_admin = false where person_id = $1", [SUPER]);
      expect(await flagOf(SUPER)).toBe(false);
      await actAs(db, SUPER_EMAIL);
      expect(await isAdmin()).toBe(false);
      // No longer an admin: a second change is refused.
      await db.query("update public.people_giving_settings set is_super_admin = false where person_id = $1", [PLAIN]);
      expect(await flagOf(PLAIN)).toBe(true);
    });
  });
});
