import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_KUDOS_TYPES } from "@/lib/domain/default-types";
import { readMigrations } from "../db/migrations";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

const MIGRATION = readMigrations().find((m) => m.file === "20261216000100_kudos_types_messages_gifs.sql")!;
const P = (n: number) => `83000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const MESSAGE_COUNT = DEFAULT_KUDOS_TYPES.reduce((n, t) => n + t.messages.length, 0);

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * The kudos types and GIFs migration on a real Postgres (CI's postgres:16 service), every call on
 * its own connection: it runs twice as the owner (like the SQL Editor), a GIF is added to a kudos
 * once even when several calls race, and a type's save is all or nothing.
 */
describe.skipIf(!TEST_DATABASE_URL)("kudos types, messages and GIFs (Postgres, many connections)", () => {
  let db: TestDatabase;
  const count = async (text: string, params: unknown[] = []) => (await db.service<{ n: number }>(text, params)).rows[0]!.n;

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.service("insert into public.people (id, slack_user_id, email, display_name) values ($1, 'UTG1', 'tg.one@example.com', 'One'), ($2, 'UTG2', 'tg.two@example.com', 'Two')", [P(1), P(2)]);
  }, 120_000);
  afterAll(async () => db?.close());

  it("seeds fifteen types and their messages, and running it twice more as the owner adds nothing", async () => {
    expect(await count("select count(*)::int as n from public.kudos_types")).toBe(DEFAULT_KUDOS_TYPES.length);
    expect(await count("select count(*)::int as n from public.kudos_type_messages")).toBe(MESSAGE_COUNT);
    const owner = await db.pool.connect();
    try {
      await owner.query("reset role");
      await owner.query(MIGRATION.sql);
      await owner.query(MIGRATION.sql);
    } finally {
      await owner.query("set role service_role");
      owner.release();
    }
    expect(await count("select count(*)::int as n from public.kudos_types")).toBe(DEFAULT_KUDOS_TYPES.length);
    expect(await count("select count(*)::int as n from public.kudos_type_messages")).toBe(MESSAGE_COUNT);
    expect(await count("select count(*)::int as n from public.kudos_type_gifs")).toBe(0);
    expect(await count("select count(*)::int as n from public.kudos_gif_settings")).toBe(1);
  });

  it("kudos_set_gif(): eight racing calls for the giver add exactly one GIF; another person's call is refused", async () => {
    const kudos = (await db.service<{ id: string }>("insert into public.kudos (giver_id, message, source) values ($1, 'Thanks!', 'modal') returning id", [P(1)])).rows[0]!.id;
    const call = (giver: string, n: number) =>
      db.service<{ r: { set: boolean } }>("select public.kudos_set_gif($1, $2, 'curated', $3, $4, null, 'A GIF') as r", [kudos, giver, `g${n}`, `https://example.supabase.co/storage/v1/object/public/kudos-type-images/gifs/${n}.gif`]);
    const results = await Promise.allSettled([...Array.from({ length: 8 }, (_, i) => call(P(1), i)), call(P(2), 99)]);
    const sets = results.flatMap((r) => (r.status === "fulfilled" ? [r.value.rows[0]!.r.set] : []));
    expect(sets.filter(Boolean)).toHaveLength(1);
    expect(sets).toHaveLength(8);
    const refused = results.flatMap((r) => (r.status === "rejected" ? [String((r.reason as Error).message)] : []));
    expect(refused).toEqual([expect.stringMatching(/Only the person who gave this kudos/)]);
    expect(await count("select count(*)::int as n from public.kudos where id = $1 and gif_url is not null and gif_provider = 'curated'", [kudos])).toBe(1);
  });

  it("kudos_save_type(): a refused save keeps the old messages (one transaction)", async () => {
    const id = (await db.service<{ id: string }>("select id from public.kudos_types where builtin_key = 'growth'")).rows[0]!.id;
    const messages = async () => (await db.service<{ body: string }>("select body from public.kudos_type_messages where type_id = $1 order by sort_order", [id])).rows.map((r) => r.body);
    const before = await messages();
    await expect(db.service("select public.kudos_save_type($1, $2, $3)", [id, { title: "Growth", color: "not a colour" }, JSON.stringify(["New words."])])).rejects.toThrow(/check/);
    expect(await messages()).toEqual(before);
    await db.service("select public.kudos_save_type($1, $2, $3)", [id, { title: "Growth", color: "#3F8F2F" }, JSON.stringify(["New words.", "More words."])]);
    expect(await messages()).toEqual(["New words.", "More words."]);
  });
});
