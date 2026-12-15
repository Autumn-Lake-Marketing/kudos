import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEGACY_TEMPLATES as DEFAULT_TEMPLATES } from "@/lib/domain/legacy-templates";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";
import { SUPABASE_STUB } from "./supabase-stub";

const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file.includes("message_templates"))!;
const ADMIN = "avweinreb@autumnlakemarketing.com";
const MEMBER = "maya.cohen@example.com";

// Test-only ids (never clash with the seed or the other DB tests).
const V = (n: number) => `7e000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

/** A database with every migration before the templates one (the state staging is in today). */
async function databaseBeforeTemplates(): Promise<PGlite> {
  const db = await PGlite.create();
  await db.exec(SUPABASE_STUB);
  for (const m of MIGRATIONS) {
    if (m.file === MIGRATION.file) break;
    await db.exec(m.sql);
  }
  return db;
}

async function templateTexts(db: PGlite): Promise<Map<string, string>> {
  await actAsSuperuser(db);
  const rows = (await db.query<{ id: string; template_text: string }>(`select id, template_text from public."values"`)).rows;
  return new Map(rows.map((r) => [r.id, r.template_text]));
}

describe("message templates migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("runs after the review-fix migrations (filename order)", () => {
    const files = MIGRATIONS.map((m) => m.file);
    expect(files.indexOf("20261117000100_message_templates.sql")).toBeGreaterThan(files.indexOf("20261116000800_gift_code_encryption.sql"));
  });

  it("is additive and safe to run twice: guarded column, constraint dropped before it's added, nothing dropped or deleted", () => {
    expect(sql).toMatch(/add\s+column\s+if\s+not\s+exists\s+template_text\s+text\s+not\s+null\s+default\s+''/i);
    expect(sql).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
    expect(sql).toMatch(/drop\s+constraint\s+if\s+exists\s+values_template_text_length;/i);
    expect(sql).not.toMatch(/drop\s+(table|column)|\bdelete\s+from\b|\btruncate\b|\brename\b/i);
    // Every backfill only fills a template that is still empty.
    for (const m of sql.matchAll(/\bupdate\s+public\."values"[\s\S]*?;/gi)) expect(m[0]).toMatch(/template_text\s*=\s*''\s*;$/);
  });

  it("backfills the five starting templates with the same text as DEFAULT_TEMPLATES", () => {
    expect(DEFAULT_TEMPLATES).toHaveLength(5);
    for (const t of DEFAULT_TEMPLATES) {
      expect(t.templateText.length).toBeGreaterThan(0);
      expect(MIGRATION.sql).toContain(`('${t.id}'::uuid, '${t.templateText.replace(/'/g, "''")}')`);
    }
  });
});

