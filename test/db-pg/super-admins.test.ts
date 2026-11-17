import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMigrations } from "../db/migrations";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const MIGRATION = readMigrations().find((m) => m.file.includes("kudos_super_admins"))!;
/** The flag moves into people_giving_settings.role there, so this suite runs on the database before it (test/db-pg/roles.test.ts covers after). */
const ROLES_MIGRATION = readMigrations().find((m) => m.file.includes("kudos_roles_and_giving_mode"))!;
const P = (n: number) => `7d000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const TZ = "Asia/Hebron";

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/** Super admins on a real Postgres (CI's postgres:16 service), with every call on its own connection. */
describe.skipIf(!TEST_DATABASE_URL)("super admins (Postgres, many connections)", () => {
  let db: TestDatabase;
  let next = 0;

  async function person(superAdmin = false): Promise<string> {
    const id = P((next += 1));
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, $4)", [id, `USA${next}`, `sa.person${next}@example.com`, `Person ${next}`]);
    if (superAdmin) await db.service("insert into public.people_giving_settings (person_id, is_super_admin) values ($1, true)", [id]);
    return id;
  }
  const give = (from: string, to: string, points: number) =>
    db.service("select (public.create_kudos_with_points($1, $2::uuid[], $3::int[], null, 'thanks!', 'slash_command', null, $4)).id", [from, `{${to}}`, `{${points}}`, TZ]);
  const givenBy = async (giver: string) =>
    (await db.service<{ n: number }>("select coalesce(sum(amount), 0)::int as n from public.points_ledger where kind = 'give' and giver_id = $1", [giver])).rows[0]!.n;
  const reasons = (results: PromiseSettledResult<unknown>[]) => results.flatMap((r) => (r.status === "rejected" ? [String((r.reason as Error).message)] : []));

  beforeAll(async () => {
    db = await createTestDatabase({ before: ROLES_MIGRATION.file });
    await db.service("update public.settings set points_enabled = true, monthly_allowance = 100, point_options = '{0,10,25,50}'");
  }, 120_000);
  afterAll(async () => db?.close());

  it("8 gives of 50 at once from a super admin all go through (400 points, no allowance); a plain giver still stops at 100", async () => {
    const boss = await person(true);
    const plain = await person();
    const to = await person();
    const results = await Promise.allSettled([...Array.from({ length: 8 }, () => give(boss, to, 50)), ...Array.from({ length: 4 }, () => give(plain, to, 50))]);
    expect(reasons(results).filter((r) => !/Not enough points left this month/.test(r))).toEqual([]);
    expect(reasons(results)).toHaveLength(2);
    expect(await givenBy(boss)).toBe(400);
    expect(await givenBy(plain)).toBe(100);
  });

  it("two super admins thanking each other at once never deadlock", async () => {
    const [a, b] = [await person(true), await person(true)];
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => (i % 2 ? give(a, b, 50) : give(b, a, 50))));
    expect(reasons(results)).toEqual([]);
    expect((await givenBy(a)) + (await givenBy(b))).toBe(400);
  });

  it("the migration runs again as the table owner without changing any flag or setting", async () => {
    const boss = await person(true);
    await db.service("update public.people_giving_settings set allowance = 7 where person_id = $1", [boss]);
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
    await give(boss, await person(), 50);
    await give(boss, await person(), 50);
    expect(await givenBy(boss)).toBe(100);
  });
});
