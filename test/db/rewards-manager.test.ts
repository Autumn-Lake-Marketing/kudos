import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { ALL_TABLES } from "./tables";

// The admin layout build's one migration: the Rewards manager role (reads only, through new
// policies), request notification settings and the request reminder log. Additive, re-runnable,
// Kudos objects only, no rows changed.

const FILE = "20261217000100_kudos_rewards_manager.sql";
const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;

const P = (n: number) => `96000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const MANAGER = P(1);
const HEAD = P(2); // admin
const MEMBER = P(3);
const OTHER = P(4);
const GUEST_MANAGER = P(5); // a guest with the role: doesn't count
const GONE_MANAGER = P(6); // left: doesn't count
const NOMAIL_MANAGER = P(7); // no email: doesn't count
const EMAIL: Record<string, string> = {
  [MANAGER]: "rm.manager@example.com",
  [HEAD]: "rm.head@example.com",
  [MEMBER]: "rm.member@example.com",
  [OTHER]: "rm.other@example.com",
  [GUEST_MANAGER]: "rm.guest@example.com",
  [GONE_MANAGER]: "rm.gone@example.com",
};
const PRIZE = (n: number) => `96100000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const LIVE = PRIZE(1);
const DRAFT = PRIZE(2);
const ARCHIVED = PRIZE(3);
const R_MEMBER = "96200000-0000-4000-8000-000000000001";
const R_OTHER = "96200000-0000-4000-8000-000000000002";

describe("Rewards manager migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the one new migration, after every other (the kudos types build's is right before it)", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-10)!.file).toBe(FILE);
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
    expect(MIGRATIONS.at(-11)!.file).toBe("20261216000100_kudos_types_messages_gifs.sql");
  });

  it("changes no rows, drops only its own policies and the role check it widens, and creates tables only if missing", () => {
    // Outside function bodies (the reminder claim's insert runs later, from the server): no row changes.
    expect(sql.replace(/\$\$[\s\S]*?\$\$/g, "")).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|truncate)\b/i);
    const drops = [...sql.matchAll(/\bdrop\s+(\w+)\s+if\s+exists\s+(\w+)/gi)].map((m) => `${m[1]!.toLowerCase()} ${m[2]}`);
    expect(drops.filter((d) => !d.startsWith("policy "))).toEqual(["constraint people_giving_settings_role_check"]);
    for (const m of sql.matchAll(/create\s+policy\s+(\w+)/gi)) expect(drops, m[1]).toContain(`policy ${m[1]}`);
    // Its policies are new ones: no existing policy is dropped or replaced.
    for (const d of drops.filter((x) => x.startsWith("policy "))) expect(d).toMatch(/_(fulfilment|notification_prefs_\w+|request_reminders_no_access)$/);
    expect(sql).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/\bdrop\s+(table|column|function)\b/i);
  });

  it("touches only Kudos tables, and only the two new functions", () => {
    const touched = [...sql.matchAll(/\b(?:alter\s+table|on(?:\s+table)?|references|create\s+table\s+if\s+not\s+exists)\s+public\.(\w+)/gi)].map((m) => m[1]!);
    expect(touched.length).toBeGreaterThan(10);
    for (const table of touched) expect(ALL_TABLES, table).toContain(table);
    const functions = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)\(/gi)].map((m) => m[1]);
    expect(functions).toEqual(["is_rewards_manager", "can_fulfil_rewards", "kudos_claim_request_reminder"]);
  });

  it("both functions: security definer, search_path '', never for public or anon", () => {
    for (const fn of ["is_rewards_manager", "can_fulfil_rewards"]) {
      expect(sql).toMatch(new RegExp(`function\\s+public\\.${fn}\\(\\)[\\s\\S]*?security\\s+definer\\s+set\\s+search_path\\s*=\\s*''`, "i"));
      expect(sql).toMatch(new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\(\\)\\s+from\\s+public,\\s*anon;`, "i"));
      expect(sql).toMatch(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\(\\)\\s+to\\s+authenticated,\\s*service_role;`, "i"));
    }
    expect(sql).not.toMatch(/\bgrant\b[^;]*\banon\b/i);
    // The reminder claim: definer, search_path '', the service role only.
    expect(sql).toMatch(/function\s+public\.kudos_claim_request_reminder\(p_redemption uuid, p_stage text\)[\s\S]*?security\s+definer\s+set\s+search_path\s*=\s*''/i);
    expect(sql).toMatch(/revoke\s+execute\s+on\s+function\s+public\.kudos_claim_request_reminder\(uuid, text\)\s+from\s+public,\s*anon,\s*authenticated;/i);
    expect(sql).toMatch(/grant\s+execute\s+on\s+function\s+public\.kudos_claim_request_reminder\(uuid, text\)\s+to\s+service_role;/i);
  });

  it("the new policies are select only", () => {
    for (const m of sql.matchAll(/create\s+policy\s+(\w+)\s+on\s+public\.(\w+)\s+for\s+(\w+)/gi)) {
      if (m[2] === "kudos_notification_prefs" && m[1] === "kudos_notification_prefs_update_own") expect(m[3]).toBe("update");
      else expect(m[3], m[1]).toBe("select");
    }
  });
});

