import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `10000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

describe("create_kudos()", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await createDatabase({ seed: true });
  }, 60_000);
  afterAll(async () => db?.close());

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }

  it("saves the kudos and all recipients together", async () => {
    await asService();
    const res = await db.query<{ id: string }>(
      "select (public.create_kudos($1, $2::uuid[], null, 'Great teamwork', 'modal', null)).id as id",
      [P(1), `{${P(2)},${P(3)},${P(2)}}`],
    );
    const id = res.rows[0]!.id;
    const recipients = await db.query("select person_id from public.kudos_recipients where kudos_id = $1", [id]);
    expect(recipients.rows).toHaveLength(2);
  });

  it("refuses self-kudos and empty recipients, leaving nothing behind", async () => {
    await asService();
    const before = (await db.query<{ n: number }>("select count(*)::int as n from public.kudos")).rows[0]!.n;
    await expect(
      db.query("select public.create_kudos($1, $2::uuid[], null, 'me', 'modal', null)", [P(1), `{${P(1)}}`]),
    ).rejects.toThrow(/yourself/);
    await expect(db.query("select public.create_kudos($1, '{}'::uuid[], null, 'x', 'modal', null)", [P(1)])).rejects.toThrow(
      /at least one recipient/,
    );
    const after = (await db.query<{ n: number }>("select count(*)::int as n from public.kudos")).rows[0]!.n;
    expect(after).toBe(before);
  });

  it("cannot be called by signed-in users", async () => {
    await actAs(db, "maya.cohen@example.com");
    await expect(
      db.query("select public.create_kudos($1, $2::uuid[], null, 'x', 'modal', null)", [P(1), `{${P(2)}}`]),
    ).rejects.toThrow(/permission denied/);
  });
});
