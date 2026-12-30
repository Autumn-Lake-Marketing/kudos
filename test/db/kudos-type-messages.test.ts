import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_KUDOS_TYPES, NEW_DEFAULT_TYPE_KEYS } from "@/lib/domain/default-types";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

/**
 * Kudos types become one thing (20261216000100_kudos_types_messages_gifs.sql): emoji, GIF words
 * and the old template a type replaces; prewritten messages; curated GIFs per type and for the
 * bot's own posts; the GIF settings row; the chosen GIF on a kudos (kudos_set_gif()); a type and
 * its messages saved in one transaction (kudos_save_type()); the default types and messages.
 */

const MIGRATIONS = readMigrations();
const FILE = "20261216000100_kudos_types_messages_gifs.sql";
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;
const OWNER = "owner-1@example.com";
const MEMBER = "maya.cohen@example.com";
const MAYA = "10000000-0000-4000-8000-000000000001";
const DANIEL = "10000000-0000-4000-8000-000000000002";
const MESSAGE_COUNT = DEFAULT_KUDOS_TYPES.reduce((n, t) => n + t.messages.length, 0);
const q = (s: string) => s.replace(/'/g, "''");

describe("kudos types, messages and GIFs migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the last migration, after the Rewards store one (then only the admin layout build's)", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-11)!.file).toBe(FILE);
    expect(MIGRATIONS.at(-10)!.file).toBe("20261217000100_kudos_rewards_manager.sql");
    // Then the Kudos Coach connector build's.
    expect(MIGRATIONS.at(-9)!.file).toBe("20261218000100_kudos_coach_connector.sql");
    // Then the scheduled announcements and holiday sets build's.
    expect(MIGRATIONS.at(-8)!.file).toBe("20261220000100_kudos_scheduled_announcements.sql");
    // Then the V1 launch hardening one (policies rewritten with the same conditions, new columns).
    expect(MIGRATIONS.at(-7)!.file).toBe("20261221000100_kudos_v1_launch_hardening.sql");
    // Then the order tracking build's.
    expect(MIGRATIONS.at(-6)!.file).toBe("20261228000100_kudos_order_tracking.sql");
    // Then the store upgrade build's two (product types, more starter shelf gifts).
    expect(MIGRATIONS.at(-5)!.file).toBe("20261229000100_kudos_product_types.sql");
    expect(MIGRATIONS.at(-4)!.file).toBe("20261229000200_kudos_starter_shelf_more.sql");
    expect(MIGRATIONS.at(-12)!.file).toBe("20261215000100_kudos_rewards_featured.sql");
  });

  it("is additive: guarded columns and tables, nothing dropped but its own triggers, policies and constraint, no deletes but the save function's own", () => {
    expect(sql).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/drop\s+(table|column|function|index|schema)\b|\btruncate\s+(table\s+)?public\b|\brename\b/i);
    for (const m of sql.matchAll(/drop\s+(trigger|policy|constraint)\s+if\s+exists\s+(\w+)/gi)) expect(m[2]).toMatch(/^kudos_/);
    // The only delete is inside kudos_save_type() (it replaces a type's messages).
    expect([...sql.matchAll(/\bdelete\s+from\s+public\.(\w+)/gi)].map((m) => m[1])).toEqual(["kudos_type_messages"]);
  });

  it("only creates or changes kudos_* objects, and the kudos GIF columns; never public.\"values\" or kudos.value_id", () => {
    for (const m of sql.matchAll(/create\s+(?:table\s+if\s+not\s+exists|or\s+replace\s+function|index\s+if\s+not\s+exists\s+\w+\s+on)\s+public\.(\w+)/gi)) expect(m[1]).toMatch(/^kudos(_|$)/);
    for (const m of sql.matchAll(/alter\s+table\s+public\.("?\w+"?)/gi)) expect(m[1]).toMatch(/^kudos(_\w+)?$/);
    for (const m of sql.matchAll(/(?:insert\s+into|update)\s+public\.("?\w+"?)/gi)) expect(m[1]).toMatch(/^kudos(_|$)/);
    // The one update of public.kudos is kudos_set_gif()'s, and it sets only the GIF columns.
    const kudosUpdates = [...sql.matchAll(/update\s+public\.kudos\s+x\s+set([\s\S]*?)where/gi)].map((m) => [...m[1]!.matchAll(/(\w+)\s*=/g)].map((c) => c[1]));
    expect(kudosUpdates).toEqual([["gif_provider", "gif_id", "gif_url", "gif_preview_url", "gif_alt"]]);
    expect(sql).not.toMatch(/value_id\s*=/i);
    const kudosColumns = [...sql.matchAll(/add\s+column\s+if\s+not\s+exists\s+(gif_\w+)/gi)].map((m) => m[1]);
    expect(kudosColumns).toEqual(["gif_keywords", "gif_provider", "gif_id", "gif_url", "gif_preview_url", "gif_alt"]);
  });

  it("kudos_set_gif() is security definer with an empty search_path, for the service role only", () => {
    expect(sql).toMatch(/function public\.kudos_set_gif\([^)]*\)[\s\S]*?security definer\s+set search_path = ''/);
    expect(sql).toMatch(/revoke execute on function public\.kudos_set_gif\(uuid, uuid, text, text, text, text, text\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.kudos_set_gif\(uuid, uuid, text, text, text, text, text\) to service_role;/);
    // kudos_save_type() runs as the caller (their RLS applies) and is never anon's.
    expect(sql).toMatch(/function public\.kudos_save_type\([^)]*\)[\s\S]*?security invoker\s+set search_path = ''/);
    expect(sql).toMatch(/revoke execute on function public\.kudos_save_type\(uuid, jsonb, jsonb\) from public, anon;/);
  });

  it("seeds the same five new types and every default message as DEFAULT_KUDOS_TYPES, and no GIFs", () => {
    for (const t of DEFAULT_KUDOS_TYPES) {
      if (NEW_DEFAULT_TYPE_KEYS.includes(t.key)) {
        expect(MIGRATION.sql).toContain(
          `('${t.key}', '${q(t.title)}', '${t.emoji}', '${t.color}', '${t.image}', '${t.permission}', ${t.sortOrder}, '${q(t.gifKeywords)}', '${t.legacyValueId}'::uuid)`,
        );
      } else {
        expect(MIGRATION.sql).toContain(`('${t.key}', '${t.emoji}')`);
      }
      for (const [i, m] of t.messages.entries()) expect(MIGRATION.sql, `${t.key} ${i}`).toContain(`('${t.key}', ${i}, '${q(m)}')`);
    }
    expect(sql).not.toMatch(/insert\s+into\s+public\.kudos_(type|announcement)_gifs/i);
  });
});

