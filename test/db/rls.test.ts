import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { readMigrations, stripComments } from "./migrations";
import { ALL_TABLES, NO_ANON_TABLES } from "./tables";

const EXPECTED_TABLES = ALL_TABLES;

function tablesCreatedInMigrations(): string[] {
  const sql = readMigrations().map((m) => stripComments(m.sql)).join("\n");
  const names = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.("?)(\w+)\1/gi)].map(
    (m) => m[2] as string,
  );
  return [...new Set(names)].sort();
}

describe("migrations (static)", () => {
  it("create exactly the Kudos tables (Phase 1 + Phase 2)", () => {
    expect(tablesCreatedInMigrations()).toEqual(EXPECTED_TABLES);
  });

  it("enable row level security and define policies for every table they create", () => {
    const sql = readMigrations().map((m) => stripComments(m.sql)).join("\n");
    for (const table of tablesCreatedInMigrations()) {
      const ref = `public\\.("?)${table}\\1`;
      expect(sql, `RLS not enabled on ${table}`).toMatch(
        new RegExp(`alter\\s+table\\s+${ref}\\s+enable\\s+row\\s+level\\s+security`, "i"),
      );
      expect(sql, `no policy on ${table}`).toMatch(new RegExp(`create\\s+policy\\s+\\w+\\s+on\\s+${ref}\\s`, "i"));
    }
  });
});

describe("migrations + seed (PGlite)", () => {
  let db: PGlite;
  let adminEmail: string;
  const memberEmail = "maya.cohen@example.com";

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
    const res = await db.query<{ email: string }>("select email from public.admin_allowlist order by email limit 1");
    adminEmail = res.rows[0]!.email;
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("has row level security enabled on every table in the public schema", async () => {
    await actAsSuperuser(db);
    const res = await db.query<{ relname: string; relrowsecurity: boolean; policies: number }>(`
      select c.relname, c.relrowsecurity,
        (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
      order by c.relname`);
    expect(res.rows.map((r) => r.relname)).toEqual(EXPECTED_TABLES);
    for (const row of res.rows) {
      expect(row.relrowsecurity, `RLS disabled on ${row.relname}`).toBe(true);
      expect(row.policies, `no policies on ${row.relname}`).toBeGreaterThan(0);
    }
  });

  it("loads the fake seed: 15 people, 5 values, ~8 weeks of kudos, dates for everyone", async () => {
    await actAsSuperuser(db);
    const count = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0]!.n;
    expect(await count("select count(*)::int as n from public.people")).toBe(15);
    expect(await count(`select count(*)::int as n from public."values"`)).toBe(5);
    expect(await count("select count(*)::int as n from public.celebrations where kind = 'birthday'")).toBe(15);
    expect(await count("select count(*)::int as n from public.celebrations where kind = 'work_anniversary'")).toBe(15);
    expect(await count("select count(*)::int as n from public.kudos")).toBeGreaterThan(40);
    const span = await count("select ceil(extract(epoch from max(created_at) - min(created_at)) / 86400)::int as n from public.kudos");
    expect(span).toBeGreaterThanOrEqual(49);
    expect(span).toBeLessThanOrEqual(56);
    expect(await count("select count(*)::int as n from public.people where email not like '%@example.com'")).toBe(0);
  });

  it("gives anonymous visitors nothing", async () => {
    await actAsAnon(db);
    for (const table of EXPECTED_TABLES.map((t) => (t === "values" ? `"values"` : t))) {
      // The round 1 admin-only tables have no anon grant at all: even reading them is refused.
      if (NO_ANON_TABLES.includes(table)) {
        await expect(db.query(`select * from public.${table}`), table).rejects.toThrow(/permission denied/);
        continue;
      }
      const res = await db.query(`select * from public.${table}`);
      expect(res.rows, table).toHaveLength(0);
    }
  });

  it("hides the feed from signed-in strangers who are not in the directory", async () => {
    await actAs(db, "stranger@example.com");
    expect((await db.query("select * from public.kudos")).rows).toHaveLength(0);
    expect((await db.query("select * from public.people")).rows).toHaveLength(0);
  });

  it("lets members read the feed but not celebrations, settings or the allowlist", async () => {
    await actAs(db, memberEmail);
    expect((await db.query("select * from public.kudos")).rows.length).toBeGreaterThan(40);
    expect((await db.query("select * from public.kudos_recipients")).rows.length).toBeGreaterThan(40);
    expect((await db.query(`select * from public."values"`)).rows).toHaveLength(5);
    expect((await db.query("select * from public.people")).rows).toHaveLength(15);
    expect((await db.query("select * from public.celebrations")).rows).toHaveLength(0);
    expect((await db.query("select * from public.settings")).rows).toHaveLength(0);
    expect((await db.query("select * from public.admin_allowlist")).rows).toHaveLength(0);
  });

  it("does not treat an unconfirmed email as a member", async () => {
    await actAs(db, "noa.shapiro@example.com", { confirmed: false });
    expect((await db.query("select * from public.kudos")).rows).toHaveLength(0);
  });

  it("stops members from writing values, people, settings, celebrations or kudos", async () => {
    await actAs(db, memberEmail);
    await expect(
      db.query(`insert into public."values" (name, emoji) values ('Sneaky', 'x')`),
    ).rejects.toThrow(/row-level security/);
    await expect(
      db.query("insert into public.people (display_name) values ('Sneaky')"),
    ).rejects.toThrow(/row-level security/);
    await expect(
      db.query(
        "insert into public.kudos (giver_id, message, source) values ('10000000-0000-4000-8000-000000000001', 'hi', 'modal')",
      ),
    ).rejects.toThrow(/row-level security/);
    const upd = await db.query(`update public."values" set name = 'Hacked'`);
    expect(upd.affectedRows).toBe(0);
    const updSettings = await db.query("update public.settings set kudos_channel_id = 'C123'");
    expect(updSettings.affectedRows).toBe(0);
    const del = await db.query("delete from public.kudos");
    expect(del.affectedRows).toBe(0);
    const cel = await db.query("update public.celebrations set day = 1");
    expect(cel.affectedRows).toBe(0);
  });

  it("lets admins manage values, people, celebrations and settings", async () => {
    await actAs(db, adminEmail.toUpperCase());
    const ins = await db.query<{ id: string }>(
      `insert into public."values" (name, emoji, description) values ('Curiosity', '🔍', 'Ask why.') returning id`,
    );
    expect(ins.rows).toHaveLength(1);
    expect((await db.query("update public.settings set kudos_channel_id = 'C0KUDOS'")).affectedRows).toBe(1);
    expect((await db.query("update public.people set title = 'Lead' where email = 'maya.cohen@example.com'")).affectedRows).toBe(1);
    expect((await db.query("select * from public.celebrations")).rows).toHaveLength(30);
    expect((await db.query("select * from public.admin_allowlist")).rows).toHaveLength(3);
    // The allowlist is managed by migrations only, even for admins.
    await expect(db.query("insert into public.admin_allowlist (email) values ('new@example.com')")).rejects.toThrow(
      /row-level security/,
    );
  });

  it("lets the service role (Slack + cron) write kudos", async () => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    const res = await db.query<{ id: string }>(
      "insert into public.kudos (giver_id, message, source) values ('10000000-0000-4000-8000-000000000001', 'Thanks!', 'slash_command') returning id",
    );
    expect(res.rows).toHaveLength(1);
    await actAsSuperuser(db);
  });
});
