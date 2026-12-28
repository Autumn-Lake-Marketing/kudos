import type { PGlite } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPrivateAmazonLink } from "@/lib/premium/amazon";
import { firstNameOf } from "@/lib/premium/first-name";
import { DELIVERY_JSON, TOKEN } from "../delivery";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { ORDER_TRACKING_TABLES } from "./tables";

// 20261228000100_kudos_order_tracking.sql on a real Postgres (PGlite): delivery details, saved
// addresses, claims, purchases, tracking, status links, one DM per stage, and the closed older paths.
// Two connections at once: test/db-pg/order-tracking.test.ts.

const MIGRATIONS = readMigrations();
const FILE = "20261228000100_kudos_order_tracking.sql";
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;
const id = (n: number) => `8a000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PAT = id(1);
const SAM = id(2);
const RITA = id(3);
const HAL = id(4);
const EMAIL = { [PAT]: "ot.pat@example.com", [SAM]: "ot.sam@example.com", [RITA]: "ot.rita@example.com", [HAL]: "ot.hal@example.com" };
const GIFT = id(11);
const SALE = id(12);
const SHIRT = id(13);
const SHIRT_M = id(14);
const LUNCH = id(15);

const AMAZON_LINKS = [
  "https://www.amazon.com/gp/your-account/order-details?orderID=111-2223334-5556667",
  "https://www.amazon.com/your-orders",
  "https://www.amazon.co.uk/progress-tracker/package?orderId=1",
  "https://AMAZON.com./gp/css/order-history",
  "https://www.amazon.com/share/x?o=111%2D2223334%2D5556667",
  "https://track.amazon.com/t/111-2223334-5556667",
  "https://amzn.to/x?order_id=1",
  "https://someone@www.amazon.com/your-orders",
  "https://www.amazon.com/progress-tracker/package/share?x=1",
  "https://track.amazon.com/tracking/TBA1",
  "https://a.co/d/abc",
  "https://t.example.com/your-orders",
  "https://amazonia.example/111-2223334-5556667",
];
const FIRST_NAMES = [
  ["Dana Levi", "Dana"], ["Levi, Dana", "Dana"], ["Van Dyke, Dana Lee", "Dana"], ["Dana Levi, R.N.", "Dana"], ["Levi, Dana, RN", "Dana"], ["dana.levi", "dana"], ["dana_levi@example.com", "dana"],
  ["  Dana   Levi ", "Dana"], ["Dana", "Dana"], ["J. Levi", "J."], ["חנה כהן", "חנה"], ["Levi,", "Levi"], ["Nguyen, Do", "Do"], ["Kim, Pa", "Pa"],
] as const;

const FUNCTIONS = [
  "kudos_clean_delivery", "kudos_store_address", "kudos_save_my_address", "kudos_start_address_check", "kudos_open_claim", "kudos_claim_order", "kudos_release_order",
  "kudos_status_link", "kudos_first_name", "kudos_status_by_hash", "kudos_private_amazon_link", "kudos_claim_order_dm", "kudos_finish_order_dm", "transition_redemption", "kudos_record_purchase", "kudos_ship_order",
  "kudos_record_gift_order", "kudos_record_direct_gift_order", "kudos_ship_gift", "kudos_ship_direct_gift", "kudos_redemption_delivery_guard", "kudos_create_direct_gift",
  "kudos_confirm_gift_delivery", "kudos_confirm_direct_gift_address", "kudos_finish_direct_gift", "kudos_request_redemption", "kudos_place_redemption",
];

describe("order tracking migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the last migration before the store upgrade's, adds no rows by itself and drops no table or column", () => {
    expect(MIGRATIONS.at(-3)!.file).toBe(FILE);
    // Then the store upgrade build's two (product types, more starter shelf gifts).
    expect(MIGRATIONS.at(-2)!.file).toBe("20261229000100_kudos_product_types.sql");
    expect(MIGRATIONS.at(-1)!.file).toBe("20261229000200_kudos_starter_shelf_more.sql");
    expect(sql).not.toMatch(/\bdrop\s+(table|column|function)\b/i);
    // Every insert, update and delete is inside a function body.
    const outside = sql.replace(/\$\$[\s\S]*?\$\$/g, "");
    expect(outside).not.toMatch(/^\s*(insert\s+into|update\s+\w|delete\s+from|truncate)\b/im);
  });

  it("every function has search_path '' and none is for public, anon or authenticated", () => {
    const named = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)\(/gi)].map((m) => m[1]!);
    expect(new Set(named)).toEqual(new Set(FUNCTIONS));
    for (const name of FUNCTIONS) {
      const body = sql.slice(sql.search(new RegExp(`function\\s+public\\.${name}\\(`, "i")));
      expect(body.slice(0, body.indexOf("$$")), name).toMatch(/set\s+search_path\s*=\s*''/i);
      expect(sql, name).toMatch(new RegExp(`revoke\\s+(?:execute|all)\\s+on\\s+function\\s+public\\.${name}\\([^)]*\\)\\s+from\\s+public,\\s*anon,\\s*authenticated`, "i"));
    }
  });

  it("touches only Kudos tables", () => {
    const tables = new Set([...sql.matchAll(/\b(?:alter\s+table|create\s+table\s+if\s+not\s+exists|on\s+table)\s+public\.(\w+)/gi)].map((m) => m[1]!));
    expect([...tables].filter((t) => !["redemptions", "direct_gifts", "gift_orders", "prize_sourcing", ...ORDER_TRACKING_TABLES].includes(t))).toEqual([]);
  });
});

describe("order tracking (PGlite)", () => {
  let db: PGlite;
  let n = 0;

  async function svc<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      return (await db.query<T>(text, params)).rows;
    } finally {
      await actAsSuperuser(db);
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a function's jsonb answer
  const call = async (text: string, params: unknown[] = []): Promise<any> => (await svc<{ r: unknown }>(`select ${text} as r`, params))[0]!.r;
  const key = () => `order-tracking-${String((n += 1)).padStart(6, "0")}`;
  const place = (person: string, prize: string, patch: Record<string, unknown> = {}, options: { save?: boolean; key?: string; variant?: string | null } = {}) =>
    call("public.kudos_place_redemption($1, $2, null, $3, $4::jsonb, $5, null, null, $6)", [person, prize, options.variant ?? null, JSON.stringify({ ...DELIVERY_JSON, ...patch }), options.key ?? key(), options.save ?? false]);
  const approve = (r: string) => call("public.kudos_act_on_redemption($1, 'approve', 'ot.hal@example.com')", [r]);
  const claim = (kind: string, order: string, who = RITA) => call("public.kudos_claim_order($1, $2, $3, $4)", [kind, order, EMAIL[who], who]);
  const buy = (kind: string, order: string, paid = 3000, options: { who?: string; ok?: boolean; number?: string; retailer?: string; token?: string } = {}) =>
    call("public.kudos_record_purchase($1, $2, $3, $4, $5, $6, $7, $8)", [kind, order, options.retailer ?? "Corner Shop", options.number ?? "PRIVATE-77", paid, options.ok ?? false, options.token ?? TOKEN((n += 1)), EMAIL[options.who ?? RITA]]);
  const ship = (kind: string, order: string, carrier: string | null, number: string | null, url: string | null) => call("public.kudos_ship_order($1, $2, $3, $4, $5, 'ot.rita@example.com')", [kind, order, carrier, number, url]);
  const deliver = (order: string) => svc("select * from public.transition_redemption($1, 'delivered', 'ot.rita@example.com', null, null, null, null)", [order]);
  /** An approved request for the $37.50 (375 point) tumbler. Older than a minute, so another can follow. */
  async function approved(person = PAT, prize = GIFT, variant: string | null = null): Promise<string> {
    const { redemption } = await place(person, prize, {}, { variant });
    await approve(redemption.id);
    await db.query("update public.redemptions set requested_at = now() - interval '1 hour' where id = $1", [redemption.id]);
    return redemption.id;
  }
  const gift = async (shipping: unknown = DELIVERY_JSON) =>
    (await call("public.kudos_create_direct_gift($1, $2, $3::jsonb, null, 'ot.hal@example.com', null, $4)", [PAT, SALE, shipping === null ? null : JSON.stringify(shipping), key()])).gift.id as string;
  const spends = async (order: string) => (await svc<{ c: number }>("select count(*)::int as c from public.points_ledger where redemption_id = $1 and kind = 'spend'", [order]))[0]!.c;

  beforeAll(async () => {
    db = await createDatabase();
    for (const [person, email] of Object.entries(EMAIL)) await db.query("insert into public.people (id, email, display_name, real_name) values ($1, $2, 'Pat', 'Pat Private')", [person, email]);
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'rewards_manager'), ($2, 'admin')", [RITA, HAL]);
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, point_cost, sale_point_cost, is_published) values
        ($1, 'premium_gift', 'premium_gifts', 'Tumbler', 'Example Co', 300, null, true), ($2, 'premium_gift', 'premium_gifts', 'Speaker', 'Example Co', 500, 400, true),
        ($3, 'apparel', 'apparel', 'Team tee', null, 200, null, true), ($4, 'custom', 'experiences', 'Team lunch', null, 100, null, true)`,
      [GIFT, SALE, SHIRT, LUNCH],
    );
    await db.query("insert into public.prize_variants (id, prize_id, size, color, stock) values ($1, $2, 'M', 'Navy', 500)", [SHIRT_M, SHIRT]);
    await db.query("insert into public.points_ledger (kind, person_id, amount, reason, created_by) select 'adjust', p, 90000, 'Test balance', 't' from unnest($1::uuid[]) p", [[PAT, SAM]]);
  }, 60_000);
  afterAll(async () => {
    await db?.close();
  });
  beforeEach(async () => {
    await actAsSuperuser(db);
    await db.exec("delete from public.kudos_saved_addresses; delete from public.kudos_address_checks; update public.redemptions set requested_at = now() - interval '1 hour'");
  });

  describe("delivery details", () => {
    it("cleans a whole set: phone as +1 and ten digits, state in capitals, no hours for a home", async () => {
      const clean = await call("public.kudos_clean_delivery($1::jsonb)", [JSON.stringify({ ...DELIVERY_JSON, phone: "(212) 555-0123", region: "ny", postal_code: "01234", business_hours: "9-5" })]);
      expect(clean).toMatchObject({ phone: "+12125550123", region: "NY", postal_code: "01234", business_hours: null, country: "United States" });
    });

    it.each([
      [{ name: "Prince" }, /full name/],
      [{ phone: "555-0100" }, /10-digit/],
      [{ phone: "112 555 0123" }, /10-digit/],
      [{ phone: "212 155 0123" }, /10-digit/],
      [{ line1: "12345" }, /street address/],
      [{ line1: "1 Main\u0007 St" }, /character/],
      [{ no_unit: false }, /apartment, suite or unit/],
      [{ city: " " }, /city/],
      [{ region: "ZZ" }, /state/],
      [{ region: "PR" }, /state/],
      [{ postal_code: "1234" }, /ZIP/],
      [{ postal_code: "12345-67" }, /ZIP/],
      [{ country: "Example Country" }, /United States/],
      [{ address_type: null }, /home or a business/],
      [{ address_type: "business" }, /business hours/],
      [{ leave_at: "" }, /leave the package/],
      [{ validation: null }, /Review the address/],
      [{ gate_code: "9".repeat(41) }, /too long/],
    ])("refuses %j, and holds no points", async (patch, message) => {
      const before = (await svc<{ c: number }>("select count(*)::int as c from public.points_ledger"))[0]!.c;
      await expect(place(PAT, GIFT, patch)).rejects.toThrow(message);
      expect((await svc<{ c: number }>("select count(*)::int as c from public.points_ledger"))[0]!.c).toBe(before);
      expect(await svc("select 1 from public.kudos_saved_addresses")).toHaveLength(0);
    });

    it("is priced at the sale while it's on; a decline or a cancel gives the points and the size back", async () => {
      const left = async () => (await svc<{ a: number }>("select public.points_available($1) as a", [SAM]))[0]!.a;
      const stock = async () => (await svc<{ stock: number }>("select stock from public.prize_variants where id = $1", [SHIRT_M]))[0]!.stock;
      const start = [await left(), await stock()];
      const { redemption } = await place(SAM, SALE);
      expect(redemption.points).toBe(400);
      expect(await left()).toBe(start[0]! - 400);
      await approve(redemption.id);
      await svc("select * from public.transition_redemption($1, 'declined', 'x', null, null, null, null)", [redemption.id]);
      const tee = (await place(SAM, SHIRT, {}, { variant: SHIRT_M })).redemption;
      expect(await stock()).toBe(start[1]! - 1);
      expect((await call("public.kudos_cancel_redemption_for($1, $2)", [tee.id, SAM])).cancelled).toBe(true);
      expect([await left(), await stock()]).toEqual(start);
    });

    it("a prize we don't ship needs none; the older checkout functions can't order something we ship", async () => {
      const { redemption, address_saved } = await call("public.kudos_place_redemption($1, $2, null, null, null, $3, null, null, true)", [PAT, LUNCH, key()]);
      expect([redemption.status, address_saved]).toEqual(["requested", false]);
      const old = { name: "Pat Private", line1: "1 Example Street", city: "Town", postal_code: "1", country: "X", phone: "123456" };
      await expect(svc("select * from public.request_redemption($1, $2, null, null, $3::jsonb)", [SAM, GIFT, JSON.stringify(old)])).rejects.toThrow(/shipping address is required/);
      await expect(svc("select public.kudos_request_redemption($1, $2, null, null, $3::jsonb, $4)", [SAM, GIFT, JSON.stringify(old), key()])).rejects.toThrow();
    });
  });

  describe("saved addresses", () => {
    const saved = async (person = PAT) => (await svc<{ ship_line1: string; ship_gate_code: string | null }>("select * from public.kudos_saved_addresses where person_id = $1", [person]))[0];

    it("the first order saves it; a later one only when asked; a repeat of the same checkout never does", async () => {
      const first = key();
      expect((await place(PAT, GIFT, { gate_code: "4521" }, { key: first })).address_saved).toBe(true);
      expect(await saved()).toMatchObject({ ship_line1: "9 Example Street", ship_gate_code: "4521" });
      const again = await place(PAT, GIFT, { line1: "1 Other Road" }, { key: first, save: true });
      expect([again.created, again.address_saved]).toEqual([false, false]);
      await db.exec("update public.redemptions set requested_at = now() - interval '1 hour'");
      expect((await place(PAT, GIFT, { line1: "2 Other Road" })).address_saved).toBe(false);
      expect((await saved())!.ship_line1).toBe("9 Example Street");
      await db.exec("update public.redemptions set requested_at = now() - interval '1 hour'");
      const { redemption } = await place(PAT, GIFT, { line1: "3 Other Road" }, { save: true });
      expect((await saved())!.ship_line1).toBe("3 Other Road");
      // A later edit leaves the order's own copy alone.
      await call("public.kudos_save_my_address($1, $2::jsonb)", [PAT, JSON.stringify({ ...DELIVERY_JSON, line1: "4 New Road" })]);
      expect((await svc<{ ship_line1: string }>("select ship_line1 from public.redemptions where id = $1", [redemption.id]))[0]!.ship_line1).toBe("3 Other Road");
    });

    it("a refused checkout saves nothing", async () => {
      await expect(place(HAL, GIFT)).rejects.toThrow(/Not enough points/);
      expect(await saved(HAL)).toBeUndefined();
    });

    it("read by the person and admins only; nobody signed in writes it", async () => {
      await call("public.kudos_save_my_address($1, $2::jsonb)", [PAT, JSON.stringify(DELIVERY_JSON)]);
      const seen = async (person: string) => {
        await actAs(db, EMAIL[person]!);
        return (await db.query("select * from public.kudos_saved_addresses")).rows.length;
      };
      expect(await seen(PAT)).toBe(1);
      expect(await seen(HAL)).toBe(1);
      expect(await seen(SAM)).toBe(0);
      expect(await seen(RITA)).toBe(0);
      for (const person of [PAT, HAL]) {
        await actAs(db, EMAIL[person]!);
        await expect(db.query("update public.kudos_saved_addresses set ship_line1 = 'x'")).rejects.toThrow(/permission denied/);
        await expect(db.query("select public.kudos_save_my_address($1, '{}'::jsonb)", [PAT])).rejects.toThrow(/permission denied/);
      }
      await actAsAnon(db);
      await expect(db.query("select * from public.kudos_saved_addresses")).rejects.toThrow(/permission denied/);
    });
  });

  describe("claims and purchases", () => {
    it("one claim at a time; the second is told who has it; the claimant can click again", async () => {
      const order = await approved();
      expect(await claim("request", order)).toMatchObject({ claimed: true, claim: { claimed_by: "ot.rita@example.com" } });
      expect((await claim("request", order)).claimed).toBe(true);
      expect(await claim("request", order, HAL)).toMatchObject({ claimed: false, claim: { claimed_by: "ot.rita@example.com" } });
      await expect(buy("request", order, 3000, { who: HAL })).rejects.toThrow(/ot.rita@example.com claimed it/);
    });

    it("nothing is bought without a claim, and the purchase needs its store and order number", async () => {
      const order = await approved();
      await expect(buy("request", order)).rejects.toThrow(/Claim it first/);
      await claim("request", order);
      await expect(buy("request", order, 3000, { retailer: " " })).rejects.toThrow(/store/);
      await expect(buy("request", order, 3000, { number: "" })).rejects.toThrow(/order number/);
      expect(await spends(order)).toBe(0);
      expect(await buy("request", order)).toMatchObject({ ordered: true, recorded: true, order: { retailer: "Corner Shop", points_value_cents: 3000, over_price_ack_by: null }, row: { status: "ordered" } });
      expect(await buy("request", order, 9999, { number: "SECOND", ok: true })).toMatchObject({ recorded: false, order: { order_number: "PRIVATE-77" } });
      expect(await spends(order)).toBe(1);
      await expect(claim("request", order, HAL)).rejects.toThrow(/already been bought/);
    });

    it("300 points are worth $30.00: that's fine, $30.01 warns by a cent and can be acknowledged", async () => {
      const order = await approved();
      await claim("request", order);
      // Today's catalogue price doesn't matter: the order's own points do.
      await db.query("update public.prizes set point_cost = 9000 where id = $1", [GIFT]);
      expect(await buy("request", order, 3001)).toMatchObject({ recorded: false, over_cents: 1, value_cents: 3000 });
      expect(await spends(order)).toBe(0);
      expect(await buy("request", order, 3001, { ok: true })).toMatchObject({ recorded: true, order: { over_price_ack_by: "ot.rita@example.com" }, row: { points: 300 } });
      await db.query("update public.prizes set point_cost = 300 where id = $1", [GIFT]);
      expect(await spends(order)).toBe(1);
    });

    it("a direct gift compares with the gift's points now (its sale while it's on) and spends none", async () => {
      const g = await gift();
      await claim("direct", g);
      expect(await buy("direct", g, 4001)).toMatchObject({ recorded: false, over_cents: 1, value_cents: 4000 });
      expect(await buy("direct", g, 4000)).toMatchObject({ ordered: true, row: { status: "ordered" } });
    });

    it("released only by the claimant or a full admin, after saying nothing was bought", async () => {
      const order = await approved();
      const release = (who: string, admin: boolean, nothing = true) => call("public.kudos_release_order('request', $1, $2, $3, $4)", [order, EMAIL[who], admin, nothing]);
      await claim("request", order);
      await expect(release(RITA, false, false)).rejects.toThrow(/nothing was bought/);
      await expect(release(SAM, false)).rejects.toThrow(/Only ot.rita@example.com or an admin/);
      expect(await release(HAL, true)).toEqual({ released: true });
      expect(await release(HAL, true)).toEqual({ released: false });
      expect((await claim("request", order, HAL)).claimed).toBe(true);
      await buy("request", order, 100, { who: HAL });
      await expect(release(HAL, true)).rejects.toThrow(/already been bought/);
    });

    it("while it's claimed it can't be declined, cancelled or sent somewhere else", async () => {
      const order = await approved();
      const decline = () => svc("select * from public.transition_redemption($1, 'declined', 'x', null, null, null, null)", [order]);
      await claim("request", order);
      await expect(decline()).rejects.toThrow(/claimed in the Order queue/);
      await call("public.kudos_release_order('request', $1, 'ot.rita@example.com', false, true)", [order]);
      await decline();

      await db.exec("delete from public.kudos_saved_addresses");
      const g = await gift(null);
      const confirm = (line1: string) => call("public.kudos_confirm_gift_delivery($1, $2, $3::jsonb, false)", [g, PAT, JSON.stringify({ ...DELIVERY_JSON, line1 })]);
      await expect(claim("direct", g)).rejects.toThrow(/awaiting address/);
      expect(await confirm("1 First Street")).toMatchObject({ confirmed: true, saved: true });
      await claim("direct", g);
      expect(await confirm("2 Second Street")).toMatchObject({ confirmed: false, gift: { ship_line1: "1 First Street" } });
      await expect(call("public.kudos_finish_direct_gift($1, 'cancelled', 'x')", [g])).rejects.toThrow(/is buying it/);
    });

    it("the older functions and a bare status change can't get around it", async () => {
      const order = await approved();
      const shirt = await approved(SAM, SHIRT, SHIRT_M);
      const move = (o: string, to: string) => svc("select * from public.transition_redemption($1, $2, 'x', null, 'https://t.example.com/1', null, null)", [o, to]);
      for (const o of [order, shirt]) await expect(move(o, "ordered")).rejects.toThrow(/Claim it in the Order queue/);
      await expect(call("public.kudos_record_gift_order($1, 'A', 1, 'x')", [order])).rejects.toThrow(/Reload the Order queue/);
      await expect(call("public.kudos_ship_gift($1, 'https://t.example.com/1', null, null, 'x')", [order])).rejects.toThrow(/Reload the Order queue/);
      await claim("request", order);
      await expect(move(order, "ordered")).rejects.toThrow(/Claim it in the Order queue/);
      await buy("request", order);
      await expect(move(order, "shipped")).rejects.toThrow(/carrier and the tracking/);
      await expect(move(order, "delivered")).rejects.toThrow(/Mark it shipped/);
    });

    it("a shirt marked ordered before claims existed can still be claimed, recorded and shipped, with no second spend", async () => {
      const shirt = await approved(SAM, SHIRT, SHIRT_M);
      await db.query("update public.redemptions set status = 'ordered', ordered_at = now() where id = $1", [shirt]);
      await db.query("insert into public.points_ledger (kind, person_id, amount, redemption_id) values ('spend', $1, 200, $2)", [SAM, shirt]);
      await claim("request", shirt);
      expect(await buy("request", shirt, 1500)).toMatchObject({ ordered: false, recorded: true });
      expect((await ship("request", shirt, "UPS", "1Z999", null)).shipped).toBe(true);
      expect(await spends(shirt)).toBe(1);
    });

    it("rewards managers read claims; members and visitors don't", async () => {
      await claim("request", await approved());
      for (const [who, sees] of [[RITA, true], [HAL, true], [PAT, false]] as const) {
        await actAs(db, EMAIL[who]!);
        expect((await db.query("select * from public.kudos_order_claims")).rows.length > 0).toBe(sees);
        await expect(db.query("delete from public.kudos_order_claims")).rejects.toThrow(/permission denied/);
      }
    });

    it("a backup link is another https store, never Amazon", async () => {
      await db.query("insert into public.prize_sourcing (prize_id) values ($1) on conflict do nothing", [GIFT]);
      await actAs(db, EMAIL[HAL]!);
      const set = (url: string | null) => db.query("update public.prize_sourcing set backup_buy_url = $1 where prize_id = $2", [url, GIFT]);
      await set("https://shop.example.com/amazon.com-style");
      await set("https://amazonia.example.com/x");
      await set(null);
      for (const url of ["http://shop.example.com", "https://www.amazon.com/dp/1", "https://AMAZON.co.uk/x", "https://amzn.to/1", "https://a.co/d/1", "https://amazon.com./x", "https://x@amazon.com/"]) await expect(set(url), url).rejects.toThrow(/prize_sourcing_backup_check/);
    });
  });

  describe("tracking and the status page", () => {
    const hash = (token: string) => createHash("sha256").update(token).digest("hex");
    const status = (token: string) => call("public.kudos_status_by_hash($1)", [hash(token)]);
    const link = (order: string, token: string, replace = false, person: string | null = null) => call("public.kudos_status_link('request', $1, $2, $3, $4)", [order, token, replace, person]);
    async function bought() {
      const order = await approved();
      const token = TOKEN((n += 1));
      await claim("request", order);
      await buy("request", order, 2500, { token });
      return { order, token };
    }

    it("shows a first name, the item, the dates and the tracking, and nothing else", async () => {
      const { order, token } = await bought();
      expect(await status(token)).toEqual({ first_name: "Pat", item: "Tumbler", ordered_at: expect.any(String), shipped_at: null, delivered_at: null, tracking_url: null, tracking_number: null, tracking_carrier: null });
      await ship("request", order, "UPS", "1Z999", null);
      expect(await status(token)).toMatchObject({ shipped_at: expect.any(String), tracking_number: "1Z999", tracking_carrier: "UPS" });
      await deliver(order);
      expect(await status(token)).toMatchObject({ delivered_at: expect.any(String) });
      expect(JSON.stringify(await status(token))).not.toMatch(/Private|Example Street|PRIVATE-77|2500|@/);
    });

    it("needs a carrier, and a link for Amazon and others; never the store's order number", async () => {
      const { order } = await bought();
      await expect(ship("request", order, null, "1Z999", null)).rejects.toThrow(/carrier/);
      await expect(ship("request", order, "UPS", null, null)).rejects.toThrow(/number or a tracking link/);
      for (const c of ["Amazon", "Other"]) await expect(ship("request", order, c, "TBA1234", null)).rejects.toThrow(/anyone can open/);
      await expect(ship("request", order, "Other", null, "http://t.example.com/1")).rejects.toThrow(/https/);
      await expect(ship("request", order, "Other", null, "javascript:alert(1)")).rejects.toThrow(/https/);
      await expect(ship("request", order, "Other", null, "https://shop.example.com/orders/private-77")).rejects.toThrow(/order number/);
    });

    it("a correction replaces the carrier, number and link as a set", async () => {
      const { order } = await bought();
      expect((await ship("request", order, "Other", "OLD123", "https://t.example.com/old")).shipped).toBe(true);
      const fixed = await ship("request", order, "USPS", "9400 1000", null);
      expect(fixed.shipped).toBe(false);
      expect(fixed.row).toMatchObject({ status: "shipped", tracking_carrier: "USPS", tracking_number: "9400 1000", tracking_url: null });
    });

    it("an older, never checked link stays off the public page until the tracking is replaced", async () => {
      const { order, token } = await bought();
      await db.query("update public.redemptions set status = 'shipped', shipped_at = now(), tracking_url = 'https://www.amazon.com/gp/your-account/order-details?orderID=111-2223334-5556667', tracking_carrier = 'ups', tracking_number = '1Z999' where id = $1", [order]);
      expect(await status(token)).toMatchObject({ tracking_url: null, tracking_number: "1Z999" });
      await ship("request", order, "Other", null, "https://t.example.com/ok");
      expect(await status(token)).toMatchObject({ tracking_url: "https://t.example.com/ok" });
    });

    it("a status change never sets the tracking of something we ship; the queue ships nothing else", async () => {
      const { order } = await bought();
      await ship("request", order, "UPS", "1Z999", null);
      const [row] = await svc<{ tracking_url: string | null }>("select * from public.transition_redemption($1, 'delivered', 'x', null, 'https://www.amazon.com/your-orders', null, null)", [order]);
      expect(row!.tracking_url).toBeNull();
      const lunch = (await call("public.kudos_place_redemption($1, $2, null, null, null, $3, null, null, true)", [PAT, LUNCH, key()])).redemption.id;
      await db.query("update public.redemptions set status = 'ordered', ordered_at = now() where id = $1", [lunch]);
      await expect(ship("request", lunch, "UPS", "1Z999", null)).rejects.toThrow(/Only premium gifts and apparel/);
    });

    it("private Amazon pages and first names: the same answers as the app's", async () => {
      for (const url of AMAZON_LINKS) expect(await call("public.kudos_private_amazon_link($1)", [url]), url).toBe(isPrivateAmazonLink(url));
      expect(AMAZON_LINKS.filter(isPrivateAmazonLink).length).toBeGreaterThan(5);
      const { order } = await bought();
      await expect(ship("request", order, "Amazon", null, AMAZON_LINKS[0]!)).rejects.toThrow(/private Amazon page/);
      for (const [name, first] of FIRST_NAMES) expect([await call("public.kudos_first_name($1)", [name]), firstNameOf(name)], name).toEqual([first, first]);
    });

    it("one link for the whole order; replacing it ends the old one; only the recipient's own id works", async () => {
      const { order, token } = await bought();
      const next = TOKEN((n += 1));
      expect(await link(order, next)).toBe(token);
      expect(await link(order, next, true, SAM)).toBeNull();
      expect(await status(token)).not.toBeNull();
      expect(await link(order, next, true, PAT)).toBe(next);
      expect(await status(token)).toBeNull();
      expect(await status(next)).not.toBeNull();
      expect(await status("nope")).toBeNull();
    });

    it("ends 90 days after delivery, for good; an order not placed yet has none", async () => {
      const waiting = await approved();
      expect(await link(waiting, TOKEN((n += 1)))).toBeNull();
      const { order, token } = await bought();
      await ship("request", order, "UPS", "1Z999", null);
      await deliver(order);
      await db.query("update public.redemptions set delivered_at = now() - interval '89 days' where id = $1", [order]);
      expect(await status(token)).not.toBeNull();
      await db.query("update public.redemptions set delivered_at = now() - interval '91 days' where id = $1", [order]);
      expect(await status(token)).toBeNull();
      expect(await link(order, TOKEN((n += 1)), true)).toBeNull();
    });

    it("each stage's DM is taken once; a failed one can be tried again, a sent one never", async () => {
      const { order } = await bought();
      const take = (retry = false) => call("public.kudos_claim_order_dm('request', $1, 'ordered', $2)", [order, retry]);
      const first = await take();
      expect(first).toEqual(expect.any(String));
      expect(await take()).toBeNull();
      expect(await take(true)).toBeNull();
      await call("public.kudos_finish_order_dm($1, 'Slack refused it.')", [first]);
      expect(await take()).toBeNull();
      const second = await take(true);
      expect(second).not.toBe(first);
      // The first attempt can't end the second one's turn.
      expect(await call("public.kudos_finish_order_dm($1, null)", [first])).toBe(false);
      expect(await call("public.kudos_finish_order_dm($1, null)", [second])).toBe(true);
      expect(await take(true)).toBeNull();
    });

    it("a DM is due from the moment of its stage, so one nobody sent can be sent later; never for a stage it didn't reach", async () => {
      const { order } = await bought();
      const take = (stage: string, retry: boolean) => call("public.kudos_claim_order_dm('request', $1, $2, $3)", [order, stage, retry]);
      expect(await svc("select stage, attempt, sent_at from public.kudos_order_dms where redemption_id = $1", [order])).toEqual([{ stage: "ordered", attempt: null, sent_at: null }]);
      for (const retry of [false, true]) expect(await take("shipped", retry)).toBeNull();
      // The server that marked it ordered died before sending: the order moves on, and 5 minutes later it can be sent.
      await ship("request", order, "UPS", "1Z999", null);
      expect(await take("ordered", true)).toBeNull();
      await db.query("update public.kudos_order_dms set claimed_at = now() - interval '6 minutes' where redemption_id = $1", [order]);
      expect(await take("ordered", true)).toEqual(expect.any(String));
      expect(await take("shipped", false)).toEqual(expect.any(String));

      const present = await gift();
      await claim("direct", present);
      await buy("direct", present, 2500);
      await ship("direct", present, "UPS", "1Z999", null);
      await call("public.kudos_finish_direct_gift($1, 'delivered', 'x')", [present]);
      expect((await svc<{ stage: string }>("select stage from public.kudos_order_dms where direct_gift_id = $1 order by stage", [present])).map((d) => d.stage)).toEqual(["delivered", "ordered", "shipped"]);
    });

    it("links, DM records and address checks are for the server only", async () => {
      await bought();
      for (const who of [PAT, RITA, HAL]) {
        await actAs(db, EMAIL[who]!);
        for (const t of ["kudos_status_links", "kudos_order_dms", "kudos_address_checks"]) await expect(db.query(`select * from public.${t}`), t).rejects.toThrow(/permission denied/);
        await expect(db.query("select public.kudos_status_by_hash('x')")).rejects.toThrow(/permission denied/);
      }
    });
  });

  it("an address check counts Google lookups per person", async () => {
    const start = (who: string, google = true) => call("public.kudos_start_address_check($1, $2, 2, 3)", [who, google]);
    expect([(await start("person:a")).google, (await start("person:a", false)).google, (await start("person:a")).google, (await start("person:a")).google]).toEqual([true, false, true, false]);
    expect((await start("person:b")).google).toBe(true);
    await db.exec("update public.kudos_address_checks set created_at = now() - interval '2 minutes'");
    expect([(await start("person:a")).google, (await start("person:a")).google]).toEqual([true, false]);
  });
});

