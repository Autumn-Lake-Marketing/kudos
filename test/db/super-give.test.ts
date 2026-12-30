import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { MAX_POINTS_PER_PERSON } from "@/lib/points/math";
import { readMigrations, stripComments } from "./migrations";
import { actAsSuperuser, createDatabase } from "./pglite";

// Test-only people (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `8a000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const BOSS = P(1); // super_admin
const HEAD = P(2); // admin
const MEMBER = P(3); // member
const ALICE = P(4);
const BOB = P(5);
const GONE = P(6); // left Slack, still has the super_admin role row
const GUEST = P(7); // a guest with the super_admin role row
const TZ = "Asia/Hebron";
/** Avi's own person row (live data): the migration must never touch it. */
const AVI_PERSON_ID = "e2a58517-a314-4602-ad30-4b0d23ee8029";

const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file.includes("kudos_super_give"))!;

describe("super give migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is a new dated kudos_ migration, the last one before round 1, with the live name kudos_super_give", () => {
    expect(MIGRATION.file).toBe("20261123000100_kudos_super_give.sql");
    // Only the round 1 migrations (20261125…), the gift card catalog column (20261126…),
    // surveys (20261130…), celebrations and export (20261201…), the security pass (20261209…), Slack sign-in (20261213…) the Rewards store (20261215…) kudos types (20261216…), the admin layout build (20261217…), the Kudos Coach connector (20261218…), scheduled announcements (20261220…) and the V1 launch hardening (20261221…) come after it, and none of them replaces create_kudos_with_points().
    const later = MIGRATIONS.filter((m) => m.file > MIGRATION.file);
    for (const m of later) {
      expect(m.file).toMatch(/^2026(11(25|26|30)|12(01|09|13|15|16|17|18|20|21|28|29|30))\d{6}_kudos_\w+\.sql$/);
      expect(stripComments(m.sql), m.file).not.toMatch(/function\s+public\.create_kudos_with_points/i);
    }
  });

  it("only replaces create_kudos_with_points() (same signature, service role only) and changes no rows", () => {
    const functions = [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\(/gi)].map((m) => m[1]);
    expect(functions).toEqual(["create_kudos_with_points"]);
    expect(sql).not.toMatch(/\b(alter|drop|create)\s+table\b|\bdelete\s+from\b|\btruncate\b|\bupdate\s+public\./i);
    expect(sql).toMatch(/revoke execute on function public\.create_kudos_with_points\(uuid, uuid\[\], integer\[\], uuid, text, text, text, text\) from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.create_kudos_with_points\(uuid, uuid\[\], integer\[\], uuid, text, text, text, text\) to service_role/);
    expect(sql).toMatch(/security invoker/);
    expect(MIGRATION.sql).not.toContain(AVI_PERSON_ID);
    for (const email of PLACEHOLDER_OWNER_EMAILS) expect(MIGRATION.sql.toLowerCase()).not.toContain(email);
  });

  it("decides any amount from the counted role read under the giver's lock, with the same limit as the app", () => {
    // The per-giver lock ('for no key update') comes before the role is read.
    expect(sql.indexOf("for no key update")).toBeGreaterThan(0);
    expect(sql.indexOf("for no key update")).toBeLessThan(sql.indexOf("from public.people_giving_settings g"));
    expect(sql.indexOf("from public.people_giving_settings g")).toBeLessThan(sql.indexOf("if giver_role = 'super_admin' then"));
    expect(sql).toContain(`a > ${MAX_POINTS_PER_PERSON}`);
    expect(sql).toMatch(/when giver\.is_active and not giver\.is_guest and not giver\.is_bot then coalesce\(own\.role, 'member'\)/);
  });
});

