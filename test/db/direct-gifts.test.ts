import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

// Round 1: direct gifts on a real Postgres (PGlite). No points and no ledger entries; admin-only
// RLS; the recipient (and only the recipient) confirms the address; the order queue functions.

const MIGRATION = readMigrations().find((m) => m.file.includes("kudos_direct_gifts"))!;
const P = (n: number) => `83000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const PAT = P(1);
const SAM = P(2);
const BOT = P(3);
const PAT_EMAIL = "dg.pat@example.com";
const GIFT = "84000000-0000-4000-8000-000000000001";
const SHIRT = "84000000-0000-4000-8000-000000000002";
const CARD = "84000000-0000-4000-8000-000000000003";
const ADDRESS = { name: "Pat Example", line1: "1 Example Road", line2: null, city: "Sampletown", region: null, postal_code: "00001", country: "Example Country", phone: "+1 555 0100" };

type Gift = { id: string; status: string; ship_line1: string | null; sent_by: string; note: string | null };

describe("direct gifts migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("comes after the shelf seed and never touches the ledger or redemptions", () => {
    expect(MIGRATION.file).toBe("20261125000300_kudos_direct_gifts.sql");
    expect(sql).not.toMatch(/points_ledger|public\.redemptions\b/i);
    expect(sql).not.toMatch(/\bdelete\s+from\b|\bdrop\s+(table|column)\b/i);
  });

  it("every function is security definer, search_path '', service role only", () => {
    const fns = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)\(([\s\S]*?)\$\$/gi)];
    expect(fns.map((m) => m[1])).toEqual([
      "kudos_clean_address",
      "kudos_create_direct_gift",
      "kudos_confirm_direct_gift_address",
      "kudos_record_direct_gift_order",
      "kudos_ship_direct_gift",
      "kudos_finish_direct_gift",
    ]);
    for (const m of fns) {
      expect(m[2], m[1]).toMatch(/security\s+definer\s+set\s+search_path\s*=\s*''/i);
      expect(sql, m[1]).toMatch(new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${m[1]}\\([^)]*\\)\\s+from\\s+public,\\s*anon,\\s*authenticated`, "i"));
    }
  });
});

