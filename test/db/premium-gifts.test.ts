import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { PREMIUM_ADMIN_TABLES } from "./tables";

// Round 1: the premium gift shelf. Admin-only buying data behind RLS, the points rule, price
// checks, reviews, the premium checkout and the order queue functions, on a real Postgres (PGlite).

const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file.includes("kudos_premium_gifts"))!;

const P = (n: number) => `81000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const MEMBER = P(1);
const HEAD = P(2); // admin role (not super)
const BOSS = P(3); // super admin role
const MEMBER_EMAIL = "pg.member@example.com";
const HEAD_EMAIL = "pg.head@example.com";
const BOSS_EMAIL = "pg.boss@example.com";
const GIFT = "82000000-0000-4000-8000-000000000001";
const SALE_GIFT = "82000000-0000-4000-8000-000000000002";
const HIDDEN_GIFT = "82000000-0000-4000-8000-000000000003";

const ADDRESS = {
  name: "Pat Example",
  line1: "1 Example Road",
  line2: null,
  city: "Sampletown",
  region: null,
  postal_code: "00001",
  country: "Example Country",
  phone: "+1 555 0100",
};

describe("premium gifts migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is a dated kudos_ migration after super give", () => {
    expect(MIGRATION.file).toBe("20261125000100_kudos_premium_gifts.sql");
    const files = MIGRATIONS.map((m) => m.file);
    expect(files.indexOf(MIGRATION.file)).toBeGreaterThan(files.indexOf("20261123000100_kudos_super_give.sql"));
  });

  it("every new function is security definer with an empty search_path and no grant to anon or members", () => {
    const fns = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)\(([\s\S]*?)\$\$([\s\S]*?)\$\$;/gi)];
    const names = fns.map((m) => m[1]!);
    for (const fn of ["kudos_points_for_cost", "kudos_record_price_check", "kudos_decide_price_review", "kudos_set_gift_points", "kudos_set_regular_cost", "kudos_record_gift_order", "kudos_ship_gift", "kudos_request_redemption", "kudos_append_only"]) {
      expect(names).toContain(fn);
      const m = fns.find((f) => f[1] === fn)!;
      expect(m[2], fn).toMatch(/security\s+definer\s+set\s+search_path\s*=\s*''/i);
      expect(sql, fn).toMatch(new RegExp(`revoke\\s+(execute|all)\\s+on\\s+function\\s+public\\.${fn}\\([^)]*\\)\\s+from\\s+public,\\s*anon,\\s*authenticated`, "i"));
      expect(sql, fn).not.toMatch(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\([^)]*\\)\\s+to\\s+[^;]*(anon|authenticated)`, "i"));
    }
  });

  it("never deletes rows or drops tables or columns, and doesn't touch the ledger", () => {
    expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\s+(table\s+)?public\b|\bdrop\s+(table|column)\b/i);
    expect(sql).not.toMatch(/update\s+public\.points_ledger/i);
  });

  it("revokes anon from every admin-only table (in the round 1 migrations)", () => {
    const round1 = MIGRATIONS.filter((m) => m.file.startsWith("20261125")).map((m) => stripComments(m.sql)).join("\n");
    for (const t of PREMIUM_ADMIN_TABLES) expect(round1).toMatch(new RegExp(`revoke\\s+all\\s+on\\s+table\\s+public\\.${t}\\s+from\\s+anon`, "i"));
  });
});

