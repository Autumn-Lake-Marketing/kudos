import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const P = (n: number) => `8c000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const YEAR = new Date().getUTCFullYear();

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * Celebrations and the export log on a real Postgres (CI's postgres:16 service), every call on its
 * own connection: a celebration reward is paid once per person, kind and year however many runs
 * ask at once; rewards next to hand adjustments for the same people never deadlock (the person
 * lock is `for no key update`); a posted day is recorded once and a reminder DM claimed once under
 * a race; nothing is paid while points are off; a signed-in member sets and
 * clears only their own birthday and never reads anyone's dates (RLS as real sessions); the export
 * log is append-only even for the service role.
 */
describe.skipIf(!TEST_DATABASE_URL)("celebrations and the export log (Postgres, many connections)", () => {
  let db: TestDatabase;
  let next = 0;
  let users = 0;

  async function person(withBirthday = true): Promise<{ id: string; email: string }> {
    const n = (next += 1);
    const id = P(n);
    const email = `cel.person${n}@example.com`;
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, $2, $3, $4)", [id, `UCE${n}`, email, `Person ${n}`]);
    if (withBirthday) {
      await db.service("insert into public.celebrations (person_id, kind, month, day, year) values ($1, 'birthday', 3, 14, null), ($1, 'work_anniversary', 6, 1, 2019)", [id]);
    }
    return { id, email };
  }
  type Grant = { granted: boolean; reason?: string };
  const grant = async (personId: string, kind = "birthday", points = 25) =>
    (await db.service<{ r: Grant }>("select public.kudos_grant_celebration_reward($1, $2, $3, $4) as r", [personId, kind, YEAR, points])).rows[0]!.r;
  const count = async (text: string, params: unknown[] = []) => (await db.service<{ n: number }>(text, params)).rows[0]!.n;

  /** A connection signed in as `email` (Google), like a PostgREST request with that user's JWT. */
  async function signedIn(email: string): Promise<pg.PoolClient> {
    const client = await db.pool.connect();
    const id = `99999999-0000-4000-8000-${(users += 1).toString().padStart(12, "0")}`;
    await client.query("reset role");
    await client.query("insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values ($1, $2, now(), $3)", [id, email, JSON.stringify({ provider: "google", providers: ["google"] })]);
    await client.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    await client.query("set role authenticated");
    return client;
  }

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.service("update public.settings set points_enabled = true");
  }, 120_000);
  afterAll(async () => db?.close());

  it("10 runs asking at once pay one birthday reward: one guard row, one ledger row", async () => {
    const { id } = await person();
    const results = await Promise.all(Array.from({ length: 10 }, () => grant(id)));
    expect(results.filter((r) => r.granted)).toHaveLength(1);
    expect(results.filter((r) => r.reason === "already")).toHaveLength(9);
    expect(await count("select count(*)::int as n from public.kudos_celebration_rewards where person_id = $1", [id])).toBe(1);
    expect(await count("select count(*)::int as n from public.points_ledger where person_id = $1 and source = 'celebration'", [id])).toBe(1);
    expect(await count("select public.points_available($1) as n", [id])).toBe(25);
  });

  it("rewards for several people and both kinds next to hand adjustments for the same people: no deadlock, each paid once", async () => {
    const people = await Promise.all(Array.from({ length: 4 }, () => person()));
    const calls: Promise<unknown>[] = [];
    for (let round = 0; round < 3; round++) {
      for (const p of people) {
        calls.push(grant(p.id, "birthday", 10), grant(p.id, "work_anniversary", 30));
        calls.push(db.service("select public.adjust_points($1, 5, 'Race check', 'test@example.com')", [p.id]));
      }
    }
    const settled = await Promise.allSettled(calls);
    expect(settled.filter((s) => s.status === "rejected")).toEqual([]);
    for (const p of people) {
      expect(await count("select count(*)::int as n from public.kudos_celebration_rewards where person_id = $1", [p.id])).toBe(2);
      expect(await count("select public.points_available($1) as n", [p.id])).toBe(10 + 30 + 3 * 5);
    }
  }, 60_000);

  it("nothing is paid while points are off, however many runs ask", async () => {
    const { id } = await person();
    await db.service("update public.settings set points_enabled = false");
    try {
      const results = await Promise.all(Array.from({ length: 5 }, () => grant(id)));
      expect(results.every((r) => !r.granted && r.reason === "points_off")).toBe(true);
      expect(await count("select count(*)::int as n from public.points_ledger where person_id = $1", [id])).toBe(0);
    } finally {
      await db.service("update public.settings set points_enabled = true");
    }
  });

  it("signed-in members and admins can't pay rewards; only the service role", async () => {
    const { id, email } = await person();
    const member = await signedIn(email);
    try {
      await expect(member.query("select public.kudos_grant_celebration_reward($1, 'birthday', $2, 25)", [id, YEAR])).rejects.toThrow(/permission denied/);
      await expect(member.query("insert into public.kudos_celebration_rewards (person_id, kind, year, points, ledger_id) values ($1, 'birthday', $2, 25, gen_random_uuid())", [id, YEAR])).rejects.toThrow(/permission denied/);
    } finally {
      member.release();
    }
  });

  it("a member sets and clears only their own birthday (month and day), and never reads anyone's dates", async () => {
    const me = await person(false);
    const other = await person();
    const client = await signedIn(me.email);
    try {
      await client.query("select public.kudos_set_my_birthday(2, 29)");
      expect((await client.query("select * from public.celebrations")).rows).toEqual([]);
      expect((await client.query("select birthday_month, birthday_day, has_start_date from public.kudos_my_celebrations()")).rows).toEqual([{ birthday_month: 2, birthday_day: 29, has_start_date: false }]);
      expect((await client.query("update public.celebrations set month = 1 where person_id = $1", [other.id])).rowCount).toBe(0);
      await expect(client.query("insert into public.celebrations (person_id, kind, month, day) values ($1, 'birthday', 1, 1)", [other.id])).rejects.toThrow();
      await client.query("select public.kudos_set_my_celebration_prefs(false, null)");
      expect((await client.query("select person_id, birthday_post from public.kudos_celebration_prefs")).rows).toEqual([{ person_id: me.id, birthday_post: false }]);
      await client.query("select public.kudos_clear_my_birthday()");
    } finally {
      client.release();
    }
    expect((await db.service("select kind, month, day, year from public.celebrations where person_id = $1", [me.id])).rows).toEqual([]);
    expect((await db.service("select kind, month, day, year from public.celebrations where person_id = $1 order by kind", [other.id])).rows).toEqual([
      { kind: "birthday", month: 3, day: 14, year: null },
      { kind: "work_anniversary", month: 6, day: 1, year: 2019 },
    ]);
    await expect(db.service("update public.celebrations set year = 1990 where person_id = $1 and kind = 'birthday'", [other.id])).rejects.toThrow(/kudos_celebrations_birthday_no_year_check/);
  });

  it("10 runs recording the same day or claiming the same person's reminder DM at once: one row each", async () => {
    const { id } = await person();
    const due = JSON.stringify([{ personId: id, kind: "birthday", points: 25 }]);
    const days = await Promise.all(Array.from({ length: 10 }, (_, i) => db.service("insert into public.kudos_celebration_days (day, due) values ('2026-12-03', $1::jsonb) on conflict do nothing returning day", [i === 0 ? due : "[]"])));
    expect(days.filter((r) => r.rowCount === 1)).toHaveLength(1);
    expect(await count("select count(*)::int as n from public.kudos_celebration_days where day = '2026-12-03'")).toBe(1);
    const claims = await Promise.all(Array.from({ length: 10 }, () => db.service("insert into public.kudos_reminder_dms (week_start, person_id) values ('2026-11-29', $1) on conflict do nothing returning person_id", [id])));
    expect(claims.filter((r) => r.rowCount === 1)).toHaveLength(1);
  });

  it("the export log is append-only, even for the service role; members read none of it", async () => {
    const { id, email } = await person(false);
    const logId = (await db.service<{ id: string }>("select public.kudos_log_export($1, $2, '{kudos}', 'csv', '3m', null, null, null, null, 3) as id", [id, email])).rows[0]!.id;
    await expect(db.service("update public.kudos_export_log set row_count = 0 where id = $1", [logId])).rejects.toThrow(/append-only/);
    await expect(db.service("delete from public.kudos_export_log where id = $1", [logId])).rejects.toThrow(/append-only/);
    const member = await signedIn(email);
    try {
      expect((await member.query("select * from public.kudos_export_log")).rows).toEqual([]);
      await expect(member.query("select public.kudos_log_export($1, $2, '{kudos}', 'csv', '3m', null, null, null, null, 3)", [id, email])).rejects.toThrow(/permission denied/);
    } finally {
      member.release();
    }
  });
});
