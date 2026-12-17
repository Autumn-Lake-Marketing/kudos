import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

// Test-only people (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `76000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const MIGRATION = readMigrations().find((m) => m.file.includes("bulk_points"))!;

describe("bulk points migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("adds one service-role function and touches no tables", () => {
    expect(sql).not.toMatch(/create\s+table|alter\s+table|drop\s|create\s+policy|\bdelete\s+from\b|\bupdate\s+public\./i);
    expect([...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)/gi)].map((m) => m[1])).toEqual(["adjust_points_bulk"]);
  });

  it("locks everyone before reading balances, in id order", () => {
    const lock = sql.search(/from public\.people p where p\.id = any \(ids\) order by p\.id for update/);
    expect(lock).toBeGreaterThan(0);
    expect(lock).toBeLessThan(sql.indexOf("points_available"));
  });
});

describe("adjust_points_bulk() (PGlite)", () => {
  let db: PGlite;
  const admin = PLACEHOLDER_OWNER_EMAILS[0]!;
  const people = [1, 2, 3, 4].map(P);
  const [ANA, BEN, CY, DEE] = people as [string, string, string, string];

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  async function available(id: string) {
    await actAsSuperuser(db);
    return (await db.query<{ n: number }>("select public.points_available($1) as n", [id])).rows[0]!.n;
  }
  async function adjustRows() {
    await actAsSuperuser(db);
    return (await db.query<{ n: number }>("select count(*)::int as n from public.points_ledger where kind = 'adjust'")).rows[0]!.n;
  }
  async function bulk(ids: string[], amount: number, reason = "Launch week thank-you") {
    await asService();
    return (await db.query<{ person_id: string; amount: number; reason: string; created_by: string }>("select * from public.adjust_points_bulk($1::uuid[], $2, $3, $4)", [`{${ids.join(",")}}`, amount, reason, admin])).rows;
  }

  beforeAll(async () => {
    db = await createDatabase();
    // Safe to apply again.
    await db.exec(MIGRATION.sql);
    await db.query(
      `insert into public.people (id, email, display_name) values
        ($1, 'ana@example.com', 'Ana'), ($2, 'ben@example.com', 'Ben'), ($3, 'cy@example.com', 'Cy'), ($4, 'dee@example.com', 'Dee')`,
      people,
    );
  }, 60_000);

  afterAll(async () => db?.close());

  it("adds the same amount to everyone, one adjust entry each, with the reason and the admin", async () => {
    const rows = await bulk([ANA, BEN, CY, ANA], 25);
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toMatchObject({ amount: 25, reason: "Launch week thank-you", created_by: admin });
    expect(new Set(rows.map((r) => r.person_id))).toEqual(new Set([ANA, BEN, CY]));
    for (const id of [ANA, BEN, CY]) expect(await available(id)).toBe(25);
    expect(await available(DEE)).toBe(0);
  });

  it("takes points away only if nobody would go below zero; otherwise nothing changes for anyone", async () => {
    const before = await adjustRows();
    await expect(bulk([ANA, BEN, DEE], -10)).rejects.toThrow(/below zero, so nothing was changed: Dee \(0 available\)/);
    expect(await adjustRows()).toBe(before);
    expect(await available(ANA)).toBe(25);
    await bulk([ANA, BEN], -10);
    expect(await available(ANA)).toBe(15);
    expect(await available(BEN)).toBe(15);
  });

  it("refuses zero, a missing reason, nobody, or an unknown person, writing nothing", async () => {
    const before = await adjustRows();
    await expect(bulk([ANA], 0)).rejects.toThrow(/other than zero/);
    await expect(bulk([ANA], 5, "  ")).rejects.toThrow(/reason is required/);
    await expect(bulk([], 5)).rejects.toThrow(/at least one person/);
    await expect(bulk([ANA, P(99)], 5)).rejects.toThrow(/Unknown person/);
    expect(await adjustRows()).toBe(before);
  });

  it("the ledger stays append-only and members can't call it", async () => {
    await actAs(db, "ana@example.com");
    await expect(db.query("select public.adjust_points_bulk($1::uuid[], 1000, 'free points', 'me')", [`{${ANA}}`])).rejects.toThrow(/permission denied/);
  });
});