describe("message templates migration (PGlite)", () => {
  let fresh: PGlite;
  let upgraded: PGlite;

  beforeAll(async () => {
    fresh = await createDatabase({ seed: true });

    // An existing database: the starting values, plus ones an admin added before the upgrade.
    upgraded = await databaseBeforeTemplates();
    await upgraded.query(
      `insert into public."values" (id, name, emoji, description, sort_order, is_active) values
        ($1, 'Curiosity', '🔎', '  We ask why and dig in.  ', 6, true),
        ($2, 'Ownership', '', '', 7, true),
        ($3, 'Hidden one', '', 'Kept for old kudos', 8, false),
        ($4, 'Long one', '', $5, 9, true)`,
      [V(1), V(2), V(3), V(4), "x".repeat(1200)],
    );
    await upgraded.exec(MIGRATION.sql);
  }, 60_000);

  afterAll(async () => {
    await fresh?.close();
    await upgraded?.close();
  });

  it("gives the five starting templates their starter text on a fresh database (and the seed keeps it)", async () => {
    const texts = await templateTexts(fresh);
    for (const t of DEFAULT_TEMPLATES) expect(texts.get(t.id), t.name).toBe(t.templateText);
  });

  it("on an existing database: starting ones get their text, others use their description, or their name when it has none", async () => {
    const texts = await templateTexts(upgraded);
    for (const t of DEFAULT_TEMPLATES) expect(texts.get(t.id), t.name).toBe(t.templateText);
    expect(texts.get(V(1))).toBe("We ask why and dig in.");
    expect(texts.get(V(2))).toBe("Ownership");
    expect(texts.get(V(3))).toBe("Kept for old kudos");
    // Never past the 1,000-character limit.
    expect(texts.get(V(4))).toBe("x".repeat(1000));
  });

  it("keeps every existing row and column (names, emoji, descriptions, order, on/off)", async () => {
    await actAsSuperuser(upgraded);
    const rows = (
      await upgraded.query<{ id: string; name: string; description: string; sort_order: number; is_active: boolean }>(
        `select id, name, description, sort_order, is_active from public."values" order by sort_order`,
      )
    ).rows;
    expect(rows.map((r) => r.name)).toEqual([...DEFAULT_TEMPLATES.map((t) => t.name), "Curiosity", "Ownership", "Hidden one", "Long one"]);
    expect(rows.find((r) => r.id === V(1))!.description).toBe("  We ask why and dig in.  ");
    expect(rows.find((r) => r.id === V(3))!.is_active).toBe(false);
  });

  it("running it again changes nothing, and never overwrites text someone wrote", async () => {
    await actAsSuperuser(upgraded);
    await upgraded.query(`update public."values" set template_text = 'Our own words for ___.' where id = $1`, [DEFAULT_TEMPLATES[0]!.id]);
    const before = await templateTexts(upgraded);
    await upgraded.exec(MIGRATION.sql);
    expect(await templateTexts(upgraded)).toEqual(before);
    expect(before.get(DEFAULT_TEMPLATES[0]!.id)).toBe("Our own words for ___.");
  });

  it("allows up to 1,000 characters of template text and refuses more; a new row without text defaults to empty", async () => {
    await actAsSuperuser(fresh);
    await fresh.query(`insert into public."values" (id, name, template_text) values ($1, 'Max', $2)`, [V(10), "y".repeat(1000)]);
    await expect(fresh.query(`insert into public."values" (id, name, template_text) values ($1, 'Too long', $2)`, [V(11), "y".repeat(1001)])).rejects.toThrow(
      /values_template_text_length/,
    );
    await fresh.query(`insert into public."values" (id, name) values ($1, 'No text yet')`, [V(12)]);
    expect((await templateTexts(fresh)).get(V(12))).toBe("");
    // The label check is unchanged (1–80 in the database; the app keeps labels to 40).
    await expect(fresh.query(`insert into public."values" (id, name) values ($1, $2)`, [V(13), "z".repeat(81)])).rejects.toThrow(/values_name_check/);
  });

  it("RLS is unchanged: members read the template text but can't change it; admins edit and delete", async () => {
    await actAs(fresh, MEMBER);
    const read = await fresh.query<{ template_text: string }>(`select template_text from public."values" where id = $1`, [DEFAULT_TEMPLATES[1]!.id]);
    expect(read.rows[0]!.template_text).toBe(DEFAULT_TEMPLATES[1]!.templateText);
    expect((await fresh.query(`update public."values" set template_text = 'Hacked'`)).affectedRows).toBe(0);
    expect((await fresh.query(`delete from public."values"`)).affectedRows).toBe(0);

    await actAs(fresh, ADMIN);
    expect((await fresh.query(`update public."values" set template_text = 'Thanks for ___!' where id = $1`, [V(10)])).affectedRows).toBe(1);
    expect((await fresh.query(`delete from public."values" where id = $1`, [V(12)])).affectedRows).toBe(1);
  });

  it("saving a kudos with a template deleted meanwhile fails on kudos_value_id_fkey (the app then saves it without the link)", async () => {
    await actAsSuperuser(fresh);
    const [giver, recipient] = (await fresh.query<{ id: string }>("select id from public.people where is_active and not is_bot order by id limit 2")).rows.map((r) => r.id);
    await fresh.exec("set role service_role");
    const save = (valueId: string | null, key: string) =>
      fresh.query(
        "select public.create_kudos_once($1, $2, $3::uuid[], null, $4::uuid, 'Thanks!', 'modal', null, null) as r",
        [key, giver, `{${recipient}}`, valueId],
      );
    await expect(save(V(99), "race-1")).rejects.toThrow(/kudos_value_id_fkey/);
    // Nothing was written, so the same request key saves cleanly without the template.
    await save(null, "race-1");
    await actAsSuperuser(fresh);
    expect((await fresh.query<{ n: number }>("select count(*)::int as n from public.kudos where slack_request_key = 'race-1'")).rows[0]!.n).toBe(1);
  });

  it("deleting a template keeps the kudos sent from it (they just lose the link)", async () => {
    await actAsSuperuser(fresh);
    const used = (
      await fresh.query<{ id: string }>(`select id from public.kudos where value_id = $1 order by id limit 1`, [DEFAULT_TEMPLATES[4]!.id])
    ).rows[0]!.id;
    const kudosBefore = (await fresh.query<{ n: number }>("select count(*)::int as n from public.kudos")).rows[0]!.n;

    await actAs(fresh, ADMIN);
    expect((await fresh.query(`delete from public."values" where id = $1`, [DEFAULT_TEMPLATES[4]!.id])).affectedRows).toBe(1);

    await actAsSuperuser(fresh);
    expect((await fresh.query<{ n: number }>("select count(*)::int as n from public.kudos")).rows[0]!.n).toBe(kudosBefore);
    expect((await fresh.query<{ value_id: string | null }>("select value_id from public.kudos where id = $1", [used])).rows[0]!.value_id).toBeNull();
  });
});
