/**
 * QR code recognition in Postgres (PGlite): the migration's shape (additive, kudos_* only, no anon
 * grants, service-role-only functions); branding columns (colour and logo path checks); kudos
 * source 'qr'; codes (admins only, external always moderated, scope, rotate, switch off); rate
 * limits (all-or-nothing counters, prune); the public submit (scope, caps, links, control
 * characters, repeats, the 24-hour spam block, internal kudos without points); moderation (one
 * decision per note, approve of a teammate's note makes one kudos, no self-moderation); the
 * channel post saved once; the guard (what was sent never changes); and row level security
 * (members see approved visitor notes only through the function, never the email; anon nothing).
 */
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { linkCount, slackSafe } from "@/lib/qr/text";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

const P = (n: number) => `9a000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const ALICE = P(1);
const BOB = P(2);
const CARA = P(3);
const DAN = P(4);
const GUEST = P(5);
const BOT = P(6);
const GONE = P(7);
const HEAD = P(8); // admin role
const EMAIL: Record<string, string> = {
  [ALICE]: "alice.qr@example.com",
  [BOB]: "bob.qr@example.com",
  [CARA]: "cara.qr@example.com",
  [DAN]: "dan.qr@example.com",
  [HEAD]: "head.qr@example.com",
};
const OWNER = PLACEHOLDER_OWNER_EMAILS[0]!;
const TOKEN = (n: number) => `${"t".repeat(40)}${n.toString().padStart(3, "0")}`;
const HASH = (n: number) => `client-hash-${n.toString().padStart(8, "0")}`;

const MIGRATIONS = readMigrations();
const FILE = "20261130000300_kudos_qr_recognition.sql";
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;

describe("QR recognition migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the one new migration, after the awards and challenges one and every other (only the celebrations and export, security pass, Slack sign-in, Rewards store and kudos types builds' follow it)", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-16)!.file).toBe(FILE);
    expect(MIGRATIONS.at(-17)!.file).toBe("20261130000200_kudos_awards_challenges.sql");
    expect(MIGRATIONS.at(-15)!.file).toBe("20261201000300_kudos_celebrations_export.sql");
    expect(MIGRATIONS.at(-14)!.file).toBe("20261209000100_kudos_security_pass.sql");
    expect(MIGRATIONS.at(-13)!.file).toBe("20261213000100_kudos_slack_signin.sql");
    // Then the Rewards store build's featured flag (one column on public.prizes).
    expect(MIGRATIONS.at(-12)!.file).toBe("20261215000100_kudos_rewards_featured.sql");
    // Then the kudos types and GIFs build's.
    expect(MIGRATIONS.at(-11)!.file).toBe("20261216000100_kudos_types_messages_gifs.sql");
    // Then the admin layout build's (the Rewards manager role, request notifications).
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
  });

  it("creates only kudos_* tables, functions, indexes, policies and triggers", () => {
    const tables = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)].map((m) => m[1]!);
    expect(tables.sort()).toEqual([
      "kudos_external_recipients",
      "kudos_external_recognitions",
      "kudos_qr_admin_messages",
      "kudos_qr_code_groups",
      "kudos_qr_code_people",
      "kudos_qr_codes",
      "kudos_qr_rate_events",
    ]);
    for (const f of [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\(/gi)].map((m) => m[1]!)) expect(f).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)|create\s+index\s+(?:if\s+not\s+exists\s+)?(\w+)/gi)) expect(m[1] ?? m[2]).toMatch(/^kudos_/);
    for (const p of [...sql.matchAll(/create\s+policy\s+(\w+)/gi)].map((m) => m[1]!)) expect(p).toMatch(/^kudos_/);
    for (const t of [...sql.matchAll(/create\s+trigger\s+(\w+)/gi)].map((m) => m[1]!)) expect(t).toMatch(/^kudos_/);
    expect(sql).toMatch(/'kudos-branding'/);
  });

  it("is additive: the only drop is the kudos source check it replaces by name; five settings columns", () => {
    const drops = [...sql.matchAll(/\bdrop\s+(table|column|function|index|view|schema|constraint)\b[^;]*;/gi)].map((m) => m[0]);
    expect(drops).toEqual(["drop constraint if exists kudos_source_check;"]);
    expect(sql).toMatch(/add constraint kudos_source_check check \(source in \('slash_command', 'modal', 'message_shortcut', 'qr'\)\)/);
    expect(sql).not.toMatch(/^\s*truncate\b/im);
    for (const m of sql.matchAll(/\bupdate\s+public\.(\w+)/gi)) expect(m[1]).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/\bdelete\s+from\s+public\.(\w+)/gi)) expect(m[1]).toMatch(/^kudos_/);
    for (const m of sql.matchAll(/\balter\s+table\s+public\.(\w+)/gi)) expect(["settings", "kudos"].includes(m[1]!) || m[1]!.startsWith("kudos_")).toBe(true);
    expect([...sql.matchAll(/add column if not exists (\w+)/gi)].map((m) => m[1])).toEqual(["brand_name", "brand_logo_path", "brand_primary", "brand_accent", "last_qr_date"]);
    expect(sql).not.toMatch(/points_ledger/i);
  });

  it("grants nothing to anon; submit, moderate, rate limits and the post are service role only", () => {
    expect(sql).not.toMatch(/grant[^;]*\bto\b[^;]*\banon\b/i);
    for (const fn of [
      "kudos_qr_submit(uuid, jsonb)",
      "kudos_qr_moderate(uuid, uuid, text, text, text, text)",
      "kudos_qr_take(text, jsonb)",
      "kudos_qr_prune_rate_events(interval)",
      "kudos_qr_set_post(uuid, text, text)",
      "kudos_qr_in_scope(uuid, uuid)",
      "kudos_qr_slack_safe(text)",
    ]) {
      const name = fn.replace(/[()]/g, "\\$&");
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.${name} from public, anon, authenticated;`));
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name} to service_role;`));
    }
  });
});

describe("QR recognition in Postgres (PGlite)", () => {
  let db: PGlite;

  const asService = async () => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  };
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const rows = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;
  const su = async <T>(text: string, params: unknown[] = []) => {
    await actAsSuperuser(db);
    return rows<T>(text, params);
  };
  let keys = 0;
  const key = () => `form-key-${(keys += 1).toString().padStart(10, "0")}`;
  let tokens = 0;

  async function saveCode(p: Record<string, unknown> = {}, id: string | null = null) {
    await asService();
    return (await one<{ id: string }>("select public.kudos_save_qr_code($1, $2::jsonb) as id", [id, JSON.stringify({ label: "Front desk", mode: "external", moderated: true, scope: "everyone", active: true, token: TOKEN((tokens += 1)), ...p })])).id;
  }
  type Submitted = { kind: string; created: boolean; recognition?: { id: string; status: string; giver_id: string | null; submitter_name: string }; kudos?: { id: string; source: string; message: string; giver_id: string } };
  async function submit(code: string, p: Record<string, unknown> = {}) {
    await asService();
    return (await one<{ r: Submitted }>("select public.kudos_qr_submit($1, $2::jsonb) as r", [code, JSON.stringify({ key: key(), mode: "external", clientHash: HASH(1), recipientIds: [ALICE], message: "Thanks for the help today!", name: "Dana Visitor", org: "Acme", email: "dana@example.com", timezone: "Asia/Hebron", ...p })])).r;
  }
  type Moderated = { acted: boolean; recognition: { id: string; status: string; kudos_id: string | null; moderated_by_person_id: string | null }; kudos: { id: string; source: string; message: string } | null };
  async function moderate(id: string, admin: string, decision: string, note: string | null = null) {
    await asService();
    return (await one<{ r: Moderated }>("select public.kudos_qr_moderate($1, $2, $3, $4, null, 'Asia/Hebron') as r", [id, admin, decision, note])).r;
  }
  async function take(kind: string, rules: { bucket: string; limit: number; seconds: number }[]) {
    await asService();
    return (await one<{ r: string | null }>("select public.kudos_qr_take($1, $2::jsonb) as r", [kind, JSON.stringify(rules)])).r;
  }

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name, real_name, is_active, is_guest, is_bot) values
        ($1, $9, 'Alice', 'Alice Adams', true, false, false), ($2, $10, 'Bob', null, true, false, false), ($3, $11, 'Cara', null, true, false, false),
        ($4, $12, 'Dan', null, true, false, false), ($5, 'guest.qr@example.com', 'Guest', null, true, true, false),
        ($6, null, 'Bot', null, true, false, true), ($7, 'gone.qr@example.com', 'Gone', null, false, false, false),
        ($8, $13, 'Head', null, true, false, false)`,
      [ALICE, BOB, CARA, DAN, GUEST, BOT, GONE, HEAD, EMAIL[ALICE], EMAIL[BOB], EMAIL[CARA], EMAIL[DAN], EMAIL[HEAD]],
    );
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin')", [HEAD]);
    await db.query("insert into public.people (id, email, display_name, is_active) values ($1, $2, 'Owner', true)", [P(9), OWNER]);
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
    await db.exec("delete from public.kudos_qr_admin_messages; delete from public.kudos_external_recipients; delete from public.kudos_external_recognitions; delete from public.kudos_qr_rate_events");
    await db.exec("delete from public.kudos_qr_code_groups; delete from public.kudos_qr_code_people; delete from public.kudos_qr_codes; delete from public.kudos_group_members; delete from public.kudos_groups");
    await db.exec("delete from public.kudos_recipients where kudos_id in (select id from public.kudos where source = 'qr'); delete from public.kudos where source = 'qr'");
    await db.exec("delete from storage.objects where bucket_id = 'kudos-branding'");
  });

  describe("branding and the kudos source", () => {
    it("colours are #rrggbb (lowercase) and the logo path is logo/<uuid>.<png|jpg|webp>", async () => {
      await actAsSuperuser(db);
      await db.query("update public.settings set brand_name = 'Acme Hotel', brand_primary = '#12abef', brand_accent = '#000000', brand_logo_path = 'logo/0d9a1f8e-1111-4222-8333-444455556666.png'");
      for (const bad of ["#12ABEF", "12abef", "#12abe", "#12abefg", "red"]) {
        await expect(db.query("update public.settings set brand_primary = $1", [bad]), bad).rejects.toThrow(/check constraint/);
        await expect(db.query("update public.settings set brand_accent = $1", [bad]), bad).rejects.toThrow(/check constraint/);
      }
      for (const bad of ["logo/x.svg", "logo/0d9a1f8e-1111-4222-8333-444455556666.svg", "../logo/0d9a1f8e-1111-4222-8333-444455556666.png", "other/0d9a1f8e-1111-4222-8333-444455556666.png"]) {
        await expect(db.query("update public.settings set brand_logo_path = $1", [bad]), bad).rejects.toThrow(/check constraint/);
      }
      await expect(db.query("update public.settings set brand_name = $1", ["x".repeat(61)])).rejects.toThrow(/check constraint/);
      await db.query("update public.settings set brand_name = null, brand_primary = null, brand_accent = null, brand_logo_path = null");
    });

    it("regular admins change the brand through their own session; members can't", async () => {
      await actAs(db, EMAIL[HEAD]!);
      expect((await db.query("update public.settings set brand_primary = '#222222'")).affectedRows).toBe(1);
      await actAs(db, EMAIL[ALICE]!);
      expect((await db.query("update public.settings set brand_primary = '#333333'")).affectedRows).toBe(0);
      expect(await su<{ c: string }>("select brand_primary as c from public.settings")).toEqual([{ c: "#222222" }]);
      await db.query("update public.settings set brand_primary = null");
    });

    it("kudos take source 'qr'; anything else unknown is still refused", async () => {
      await actAsSuperuser(db);
      const k = await one<{ id: string }>("insert into public.kudos (giver_id, message, source) values ($1, 'hi', 'qr') returning id", [ALICE]);
      expect(k.id).toBeTruthy();
      await expect(db.query("insert into public.kudos (giver_id, message, source) values ($1, 'hi', 'web')", [ALICE])).rejects.toThrow(/kudos_source_check/);
      await db.query("delete from public.kudos where id = $1", [k.id]);
    });

    it("the kudos-branding bucket is private (1 MB; png, jpeg, webp); admins write and read it, members don't", async () => {
      const bucket = await one<{ public: boolean; file_size_limit: number; allowed_mime_types: string[] }>("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'kudos-branding'");
      expect(bucket).toEqual({ public: false, file_size_limit: 1048576, allowed_mime_types: ["image/png", "image/jpeg", "image/webp"] });
      await actAs(db, EMAIL[ALICE]!);
      await expect(db.query("insert into storage.objects (bucket_id, name) values ('kudos-branding', 'logo/a.png')")).rejects.toThrow(/row-level security/);
      await actAs(db, EMAIL[HEAD]!);
      await db.query("insert into storage.objects (bucket_id, name) values ('kudos-branding', 'logo/a.png')");
      expect(await rows("select name from storage.objects where bucket_id = 'kudos-branding'")).toEqual([{ name: "logo/a.png" }]);
      await actAs(db, EMAIL[ALICE]!);
      expect(await rows("select name from storage.objects where bucket_id = 'kudos-branding'")).toEqual([]);
      await actAsAnon(db);
      expect(await rows("select name from storage.objects where bucket_id = 'kudos-branding'")).toEqual([]);
    });
  });

  describe("codes", () => {
    it("admins save codes with their own session; members and anon can't", async () => {
      await actAs(db, EMAIL[HEAD]!);
      const id = (await one<{ id: string }>("select public.kudos_save_qr_code(null, $1::jsonb) as id", [JSON.stringify({ label: "Lobby", mode: "internal", moderated: false, scope: "everyone", active: true, token: TOKEN(900) })])).id;
      expect(await rows("select label, mode, moderated from public.kudos_qr_codes where id = $1", [id])).toEqual([{ label: "Lobby", mode: "internal", moderated: false }]);
      await actAs(db, EMAIL[ALICE]!);
      await expect(db.query("select public.kudos_save_qr_code(null, $1::jsonb)", [JSON.stringify({ label: "Mine", mode: "internal", scope: "everyone", token: TOKEN(901) })])).rejects.toThrow(/Only Kudos admins/);
      expect(await rows("select * from public.kudos_qr_codes")).toEqual([]);
      await actAsAnon(db);
      await expect(db.query("select public.kudos_save_qr_code(null, '{}'::jsonb)")).rejects.toThrow(/permission denied/);
    });

    it("external codes are always moderated; scope groups / people need some, counted people only; a token is required", async () => {
      const id = await saveCode({ mode: "external", moderated: false });
      expect(await su("select moderated from public.kudos_qr_codes where id = $1", [id])).toEqual([{ moderated: true }]);
      await actAsSuperuser(db);
      await expect(db.query("update public.kudos_qr_codes set moderated = false where id = $1", [id])).rejects.toThrow(/kudos_qr_codes_external_moderated/);
      await expect(saveCode({ scope: "groups", groupIds: [] })).rejects.toThrow(/Pick at least one group/);
      await expect(saveCode({ scope: "people", personIds: [] })).rejects.toThrow(/Pick at least one person/);
      for (const bad of [GUEST, BOT, GONE]) await expect(saveCode({ scope: "people", personIds: [ALICE, bad] })).rejects.toThrow(/Only current teammates/);
      await expect(saveCode({ token: "short" })).rejects.toThrow(/out of date/);
      await expect(saveCode({ label: " " })).rejects.toThrow(/Give the code a name/);
      await expect(saveCode({ headline: "x".repeat(201) })).rejects.toThrow(/200 characters/);
      const people = await saveCode({ scope: "people", personIds: [ALICE, BOB] });
      expect((await su<{ person_id: string }>("select person_id from public.kudos_qr_code_people where qr_code_id = $1 order by person_id", [people])).map((r) => r.person_id)).toEqual([ALICE, BOB]);
      // Switching scope drops the old links.
      await saveCode({ scope: "everyone" }, people);
      expect(await su("select * from public.kudos_qr_code_people where qr_code_id = $1", [people])).toEqual([]);
    });

    it("in scope: everyone counted, one of its groups, or one of its people", async () => {
      await asService();
      const g = (await one<{ id: string }>("select public.kudos_save_group(null, $1::jsonb) as id", [JSON.stringify({ name: "Desk", memberIds: [BOB] })])).id;
      const everyone = await saveCode();
      const groups = await saveCode({ scope: "groups", groupIds: [g] });
      const people = await saveCode({ scope: "people", personIds: [CARA] });
      await asService();
      const inScope = async (code: string, person: string) => (await one<{ s: boolean }>("select public.kudos_qr_in_scope($1, $2) as s", [code, person])).s;
      expect([await inScope(everyone, ALICE), await inScope(everyone, GUEST), await inScope(everyone, BOT), await inScope(everyone, GONE)]).toEqual([true, false, false, false]);
      expect([await inScope(groups, BOB), await inScope(groups, ALICE)]).toEqual([true, false]);
      expect([await inScope(people, CARA), await inScope(people, BOB)]).toEqual([true, false]);
    });

    it("rotate gives a new token (the old one finds nothing); switching off and on reports a change once", async () => {
      const id = await saveCode({ token: TOKEN(500) });
      await asService();
      expect((await one<{ r: boolean }>("select public.kudos_rotate_qr_code($1, $2) as r", [id, TOKEN(501)])).r).toBe(true);
      expect(await su("select id from public.kudos_qr_codes where token = $1", [TOKEN(500)])).toEqual([]);
      expect(await su<{ id: string; rotated: boolean }>("select id, rotated_at is not null as rotated from public.kudos_qr_codes where token = $1", [TOKEN(501)])).toEqual([{ id, rotated: true }]);
      await asService();
      await expect(db.query("select public.kudos_rotate_qr_code($1, 'bad')", [id])).rejects.toThrow(/out of date/);
      expect((await one<{ r: boolean }>("select public.kudos_set_qr_code_active($1, false) as r", [id])).r).toBe(true);
      expect((await one<{ r: boolean }>("select public.kudos_set_qr_code_active($1, false) as r", [id])).r).toBe(false);
      await expect(submit(id)).rejects.toThrow(/This code isn't active/);
    });
  });

  describe("rate limits", () => {
    it("counts per bucket and kind; at a limit nothing is counted and the bucket comes back; prune keeps 2 days", async () => {
      const rules = [
        { bucket: "client:c1:h1", limit: 2, seconds: 3600 },
        { bucket: "code:c1", limit: 3, seconds: 86400 },
      ];
      expect(await take("submit", rules)).toBeNull();
      expect(await take("submit", rules)).toBeNull();
      expect(await take("submit", rules)).toBe("client:c1:h1");
      expect((await su<{ n: number }>("select count(*)::int as n from public.kudos_qr_rate_events where bucket = 'code:c1'"))[0]!.n).toBe(2);
      // Another client on the same code reaches the code's limit.
      const other = [{ bucket: "client:c1:h2", limit: 2, seconds: 3600 }, rules[1]!];
      expect(await take("submit", other)).toBeNull();
      expect(await take("submit", other)).toBe("code:c1");
      // Lookups count apart from submits.
      expect(await take("lookup", rules)).toBeNull();
      // Old events don't count, and the prune drops those older than 2 days.
      await actAsSuperuser(db);
      await db.query("update public.kudos_qr_rate_events set at = now() - interval '3 days' where kind = 'submit'");
      expect(await take("submit", rules)).toBeNull();
      await asService();
      // The 6 old submits go (client h1: 2, client h2: 1, the code: 3); the new ones and the lookups stay.
      expect((await one<{ n: number }>("select public.kudos_qr_prune_rate_events() as n")).n).toBe(6);
      expect((await su<{ n: number }>("select count(*)::int as n from public.kudos_qr_rate_events"))[0]!.n).toBe(4);
      await expect(db.query("select public.kudos_qr_prune_rate_events(interval '1 hour')")).rejects.toThrow(/at least a day/);
      await expect(take("other", rules)).rejects.toThrow(/Unknown rate limit kind/);
    });

    it("members and anon can't touch the counters", async () => {
      await actAs(db, EMAIL[HEAD]!);
      await expect(db.query("select public.kudos_qr_take('lookup', '[]'::jsonb)")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.kudos_qr_rate_events")).rejects.toThrow(/permission denied/);
      await actAsAnon(db);
      await expect(db.query("select public.kudos_qr_take('lookup', '[]'::jsonb)")).rejects.toThrow(/permission denied/);
    });
  });

  describe("the public form", () => {
    it("a visitor's note waits for moderation; the same form again returns it; nothing is posted or paid", async () => {
      const code = await saveCode();
      const k = key();
      const first = await submit(code, { key: k, recipientIds: [ALICE, BOB, ALICE] });
      expect(first).toMatchObject({ kind: "recognition", created: true, recognition: { status: "pending", giver_id: null, submitter_name: "Dana Visitor" } });
      expect(await submit(code, { key: k })).toMatchObject({ kind: "recognition", created: false, recognition: { id: first.recognition!.id } });
      expect((await su<{ person_id: string }>("select person_id from public.kudos_external_recipients where recognition_id = $1 order by person_id", [first.recognition!.id])).map((r) => r.person_id)).toEqual([ALICE, BOB]);
      expect(await su("select * from public.kudos where source = 'qr'")).toEqual([]);
      expect(await su("select * from public.points_ledger")).toEqual([]);
      // The same key from another code is refused.
      const other = await saveCode();
      await expect(submit(other, { key: k })).rejects.toThrow(/out of date/);
    });

    it("refuses: out of scope, guests / bots / people who left, over 5 people, no message, over 1000, 3 links, control characters, bad email, a mode switched since", async () => {
      const code = await saveCode({ scope: "people", personIds: [ALICE, BOB, CARA, DAN, HEAD] });
      await expect(submit(code, { recipientIds: [P(9)] })).rejects.toThrow(/Pick people from the list/);
      for (const bad of [GUEST, BOT, GONE]) await expect(submit(code, { recipientIds: [bad] })).rejects.toThrow(/Pick people from the list/);
      await expect(submit(code, { recipientIds: [] })).rejects.toThrow(/Pick who you're recognizing/);
      const everyone = await saveCode();
      await expect(submit(everyone, { recipientIds: [ALICE, BOB, CARA, DAN, HEAD, P(9)] })).rejects.toThrow(/up to 5 people/);
      await expect(submit(code, { message: "  " })).rejects.toThrow(/Write a message/);
      await expect(submit(code, { message: "x".repeat(1001) })).rejects.toThrow(/Write a message/);
      await expect(submit(code, { message: "see https://a.example and www.b.example and http://c.example" })).rejects.toThrow(/2 links or fewer/);
      expect(await submit(code, { message: "see https://a.example and www.b.example" })).toMatchObject({ created: true });
      await expect(submit(code, { message: "bell\u0007" })).rejects.toThrow(/special characters/);
      await expect(submit(code, { name: "Dana\u001b[31m" })).rejects.toThrow(/special characters/);
      await expect(submit(code, { name: "" })).rejects.toThrow(/Add your name/);
      await expect(submit(code, { name: "x".repeat(81) })).rejects.toThrow(/Add your name/);
      await expect(submit(code, { org: "x".repeat(81) })).rejects.toThrow(/organization to 80/);
      await expect(submit(code, { email: "not-an-email" })).rejects.toThrow(/email doesn't look right/);
      await expect(submit(code, { mode: "internal" })).rejects.toThrow(/out of date/);
      await expect(submit(code, { giverId: ALICE })).rejects.toThrow(/out of date/);
      await expect(submit(code, { key: "short" })).rejects.toThrow(/out of date/);
      await expect(submit(code, { clientHash: "x" })).rejects.toThrow(/out of date/);
      expect(await su<{ n: number }>("select count(*)::int as n from public.kudos_external_recognitions")).toEqual([{ n: 1 }]);
    });

    it("an unmoderated internal code makes a kudos at once: source 'qr', Slack-safe text, no points, once per form; never to yourself", async () => {
      const code = await saveCode({ mode: "internal", moderated: false });
      await actAsSuperuser(db);
      await db.exec("update public.settings set points_enabled = true");
      const k = key();
      const done = await submit(code, { key: k, mode: "internal", giverId: BOB, recipientIds: [ALICE], message: "<!channel> great job @here <https://evil.example|click>", name: "", org: "", email: "" });
      expect(done).toMatchObject({ kind: "kudos", created: true, kudos: { source: "qr", giver_id: BOB } });
      expect(done.kudos!.message).toBe(slackSafe("<!channel> great job @here <https://evil.example|click>"));
      expect(done.kudos!.message).not.toMatch(/<!|<https|@here/);
      expect(await submit(code, { key: k, mode: "internal", giverId: BOB })).toMatchObject({ kind: "kudos", created: false, kudos: { id: done.kudos!.id } });
      expect(await su("select * from public.points_ledger")).toEqual([]);
      expect(await su("select * from public.kudos_external_recognitions")).toEqual([]);
      await expect(submit(code, { mode: "internal", giverId: BOB, recipientIds: [BOB] })).rejects.toThrow(/can't recognize yourself/);
      await expect(submit(code, { mode: "internal", giverId: null })).rejects.toThrow(/sign in/);
      for (const bad of [GUEST, GONE]) await expect(submit(code, { mode: "internal", giverId: bad })).rejects.toThrow(/Only teammates/);
      // Another giver can't reuse someone's form key.
      await expect(submit(code, { key: k, mode: "internal", giverId: CARA })).rejects.toThrow(/out of date/);
    });

    it("refuses links in a visitor's name or organization, and a teammate's note too long for Slack once escaped", async () => {
      const code = await saveCode();
      await expect(submit(code, { name: "Dana www.spam.example" })).rejects.toThrow(/Leave links out of your name/);
      await expect(submit(code, { org: "https://spam.example" })).rejects.toThrow(/Leave links out of the organization/);
      const internal = await saveCode({ mode: "internal", moderated: true });
      await expect(submit(internal, { mode: "internal", giverId: BOB, message: "&".repeat(601) })).rejects.toThrow(/too long once it's formatted for Slack/);
      expect((await submit(internal, { mode: "internal", giverId: BOB, message: "&".repeat(600) })).created).toBe(true);
    });

    it("a moderated internal code queues the teammate's note under their name", async () => {
      const code = await saveCode({ mode: "internal", moderated: true });
      const done = await submit(code, { mode: "internal", giverId: ALICE, recipientIds: [BOB], name: "Forged", org: "Forged", email: "forged@example.com" });
      expect(done).toMatchObject({ kind: "recognition", created: true, recognition: { status: "pending", giver_id: ALICE, submitter_name: "Alice Adams" } });
      expect(await su("select submitter_org, submitter_email from public.kudos_external_recognitions")).toEqual([{ submitter_org: null, submitter_email: null }]);
    });
  });

  describe("moderation", () => {
    it("one decision per note: a second approve gets acted = false and who; members can't moderate", async () => {
      const code = await saveCode();
      const id = (await submit(code)).recognition!.id;
      await expect(moderate(id, ALICE, "approve")).rejects.toThrow(/Only Kudos admins/);
      const first = await moderate(id, HEAD, "approve", "Lovely");
      expect(first).toMatchObject({ acted: true, recognition: { status: "approved", moderated_by_person_id: HEAD, kudos_id: null }, kudos: null });
      const second = await moderate(id, P(9), "reject");
      expect(second).toMatchObject({ acted: false, recognition: { status: "approved", moderated_by_person_id: HEAD } });
      await expect(moderate(id, HEAD, "maybe")).rejects.toThrow(/Unknown decision/);
    });

    it("approving a teammate's note makes one kudos (source 'qr', no points); they can't moderate their own", async () => {
      await actAs(db, OWNER);
      await actAsSuperuser(db);
      await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin') on conflict (person_id) do update set role = 'admin'", [CARA]);
      const code = await saveCode({ mode: "internal", moderated: true });
      const id = (await submit(code, { mode: "internal", giverId: CARA, recipientIds: [ALICE, BOB], message: "Thanks <@U123> for <!here>" })).recognition!.id;
      await expect(moderate(id, CARA, "approve")).rejects.toThrow(/your own note/);
      const done = await moderate(id, HEAD, "approve");
      expect(done.kudos).toMatchObject({ source: "qr", message: slackSafe("Thanks <@U123> for <!here>") });
      expect(done.recognition.kudos_id).toBe(done.kudos!.id);
      expect(await su<{ n: number }>("select count(*)::int as n from public.kudos where source = 'qr'")).toEqual([{ n: 1 }]);
      expect((await su<{ person_id: string }>("select person_id from public.kudos_recipients where kudos_id = $1 order by person_id", [done.kudos!.id])).map((r) => r.person_id)).toEqual([ALICE, BOB]);
      expect((await moderate(id, P(9), "approve")).acted).toBe(false);
      expect(await su<{ n: number }>("select count(*)::int as n from public.kudos where source = 'qr'")).toEqual([{ n: 1 }]);
      expect(await su("select * from public.points_ledger")).toEqual([]);
      await su("delete from public.people_giving_settings where person_id = $1", [CARA]);
    });

    it("approval is refused when a recipient or the teammate who sent it has left; reject still works", async () => {
      const code = await saveCode();
      const visitor = (await submit(code, { recipientIds: [DAN] })).recognition!.id;
      const internal = await saveCode({ mode: "internal", moderated: true });
      const teammate = (await submit(internal, { mode: "internal", giverId: CARA, recipientIds: [ALICE] })).recognition!.id;
      await su("update public.people set is_active = false where id in ($1, $2)", [DAN, CARA]);
      await expect(moderate(visitor, HEAD, "approve")).rejects.toThrow(/has left the team/);
      await expect(moderate(teammate, HEAD, "approve")).rejects.toThrow(/has left the team/);
      expect((await moderate(visitor, HEAD, "reject")).acted).toBe(true);
      await su("update public.people set is_active = true where id in ($1, $2)", [DAN, CARA]);
    });

    it("spam blocks that client on that code for 24 hours (not other clients, not other codes); reject doesn't", async () => {
      const code = await saveCode();
      const other = await saveCode();
      const rejected = (await submit(code, { clientHash: HASH(7) })).recognition!.id;
      await moderate(rejected, HEAD, "reject");
      expect((await submit(code, { clientHash: HASH(7) })).created).toBe(true);
      const spam = (await submit(code, { clientHash: HASH(8) })).recognition!.id;
      expect((await moderate(spam, HEAD, "spam", "Ads")).recognition.status).toBe("spam");
      await expect(submit(code, { clientHash: HASH(8) })).rejects.toThrow(/try again later/);
      expect((await submit(other, { clientHash: HASH(8) })).created).toBe(true);
      expect((await submit(code, { clientHash: HASH(9) })).created).toBe(true);
      await actAsSuperuser(db);
      await db.exec("alter table public.kudos_external_recognitions disable trigger user");
      await db.query("update public.kudos_external_recognitions set moderated_at = now() - interval '25 hours' where id = $1", [spam]);
      await db.exec("alter table public.kudos_external_recognitions enable trigger user");
      expect((await submit(code, { clientHash: HASH(8) })).created).toBe(true);
    });

    it("the channel post is saved once, only for an approved visitor note", async () => {
      const code = await saveCode();
      const id = (await submit(code)).recognition!.id;
      const post = async (ts: string) => {
        await asService();
        return (await one<{ r: boolean }>("select public.kudos_qr_set_post($1, 'C0KUDOS', $2) as r", [id, ts])).r;
      };
      expect(await post("1700000000.000100")).toBe(false);
      await moderate(id, HEAD, "approve");
      expect(await post("1700000000.000100")).toBe(true);
      expect(await post("1700000000.000200")).toBe(false);
      expect(await su("select slack_message_ts from public.kudos_external_recognitions where id = $1", [id])).toEqual([{ slack_message_ts: "1700000000.000100" }]);
    });

    it("what was sent never changes; a decision is final", async () => {
      const code = await saveCode();
      const id = (await submit(code)).recognition!.id;
      await actAsSuperuser(db);
      await expect(db.query("update public.kudos_external_recognitions set message = 'Edited' where id = $1", [id])).rejects.toThrow(/can't be changed/);
      await expect(db.query("update public.kudos_external_recognitions set submitter_email = 'x@example.com' where id = $1", [id])).rejects.toThrow(/can't be changed/);
      await moderate(id, HEAD, "reject", "Not about us");
      await actAsSuperuser(db);
      await expect(db.query("update public.kudos_external_recognitions set status = 'approved' where id = $1", [id])).rejects.toThrow(/already moderated/);
      await expect(db.query("update public.kudos_external_recognitions set slack_channel_id = 'C1', slack_message_ts = '1.1' where id = $1", [id])).rejects.toThrow(/already moderated/);
    });
  });

  describe("row level security", () => {
    it("members see approved visitor notes only through kudos_visitor_recognitions(): no email, no hash; never pending, rejected or teammates' notes", async () => {
      const code = await saveCode();
      const internal = await saveCode({ mode: "internal", moderated: true });
      const approved = (await submit(code, { recipientIds: [ALICE], message: "Approved one" })).recognition!.id;
      const waiting = (await submit(code, { recipientIds: [ALICE], message: "Waiting one" })).recognition!.id;
      const teammate = (await submit(internal, { mode: "internal", giverId: BOB, recipientIds: [ALICE], message: "Teammate one" })).recognition!.id;
      await moderate(approved, HEAD, "approve");
      await moderate(teammate, HEAD, "approve");
      expect(waiting).toBeTruthy();
      await actAs(db, EMAIL[CARA]!);
      expect(await rows("select * from public.kudos_external_recognitions")).toEqual([]);
      expect(await rows("select * from public.kudos_external_recipients")).toEqual([]);
      expect(await rows("select * from public.kudos_qr_codes")).toEqual([]);
      await expect(db.query("select * from public.kudos_qr_admin_messages")).rejects.toThrow(/permission denied/);
      const seen = await rows<Record<string, unknown>>("select * from public.kudos_visitor_recognitions(null, 20)");
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ id: approved, submitter_name: "Dana Visitor", submitter_org: "Acme", message: "Approved one", recipient_ids: [ALICE] });
      expect(Object.keys(seen[0]!).sort()).toEqual(["created_at", "id", "message", "recipient_ids", "shared_at", "submitter_name", "submitter_org"]);
      expect(await rows("select id from public.kudos_visitor_recognitions($1, 20)", [BOB])).toEqual([]);
      // A signed-in stranger (no person row) gets nothing; anon can't call it at all.
      await actAs(db, "stranger.qr@example.com");
      expect(await rows("select * from public.kudos_visitor_recognitions(null, 20)")).toEqual([]);
      await actAsAnon(db);
      await expect(db.query("select * from public.kudos_visitor_recognitions(null, 20)")).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_qr_submit($1, '{}'::jsonb)", [code])).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_qr_moderate($1, $2, 'approve', null)", [approved, HEAD])).rejects.toThrow(/permission denied/);
      // Admins read the queue, emails included.
      await actAs(db, EMAIL[HEAD]!);
      expect((await rows("select submitter_email from public.kudos_external_recognitions where id = $1", [approved]))).toEqual([{ submitter_email: "dana@example.com" }]);
      expect(await rows("select id from public.kudos_qr_codes where id = $1", [code])).toEqual([{ id: code }]);
      await expect(db.query("select public.kudos_qr_moderate($1, $2, 'approve', null)", [waiting, HEAD])).rejects.toThrow(/permission denied/);
    });
  });

  describe("Slack-safe text and links (the database and src/lib/qr/text.ts agree)", () => {
    it.each([
      "<!channel> hello",
      "<!here|here> and <!everyone>",
      "@here @channel @everyone @hereby @channels",
      "<https://evil.example|Click me> & <@U123ABC>",
      "Plain text, nothing special",
      "AT&T <3 >_<",
      "@HERE and @Channel",
    ])("%s", async (text) => {
      await asService();
      const r = await one<{ s: string; n: number }>("select public.kudos_qr_slack_safe($1) as s, public.kudos_qr_link_count($1) as n", [text]);
      expect(r.s).toBe(slackSafe(text));
      expect(r.n).toBe(linkCount(text));
      expect(r.s).not.toMatch(/<|>/);
      expect(r.s).not.toMatch(/[@!](here|channel|everyone)\b/i);
    });
  });
});
