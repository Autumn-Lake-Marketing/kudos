import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readMigrations } from "../db/migrations";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const MIGRATION = readMigrations().find((m) => m.file.includes("kudos_roles_and_giving_mode"))!;
const P = (n: number) => `81000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const TZ = "Asia/Hebron";

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/** Roles and admin-only point giving on a real Postgres (CI's postgres:16 service), every call on its own connection. */
describe.skipIf(!TEST_DATABASE_URL)("roles and giving mode (Postgres, many connections)", () => {
  let db: TestDatabase;
  let next = 0;

  async function person(role: "member" | "admin" | "super_admin" = "member"): Promise<string> {
    const id = P((next += 1));
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, $4)", [id, `URM${next}`, `rm.person${next}@example.com`, `Person ${next}`]);
    if (role !== "member") await db.service("insert into public.people_giving_settings (person_id, role) values ($1, $2)", [id, role]);
    return id;
  }
  const give = (from: string, to: string, points: number) =>
    db.service("select (public.create_kudos_with_points($1, $2::uuid[], $3::int[], null, 'thanks!', 'slash_command', null, $4)).id", [from, `{${to}}`, `{${points}}`, TZ]);
  const count = async (text: string, params: unknown[]) => (await db.service<{ n: number }>(text, params)).rows[0]!.n;
  const givenBy = (giver: string) => count("select coalesce(sum(amount), 0)::int as n from public.points_ledger where kind = 'give' and giver_id = $1", [giver]);
  const kudosBy = (giver: string) => count("select count(*)::int as n from public.kudos where giver_id = $1", [giver]);
  const reasons = (results: PromiseSettledResult<unknown>[]) => results.flatMap((r) => (r.status === "rejected" ? [String((r.reason as Error).message)] : []));

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 120_000);
  afterAll(async () => db?.close());
  beforeEach(async () => {
    await db.service("update public.settings set points_enabled = true, giving_mode = 'admins_only', monthly_allowance = 100, point_options = '{0,10,25,50}'");
  });

  it("admin-only: 8 gives of 50 at once — the super admin's all go through, the admin's stop at 100, the member's are all refused with nothing written", async () => {
    const [boss, head, member, to] = [await person("super_admin"), await person("admin"), await person(), await person()];
    const results = await Promise.allSettled([
      ...Array.from({ length: 8 }, () => give(boss, to, 50)),
      ...Array.from({ length: 4 }, () => give(head, to, 50)),
      ...Array.from({ length: 3 }, () => give(member, to, 50)),
    ]);
    const refused = reasons(results);
    expect(refused.filter((r) => /Not enough points left this month/.test(r))).toHaveLength(2);
    expect(refused.filter((r) => /Only admins can give points right now/.test(r))).toHaveLength(3);
    expect(refused).toHaveLength(5);
    expect(await givenBy(boss)).toBe(400);
    expect(await givenBy(head)).toBe(100);
    expect(await givenBy(member)).toBe(0);
    expect(await kudosBy(member)).toBe(0);
  });

  it("a member's plain kudos still go through while admins give at the same time", async () => {
    const [head, member, to] = [await person("admin"), await person(), await person()];
    const results = await Promise.allSettled([...Array.from({ length: 4 }, () => give(member, to, 0)), ...Array.from({ length: 2 }, () => give(head, to, 50))]);
    expect(reasons(results)).toEqual([]);
    expect(await kudosBy(member)).toBe(4);
    expect(await givenBy(head)).toBe(100);
  });

  it("switching the mode while gives run never lets a member's points through after the switch", async () => {
    const [member, to] = [await person(), await person()];
    await db.service("update public.settings set giving_mode = 'everyone'");
    await give(member, to, 10);
    await db.service("update public.settings set giving_mode = 'admins_only'");
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => give(member, to, 10)));
    expect(reasons(results).every((r) => /Only admins can give points right now/.test(r))).toBe(true);
    expect(reasons(results)).toHaveLength(4);
    expect(await givenBy(member)).toBe(10);
  });

  it("the migration runs again as the table owner without changing any role, setting or the mode", async () => {
    await person("super_admin");
    await person("admin");
    const before = (await db.service("select * from public.people_giving_settings order by person_id")).rows;
    const owner = await db.pool.connect();
    try {
      await owner.query("reset role");
      await owner.query(MIGRATION.sql);
      await owner.query(MIGRATION.sql);
    } finally {
      await owner.query("set role service_role");
      owner.release();
    }
    expect((await db.service("select * from public.people_giving_settings order by person_id")).rows).toEqual(before);
    expect((await db.service<{ giving_mode: string }>("select giving_mode from public.settings")).rows).toEqual([{ giving_mode: "admins_only" }]);
  });
});