describe("premium gift shelf (PGlite)", () => {
  let db: PGlite;
  let ownerEmail: string;

  async function svc<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      return await db.query<T>(text, params);
    } finally {
      await actAsSuperuser(db);
    }
  }

  async function asSuper<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    return db.query<T>(text, params);
  }

  const points = async (person: string) =>
    (await svc<{ n: number }>("select public.points_available($1) as n", [person])).rows[0]!.n;

  async function checkout(prize: string, shipping: unknown, key: string) {
    const res = await svc<{ r: { created: boolean; redemption: { id: string; points: number; ship_line1: string | null } } }>(
      "select public.kudos_request_redemption($1, $2, null, null, $3::jsonb, $4) as r",
      [MEMBER, prize, shipping === null ? null : JSON.stringify(shipping), key],
    );
    return res.rows[0]!.r;
  }

  beforeAll(async () => {
    // As it was before 20261228000100 replaced these steps (that one's rules: order-tracking.test.ts).
    db = await createDatabase({ seed: true, before: "20261228000100_kudos_order_tracking.sql" });
    ownerEmail = (await db.query<{ email: string }>("select email from public.admin_allowlist order by email limit 1")).rows[0]!.email;
    await db.query(
      `insert into public.people (id, email, display_name, is_active) values
        ($1, $4, 'Pat Member', true), ($2, $5, 'Hal Head', true), ($3, $6, 'Bea Boss', true)`,
      [MEMBER, HEAD, BOSS, MEMBER_EMAIL, HEAD_EMAIL, BOSS_EMAIL],
    );
    await db.query(`insert into public.people_giving_settings (person_id, role) values ($1, 'admin'), ($2, 'super_admin')`, [HEAD, BOSS]);
    await db.query(
      `insert into public.prizes (id, type, category, name, description, brand, point_cost, is_published, sale_point_cost, sale_ends_at, stock_hidden) values
        ($1, 'premium_gift', 'premium_gifts', 'Travel tumbler', 'Keeps coffee hot.', 'Example Co', 375, true, null, null, false),
        ($2, 'premium_gift', 'premium_gifts', 'Speaker', 'Loud.', 'Example Co', 1695, true, 1500, now() + interval '3 days', false),
        ($3, 'premium_gift', 'premium_gifts', 'Gone gadget', 'Sold out.', 'Example Co', 500, true, null, null, true)`,
      [GIFT, SALE_GIFT, HIDDEN_GIFT],
    );
    await db.query(
      `insert into public.prize_sourcing (prize_id, buy_url, supplier, regular_cost_cents, current_cost_cents, stock_status, compare_coins) values
        ($1, 'https://shop.example.com/tumbler', 'Example Shop', 3500, 3500, 'in_stock', null),
        ($2, 'https://shop.example.com/speaker', 'Example Shop', 15824, 13995, 'in_stock', 2750),
        ($3, 'https://shop.example.com/gone', 'Example Shop', 4600, null, 'out_of_stock', null)`,
      [GIFT, SALE_GIFT, HIDDEN_GIFT],
    );
    await db.query(`insert into public.points_ledger (kind, person_id, amount, reason, created_by) values ('adjust', $1, 5000, 'Test balance', 'test@example.com')`, [MEMBER]);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  describe("the points rule (kudos_points_for_cost)", () => {
    it("rounds up to the nearest 5 in integers: YETI $35 → 375, JBL Charge 6 $158.24 → 1695", async () => {
      const rule = async (cents: number | null, markup = 1.07, rate = 0.1) =>
        (await svc<{ n: number | null }>("select public.kudos_points_for_cost($1, $2, $3) as n", [cents, markup, rate])).rows[0]!.n;
      expect(await rule(3500)).toBe(375);
      expect(await rule(15824)).toBe(1695);
      expect(await rule(13995)).toBe(1500);
      expect(await rule(2250)).toBe(245);
      expect(await rule(84999)).toBe(9095);
      // Exactly on a multiple of 5 stays there: $50 at ×1.00 = 500.
      expect(await rule(5000, 1)).toBe(500);
      expect(await rule(1, 1)).toBe(5);
      // 20 points = $1.
      expect(await rule(3500, 1.07, 0.05)).toBe(750);
      expect(await rule(null)).toBeNull();
      expect(await rule(3500, 1.07, 0)).toBeNull();
    });

    it("is not callable by members or anon", async () => {
      await actAs(db, MEMBER_EMAIL);
      await expect(db.query("select public.kudos_points_for_cost(3500, 1.07, 0.1)")).rejects.toThrow(/permission denied/);
      await actAsAnon(db);
      await expect(db.query("select public.kudos_points_for_cost(3500, 1.07, 0.1)")).rejects.toThrow(/permission denied/);
      await actAsSuperuser(db);
    });
  });

  describe("admin-only data (RLS)", () => {
    it("a member's JWT reads zero rows from every admin-only table and can't write them", async () => {
      await svc("select public.kudos_record_price_check($1, 3500, null, 'in_stock', false, 'https://shop.example.com/tumbler', 'admin', 'test@example.com', null)", [GIFT]);
      await actAs(db, MEMBER_EMAIL);
      for (const t of PREMIUM_ADMIN_TABLES) expect((await db.query(`select * from public.${t}`)).rows, t).toHaveLength(0);
      await expect(db.query("insert into public.prize_sourcing (prize_id, supplier) values ($1, 'Sneaky')", [GIFT])).rejects.toThrow(/row-level security|permission denied/);
      expect((await db.query("update public.prize_sourcing set supplier = 'Sneaky'")).affectedRows).toBe(0);
      await expect(db.query("delete from public.prize_sourcing")).rejects.toThrow(/permission denied/);
      await expect(db.query("insert into public.prize_price_checks (prize_id, stock_status, checked_by) values ($1, 'in_stock', 'admin')", [GIFT])).rejects.toThrow(/permission denied/);
      await expect(db.query("update public.prize_price_reviews set status = 'accepted'")).rejects.toThrow(/permission denied/);
      await expect(db.query("insert into public.gift_orders (order_number, actual_paid_cents, ordered_by) values ('X', 1, 'me')")).rejects.toThrow(/permission denied/);
      // And none of the functions that write them.
      await expect(db.query("select public.kudos_record_price_check($1, 1, null, 'in_stock', false, null, 'admin', 'me', null)", [GIFT])).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_decide_price_review(gen_random_uuid(), true, 'me')")).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_record_gift_order(gen_random_uuid(), 'X', 1, 'me')")).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_ship_gift(gen_random_uuid(), null, '1Z', 'UPS', 'me')")).rejects.toThrow(/permission denied/);
    });

    it("anon can't even read them (no grant)", async () => {
      await actAsAnon(db);
      for (const t of PREMIUM_ADMIN_TABLES) await expect(db.query(`select * from public.${t}`), t).rejects.toThrow(/permission denied/);
      await actAsSuperuser(db);
    });

    it("the member's shop rows carry no supplier fields, and a stock-hidden gift isn't there at all", async () => {
      await actAs(db, MEMBER_EMAIL);
      const rows = (await db.query<Record<string, unknown>>("select * from public.prizes where type = 'premium_gift'")).rows;
      expect(rows.map((r) => r.id).sort()).toEqual([GIFT, SALE_GIFT]);
      for (const row of rows) {
        for (const key of ["buy_url", "supplier", "regular_cost_cents", "current_cost_cents", "price_source", "stock_status", "last_checked_at", "compare_coins", "actual_paid_cents", "order_number"]) {
          expect(row, key).not.toHaveProperty(key);
        }
      }
      expect((await db.query("select * from public.prize_images where prize_id = $1", [HIDDEN_GIFT])).rows).toHaveLength(0);
    });

    it("a regular admin and a super admin read and update the buying details; an owner too", async () => {
      for (const email of [HEAD_EMAIL, BOSS_EMAIL, ownerEmail]) {
        await actAs(db, email);
        expect((await db.query("select * from public.prize_sourcing where prize_id = any($1)", [[GIFT, SALE_GIFT, HIDDEN_GIFT]])).rows.length, email).toBe(3);
        // And the 30 starter shelf gifts' details.
        expect((await db.query("select * from public.prize_sourcing where seed_key is not null")).rows.length, email).toBe(30);
        expect((await db.query("select * from public.prize_price_checks")).rows.length, email).toBeGreaterThan(0);
        expect((await db.query("update public.prize_sourcing set notes = 'Checked' where prize_id = $1", [GIFT])).affectedRows, email).toBe(1);
        expect((await db.query("select * from public.prizes where id = $1", [HIDDEN_GIFT])).rows, email).toHaveLength(1);
      }
      await actAsSuperuser(db);
    });
  });

  describe("the markup is super-admin only", () => {
    it("a regular admin can't change it (database guard); a super admin and an owner can", async () => {
      await actAs(db, HEAD_EMAIL);
      await expect(db.query("update public.settings set premium_markup = 1.2")).rejects.toThrow(/Only super admins can change the premium gift markup/);
      await expect(db.query("update public.settings set price_review_threshold_pct = 50")).rejects.toThrow(/Only super admins/);
      // Other settings still save for a regular admin.
      expect((await db.query("update public.settings set kudos_channel_id = 'C0HEAD'")).affectedRows).toBe(1);
      await actAs(db, BOSS_EMAIL);
      expect((await db.query("update public.settings set premium_markup = 1.1")).affectedRows).toBe(1);
      await actAs(db, ownerEmail);
      expect((await db.query("update public.settings set premium_markup = 1.07")).affectedRows).toBe(1);
      await actAs(db, MEMBER_EMAIL);
      expect((await db.query("update public.settings set premium_markup = 2")).affectedRows).toBe(0);
      await actAsSuperuser(db);
      expect((await db.query<{ m: string }>("select premium_markup::text as m from public.settings")).rows[0]!.m).toBe("1.0700");
      await expect(db.query("update public.settings set premium_markup = 0.9")).rejects.toThrow(/check/);
    });
  });

  describe("price checks", () => {
    it("record a history row and update the current cost, stock and last checked", async () => {
      const res = await svc<{ r: { check: { id: string; observed_cents: number }; review: unknown; hidden: boolean } }>(
        "select public.kudos_record_price_check($1, 3299, null, 'in_stock', true, 'https://shop.example.com/tumbler', 'bot', 'price-bot', null) as r",
        [GIFT],
      );
      expect(res.rows[0]!.r.check.observed_cents).toBe(3299);
      // A sale price isn't a regular price: no review.
      expect(res.rows[0]!.r.review).toBeNull();
      expect(res.rows[0]!.r.hidden).toBe(false);
      const src = (await asSuper<{ current_cost_cents: number; on_sale: boolean; last_checked_at: string | null; regular_cost_cents: number }>("select * from public.prize_sourcing where prize_id = $1", [GIFT])).rows[0]!;
      expect(src).toMatchObject({ current_cost_cents: 3299, on_sale: true, regular_cost_cents: 3500 });
      expect(src.last_checked_at).not.toBeNull();
    });

    it("history is append-only", async () => {
      await expect(svc("update public.prize_price_checks set observed_cents = 1")).rejects.toThrow(/append-only/);
      await expect(svc("delete from public.prize_price_checks")).rejects.toThrow(/append-only/);
      await expect(asSuper("update public.prize_price_checks set observed_cents = 1")).rejects.toThrow(/append-only/);
    });

    it("out of stock or discontinued hides the gift from the shop (not archived); in stock shows it again", async () => {
      await svc("select public.kudos_record_price_check($1, null, null, 'out_of_stock', false, null, 'admin', 'test@example.com', null)", [GIFT]);
      let prize = (await asSuper<{ stock_hidden: boolean; is_archived: boolean; is_published: boolean }>("select * from public.prizes where id = $1", [GIFT])).rows[0]!;
      expect(prize).toMatchObject({ stock_hidden: true, is_archived: false, is_published: true });
      await actAs(db, MEMBER_EMAIL);
      expect((await db.query("select * from public.prizes where id = $1", [GIFT])).rows).toHaveLength(0);
      await expect(checkout(GIFT, ADDRESS, "out-of-stock-check-0001")).rejects.toThrow(/out of stock right now/);
      await svc("select public.kudos_record_price_check($1, null, null, 'discontinued', false, null, 'admin', 'test@example.com', null)", [GIFT]);
      // Unknown leaves it as it is.
      await svc("select public.kudos_record_price_check($1, null, null, 'unknown', false, null, 'bot', 'price-bot', null)", [GIFT]);
      expect((await asSuper<{ stock_hidden: boolean }>("select stock_hidden from public.prizes where id = $1", [GIFT])).rows[0]!.stock_hidden).toBe(true);
      await svc("select public.kudos_record_price_check($1, 3500, null, 'in_stock', false, null, 'admin', 'test@example.com', null)", [GIFT]);
      prize = (await asSuper<{ stock_hidden: boolean; is_archived: boolean; is_published: boolean }>("select * from public.prizes where id = $1", [GIFT])).rows[0]!;
      expect(prize.stock_hidden).toBe(false);
      await expect(svc("select public.kudos_record_price_check($1, null, null, 'in_stock', false, null, 'admin', 'x', null)", [GIFT])).rejects.toThrow(/Enter the price you saw/);
      await expect(svc("select public.kudos_record_price_check($1, 1, null, 'in_stock', false, null, 'someone', 'x', null)", [GIFT])).rejects.toThrow(/an admin or the bot/);
    });

    it("a regular price jump opens a review and changes nothing by itself; accept sets the new points", async () => {
      const res = await svc<{ r: { review: { id: string; old_points: number; new_points: number; old_cost_cents: number; new_cost_cents: number; status: string } } }>(
        "select public.kudos_record_price_check($1, 4000, null, 'in_stock', false, null, 'bot', 'price-bot', null) as r",
        [GIFT],
      );
      const review = res.rows[0]!.r.review;
      expect(review).toMatchObject({ old_points: 375, new_points: 430, old_cost_cents: 3500, new_cost_cents: 4000, status: "pending" });
      // Members' points never change by themselves.
      expect((await asSuper<{ point_cost: number }>("select point_cost from public.prizes where id = $1", [GIFT])).rows[0]!.point_cost).toBe(375);
      expect((await asSuper<{ regular_cost_cents: number }>("select regular_cost_cents from public.prize_sourcing where prize_id = $1", [GIFT])).rows[0]!.regular_cost_cents).toBe(3500);

      // A newer jump supersedes the waiting one (one pending review per gift).
      const newer = (await svc<{ r: { review: { id: string; new_points: number } } }>(
        "select public.kudos_record_price_check($1, 4200, null, 'in_stock', false, null, 'bot', 'price-bot', null) as r",
        [GIFT],
      )).rows[0]!.r.review;
      expect(newer.new_points).toBe(450);
      expect((await asSuper<{ status: string }>("select status from public.prize_price_reviews where id = $1", [review.id])).rows[0]!.status).toBe("superseded");
      expect((await svc<{ r: { decided: boolean } }>("select public.kudos_decide_price_review($1, true, 'head@example.com') as r", [review.id])).rows[0]!.r.decided).toBe(false);

      const accepted = (await svc<{ r: { decided: boolean; review: { status: string; decided_by: string } } }>("select public.kudos_decide_price_review($1, true, 'head@example.com') as r", [newer.id])).rows[0]!.r;
      expect(accepted).toMatchObject({ decided: true, review: { status: "accepted", decided_by: "head@example.com" } });
      expect((await asSuper<{ point_cost: number }>("select point_cost from public.prizes where id = $1", [GIFT])).rows[0]!.point_cost).toBe(450);
      expect((await asSuper<{ regular_cost_cents: number }>("select regular_cost_cents from public.prize_sourcing where prize_id = $1", [GIFT])).rows[0]!.regular_cost_cents).toBe(4200);
      // A second click does nothing.
      expect((await svc<{ r: { decided: boolean } }>("select public.kudos_decide_price_review($1, false, 'boss@example.com') as r", [newer.id])).rows[0]!.r.decided).toBe(false);
    });

    it("dismiss leaves the points; a small move that doesn't change the points just updates the regular cost", async () => {
      const review = (await svc<{ r: { review: { id: string } } }>(
        "select public.kudos_record_price_check($1, 9999, null, 'in_stock', false, null, 'bot', 'price-bot', null) as r",
        [GIFT],
      )).rows[0]!.r.review;
      await svc("select public.kudos_decide_price_review($1, false, 'head@example.com')", [review.id]);
      expect((await asSuper<{ point_cost: number }>("select point_cost from public.prizes where id = $1", [GIFT])).rows[0]!.point_cost).toBe(450);
      // $42.00 → $42.01: still 450 points and under 10%: no review.
      const small = (await svc<{ r: { review: unknown } }>(
        "select public.kudos_record_price_check($1, 4201, null, 'in_stock', false, null, 'bot', 'price-bot', null) as r",
        [GIFT],
      )).rows[0]!.r;
      expect(small.review).toBeNull();
      expect((await asSuper<{ regular_cost_cents: number }>("select regular_cost_cents from public.prize_sourcing where prize_id = $1", [GIFT])).rows[0]!.regular_cost_cents).toBe(4201);
    });

    it("a waiting review goes stale when the regular price moves again or goes back", async () => {
      const before = (await asSuper<{ point_cost: number; regular_cost_cents: number }>("select p.point_cost, s.regular_cost_cents from public.prizes p join public.prize_sourcing s on s.prize_id = p.id where p.id = $1", [GIFT])).rows[0]!;
      const review = (await svc<{ r: { review: { id: string } } }>(
        "select public.kudos_record_price_check($1, $2, null, 'in_stock', false, null, 'bot', 'price-bot', null) as r",
        [GIFT, before.regular_cost_cents + 1000],
      )).rows[0]!.r.review;
      // Back to the old price: the waiting review can't be accepted any more.
      await svc("select public.kudos_record_price_check($1, $2, null, 'in_stock', false, null, 'bot', 'price-bot', null)", [GIFT, before.regular_cost_cents]);
      expect((await asSuper<{ status: string }>("select status from public.prize_price_reviews where id = $1", [review.id])).rows[0]!.status).toBe("superseded");
      expect((await svc<{ r: { decided: boolean } }>("select public.kudos_decide_price_review($1, true, 'head@example.com') as r", [review.id])).rows[0]!.r.decided).toBe(false);
      expect((await asSuper<{ point_cost: number }>("select point_cost from public.prizes where id = $1", [GIFT])).rows[0]!.point_cost).toBe(before.point_cost);
    });

    it("a regular price too big for the points cap is refused with a reason, and nothing is written", async () => {
      const checks = async () => (await asSuper<{ n: number }>("select count(*)::int as n from public.prize_price_checks where prize_id = $1", [GIFT])).rows[0]!.n;
      const n = await checks();
      await expect(svc("select public.kudos_record_price_check($1, 99999999, null, 'out_of_stock', false, null, 'bot', 'price-bot', null)", [GIFT])).rejects.toThrow(/more than 1,000,000 points/);
      expect(await checks()).toBe(n);
    });

    it("save_prize() (the general prize form) never changes a premium gift's points", async () => {
      const before = (await asSuper<{ point_cost: number; name: string }>("select point_cost, name from public.prizes where id = $1", [GIFT])).rows[0]!;
      const plan = { prize: { type: "premium_gift", category: "premium_gifts", name: "Renamed tumbler", description: "x", brand: "Example Co", point_cost: 1, is_published: true } };
      await svc("select public.save_prize($1, false, $2::jsonb)", [GIFT, JSON.stringify(plan)]);
      expect((await asSuper<{ point_cost: number; name: string; brand: string }>("select point_cost, name, brand from public.prizes where id = $1", [GIFT])).rows[0]).toMatchObject({ point_cost: before.point_cost, name: "Renamed tumbler", brand: "Example Co" });
    });

    it("an admin's points or regular cost are set in one locked step that supersedes a waiting review", async () => {
      const read = async () => (await asSuper<{ point_cost: number; regular_cost_cents: number; points_override_reason: string | null }>("select p.point_cost, s.regular_cost_cents, s.points_override_reason from public.prizes p join public.prize_sourcing s on s.prize_id = p.id where p.id = $1", [GIFT])).rows[0]!;
      const pending = async () => (await asSuper<{ n: number }>("select count(*)::int as n from public.prize_price_reviews where prize_id = $1 and status = 'pending'", [GIFT])).rows[0]!.n;
      const before = await read();
      const open = async () => svc("select public.kudos_record_price_check($1, $2, null, 'in_stock', false, null, 'bot', 'price-bot', null)", [GIFT, before.regular_cost_cents + 2000]);
      await open();
      expect(await pending()).toBe(1);
      await svc("select public.kudos_set_gift_points($1, 777, 'Round number', 'head@example.com')", [GIFT]);
      expect(await pending()).toBe(0);
      expect(await read()).toMatchObject({ point_cost: 777, points_override_reason: "Round number", regular_cost_cents: before.regular_cost_cents });
      await open();
      expect((await svc<{ r: { changed: boolean } }>("select public.kudos_set_regular_cost($1, $2, 'head@example.com') as r", [GIFT, before.regular_cost_cents])).rows[0]!.r.changed).toBe(false);
      expect(await pending()).toBe(1);
      expect((await svc<{ r: { changed: boolean } }>("select public.kudos_set_regular_cost($1, 5000, 'head@example.com') as r", [GIFT])).rows[0]!.r.changed).toBe(true);
      expect(await pending()).toBe(0);
      expect((await read()).regular_cost_cents).toBe(5000);
      // The same points again (only the reason changed) leave a waiting review alone.
      await open();
      expect(await pending()).toBe(1);
      await svc("select public.kudos_set_gift_points($1, 777, 'Better reason', 'head@example.com')", [GIFT]);
      expect(await pending()).toBe(1);
      expect((await read()).points_override_reason).toBe("Better reason");
      // A gift with no buying details yet still keeps the reason (the row is made).
      await asSuper("insert into public.prizes (id, type, category, name, brand, point_cost) values ('82000000-0000-4000-8000-000000000098', 'premium_gift', 'premium_gifts', 'New gift', 'X', 100)");
      await svc("select public.kudos_set_gift_points('82000000-0000-4000-8000-000000000098', 120, 'No price yet', 'head@example.com')");
      expect((await asSuper<{ points_override_reason: string }>("select points_override_reason from public.prize_sourcing where prize_id = '82000000-0000-4000-8000-000000000098'")).rows[0]!.points_override_reason).toBe("No price yet");
      await asSuper("delete from public.prize_sourcing where prize_id = '82000000-0000-4000-8000-000000000098'");
      await asSuper("delete from public.prizes where id = '82000000-0000-4000-8000-000000000098'");
      // Admins can't write the regular cost or the reason directly (only the form's columns).
      await actAs(db, HEAD_EMAIL);
      await expect(db.query("update public.prize_sourcing set regular_cost_cents = 1 where prize_id = $1", [GIFT])).rejects.toThrow(/permission denied/);
      await expect(db.query("update public.prize_sourcing set points_override_reason = 'x' where prize_id = $1", [GIFT])).rejects.toThrow(/permission denied/);
      await expect(db.query("update public.prize_sourcing set stock_status = 'in_stock' where prize_id = $1", [GIFT])).rejects.toThrow(/permission denied/);
      // Nor insert them for a gift with no buying details yet; the form's columns still insert.
      await asSuper("insert into public.prizes (id, type, category, name, brand, point_cost) values ('82000000-0000-4000-8000-000000000097', 'premium_gift', 'premium_gifts', 'Fresh gift', 'X', 100)");
      await actAs(db, HEAD_EMAIL);
      await expect(db.query("insert into public.prize_sourcing (prize_id, regular_cost_cents) values ('82000000-0000-4000-8000-000000000097', 100)")).rejects.toThrow(/permission denied/);
      await expect(db.query("insert into public.prize_sourcing (prize_id, stock_status) values ('82000000-0000-4000-8000-000000000097', 'out_of_stock')")).rejects.toThrow(/permission denied/);
      expect((await db.query("insert into public.prize_sourcing (prize_id, supplier, updated_by) values ('82000000-0000-4000-8000-000000000097', 'Example Shop', 'head@example.com') on conflict (prize_id) do update set supplier = excluded.supplier, updated_by = excluded.updated_by")).affectedRows).toBe(1);
      await actAsSuperuser(db);
      await asSuper("delete from public.prize_sourcing where prize_id = '82000000-0000-4000-8000-000000000097'");
      await asSuper("delete from public.prizes where id = '82000000-0000-4000-8000-000000000097'");
      await actAsSuperuser(db);
      // A running sale must stay below the points; an ended one is cleared.
      await expect(svc("select public.kudos_set_gift_points($1, 1000, null, 'head@example.com')", [SALE_GIFT])).rejects.toThrow(/Its sale is 1500 points/);
      await actAs(db, MEMBER_EMAIL);
      await expect(db.query("select public.kudos_set_gift_points($1, 1, null, 'me')", [GIFT])).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.kudos_set_regular_cost($1, 1, 'me')", [GIFT])).rejects.toThrow(/permission denied/);
      await actAsSuperuser(db);
    });

    it("a gift with no buying details is refused", async () => {
      await asSuper("insert into public.prizes (id, type, category, name, brand, point_cost) values ('82000000-0000-4000-8000-000000000099', 'premium_gift', 'premium_gifts', 'Bare', 'X', 10)");
      await expect(svc("select public.kudos_record_price_check('82000000-0000-4000-8000-000000000099', 100, null, 'in_stock', false, null, 'admin', 'x', null)")).rejects.toThrow(/buying details first/);
    });
  });

  describe("checkout, order queue and shipping", () => {
    it("a premium gift needs a shipping address", async () => {
      await expect(checkout(GIFT, null, "premium-no-address-0001")).rejects.toThrow(/shipping address is required/);
      await expect(checkout(GIFT, { ...ADDRESS, phone: "" }, "premium-no-address-0002")).rejects.toThrow(/shipping address is required/);
    });

    it("is priced on the server at the sale points while the sale is on, else the regular points", async () => {
      const before = await points(MEMBER);
      const sale = await checkout(SALE_GIFT, ADDRESS, "premium-sale-checkout-01");
      expect(sale.created).toBe(true);
      expect(sale.redemption.points).toBe(1500);
      expect(sale.redemption.ship_line1).toBe("1 Example Road");
      expect(await points(MEMBER)).toBe(before - 1500);
      // The sale ended: the regular points.
      await asSuper("update public.prizes set sale_ends_at = now() - interval '1 minute' where id = $1", [SALE_GIFT]);
      await asSuper("update public.redemptions set requested_at = now() - interval '2 minutes' where id = $1", [sale.redemption.id]);
      const regular = await checkout(SALE_GIFT, ADDRESS, "premium-sale-checkout-02");
      expect(regular.redemption.points).toBe(1695);
      // Options are refused.
      await expect(svc("select public.kudos_request_redemption($1, $2, gen_random_uuid(), null, $3::jsonb, 'premium-with-option-01')", [MEMBER, GIFT, JSON.stringify(ADDRESS)])).rejects.toThrow(/no options/);
    });

    it("a sale can't cost more than the regular points, and only premium gifts have one", async () => {
      await expect(asSuper("update public.prizes set sale_point_cost = 2000 where id = $1", [SALE_GIFT])).rejects.toThrow(/prizes_sale_check/);
      await expect(asSuper("update public.prizes set sale_point_cost = 5 where type = 'custom'")).rejects.toThrow(/prizes_sale_check/);
    });

    it("approve → order (order number + actual paid, admin-only) → shipped with tracking; points spent once", async () => {
      const placed = await checkout(GIFT, ADDRESS, "premium-order-flow-0001");
      const id = placed.redemption.id;
      await expect(svc("select public.kudos_record_gift_order($1, 'ORDER-1', 3745, 'head@example.com')", [id])).rejects.toThrow(/Only approved requests/);
      await svc("select public.kudos_act_on_redemption($1, 'approve', 'head@example.com', null, null)", [id]);
      await expect(svc("select public.kudos_ship_gift($1, null, '1Z999', 'UPS', 'head@example.com')", [id])).rejects.toThrow(/Record the order first/);
      const ordered = (await svc<{ r: { ordered: boolean; redemption: { status: string }; order: { order_number: string; actual_paid_cents: number } } }>(
        "select public.kudos_record_gift_order($1, ' ORDER-1 ', 3745, 'head@example.com') as r",
        [id],
      )).rows[0]!.r;
      expect(ordered).toMatchObject({ ordered: true, redemption: { status: "ordered" }, order: { order_number: "ORDER-1", actual_paid_cents: 3745 } });
      // A second "Mark ordered" (another admin, an old page) neither spends again nor replaces the first order.
      const again = (await svc<{ r: { ordered: boolean; recorded: boolean; order: { order_number: string } } }>("select public.kudos_record_gift_order($1, 'ORDER-1B', 3800, 'head2@example.com') as r", [id])).rows[0]!.r;
      expect(again).toMatchObject({ ordered: false, recorded: false, order: { order_number: "ORDER-1" } });
      const spends = await asSuper<{ n: number }>("select count(*)::int as n from public.points_ledger where redemption_id = $1 and kind = 'spend'", [id]);
      expect(spends.rows[0]!.n).toBe(1);
      expect((await asSuper<{ actual_paid_cents: number; order_number: string }>("select * from public.gift_orders where redemption_id = $1", [id])).rows[0]).toMatchObject({ actual_paid_cents: 3745, order_number: "ORDER-1" });

      await expect(svc("select public.kudos_ship_gift($1, 'http://track.example.com/1', null, null, 'head@example.com')", [id])).rejects.toThrow(/https/);
      await expect(svc("select public.kudos_ship_gift($1, null, null, 'UPS', 'head@example.com')", [id])).rejects.toThrow(/tracking link or a tracking number/);
      const shipped = (await svc<{ r: { shipped: boolean; redemption: { status: string; tracking_number: string; tracking_carrier: string; tracking_url: string } } }>(
        "select public.kudos_ship_gift($1, 'https://track.example.com/1Z999', '1Z999', 'UPS', 'head@example.com') as r",
        [id],
      )).rows[0]!.r;
      expect(shipped).toMatchObject({ shipped: true, redemption: { status: "shipped", tracking_number: "1Z999", tracking_carrier: "UPS", tracking_url: "https://track.example.com/1Z999" } });
      // The member sees their tracking, but not the order number or what we paid.
      await actAs(db, MEMBER_EMAIL);
      const mine = (await db.query<Record<string, unknown>>("select * from public.redemptions where id = $1", [id])).rows[0]!;
      expect(mine.tracking_number).toBe("1Z999");
      expect(mine).not.toHaveProperty("actual_paid_cents");
      expect(mine).not.toHaveProperty("order_number");
      expect((await db.query("select * from public.gift_orders")).rows).toHaveLength(0);
      await actAsSuperuser(db);
      // Correcting the tracking doesn't move it again.
      expect((await svc<{ r: { shipped: boolean } }>("select public.kudos_ship_gift($1, null, '1Z998', 'UPS', 'head@example.com') as r", [id])).rows[0]!.r.shipped).toBe(false);
    });

    it("decline and cancel still refund a premium gift's points", async () => {
      const before = await points(MEMBER);
      await asSuper("update public.redemptions set requested_at = now() - interval '5 minutes' where prize_id = $1", [GIFT]);
      const a = await checkout(GIFT, ADDRESS, "premium-decline-000001");
      expect(await points(MEMBER)).toBe(before - a.redemption.points);
      await svc("select public.kudos_act_on_redemption($1, 'decline', 'head@example.com', null, 'Out of stock')", [a.redemption.id]);
      expect(await points(MEMBER)).toBe(before);
      await asSuper("update public.redemptions set requested_at = now() - interval '5 minutes' where prize_id = $1", [GIFT]);
      const b = await checkout(GIFT, ADDRESS, "premium-cancel-0000001");
      await svc("select public.kudos_cancel_redemption_for($1, $2)", [b.redemption.id, MEMBER]);
      expect(await points(MEMBER)).toBe(before);
    });

    it("apparel marked ordered on its own page gets its order recorded from the queue (no second spend), then ships", async () => {
      await asSuper("insert into public.points_ledger (kind, person_id, amount, reason, created_by) values ('adjust', $1, 500, 'Tee money', 't@example.com')", [MEMBER]);
      const tee = (await asSuper<{ prize_id: string; id: string }>("select v.prize_id, v.id from public.prize_variants v join public.prizes p on p.id = v.prize_id where p.type = 'apparel' and v.is_active and v.stock > 0 and p.is_published limit 1")).rows[0]!;
      const placed = (await svc<{ r: { redemption: { id: string } } }>("select public.kudos_request_redemption($1, $2, null, $3, $4::jsonb, 'apparel-old-path-0001') as r", [MEMBER, tee.prize_id, tee.id, JSON.stringify(ADDRESS)])).rows[0]!.r.redemption;
      await svc("select public.kudos_act_on_redemption($1, 'approve', 'head@example.com', null, null)", [placed.id]);
      await svc("select public.transition_redemption($1, 'ordered', 'head@example.com', null, null, null, null)", [placed.id]);
      const recorded = (await svc<{ r: { ordered: boolean; recorded: boolean; order: { order_number: string } } }>("select public.kudos_record_gift_order($1, 'TEE-1', 1500, 'head@example.com') as r", [placed.id])).rows[0]!.r;
      expect(recorded).toMatchObject({ ordered: false, recorded: true, order: { order_number: "TEE-1" } });
      expect((await asSuper<{ n: number }>("select count(*)::int as n from public.points_ledger where redemption_id = $1 and kind = 'spend'", [placed.id])).rows[0]!.n).toBe(1);
      expect((await svc<{ r: { shipped: boolean } }>("select public.kudos_ship_gift($1, null, 'TEE-TRACK', 'Example Post', 'head@example.com') as r", [placed.id])).rows[0]!.r.shipped).toBe(true);
    });

    it("members can't read the Storage photo of a stock-hidden gift", async () => {
      await asSuper("insert into public.prize_images (prize_id, storage_path, alt) values ($1, 'prizes/hidden/photo.png', 'x')", [HIDDEN_GIFT]);
      await asSuper("insert into storage.objects (bucket_id, name) values ('kudos-prize-images', 'prizes/hidden/photo.png')");
      await actAs(db, MEMBER_EMAIL);
      expect((await db.query("select * from storage.objects where name = 'prizes/hidden/photo.png'")).rows).toHaveLength(0);
      await actAs(db, HEAD_EMAIL);
      expect((await db.query("select * from storage.objects where name = 'prizes/hidden/photo.png'")).rows).toHaveLength(1);
      await actAsSuperuser(db);
    });

    it("gift cards can't be put through the order queue", async () => {
      const card = (await asSuper<{ id: string }>("select id from public.prizes where type = 'gift_card' limit 1")).rows[0]!.id;
      const r = (await asSuper<{ id: string }>("select id from public.redemptions where prize_id = $1 limit 1", [card])).rows[0];
      expect(r).toBeDefined();
      await expect(svc("select public.kudos_record_gift_order($1, 'X', 100, 'head@example.com')", [r!.id])).rejects.toThrow(/Only premium gifts and apparel/);
    });
  });

  it("the migration is safe to run twice", async () => {
    await actAsSuperuser(db);
    await db.exec(MIGRATION.sql);
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.prize_sourcing where seed_key is null")).rows[0]!.n).toBe(3);
  });
});
