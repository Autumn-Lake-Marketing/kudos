import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import { actAs, createDatabase } from "./pglite";
import { readMigrations, stripComments } from "./migrations";

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

describe("admin allowlist is kept in one place", () => {
  it("the admin_allowlist migration seeds exactly ADMIN_EMAILS", () => {
    const sql = readMigrations().map((m) => stripComments(m.sql)).join("\n");
    const insert = sql.match(/insert into public\.admin_allowlist \(email\) values([\s\S]*?);/i)?.[1] ?? "";
    const emails = [...insert.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(emails.sort()).toEqual([...ADMIN_EMAILS].sort());
  });

  it("no other source file hard-codes an admin email", () => {
    const src = path.resolve(import.meta.dirname, "..", "..", "src");
    const offenders = filesUnder(src)
      .filter((f) => !f.endsWith(path.join("auth", "allowlist.ts")) && !f.endsWith(".test.ts"))
      .filter((f) => ADMIN_EMAILS.some((email) => readFileSync(f, "utf8").toLowerCase().includes(email)));
    expect(offenders).toEqual([]);
  });
});

describe("is_admin() in the database", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await createDatabase();
  }, 60_000);
  afterAll(async () => db?.close());

  const isAdmin = async () => (await db.query<{ v: boolean }>("select public.is_admin() as v")).rows[0]!.v;

  it("refuses a non-allowlisted email", async () => {
    await actAs(db, "maya.cohen@example.com");
    expect(await isAdmin()).toBe(false);
  });

  it("accepts every allowlisted email (case-insensitive)", async () => {
    for (const email of ADMIN_EMAILS) {
      await actAs(db, email.toUpperCase());
      expect(await isAdmin()).toBe(true);
    }
  });

  it("refuses an allowlisted email that is not confirmed", async () => {
    await actAs(db, ADMIN_EMAILS[0]!, { confirmed: false });
    expect(await isAdmin()).toBe(false);
  });
});
