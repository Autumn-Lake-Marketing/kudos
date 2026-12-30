import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LedgerEntry } from "@/lib/domain/types";
import { balanceOf } from "@/lib/points/math";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `76000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const MAYA = P(1);
const GIVERS = [P(2), P(3), P(4)];

describe("bounded reads for the home page and Admin > Points (PGlite)", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
    await db.query(
      `insert into public.people (id, slack_user_id, email, display_name) values
        ($1, 'UB1', 'bounded.maya@example.com', 'Maya B'), ($2, 'UB2', 'bounded.a@example.com', 'A'),
        ($3, 'UB3', 'bounded.b@example.com', 'B'), ($4, 'UB4', 'bounded.c@example.com', 'C')`,
      [MAYA, ...GIVERS],
    );
    // 1,200 kudos to Maya from three people (more than PostgREST's 1000-row cap), and 5 she gave.
    await db.query(
      `with made as (
         insert into public.kudos (giver_id, message, source, created_at)
         select ($1::uuid[])[1 + i % 3], 'thanks #' || i, 'modal', now() - (i || ' minutes')::interval
         from generate_series(1, 1200) i
         returning id
       )
       insert into public.kudos_recipients (kudos_id, person_id) select id, $2 from made`,
      [`{${GIVERS.join(",")}}`, MAYA],
    );
    await db.query(
      `with made as (
         insert into public.kudos (giver_id, message, source) select $1, 'from maya', 'modal' from generate_series(1, 5)
         returning id
       )
       insert into public.kudos_recipients (kudos_id, person_id) select id, $2 from made`,
      [MAYA, GIVERS[0]],
    );
  }, 120_000);
  afterAll(async () => db?.close());

  it("received_kudos() is every kudos she received (all 1,200), newest first when ordered", async () => {
    await actAs(db, "bounded.maya@example.com");
    const all = await db.query<{ n: number }>("select count(*)::int as n from public.received_kudos($1)", [MAYA]);
    expect(all.rows[0]!.n).toBe(1200);
    const page = await db.query<{ message: string }>("select message from public.received_kudos($1) order by created_at desc, id limit 4", [MAYA]);
    expect(page.rows.map((r) => r.message)).toEqual(["thanks #1", "thanks #2", "thanks #3", "thanks #4"]);
  });

  it("person_kudos_counts() counts without loading anything", async () => {
    await actAs(db, "bounded.maya@example.com");
    const row = await db.query("select * from public.person_kudos_counts($1)", [MAYA]);
    expect(row.rows[0]).toEqual({ received: 1200, given: 5, givers: 3 });
  });

  it("respects row level security: someone outside the directory sees nothing", async () => {
    await actAs(db, "stranger@example.com");
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.received_kudos($1)", [MAYA])).rows[0]!.n).toBe(0);
    expect((await db.query("select * from public.person_kudos_counts($1)", [MAYA])).rows[0]).toEqual({ received: 0, given: 0, givers: 0 });
  });

  it("points_balances() matches balanceOf() for every person in the seed ledger", async () => {
    await actAsSuperuser(db);
    const ledger = (
      await db.query<{ id: string; kind: LedgerEntry["kind"]; person_id: string; amount: number; created_at: Date }>(
        "select id, kind, person_id, amount, created_at from public.points_ledger",
      )
    ).rows.map((r) => ({ id: r.id, kind: r.kind, personId: r.person_id, amount: r.amount, createdAt: r.created_at }) as LedgerEntry);
    expect(ledger.length).toBeGreaterThan(10);
    const rows = (await db.query<{ person_id: string; earned: number; held: number; spent: number; available: number }>("select * from public.points_balances()")).rows;
    expect(rows.length).toBe(new Set(ledger.map((e) => e.personId)).size);
    for (const r of rows) {
      expect({ earned: r.earned, held: r.held, spent: r.spent, available: r.available }, r.person_id).toEqual(balanceOf(ledger, r.person_id));
    }
  });

  it("points_balances() only adds up what a member could already read (RLS on the ledger)", async () => {
    await actAsSuperuser(db);
    const someone = (await db.query<{ email: string; id: string }>(
      "select p.email, p.id from public.people p where exists (select 1 from public.points_ledger l where l.person_id = p.id) and p.email is not null and p.is_active limit 1",
    )).rows[0]!;
    const gaveTo = (await db.query<{ person_id: string; n: number }>(
      "select person_id, sum(amount)::int as n from public.points_ledger where kind = 'give' and giver_id = $1 group by person_id",
      [someone.id],
    )).rows;
    const own = (await db.query<{ available: number }>("select * from public.points_balances() where person_id = $1", [someone.id])).rows[0]!;
    await actAs(db, someone.email);
    const rows = (await db.query<{ person_id: string; earned: number; held: number; spent: number; available: number }>("select * from public.points_balances()")).rows;
    // Their own balance in full; for anyone else, only the points they gave that person.
    expect(rows.find((r) => r.person_id === someone.id)).toMatchObject({ available: own.available });
    for (const r of rows.filter((x) => x.person_id !== someone.id)) {
      expect(r).toMatchObject({ earned: gaveTo.find((g) => g.person_id === r.person_id)!.n, held: 0, spent: 0 });
    }
  });

  it("anonymous visitors can't call them", async () => {
    await actAsSuperuser(db);
    for (const fn of ["received_kudos(uuid)", "person_kudos_counts(uuid)", "points_balances()"]) {
      const res = await db.query<{ anon: boolean; authed: boolean }>(
        "select has_function_privilege('anon', $1, 'execute') as anon, has_function_privilege('authenticated', $1, 'execute') as authed",
        [`public.${fn}`],
      );
      expect(res.rows[0], fn).toEqual({ anon: false, authed: true });
    }
  });
});