describe("Rewards manager role (PGlite)", () => {
  let db: PGlite;

  async function rows<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    return (await db.query<T>(text, params)).rows;
  }
  async function asSuper<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    return rows<T>(text, params);
  }
  async function asService<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      return await rows<T>(text, params);
    } finally {
      await actAsSuperuser(db);
    }
  }
  const ids = (list: { id: string }[]) => list.map((r) => r.id).sort();

  beforeAll(async () => {
    db = await createDatabase();
    await asSuper(
      `insert into public.people (id, email, display_name, is_active, is_guest) values
        ($1, $7, 'Rina Manager', true, false), ($2, $8, 'Hadas Head', true, false), ($3, $9, 'Mo Member', true, false),
        ($4, $10, 'Oz Other', true, false), ($5, $11, 'Gil Guest', true, true), ($6, $12, 'Gone Manager', false, false)`,
      [MANAGER, HEAD, MEMBER, OTHER, GUEST_MANAGER, GONE_MANAGER, EMAIL[MANAGER], EMAIL[HEAD], EMAIL[MEMBER], EMAIL[OTHER], EMAIL[GUEST_MANAGER], EMAIL[GONE_MANAGER]],
    );
    await asSuper("insert into public.people (id, email, display_name, is_active) values ($1, null, 'No Mail', true)", [NOMAIL_MANAGER]);
    await asSuper(
      `insert into public.people_giving_settings (person_id, role) values ($1, 'rewards_manager'), ($2, 'admin'), ($3, 'rewards_manager'), ($4, 'rewards_manager'), ($5, 'rewards_manager')`,
      [MANAGER, HEAD, GUEST_MANAGER, GONE_MANAGER, NOMAIL_MANAGER],
    );
    await asSuper(
      `insert into public.prizes (id, type, category, name, point_cost, stock, is_published, is_archived, questions) values
        ($1, 'custom', 'experiences', 'Live speaker', 500, 10, true, false, '[]'),
        ($2, 'custom', 'experiences', 'Draft mug', 300, 10, false, false, '[]'),
        ($3, 'custom', 'experiences', 'Old lunch', 200, 10, true, true, '[]')`,
      [LIVE, DRAFT, ARCHIVED],
    );
    await asSuper("insert into public.prize_images (prize_id, url, alt, sort_order) values ($1, '/prize-placeholders/mug.svg', 'Mug', 0)", [DRAFT]);
    await asSuper("insert into public.prize_variants (prize_id, size, color, stock) values ($1, 'One size', 'Black', 3)", [DRAFT]);
    await asSuper("insert into public.prize_denominations (prize_id, value_cents, point_cost, is_active) values ($1, 2500, 250, true)", [ARCHIVED]);
    await asSuper("insert into public.prize_sourcing (prize_id, buy_url, supplier, regular_cost_cents) values ($1, 'https://shop.example.com/speaker', 'Example Shop', 4500)", [LIVE]);
    await asSuper(
      `insert into public.redemptions (id, person_id, prize_id, prize_name, points, status) values
        ($1, $3, $5, 'Live speaker', 500, 'approved'), ($2, $4, $6, 'Draft mug', 300, 'requested')`,
      [R_MEMBER, R_OTHER, MEMBER, OTHER, LIVE, DRAFT],
    );
    await asSuper("insert into public.gift_orders (redemption_id, order_number, actual_paid_cents, ordered_by) values ($1, 'ORD-1', 4321, 'rm.head@example.com')", [R_MEMBER]);
    await asSuper("insert into public.direct_gifts (person_id, prize_id, prize_name, status, sent_by) values ($1, $2, 'Live speaker', 'awaiting_address', 'rm.head@example.com')", [OTHER, LIVE]);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("the role check accepts rewards_manager (and still refuses anything else)", async () => {
    await asSuper("update public.people_giving_settings set role = 'rewards_manager' where person_id = $1", [MANAGER]);
    await expect(asSuper("update public.people_giving_settings set role = 'boss' where person_id = $1", [MANAGER])).rejects.toThrow(/people_giving_settings_role_check/);
    const check = await asSuper<{ def: string }>("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'people_giving_settings_role_check'");
    expect(check).toHaveLength(1);
    for (const role of ["member", "rewards_manager", "admin", "super_admin"]) expect(check[0]!.def).toContain(`'${role}'`);
  });

  it("is safe to run twice: nothing changes (roles, settings and sent reminders kept)", async () => {
    await asService("insert into public.kudos_notification_prefs (person_id, request_slack, request_email) values ($1, false, true) on conflict (person_id) do nothing", [HEAD]);
    await asService("insert into public.kudos_request_reminders (redemption_id, stage) values ($1, 'requested') on conflict do nothing", [R_OTHER]);
    const before = await asSuper("select person_id, role from public.people_giving_settings order by person_id");
    await db.exec(MIGRATION.sql);
    await db.exec(MIGRATION.sql);
    expect(await asSuper("select person_id, role from public.people_giving_settings order by person_id")).toEqual(before);
    expect(await asSuper("select request_slack, request_email from public.kudos_notification_prefs where person_id = $1", [HEAD])).toEqual([{ request_slack: false, request_email: true }]);
    expect(await asSuper("select stage from public.kudos_request_reminders where redemption_id = $1", [R_OTHER])).toEqual([{ stage: "requested" }]);
    // Re-running the older roles migration after it never narrows the check again.
    await db.exec(MIGRATIONS.find((m) => m.file.includes("kudos_roles_and_giving_mode"))!.sql);
    await asSuper("update public.people_giving_settings set role = 'rewards_manager' where person_id = $1", [MANAGER]);
  });

  it("is_rewards_manager() / can_fulfil_rewards(): counted rewards managers and admins, nobody else", async () => {
    const ask = async (email: string) => {
      await actAs(db, email);
      return (await rows<{ rm: boolean; can: boolean; admin: boolean }>("select public.is_rewards_manager() as rm, public.can_fulfil_rewards() as can, public.is_admin() as admin"))[0];
    };
    expect(await ask(EMAIL[MANAGER]!)).toEqual({ rm: true, can: true, admin: false });
    expect(await ask(EMAIL[HEAD]!)).toEqual({ rm: false, can: true, admin: true });
    expect(await ask(EMAIL[MEMBER]!)).toEqual({ rm: false, can: false, admin: false });
    // A guest, someone who left: their role doesn't count (they can't even sign in).
    expect(await ask(EMAIL[GUEST_MANAGER]!)).toEqual({ rm: false, can: false, admin: false });
    expect(await ask(EMAIL[GONE_MANAGER]!)).toEqual({ rm: false, can: false, admin: false });
    await actAsAnon(db);
    await expect(rows("select public.is_rewards_manager()")).rejects.toThrow(/permission denied/);
    await expect(rows("select public.can_fulfil_rewards()")).rejects.toThrow(/permission denied/);
  });

  it("a rewards manager reads every request, the buying details, gift orders, direct gifts and every reward", async () => {
    await actAs(db, EMAIL[MANAGER]!);
    expect(ids(await rows("select id from public.redemptions where id in ($1, $2)", [R_MEMBER, R_OTHER]))).toEqual([R_MEMBER, R_OTHER]);
    expect(await rows("select prize_id, buy_url, regular_cost_cents from public.prize_sourcing where prize_id = $1", [LIVE])).toEqual([
      { prize_id: LIVE, buy_url: "https://shop.example.com/speaker", regular_cost_cents: 4500 },
    ]);
    expect(await rows("select order_number, actual_paid_cents from public.gift_orders where redemption_id = $1", [R_MEMBER])).toEqual([{ order_number: "ORD-1", actual_paid_cents: 4321 }]);
    expect(await rows("select prize_name from public.direct_gifts where person_id = $1", [OTHER])).toEqual([{ prize_name: "Live speaker" }]);
    expect(ids(await rows("select id from public.prizes where id in ($1, $2, $3)", [LIVE, DRAFT, ARCHIVED]))).toEqual([LIVE, DRAFT, ARCHIVED].sort());
    expect(await rows("select alt from public.prize_images where prize_id = $1", [DRAFT])).toEqual([{ alt: "Mug" }]);
    expect(await rows("select color from public.prize_variants where prize_id = $1", [DRAFT])).toEqual([{ color: "Black" }]);
    expect(await rows("select point_cost from public.prize_denominations where prize_id = $1", [ARCHIVED])).toEqual([{ point_cost: 250 }]);
  });

  it("…but not settings, anyone else's giving settings or ledger, and they can't write roles, requests, orders or rewards", async () => {
    await actAs(db, EMAIL[MANAGER]!);
    expect(await rows("select id from public.settings")).toEqual([]);
    expect((await rows<{ person_id: string }>("select person_id from public.people_giving_settings")).map((r) => r.person_id)).toEqual([MANAGER]);
    expect(await rows("select id from public.points_ledger where person_id <> $1", [MANAGER])).toEqual([]);
    // Roles: super admins and owners only (their own row included).
    expect((await db.query("update public.people_giving_settings set role = 'admin' where person_id = $1", [MANAGER])).affectedRows).toBe(0);
    expect((await db.query("update public.people_giving_settings set role = 'rewards_manager' where person_id = $1", [OTHER])).affectedRows).toBe(0);
    await expect(rows("insert into public.people_giving_settings (person_id, role) values ($1, 'admin')", [MEMBER])).rejects.toThrow(/row-level security|permission denied/);
    // Writes go through the service-role functions only.
    expect((await db.query("update public.redemptions set status = 'declined' where id = $1", [R_OTHER]).catch(() => ({ affectedRows: 0 }))).affectedRows ?? 0).toBe(0);
    await expect(rows("insert into public.gift_orders (redemption_id, order_number, actual_paid_cents, ordered_by) values ($1, 'X', 1, 'x')", [R_OTHER])).rejects.toThrow(/permission denied/);
    expect((await db.query("update public.prizes set name = 'Hacked' where id = $1", [LIVE])).affectedRows).toBe(0);
    expect((await db.query("update public.prize_sourcing set buy_url = 'https://evil.example.com' where prize_id = $1", [LIVE])).affectedRows).toBe(0);
    await expect(rows("select public.is_admin() as admin")).resolves.toEqual([{ admin: false }]);
    await actAsSuperuser(db);
    expect(await asSuper("select role from public.people_giving_settings where person_id = $1", [MANAGER])).toEqual([{ role: "rewards_manager" }]);
    expect(await asSuper("select name from public.prizes where id = $1", [LIVE])).toEqual([{ name: "Live speaker" }]);
    expect(await asSuper("select status from public.redemptions where id = $1", [R_OTHER])).toEqual([{ status: "requested" }]);
    expect(await asSuper("select buy_url from public.prize_sourcing where prize_id = $1", [LIVE])).toEqual([{ buy_url: "https://shop.example.com/speaker" }]);
  });

  it("a member still sees only their own requests and only shop rewards; no buying details, orders or direct gifts", async () => {
    await actAs(db, EMAIL[MEMBER]!);
    expect(ids(await rows("select id from public.redemptions"))).toEqual([R_MEMBER]);
    expect(await rows("select prize_id from public.prize_sourcing")).toEqual([]);
    expect(await rows("select id from public.gift_orders")).toEqual([]);
    expect(await rows("select id from public.direct_gifts")).toEqual([]);
    expect(ids(await rows("select id from public.prizes where id in ($1, $2, $3)", [LIVE, DRAFT, ARCHIVED]))).toEqual([LIVE]);
    expect(await rows("select alt from public.prize_images where prize_id = $1", [DRAFT])).toEqual([]);
    expect(await rows("select color from public.prize_variants where prize_id = $1", [DRAFT])).toEqual([]);
    expect(await rows("select point_cost from public.prize_denominations where prize_id = $1", [ARCHIVED])).toEqual([]);
    // A guest or someone who left with the role: nothing beyond a member (they can't sign in at all).
    await actAs(db, EMAIL[GONE_MANAGER]!);
    expect(await rows("select id from public.redemptions")).toEqual([]);
  });

  it("request notification settings: your own row (read, update), admins read all, nobody inserts or touches someone else's", async () => {
    await asService("insert into public.kudos_notification_prefs (person_id) values ($1) on conflict (person_id) do nothing", [MANAGER]);
    await actAs(db, EMAIL[MANAGER]!);
    expect(await rows("select person_id, request_slack, request_email from public.kudos_notification_prefs")).toEqual([{ person_id: MANAGER, request_slack: true, request_email: true }]);
    expect((await db.query("update public.kudos_notification_prefs set request_email = false where person_id = $1", [MANAGER])).affectedRows).toBe(1);
    expect((await db.query("update public.kudos_notification_prefs set request_slack = true where person_id = $1", [HEAD])).affectedRows).toBe(0);
    await expect(rows("update public.kudos_notification_prefs set person_id = $1 where person_id = $2", [HEAD, MANAGER])).rejects.toThrow(/permission denied/);
    await expect(rows("insert into public.kudos_notification_prefs (person_id) values ($1)", [MEMBER])).rejects.toThrow(/permission denied/);
    await expect(rows("delete from public.kudos_notification_prefs where person_id = $1", [MANAGER])).rejects.toThrow(/permission denied/);
    await actAs(db, EMAIL[HEAD]!);
    expect((await rows<{ person_id: string }>("select person_id from public.kudos_notification_prefs order by person_id")).map((r) => r.person_id)).toEqual([MANAGER, HEAD].sort());
    await actAs(db, EMAIL[MEMBER]!);
    expect(await rows("select person_id from public.kudos_notification_prefs")).toEqual([]);
    await actAsAnon(db);
    await expect(rows("select * from public.kudos_notification_prefs")).rejects.toThrow(/permission denied/);
    expect(await asSuper("select request_slack, request_email from public.kudos_notification_prefs where person_id = $1", [MANAGER])).toEqual([{ request_slack: true, request_email: false }]);
  });

  it("the reminder log: service role only; one claim per request and stage, a lease a cut-off run leaves runs out, a sent one is never claimed again", async () => {
    for (const email of [EMAIL[MANAGER]!, EMAIL[HEAD]!, PLACEHOLDER_OWNER_EMAILS[0]!]) {
      await actAs(db, email);
      await expect(rows("select * from public.kudos_request_reminders")).rejects.toThrow(/permission denied/);
      await expect(rows("insert into public.kudos_request_reminders (redemption_id, stage) values ($1, 'approved')", [R_MEMBER])).rejects.toThrow(/permission denied/);
      await expect(rows("select public.kudos_claim_request_reminder($1, 'approved')", [R_MEMBER])).rejects.toThrow(/permission denied/);
    }
    await actAsAnon(db);
    await expect(rows("select * from public.kudos_request_reminders")).rejects.toThrow(/permission denied/);
    await expect(rows("select public.kudos_claim_request_reminder($1, 'approved')", [R_MEMBER])).rejects.toThrow(/permission denied/);
    const claim = async () => (await asService<{ c: boolean }>("select public.kudos_claim_request_reminder($1, 'approved') as c", [R_MEMBER]))[0]!.c;
    expect(await claim()).toBe(true);
    // Held (a run is sending it): nobody else claims it.
    expect(await claim()).toBe(false);
    // A run cut off after its claim: once the 10-minute lease runs out, the next run claims it.
    await asSuper("update public.kudos_request_reminders set claimed_at = now() - interval '11 minutes' where redemption_id = $1 and stage = 'approved'", [R_MEMBER]);
    expect(await claim()).toBe(true);
    // Given back at once (it reached nobody): claimable again.
    await asService("update public.kudos_request_reminders set claimed_at = '-infinity' where redemption_id = $1 and stage = 'approved' and sent_at is null", [R_MEMBER]);
    expect(await claim()).toBe(true);
    // Sent: never claimed again, however old.
    await asService("update public.kudos_request_reminders set sent_at = now(), claimed_at = now() - interval '2 days' where redemption_id = $1 and stage = 'approved'", [R_MEMBER]);
    expect(await claim()).toBe(false);
    await expect(asService("select public.kudos_claim_request_reminder($1, 'delivered')", [R_MEMBER])).rejects.toThrow(/check/);
  });
});
