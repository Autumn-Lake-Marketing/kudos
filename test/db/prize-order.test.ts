import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `81000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const A = P(1);
const B = P(2);
const C = P(3);
const OLD = P(4); // archived
const ADMIN = P(10);
const MEMBER = P(11);
const SUPER = P(12);
const ADMIN_EMAIL = "pa.admin@example.com";
const MEMBER_EMAIL = "pm.member@example.com";
const SUPER_EMAIL = "ps.super@example.com";

const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file.includes("kudos_prize_order"))!;

describe("prize order migration (static)", () => {
  it("is a new dated kudos_ migration after the others", () => {
    expect(MIGRATION.file).toBe("20261122000100_kudos_prize_order.sql");
    // After it: the super give migration (20261123…, which doesn't touch prizes), the round 1
    // migrations (20261125…), the gift card catalog column (20261126…) surveys (20261130…), celebrations and export (20261201…)
    // the security pass (20261209…), Slack sign-in (20261213…) the Rewards store (20261215…) kudos types (20261216…), the admin layout build (20261217…), the Kudos Coach connector (20261218…), scheduled announcements (20261220…) and the V1 launch hardening (20261221…), none of which redefine the reorder function or its order rules.
    const later = MIGRATIONS.filter((m) => m.file > MIGRATION.file);
    expect(later[0]!.file).toBe("20261123000100_kudos_super_give.sql");
    for (const m of later.slice(1)) expect(m.file).toMatch(/^2026(11(25|26|30)|12(01|09|13|15|16|17|18|20|21|28|29|30))\d{6}_kudos_\w+\.sql$/);
    for (const m of later) expect(stripComments(m.sql), m.file).not.toMatch(/function\s+public\.kudos_reorder_prizes/i);
  });

  it("never deletes rows; the reorder function is not open to anon and locks the prize rows", () => {
    const sql = stripComments(MIGRATION.sql);
    expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bdrop\s+(table|column)\b/i);
    expect(sql).toMatch(/revoke execute on function public\.kudos_reorder_prizes\(uuid\[\]\) from public, anon;/);
    expect(sql).toMatch(/grant execute on function public\.kudos_reorder_prizes\(uuid\[\]\) to authenticated, service_role;/);
    expect(sql).toMatch(/security invoker/);
    expect(sql).toMatch(/for no key update/);
  });
});

describe("kudos_reorder_prizes() and save_prize() order (PGlite)", () => {
  let db: PGlite;

  const order = async () => {
    await actAsSuperuser(db);
    return (await db.query<{ id: string; sort_order: number }>("select id, sort_order from public.prizes where id = any($1::uuid[]) order by sort_order, name, id", [`{${[A, B, C, OLD].join(",")}}`])).rows;
  };
  const reorder = (ids: string[]) => db.query("select public.kudos_reorder_prizes($1::uuid[]) as n", [`{${ids.join(",")}}`]);
  const asRole = async (email: string) => actAs(db, email);

  beforeAll(async () => {
    // The database as it was before this migration: hand-set orders (ties, gaps), then the migration's backfill.
    db = await createDatabase({ before: MIGRATION.file });
    await db.exec("delete from public.prizes");
    await db.query(
      `insert into public.prizes (id, type, category, name, point_cost, is_published, is_archived, sort_order) values
        ($1, 'custom', 'experiences', 'Alpha', 10, true, false, 10),
        ($2, 'custom', 'experiences', 'Bravo', 10, false, false, 10),
        ($3, 'custom', 'experiences', 'Charlie', 10, true, false, 0),
        ($4, 'custom', 'experiences', 'Old one', 10, true, true, 0)`,
      [A, B, C, OLD],
    );
    await db.exec(MIGRATION.sql);
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_guest) values
        ($1, $4, 'Pa', true, false), ($2, $5, 'Pm', true, false), ($3, $6, 'Ps', true, false)`,
      [ADMIN, MEMBER, SUPER, ADMIN_EMAIL, MEMBER_EMAIL, SUPER_EMAIL],
    );
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin'), ($2, 'member'), ($3, 'super_admin')", [ADMIN, MEMBER, SUPER]);
  }, 60_000);
  afterAll(async () => db?.close());

  let snapshot: { id: string; sort_order: number }[];
  beforeEach(async () => {
    snapshot = await order();
  });

  it("the backfill gives every prize its own place in today's order, archived ones last", () => {
    expect(snapshot).toEqual([
      { id: C, sort_order: 0 },
      { id: A, sort_order: 1 },
      { id: B, sort_order: 2 },
      { id: OLD, sort_order: 3 },
    ]);
  });

  it("an admin saves a new order in one go; archived prizes follow", async () => {
    await asRole(ADMIN_EMAIL);
    expect((await reorder([B, C, A])).rows).toEqual([{ n: 3 }]);
    expect(await order()).toEqual([
      { id: B, sort_order: 0 },
      { id: C, sort_order: 1 },
      { id: A, sort_order: 2 },
      { id: OLD, sort_order: 3 },
    ]);
  });

  it("a super admin can too", async () => {
    await asRole(SUPER_EMAIL);
    await reorder([A, B, C]);
    expect((await order()).map((r) => r.id)).toEqual([A, B, C, OLD]);
  });

  it("refuses a list that isn't exactly the current prizes (missing, extra, repeated, archived, empty); nothing changes", async () => {
    await asRole(ADMIN_EMAIL);
    for (const ids of [[A, B], [A, B, C, OLD], [A, A, B, C], [A, B, P(99)], []]) {
      await expect(reorder(ids), ids.join()).rejects.toThrow(/The prize list changed|Send the prizes/);
    }
    expect(await order()).toEqual(snapshot);
  });

  it("members and anon can't reorder (and the RLS policies still apply)", async () => {
    await asRole(MEMBER_EMAIL);
    await expect(reorder([C, B, A])).rejects.toThrow(/Only admins/);
    await actAsAnon(db);
    await expect(reorder([C, B, A])).rejects.toThrow(/permission denied/);
    expect(await order()).toEqual(snapshot);
  });

  it("save_prize(): a new prize with no order goes to the end; an edit with no order keeps its place", async () => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    const NEW = P(5);
    const prize = { type: "custom", category: "experiences", name: "Delta", description: "", brand: null, point_cost: 5, is_published: true };
    await db.query("select public.save_prize($1, true, $2::jsonb)", [NEW, JSON.stringify({ prize })]);
    await db.query("select public.save_prize($1, false, $2::jsonb)", [A, JSON.stringify({ prize: { ...prize, name: "Alpha renamed" } })]);
    await actAsSuperuser(db);
    const rows = (await db.query<{ id: string; sort_order: number }>("select id, sort_order from public.prizes where id = any($1::uuid[])", [`{${[A, NEW].join(",")}}`])).rows;
    const max = (await db.query<{ m: number }>("select max(sort_order) as m from public.prizes where id <> $1", [NEW])).rows[0]!.m;
    expect(rows.find((r) => r.id === A)!.sort_order).toBe(snapshot.find((r) => r.id === A)!.sort_order);
    expect(rows.find((r) => r.id === NEW)!.sort_order).toBe(max + 1);
    // An explicit order (older callers) is still honoured.
    await db.exec("set role service_role");
    await db.query("select public.save_prize($1, false, $2::jsonb)", [NEW, JSON.stringify({ prize: { ...prize, sort_order: 0 } })]);
    await actAsSuperuser(db);
    expect((await db.query<{ s: number }>("select sort_order as s from public.prizes where id = $1", [NEW])).rows[0]!.s).toBe(0);
    await db.query("update public.prizes set is_archived = true where id = $1", [NEW]);
  });
});
