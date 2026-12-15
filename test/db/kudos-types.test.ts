import { existsSync } from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_KUDOS_TYPES } from "@/lib/domain/default-types";
import { BUILTIN_KUDOS_TYPES } from "@/lib/kudos/types";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

// Round 1: kudos types on a real Postgres (PGlite): the built-in cards, RLS, the Storage bucket,
// unguessable card tokens, and kudos_set_type() re-checking who may use an admins-only card.

const MIGRATION = readMigrations().find((m) => m.file.includes("kudos_types"))!;
const MAYA = "10000000-0000-4000-8000-000000000001";
const DANIEL = "10000000-0000-4000-8000-000000000002";

describe("kudos types migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);
  it("is the round 1 kudos types file; kudos_set_type is security definer, service role only", () => {
    expect(MIGRATION.file).toBe("20261125000400_kudos_types.sql");
    expect(sql).toMatch(/function public\.kudos_set_type\([^)]*\)[\s\S]*?security definer\s+set search_path = ''/);
    expect(sql).toMatch(/revoke execute on function public\.kudos_set_type\(uuid, uuid, uuid\) from public, anon, authenticated/);
    expect(sql).not.toMatch(/\bdelete\s+from\b|\bdrop\s+(table|column)\b/i);
  });
  it("seeds the same built-in cards as the app, each with its own art in public/kudos-types", () => {
    for (const t of BUILTIN_KUDOS_TYPES) {
      expect(sql).toContain(`('${t.key}', '${t.title.replace(/'/g, "''")}', '${t.color}', '${t.image}', '${t.permission}'`);
      expect(existsSync(path.join(import.meta.dirname, "..", "..", "public", t.image)), t.image).toBe(true);
    }
    expect(BUILTIN_KUDOS_TYPES.length).toBeGreaterThanOrEqual(10);
  });
});

describe("kudos types (PGlite)", () => {
  let db: PGlite;
  let ownerEmail: string;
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
  const newKudos = async (giver: string) =>
    (await db.query<{ id: string; card_token: string }>("insert into public.kudos (giver_id, message, source) values ($1, 'Thanks!', 'modal') returning id, card_token", [giver])).rows[0]!;

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
    ownerEmail = (await db.query<{ email: string }>("select email from public.admin_allowlist limit 1")).rows[0]!.email;
  }, 60_000);
  afterAll(async () => {
    await db?.close();
  });

  // The ten built-in cards, plus the five types the kudos types and GIFs migration adds (20261216…).
  it("loads the built-in cards once; rerunning adds nothing", async () => {
    await actAsSuperuser(db);
    expect((await db.query("select * from public.kudos_types")).rows).toHaveLength(DEFAULT_KUDOS_TYPES.length);
    await db.exec(MIGRATION.sql);
    expect((await db.query("select * from public.kudos_types")).rows).toHaveLength(DEFAULT_KUDOS_TYPES.length);
  });

  it("members read the cards but can't add or change them; admins can; anon gets nothing", async () => {
    await actAs(db, "maya.cohen@example.com");
    expect((await db.query("select * from public.kudos_types")).rows).toHaveLength(DEFAULT_KUDOS_TYPES.length);
    await expect(db.query("insert into public.kudos_types (title, color) values ('Sneaky', '#000000')")).rejects.toThrow(/row-level security/);
    expect((await db.query("update public.kudos_types set title = 'Hacked'")).affectedRows).toBe(0);
    await expect(db.query("delete from public.kudos_types")).rejects.toThrow(/permission denied/);
    await actAs(db, ownerEmail);
    expect((await db.query("insert into public.kudos_types (title, color, permission) values ('Launch day', '#123ABC', 'all_members') returning id")).rows).toHaveLength(1);
    await expect(db.query("insert into public.kudos_types (title, color) values ('launch DAY', '#123ABC')")).rejects.toThrow(/kudos_types_title_idx/);
    await expect(db.query("insert into public.kudos_types (title, color) values ('Bad colour', 'red')")).rejects.toThrow(/check/);
    await expect(db.query("insert into public.kudos_types (title, color) values ($1, '#123456')", ["x".repeat(41)])).rejects.toThrow(/check/);
    await actAsAnon(db);
    await expect(db.query("select * from public.kudos_types")).rejects.toThrow(/permission denied/);
    await actAsSuperuser(db);
  });

  it("the image bucket is public, 2 MB, images only; only admins upload", async () => {
    await actAsSuperuser(db);
    const bucket = (await db.query<{ public: boolean; file_size_limit: number; allowed_mime_types: string[] }>("select * from storage.buckets where id = 'kudos-type-images'")).rows[0]!;
    expect(bucket).toMatchObject({ public: true, file_size_limit: 2097152 });
    expect(bucket.allowed_mime_types.sort()).toEqual(["image/gif", "image/jpeg", "image/png", "image/webp"]);
    await actAs(db, "maya.cohen@example.com");
    await expect(db.query("insert into storage.objects (bucket_id, name) values ('kudos-type-images', 'types/x.png')")).rejects.toThrow(/row-level security/);
    await actAs(db, ownerEmail);
    expect((await db.query("insert into storage.objects (bucket_id, name) values ('kudos-type-images', 'types/y.png')")).affectedRows).toBe(1);
    await actAsSuperuser(db);
  });

  it("every kudos gets its own random 32-character card token", async () => {
    await actAsSuperuser(db);
    const a = await newKudos(MAYA);
    const b = await newKudos(MAYA);
    expect(a.card_token).toMatch(/^[0-9a-f]{32}$/);
    expect(a.card_token).not.toBe(b.card_token);
    const old = await db.query<{ n: number }>("select count(*)::int as n from public.kudos where card_token is null");
    expect(old.rows[0]!.n).toBe(0);
  });

  it("kudos_set_type: the giver only; admins-only cards need an admin; inactive refused", async () => {
    await actAsSuperuser(db);
    const k = await newKudos(MAYA);
    await expect(svc("select public.kudos_set_type($1, $2, $3)", [k.id, await typeId("big-win"), DANIEL])).rejects.toThrow(/Only the person who gave/);
    expect((await svc<{ r: { set: boolean } }>("select public.kudos_set_type($1, $2, $3) as r", [k.id, await typeId("big-win"), MAYA])).rows[0]!.r.set).toBe(true);
    expect((await svc<{ r: { set: boolean } }>("select public.kudos_set_type($1, $2, $3) as r", [k.id, await typeId("big-win"), MAYA])).rows[0]!.r.set).toBe(false);
    // A forged admins-only card from a member is refused.
    await expect(svc("select public.kudos_set_type($1, $2, $3)", [k.id, await typeId("shining-star"), MAYA])).rejects.toThrow(/Only admins can use/);
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin') on conflict (person_id) do update set role = 'admin'", [MAYA]);
    expect((await svc<{ r: { set: boolean } }>("select public.kudos_set_type($1, $2, $3) as r", [k.id, await typeId("shining-star"), MAYA])).rows[0]!.r.set).toBe(true);
    await db.query("update public.kudos_types set is_active = false where builtin_key = 'thank-you'");
    await expect(svc("select public.kudos_set_type($1, $2, $3)", [k.id, await typeId("thank-you"), MAYA])).rejects.toThrow(/isn't available/);
    await actAs(db, "maya.cohen@example.com");
    await expect(db.query("select public.kudos_set_type($1, $2, $3)", [k.id, await typeId("big-win"), MAYA])).rejects.toThrow(/permission denied/);
    await actAsSuperuser(db);
  });
});