describe("direct gifts (PGlite)", () => {
  let db: PGlite;
  let ledgerBefore: number;

  async function svc<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      return await db.query<T>(text, params);
    } finally {
      await actAsSuperuser(db);
    }
  }
  const create = async (person: string, prize: string, shipping: unknown, key: string, note: string | null = null) =>
    (await svc<{ r: { created: boolean; gift: Gift } }>(
      "select public.kudos_create_direct_gift($1, $2, $3::jsonb, $4, 'head@example.com', null, $5) as r",
      [person, prize, shipping === null ? null : JSON.stringify(shipping), note, key],
    )).rows[0]!.r;
  const ledgerCount = async () => (await db.query<{ n: number }>("select count(*)::int as n from public.points_ledger")).rows[0]!.n;

  beforeAll(async () => {
    // As it was before 20261228000100 replaced these steps (that one's rules: order-tracking.test.ts).
    db = await createDatabase({ seed: true, before: "20261228000100_kudos_order_tracking.sql" });
    await db.query(
      `insert into public.people (id, email, display_name, is_active, is_bot) values
        ($1, $4, 'Pat', true, false), ($2, 'dg.sam@example.com', 'Sam', true, false), ($3, null, 'Robot', true, true)`,
      [PAT, SAM, BOT, PAT_EMAIL],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, point_cost, is_published) values
        ($1, 'premium_gift', 'premium_gifts', 'Speaker', 'Example Co', 1695, false),
        ($2, 'apparel', 'apparel', 'Team tee', null, 200, true)`,
      [GIFT, SHIRT],
    );
    await db.query(`insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee card', 'Example Coffee', true)`, [CARD]);
    await db.query(`insert into public.prize_sourcing (prize_id, regular_cost_cents, compare_coins) values ($1, 15824, 2750)`, [GIFT]);
    ledgerBefore = await ledgerCount();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("with an address it's ready to order; without one it waits; a repeat key returns the first", async () => {
    const ready = await create(PAT, GIFT, ADDRESS, "direct-gift-ready-0001", "Thanks for the launch");
    expect(ready).toMatchObject({ created: true, gift: { status: "to_order", ship_line1: "1 Example Road", sent_by: "head@example.com", note: "Thanks for the launch" } });
    expect((await create(PAT, GIFT, ADDRESS, "direct-gift-ready-0001")).created).toBe(false);
    const waiting = await create(PAT, GIFT, null, "direct-gift-wait-00001");
    expect(waiting.gift).toMatchObject({ status: "awaiting_address", ship_line1: null });
    // Drafts can be sent; gift cards, apparel (no size or colour on the form), bots and half addresses can't.
    await expect(create(PAT, CARD, null, "direct-gift-card-00001")).rejects.toThrow(/Direct gifts are premium gifts/);
    await expect(create(PAT, SHIRT, null, "direct-gift-tee-000001")).rejects.toThrow(/Direct gifts are premium gifts/);
    await expect(create(BOT, GIFT, null, "direct-gift-bot-000001")).rejects.toThrow(/active teammates/);
    await expect(create(PAT, GIFT, { ...ADDRESS, city: " " }, "direct-gift-half-00001")).rejects.toThrow(/whole address/);
    await expect(create(PAT, GIFT, null, "bad key")).rejects.toThrow(/out of date/);
  });

  it("spends no points and writes nothing to the ledger, from sending to delivery", async () => {
    const g = (await create(SAM, GIFT, ADDRESS, "direct-gift-flow-00001")).gift;
    await expect(svc("select public.kudos_ship_direct_gift($1, null, '1Z', 'UPS', 'head@example.com')", [g.id])).rejects.toThrow(/Only ordered gifts/);
    const ordered = (await svc<{ r: { ordered: boolean; recorded: boolean; gift: Gift; order: { actual_paid_cents: number; direct_gift_id: string; redemption_id: string | null } } }>(
      "select public.kudos_record_direct_gift_order($1, 'ORDER-9', 13995, 'head@example.com') as r",
      [g.id],
    )).rows[0]!.r;
    expect(ordered).toMatchObject({ ordered: true, recorded: true, gift: { status: "ordered" }, order: { actual_paid_cents: 13995, direct_gift_id: g.id, redemption_id: null } });
    // A second "Mark ordered" keeps the first order.
    expect((await svc<{ r: { ordered: boolean; recorded: boolean; order: { order_number: string } } }>("select public.kudos_record_direct_gift_order($1, 'ORDER-9B', 14000, 'head@example.com') as r", [g.id])).rows[0]!.r).toMatchObject({ ordered: false, recorded: false, order: { order_number: "ORDER-9" } });
    const shipped = (await svc<{ r: { shipped: boolean; gift: Gift & { tracking_number: string } } }>(
      "select public.kudos_ship_direct_gift($1, 'https://track.example.com/1Z', '1Z', 'UPS', 'head@example.com') as r",
      [g.id],
    )).rows[0]!.r;
    expect(shipped).toMatchObject({ shipped: true, gift: { status: "shipped", tracking_number: "1Z" } });
    await expect(svc("select public.kudos_finish_direct_gift($1, 'cancelled', 'head@example.com')", [g.id])).rejects.toThrow(/already ordered/);
    expect((await svc<{ r: { changed: boolean } }>("select public.kudos_finish_direct_gift($1, 'delivered', 'head@example.com') as r", [g.id])).rows[0]!.r.changed).toBe(true);
    expect(await ledgerCount()).toBe(ledgerBefore);
  });

  it("only the recipient confirms the address; then it's ready to order", async () => {
    const g = (await create(PAT, GIFT, null, "direct-gift-addr-00001")).gift;
    await expect(svc("select public.kudos_confirm_direct_gift_address($1, $2, $3::jsonb)", [g.id, SAM, JSON.stringify(ADDRESS)])).rejects.toThrow(/Only the person it's for/);
    await expect(svc("select public.kudos_confirm_direct_gift_address($1, $2, $3::jsonb)", [g.id, PAT, JSON.stringify({ ...ADDRESS, phone: "" })])).rejects.toThrow(/whole address/);
    await expect(svc("select public.kudos_record_direct_gift_order($1, 'X', 1, 'head@example.com')", [g.id])).rejects.toThrow(/can't be ordered yet/);
    const done = (await svc<{ r: { confirmed: boolean; gift: Gift } }>("select public.kudos_confirm_direct_gift_address($1, $2, $3::jsonb) as r", [g.id, PAT, JSON.stringify(ADDRESS)])).rows[0]!.r;
    expect(done).toMatchObject({ confirmed: true, gift: { status: "to_order", ship_line1: "1 Example Road" } });
    // Cancel before ordering.
    expect((await svc<{ r: { changed: boolean } }>("select public.kudos_finish_direct_gift($1, 'cancelled', 'head@example.com') as r", [g.id])).rows[0]!.r.changed).toBe(true);
    expect((await svc<{ r: { confirmed: boolean } }>("select public.kudos_confirm_direct_gift_address($1, $2, $3::jsonb) as r", [g.id, PAT, JSON.stringify(ADDRESS)])).rows[0]!.r.confirmed).toBe(false);
  });

  it("admins read direct gifts; members (even the recipient) and anon get nothing", async () => {
    const owner = (await db.query<{ email: string }>("select email from public.admin_allowlist limit 1")).rows[0]!.email;
    await actAs(db, owner);
    expect((await db.query("select * from public.direct_gifts")).rows.length).toBeGreaterThan(2);
    expect((await db.query("select * from public.gift_orders where direct_gift_id is not null")).rows.length).toBe(1);
    await expect(db.query("update public.direct_gifts set status = 'delivered'")).rejects.toThrow(/permission denied/);
    await actAs(db, PAT_EMAIL);
    expect((await db.query("select * from public.direct_gifts")).rows).toHaveLength(0);
    await expect(db.query("insert into public.direct_gifts (person_id, prize_id, prize_name, sent_by) values ($1, $2, 'x', 'me')", [PAT, GIFT])).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.kudos_confirm_direct_gift_address(gen_random_uuid(), $1, '{}'::jsonb)", [PAT])).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.kudos_create_direct_gift($1, $2, null, null, 'me', null, 'direct-gift-member-01')", [PAT, GIFT])).rejects.toThrow(/permission denied/);
    await actAsAnon(db);
    await expect(db.query("select * from public.direct_gifts")).rejects.toThrow(/permission denied/);
    await actAsSuperuser(db);
  });

  it("an order row belongs to exactly one request or direct gift", async () => {
    await actAsSuperuser(db);
    await expect(db.query("insert into public.gift_orders (order_number, actual_paid_cents, ordered_by) values ('X', 1, 'me')")).rejects.toThrow(/gift_orders_one_target_check/);
  });

  it("the migration is safe to run twice", async () => {
    await actAsSuperuser(db);
    await db.exec(MIGRATION.sql);
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.direct_gifts")).rows[0]!.n).toBeGreaterThan(2);
  });
});