describe("on a database with older orders", () => {
  it("applies twice, changes no row, and they can still be fulfilled", async () => {
    const db = await createDatabase({ seed: true, before: FILE });
    const rows = async (t: string) => (await db.query<{ j: Record<string, unknown> }>(`select to_jsonb(x) as j from public.${t} x order by x.id`)).rows.map((r) => r.j);
    const before = { redemptions: await rows("redemptions"), ledger: await rows("points_ledger") };
    expect(before.redemptions.some((r) => r.ship_line1)).toBe(true);
    await db.exec(MIGRATION.sql);
    await db.exec(MIGRATION.sql);
    const after = await rows("redemptions");
    after.forEach((r, i) => expect(r).toMatchObject(before.redemptions[i]!));
    expect(after.filter((r) => r.ship_validation !== null)).toEqual([]);
    expect(await rows("points_ledger")).toEqual(before.ledger);
    expect((await db.query("select 1 from public.kudos_saved_addresses")).rows).toHaveLength(0);
    const old = after.find((r) => r.ship_line1 && r.status === "shipped");
    if (old) {
      await db.exec("set role service_role");
      // Its tracking can be corrected, and it gets a status link on demand, with no purchase on file.
      await db.query("select public.kudos_ship_order('request', $1, 'USPS', '9400 1000', null, 'x')", [old.id]);
      expect((await db.query<{ t: string }>("select public.kudos_status_link('request', $1, $2, false) as t", [old.id, TOKEN(1)])).rows[0]!.t).toBe(TOKEN(1));
      // No DM is owed for the stages it reached before this; delivering it now owes one.
      expect((await db.query("select 1 from public.kudos_order_dms")).rows).toHaveLength(0);
      await db.query("select * from public.transition_redemption($1, 'delivered', 'x', null, null, null, null)", [old.id]);
      expect((await db.query("select stage from public.kudos_order_dms")).rows).toEqual([{ stage: "delivered" }]);
    }
    expect(old).toBeDefined();
    await db.close();
  }, 60_000);
});
