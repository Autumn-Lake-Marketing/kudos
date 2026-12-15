import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEGACY_TEMPLATES as DEFAULT_TEMPLATES } from "@/lib/domain/legacy-templates";
import { readMigrations } from "../db/migrations";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const MIGRATION = readMigrations().find((m) => m.file.includes("message_templates"))!;
const V = (n: number) => `7f000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/** The message templates migration on a real Postgres (CI's postgres:16 service), not only PGlite. */
describe.skipIf(!TEST_DATABASE_URL)("message templates migration (Postgres)", () => {
  let db: TestDatabase;
  const texts = async () =>
    new Map((await db.pool.query<{ id: string; template_text: string }>(`select id, template_text from public."values"`)).rows.map((r) => [r.id, r.template_text]));

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 120_000);
  afterAll(async () => db?.close());

  it("gives the five starting templates their text", async () => {
    const all = await texts();
    for (const t of DEFAULT_TEMPLATES) expect(all.get(t.id), t.name).toBe(t.templateText);
  });

  it("runs again without changing anything, fills a new empty row from its description or name, and keeps the 1,000 limit", async () => {
    // As the table owner on one connection (like the SQL Editor), not the service role.
    const owner = await db.pool.connect();
    try {
      await owner.query("reset role");
      await owner.query(`update public."values" set template_text = 'Our own ___.' where id = $1`, [DEFAULT_TEMPLATES[0]!.id]);
      await owner.query(`insert into public."values" (id, name, description) values ($1, 'Described', 'Use this'), ($2, 'Bare', '')`, [V(1), V(2)]);
      await owner.query(MIGRATION.sql);
      await owner.query(MIGRATION.sql);
      await expect(owner.query(`update public."values" set template_text = $1 where id = $2`, ["z".repeat(1001), V(1)])).rejects.toThrow(/values_template_text_length/);
    } finally {
      await owner.query("set role service_role");
      owner.release();
    }
    const all = await texts();
    expect(all.get(DEFAULT_TEMPLATES[0]!.id)).toBe("Our own ___.");
    expect(all.get(V(1))).toBe("Use this");
    expect(all.get(V(2))).toBe("Bare");
  });
});
