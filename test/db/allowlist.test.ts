import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { actAs, createDatabase } from "./pglite";
import { readMigrations, stripComments } from "./migrations";

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

describe("owners (admin_allowlist) live in the database, not in the code", () => {
  const allowlistWrites = /\b(insert\s+into|update|delete\s+from|truncate(\s+table)?)\s+(only\s+)?public\.admin_allowlist\b/gi;

  it("the init migration seeds exactly the three owner-…@example.com placeholders (MemoryStore starts with the same)", () => {
    const sql = readMigrations().map((m) => stripComments(m.sql)).join("\n");
    const insert = sql.match(/insert into public\.admin_allowlist \(email\) values([\s\S]*?);/i)?.[1] ?? "";
    const emails = [...insert.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(emails.sort()).toEqual([...PLACEHOLDER_OWNER_EMAILS].sort());
    expect(PLACEHOLDER_OWNER_EMAILS).toEqual(["owner-1@example.com", "owner-2@example.com", "owner-3@example.com"]);
  });

  it("no migration but the init one writes allowlist rows (live owners are never changed by a migration here)", () => {
    const writers = readMigrations()
      .filter((m) => [...stripComments(m.sql).matchAll(allowlistWrites)].length > 0)
      .map((m) => m.file);
    expect(writers).toEqual(["20261109000100_init_schema.sql"]);
    const init = stripComments(readMigrations().find((m) => m.file === "20261109000100_init_schema.sql")!.sql);
    expect([...init.matchAll(allowlistWrites)].map((m) => m[0].toLowerCase().replace(/\s+/g, " "))).toEqual(["insert into public.admin_allowlist"]);
  });

  it("the placeholders are written in one place in the app code (MemoryStore's owners)", () => {
    const src = path.resolve(import.meta.dirname, "..", "..", "src");
    const offenders = filesUnder(src)
      .filter((f) => !f.endsWith(path.join("data", "memory-store.ts")) && !f.endsWith(".test.ts"))
      .filter((f) => PLACEHOLDER_OWNER_EMAILS.some((email) => readFileSync(f, "utf8").toLowerCase().includes(email)));
    expect(offenders).toEqual([]);
  });
});

describe("a fresh database's owners", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await createDatabase();
  }, 60_000);
  afterAll(async () => db?.close());

  it("admin_allowlist holds only the three placeholders", async () => {
    const rows = (await db.query<{ email: string }>("select email from public.admin_allowlist order by email")).rows.map((r) => r.email);
    expect(rows).toEqual(["owner-1@example.com", "owner-2@example.com", "owner-3@example.com"]);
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
    for (const email of PLACEHOLDER_OWNER_EMAILS) {
      await actAs(db, email.toUpperCase());
      expect(await isAdmin()).toBe(true);
    }
  });

  it("refuses an allowlisted email that is not confirmed", async () => {
    await actAs(db, PLACEHOLDER_OWNER_EMAILS[0]!, { confirmed: false });
    expect(await isAdmin()).toBe(false);
  });
});