describe("super give in Postgres (PGlite)", () => {
  let db: PGlite;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const n = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(text, params)).n;

  async function give(giver: string, recipients: string[], points: number[]) {
    await asService();
    return one<{ id: string }>(
      "select (public.create_kudos_with_points($1, $2::uuid[], $3::int[], null, 'thanks!', 'modal', null, $4)).id as id",
      [giver, `{${recipients.join(",")}}`, `{${points.join(",")}}`, TZ],
    );
  }
  async function giveOnce(key: string, giver: string, recipients: string[], points: number[]) {
    await asService();
    return one<{ r: { created: boolean } }>(
      "select public.create_kudos_once($1, $2, $3::uuid[], $4::int[], null, 'thanks!', 'modal', null, $5) as r",
      [key, giver, `{${recipients.join(",")}}`, `{${points.join(",")}}`, TZ],
    );
  }
  async function setRole(person: string, role: string, extra: { can_give?: boolean; allowance?: number } = {}) {
    await actAsSuperuser(db);
    await db.query(
      `insert into public.people_giving_settings (person_id, role, can_give, allowance) values ($1, $2, $3, $4)
       on conflict (person_id) do update set role = excluded.role, can_give = excluded.can_give, allowance = excluded.allowance`,
      [person, role, extra.can_give ?? null, extra.allowance ?? null],
    );
  }
  const ledgerFor = async (giver: string) => {
    await actAsSuperuser(db);
    return (await db.query<{ amount: number }>("select amount from public.points_ledger where kind = 'give' and giver_id = $1 order by amount", [giver])).rows.map((r) => r.amount);
  };
  const kudosBy = async (giver: string) => {
    await actAsSuperuser(db);
    return n("select count(*)::int as n from public.kudos where giver_id = $1", [giver]);
  };

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_guest) values
        ($1, 'bo.boss@example.com', 'Bo', true, false), ($2, 'hd.head@example.com', 'Hd', true, false),
        ($3, 'mo.member@example.com', 'Mo', true, false), ($4, 'al.adams@example.com', 'Al', true, false),
        ($5, 'be.brown@example.com', 'Be', true, false), ($6, 'gi.gone@example.com', 'Gi', false, false),
        ($7, 'gu.guest@example.com', 'Gu', true, true)`,
      [BOSS, HEAD, MEMBER, ALICE, BOB, GONE, GUEST],
    );
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
    await db.exec("delete from public.people_giving_settings");
    await db.exec(
      "update public.settings set points_enabled = true, giving_mode = 'everyone', giving_enabled_default = true, monthly_allowance = 100, allowance_period = 'monthly', allowance_reset_at = null, point_options = '{0,10,25,50}'",
    );
    await db.exec("alter table public.points_ledger disable trigger user");
    await db.exec("delete from public.points_ledger");
    await db.exec("alter table public.points_ledger enable trigger user");
    await db.exec("delete from public.kudos_recipients");
    await db.exec("delete from public.kudos");
  });

  it("a super admin gives any whole number (37, 1,500, the 100,000 limit) to each person, beyond any allowance", async () => {
    await setRole(BOSS, "super_admin", { allowance: 0, can_give: false });
    await give(BOSS, [ALICE], [37]);
    await give(BOSS, [ALICE, BOB], [1500, 25]);
    await give(BOSS, [BOB], [MAX_POINTS_PER_PERSON]);
    expect(await ledgerFor(BOSS)).toEqual([25, 37, 1500, MAX_POINTS_PER_PERSON]);
  });

  it("over 100,000 for one person is refused with nothing written", async () => {
    await setRole(BOSS, "super_admin");
    await expect(give(BOSS, [ALICE, BOB], [37, MAX_POINTS_PER_PERSON + 1])).rejects.toThrow(/You can give up to 100,000 points per person/);
    expect(await kudosBy(BOSS)).toBe(0);
    expect(await ledgerFor(BOSS)).toEqual([]);
  });

  it("an admin or a member sending an amount that isn't a preset is refused with nothing written (presets still work)", async () => {
    await setRole(HEAD, "admin", { allowance: 1000 });
    for (const giver of [HEAD, MEMBER]) {
      await expect(give(giver, [ALICE], [37])).rejects.toThrow(/Points must be one of the allowed amounts \(0, 10, 25, 50\)/);
      await expect(giveOnce(`V-${giver}`, giver, [ALICE], [37])).rejects.toThrow(/allowed amounts/);
      expect(await kudosBy(giver)).toBe(0);
      await give(giver, [ALICE], [25]);
      expect(await ledgerFor(giver)).toEqual([25]);
    }
  });

  it("the role counts only for an active, non-guest teammate: a super admin role row on a guest or someone who left is a member's", async () => {
    await setRole(GUEST, "super_admin");
    await setRole(GONE, "super_admin");
    await expect(give(GUEST, [ALICE], [37])).rejects.toThrow(/allowed amounts/);
    await expect(give(GONE, [ALICE], [37])).rejects.toThrow(/allowed amounts/);
    expect(await kudosBy(GUEST)).toBe(0);
    expect(await kudosBy(GONE)).toBe(0);
  });

  it("the Slack entry point create_kudos_once() takes a super admin's typed amount once per key", async () => {
    await setRole(BOSS, "super_admin");
    expect((await giveOnce("V-boss-37", BOSS, [ALICE, BOB], [37, 37])).r.created).toBe(true);
    expect((await giveOnce("V-boss-37", BOSS, [ALICE, BOB], [37, 37])).r.created).toBe(false);
    expect(await ledgerFor(BOSS)).toEqual([37, 37]);
  });

  it("admin-only point giving and points off still apply as before", async () => {
    await setRole(BOSS, "super_admin");
    await actAsSuperuser(db);
    await db.exec("update public.settings set giving_mode = 'admins_only'");
    await give(BOSS, [ALICE], [37]);
    await expect(give(MEMBER, [ALICE], [25])).rejects.toThrow(/Only admins can give points right now/);
    await actAsSuperuser(db);
    await db.exec("update public.settings set points_enabled = false");
    await expect(give(BOSS, [ALICE], [37])).rejects.toThrow(/Points are turned off/);
    expect(await ledgerFor(BOSS)).toEqual([37]);
  });

  it("running the migration again changes nothing", async () => {
    await setRole(BOSS, "super_admin");
    await give(BOSS, [ALICE], [37]);
    await actAsSuperuser(db);
    await db.exec(MIGRATION.sql);
    await db.exec(MIGRATION.sql);
    expect(await ledgerFor(BOSS)).toEqual([37]);
    await give(BOSS, [ALICE], [41]);
    expect(await ledgerFor(BOSS)).toEqual([37, 41]);
  });
});