describe("kudos types, messages and GIFs migration (PGlite)", () => {
  let db: PGlite;
  let upgraded: PGlite;
  let oldKudos: Record<string, unknown>[];

  const svc = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      return await db.query<T>(text, params);
    } finally {
      await actAsSuperuser(db);
    }
  };
  const typeId = async (key: string) => (await db.query<{ id: string }>("select id from public.kudos_types where builtin_key = $1", [key])).rows[0]!.id;
  const newKudos = async (giver: string) => (await db.query<{ id: string }>("insert into public.kudos (giver_id, message, source) values ($1, 'Thanks!', 'modal') returning id", [giver])).rows[0]!.id;
  const count = async (database: PGlite, text: string, params: unknown[] = []) => (await database.query<{ n: number }>(text, params)).rows[0]!.n;
  const KUDOS_COLUMNS = "id, giver_id, value_id, message, source, context_permalink, slack_channel_id, slack_message_ts, created_at, type_id, card_token, slack_request_key";

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
    // An existing database (kudos from templates, with a card, plain ones), then this migration.
    // (The fake seed itself needs this migration first: it adds a curated GIF.)
    upgraded = await createDatabase({ before: FILE });
    await upgraded.query("insert into public.people (id, email, display_name) values ($1, 'maya.cohen@example.com', 'Maya'), ($2, 'daniel.levi@example.com', 'Daniel')", [MAYA, DANIEL]);
    for (let i = 0; i < 45; i += 1) {
      const valueId = i % 3 === 0 ? null : `00000000-0000-4000-8000-00000000000${(i % 5) + 1}`;
      const typeKey = i % 4 === 0 ? "big-win" : null;
      await upgraded.query(
        `insert into public.kudos (giver_id, value_id, type_id, message, source, slack_channel_id, slack_message_ts, slack_request_key)
         values ($1, $2, (select id from public.kudos_types where builtin_key = $3), $4, 'modal', 'C0KUDOS', $5, $6)`,
        [i % 2 ? MAYA : DANIEL, valueId, typeKey, `Thanks ${i}!`, `1700000000.${String(i).padStart(6, "0")}`, `V-old-${i}`],
      );
    }
    oldKudos = (await upgraded.query(`select ${KUDOS_COLUMNS} from public.kudos order by id`)).rows as Record<string, unknown>[];
    await upgraded.exec(MIGRATION.sql);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
    await upgraded?.close();
  });

  it("adds the five new types first (linked to the old templates) and messages for all fifteen, once", async () => {
    await actAsSuperuser(db);
    const rows = (
      await db.query<{ builtin_key: string; title: string; emoji: string; legacy_value_id: string | null; n: number }>(
        `select t.builtin_key, t.title, t.emoji, t.legacy_value_id, (select count(*)::int from public.kudos_type_messages m where m.type_id = t.id) as n
         from public.kudos_types t order by t.sort_order, t.title`,
      )
    ).rows;
    expect(rows.map((r) => r.builtin_key)).toEqual(DEFAULT_KUDOS_TYPES.map((t) => t.key));
    for (const t of DEFAULT_KUDOS_TYPES) {
      const row = rows.find((r) => r.builtin_key === t.key)!;
      expect(row, t.key).toMatchObject({ title: t.title, emoji: t.emoji, legacy_value_id: t.legacyValueId, n: t.messages.length });
    }
    const bodies = (await db.query<{ body: string }>("select m.body from public.kudos_type_messages m join public.kudos_types t on t.id = m.type_id where t.builtin_key = 'teamwork' order by m.sort_order")).rows;
    expect(bodies.map((b) => b.body)).toEqual([...DEFAULT_KUDOS_TYPES[0]!.messages]);

    // Running it again adds nothing.
    await db.exec(MIGRATION.sql);
    expect(await count(db, "select count(*)::int as n from public.kudos_types")).toBe(DEFAULT_KUDOS_TYPES.length);
    expect(await count(db, "select count(*)::int as n from public.kudos_type_messages")).toBe(MESSAGE_COUNT);
  });

  it("never overwrites an admin's emoji or messages when it runs again", async () => {
    await actAsSuperuser(db);
    await db.exec("update public.kudos_types set emoji = '🎯' where builtin_key = 'big-win'");
    const bigWin = await typeId("big-win");
    await db.query("delete from public.kudos_type_messages where type_id = $1", [bigWin]);
    await db.query("insert into public.kudos_type_messages (type_id, body) values ($1, 'Our own words.')", [bigWin]);
    await db.exec(MIGRATION.sql);
    expect((await db.query<{ emoji: string }>("select emoji from public.kudos_types where id = $1", [bigWin])).rows[0]!.emoji).toBe("🎯");
    expect((await db.query<{ body: string }>("select body from public.kudos_type_messages where type_id = $1", [bigWin])).rows.map((r) => r.body)).toEqual(["Our own words."]);
  });

  it("starts with no curated GIFs (the fake seed adds our one placeholder) and one GIF settings row, everything on", async () => {
    await actAsSuperuser(upgraded);
    expect(await count(upgraded, "select count(*)::int as n from public.kudos_type_gifs")).toBe(0);
    expect(await count(upgraded, "select count(*)::int as n from public.kudos_announcement_gifs")).toBe(0);
    await actAsSuperuser(db);
    expect((await db.query("select t.builtin_key, g.image_url from public.kudos_type_gifs g join public.kudos_types t on t.id = g.type_id")).rows).toEqual([{ builtin_key: "teamwork", image_url: "/kudos-gifs/confetti.gif" }]);
    expect(await count(db, "select count(*)::int as n from public.kudos_announcement_gifs")).toBe(1);
    const settings = (await db.query("select * from public.kudos_gif_settings")).rows as Record<string, unknown>[];
    expect(settings).toHaveLength(1);
    expect(settings[0]).toMatchObject({
      gifs_enabled: true,
      match_message: true,
      announce_recap: true,
      announce_reminder: true,
      announce_reminder_dm: true,
      announce_celebrations: true,
      announce_challenges: true,
      announce_surveys: true,
      last_announcement_gif_id: null,
    });
    await expect(db.query("insert into public.kudos_gif_settings (id) values (false)")).rejects.toThrow(/check/);
  });

  it("on an existing database: old kudos are untouched (no type, no GIF), and old values stay as they were", async () => {
    await actAsSuperuser(upgraded);
    const after = (await upgraded.query(`select ${KUDOS_COLUMNS} from public.kudos order by id`)).rows;
    expect(after).toEqual(oldKudos);
    expect(oldKudos.length).toBeGreaterThan(40);
    expect(await count(upgraded, "select count(*)::int as n from public.kudos where gif_url is not null or gif_provider is not null")).toBe(0);
    expect(await count(upgraded, `select count(*)::int as n from public."values"`)).toBe(5);
    // legacy_value_id links the five new types to the five old templates.
    const links = (await upgraded.query<{ builtin_key: string; name: string }>(
      `select t.builtin_key, v.name from public.kudos_types t join public."values" v on v.id = t.legacy_value_id order by t.sort_order`,
    )).rows;
    expect(links).toEqual([
      { builtin_key: "teamwork", name: "Teamwork" },
      { builtin_key: "compassion", name: "Compassion" },
      { builtin_key: "extra-mile", name: "Going the Extra Mile" },
      { builtin_key: "integrity", name: "Integrity" },
      { builtin_key: "growth", name: "Growth" },
    ]);
  });

  it("an old template deleted before the upgrade is simply not linked; deleting one later unlinks it", async () => {
    const before = await createDatabase({ before: FILE });
    try {
      await before.exec(`delete from public."values" where id = '00000000-0000-4000-8000-000000000004'`);
      await before.exec(MIGRATION.sql);
      const integrity = (await before.query<{ legacy_value_id: string | null }>("select legacy_value_id from public.kudos_types where builtin_key = 'integrity'")).rows[0]!;
      expect(integrity.legacy_value_id).toBeNull();
      await before.exec(`delete from public."values" where id = '00000000-0000-4000-8000-000000000005'`);
      expect((await before.query<{ legacy_value_id: string | null }>("select legacy_value_id from public.kudos_types where builtin_key = 'growth'")).rows[0]!.legacy_value_id).toBeNull();
      expect(await count(before, "select count(*)::int as n from public.kudos_types")).toBe(DEFAULT_KUDOS_TYPES.length);
    } finally {
      await before.close();
    }
  }, 60_000);

  it("RLS: members read types, messages and curated GIFs but write none; admins write; GIF settings and announcement GIFs are admins only; anon gets nothing", async () => {
    await actAsSuperuser(db);
    await db.exec("delete from public.kudos_type_gifs; delete from public.kudos_announcement_gifs");
    const teamwork = await typeId("teamwork");
    await db.query("insert into public.kudos_type_gifs (type_id, image_path, alt) values ($1, 'gifs/one.gif', 'High five')", [teamwork]);
    await db.query("insert into public.kudos_announcement_gifs (image_path, alt) values ('gifs/party.gif', 'Party')");

    await actAs(db, MEMBER);
    expect(await count(db, "select count(*)::int as n from public.kudos_type_messages")).toBe(MESSAGE_COUNT - 1);
    expect(await count(db, "select count(*)::int as n from public.kudos_type_gifs")).toBe(1);
    expect(await count(db, "select count(*)::int as n from public.kudos_announcement_gifs")).toBe(0);
    expect(await count(db, "select count(*)::int as n from public.kudos_gif_settings")).toBe(0);
    await expect(db.query("insert into public.kudos_type_messages (type_id, body) values ($1, 'Sneaky')", [teamwork])).rejects.toThrow(/row-level security/);
    await expect(db.query("insert into public.kudos_type_gifs (type_id, image_path) values ($1, 'gifs/x.gif')", [teamwork])).rejects.toThrow(/row-level security/);
    await expect(db.query("insert into public.kudos_announcement_gifs (image_path) values ('gifs/x.gif')")).rejects.toThrow(/row-level security/);
    expect((await db.query("update public.kudos_type_messages set body = 'Hacked'")).affectedRows).toBe(0);
    expect((await db.query("delete from public.kudos_type_gifs")).affectedRows).toBe(0);
    expect((await db.query("update public.kudos_gif_settings set gifs_enabled = false")).affectedRows).toBe(0);
    await expect(db.query("select public.kudos_save_type(null, $1, $2)", [{ title: "Sneaky", color: "#123456" }, JSON.stringify(["Hi"])])).rejects.toThrow(/Only Kudos admins/);

    await actAs(db, OWNER);
    expect(await count(db, "select count(*)::int as n from public.kudos_announcement_gifs")).toBe(1);
    expect((await db.query("update public.kudos_gif_settings set match_message = false")).affectedRows).toBe(1);
    expect((await db.query("update public.kudos_type_gifs set alt = 'Two high fives'")).affectedRows).toBe(1);
    await expect(db.query("insert into public.kudos_gif_settings (id) values (true)")).rejects.toThrow(/permission denied/);
    await expect(db.query("delete from public.kudos_gif_settings")).rejects.toThrow(/permission denied/);

    await actAsAnon(db);
    for (const table of ["kudos_type_messages", "kudos_type_gifs", "kudos_announcement_gifs", "kudos_gif_settings"]) {
      await expect(db.query(`select * from public.${table}`), table).rejects.toThrow(/permission denied/);
    }
    await actAsSuperuser(db);
    await db.exec("delete from public.kudos_type_gifs; delete from public.kudos_announcement_gifs; update public.kudos_gif_settings set match_message = true");
  });

  it("curated GIFs: an uploaded gifs/ file or an https URL or our own /kudos-gifs/ art, never both or neither; alt at most 200; at most 12 per type", async () => {
    await actAsSuperuser(db);
    const growth = await typeId("growth");
    const add = (path: string | null, url: string | null, alt = "") =>
      db.query("insert into public.kudos_type_gifs (type_id, image_path, image_url, alt) values ($1, $2, $3, $4)", [growth, path, url, alt]);
    await add("gifs/a1b2.gif", null);
    await add(null, "https://media.giphy.com/media/abc/giphy.gif");
    await add(null, "/kudos-gifs/confetti.gif");
    await expect(add(null, "http://media.giphy.com/media/abc/giphy.gif")).rejects.toThrow(/check/);
    await expect(add(null, "javascript:alert(1)")).rejects.toThrow(/check/);
    await expect(add("types/x.gif", null)).rejects.toThrow(/check/);
    await expect(add("gifs/../x.gif", null)).rejects.toThrow(/check/);
    await expect(add("gifs/x.svg", null)).rejects.toThrow(/check/);
    await expect(add("gifs/b.gif", "https://media.giphy.com/b.gif")).rejects.toThrow(/check/);
    await expect(add(null, null)).rejects.toThrow(/check/);
    await expect(add("gifs/c.gif", null, "x".repeat(201))).rejects.toThrow(/check/);
    for (let i = 0; i < 9; i += 1) await add(`gifs/n${i}.gif`, null);
    await expect(add("gifs/too-many.gif", null)).rejects.toThrow(/up to 12 GIFs/);
    expect(await count(db, "select count(*)::int as n from public.kudos_type_gifs where type_id = $1", [growth])).toBe(12);
    // A type's GIFs go with it.
    await db.exec("delete from public.kudos_type_gifs");
  });

  it("kudos GIF columns: https only, known providers, length limits, all or none", async () => {
    await actAsSuperuser(db);
    const id = await newKudos(MAYA);
    const set = (cols: Record<string, string | null>) => {
      const keys = Object.keys(cols);
      return db.query(`update public.kudos set ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} where id = $1`, [id, ...keys.map((k) => cols[k])]);
    };
    const ok = { gif_provider: "curated", gif_id: "g1", gif_url: "https://example.supabase.co/storage/v1/object/public/kudos-type-images/gifs/a.gif", gif_preview_url: null, gif_alt: "High five" };
    await expect(set({ ...ok, gif_url: "http://example.com/a.gif" })).rejects.toThrow(/check/);
    await expect(set({ ...ok, gif_preview_url: "http://example.com/a.gif" })).rejects.toThrow(/check/);
    await expect(set({ ...ok, gif_provider: "tenor" })).rejects.toThrow(/check/);
    await expect(set({ ...ok, gif_url: `https://example.com/${"a".repeat(1000)}` })).rejects.toThrow(/check/);
    await expect(set({ ...ok, gif_alt: "x".repeat(201) })).rejects.toThrow(/check/);
    await expect(set({ ...ok, gif_id: "x".repeat(201) })).rejects.toThrow(/check/);
    // Half set: a URL without a provider, a provider without a URL, or an alt without a GIF.
    await expect(set({ gif_url: ok.gif_url })).rejects.toThrow(/kudos_gif_all_or_none/);
    await expect(set({ gif_provider: "klipy" })).rejects.toThrow(/kudos_gif_all_or_none/);
    await expect(set({ gif_alt: "Lonely alt" })).rejects.toThrow(/kudos_gif_all_or_none/);
    await set(ok);
    expect((await db.query("select gif_provider, gif_url from public.kudos where id = $1", [id])).rows[0]).toEqual({ gif_provider: "curated", gif_url: ok.gif_url });
  });

  it("kudos_set_gif(): service role only, the giver only, once (never replaced)", async () => {
    await actAsSuperuser(db);
    const id = await newKudos(MAYA);
    const url = "https://static.klipy.com/ii/abc/14/af/one.gif";
    const call = (giver: string, u = url) => svc<{ r: { set: boolean } }>("select public.kudos_set_gif($1, $2, 'klipy', 'k1', $3, null, 'Hi') as r", [id, giver, u]);
    await expect(call(DANIEL)).rejects.toThrow(/Only the person who gave this kudos/);
    await expect(call(MAYA, "http://static.klipy.com/x.gif")).rejects.toThrow(/check/);
    expect((await call(MAYA)).rows[0]!.r.set).toBe(true);
    expect((await call(MAYA, "https://static.klipy.com/ii/abc/14/af/two.gif")).rows[0]!.r.set).toBe(false);
    const row = (await db.query("select gif_provider, gif_id, gif_url, gif_preview_url, gif_alt from public.kudos where id = $1", [id])).rows[0];
    expect(row).toEqual({ gif_provider: "klipy", gif_id: "k1", gif_url: url, gif_preview_url: null, gif_alt: "Hi" });
    // Nobody signed in can call it (not even an admin), and anon can't either.
    await actAs(db, OWNER);
    await expect(db.query("select public.kudos_set_gif($1, $2, 'klipy', 'k1', $3, null, null)", [id, MAYA, url])).rejects.toThrow(/permission denied/);
    await actAsAnon(db);
    await expect(db.query("select public.kudos_set_gif($1, $2, 'klipy', 'k1', $3, null, null)", [id, MAYA, url])).rejects.toThrow(/permission denied/);
    await actAsSuperuser(db);
  });

  it("kudos_save_type(): an admin saves a type and its messages together; bad input changes nothing", async () => {
    await actAs(db, OWNER);
    const created = (await db.query<{ r: { id: string } }>("select public.kudos_save_type(null, $1, $2) as r", [
      { title: "Launch day", color: "#123ABC", permission: "all_members", is_active: true, emoji: "🛫", gif_keywords: "launch, rocket", image_path: "types/a.png", created_by: OWNER },
      JSON.stringify(["  We shipped it. Thank you!  ", "What a launch."]),
    ])).rows[0]!.r.id;
    const saved = (await db.query("select title, emoji, gif_keywords, image_path, image_url, created_by, sort_order from public.kudos_types where id = $1", [created])).rows[0] as Record<string, unknown>;
    expect(saved).toMatchObject({ title: "Launch day", emoji: "🛫", gif_keywords: "launch, rocket", image_path: "types/a.png", image_url: null, created_by: OWNER });
    expect(saved.sort_order).toBe(10);
    const messages = async () => (await db.query<{ body: string }>("select body from public.kudos_type_messages where type_id = $1 order by sort_order", [created])).rows.map((r) => r.body);
    expect(await messages()).toEqual(["We shipped it. Thank you!", "What a launch."]);

    // An edit replaces the messages in order and keeps the image unless it's given.
    await db.query("select public.kudos_save_type($1, $2, $3)", [created, { title: "Launch day", color: "#123ABC", emoji: "🚀", gif_keywords: "" }, JSON.stringify(["One.", "Two.", "Three."])]);
    expect(await messages()).toEqual(["One.", "Two.", "Three."]);
    expect((await db.query("select emoji, image_path from public.kudos_types where id = $1", [created])).rows[0]).toEqual({ emoji: "🚀", image_path: "types/a.png" });

    // No messages, six, a non-string, a bad colour or a used title: refused, and nothing changed.
    const type = { title: "Launch day", color: "#123ABC" };
    await expect(db.query("select public.kudos_save_type($1, $2, '[]'::jsonb)", [created, type])).rejects.toThrow(/1 to 5 messages/);
    await expect(db.query("select public.kudos_save_type($1, $2, $3)", [created, type, JSON.stringify(["1", "2", "3", "4", "5", "6"])])).rejects.toThrow(/1 to 5 messages/);
    await expect(db.query("select public.kudos_save_type($1, $2, '[1]'::jsonb)", [created, type])).rejects.toThrow(/Each message is text/);
    await expect(db.query("select public.kudos_save_type($1, $2, $3)", [created, { ...type, color: "red" }, JSON.stringify(["Changed."])])).rejects.toThrow(/check/);
    await expect(db.query("select public.kudos_save_type($1, $2, $3)", [created, { ...type, title: "big WIN" }, JSON.stringify(["Changed."])])).rejects.toThrow(/kudos_types_title_idx/);
    await expect(db.query("select public.kudos_save_type($1, $2, $3)", [created, type, JSON.stringify(["x".repeat(1001)])])).rejects.toThrow(/check/);
    await expect(db.query("select public.kudos_save_type($1, $2, $3)", [created, type, JSON.stringify(["   "])])).rejects.toThrow(/check/);
    expect(await messages()).toEqual(["One.", "Two.", "Three."]);
    await expect(db.query("select public.kudos_save_type($1, $2, $3)", ["00000000-0000-4000-8000-00000000dead", type, JSON.stringify(["Hi."])])).rejects.toThrow(/doesn't exist anymore/);
    await actAsSuperuser(db);
  });
});
