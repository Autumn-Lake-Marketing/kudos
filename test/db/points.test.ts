import { DELIVERY_JSON } from "../delivery";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { PHASE2_TABLES } from "./tables";

const TZ = "Asia/Hebron";
// Test-only people and prizes (ids that never clash with the seed).
const P = (n: number) => `70000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const PRIZE = (n: number) => `71000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const OPT = (n: number) => `72000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const GIVER = P(1);
const ALICE = P(2);
const BOB = P(3);
const CARA = P(4);

const WRITE_FUNCTIONS = [
  "create_kudos_with_points(uuid,uuid[],integer[],uuid,text,text,text,text)",
  "request_redemption(uuid,uuid,uuid,uuid,jsonb,text)",
  "request_redemption_once(uuid,uuid,uuid,uuid,jsonb,text)",
  "transition_redemption(uuid,text,text,text,text,text,text)",
  "adjust_points(uuid,integer,text,text)",
];

const ADDRESS = {
  name: "Alice Adams",
  line1: "1 Example Street",
  line2: "",
  city: "Exampleville",
  region: "EX",
  postal_code: "00000",
  country: "Testland",
  phone: "+1 555 0100",
};

describe("Phase 2 migrations (static)", () => {
  const sql = readMigrations().map((m) => stripComments(m.sql)).join("\n");

  it.each(PHASE2_TABLES)("%s has row level security and at least one policy", (table) => {
    expect(sql).toMatch(new RegExp(`alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security`, "i"));
    expect(sql).toMatch(new RegExp(`create\\s+policy\\s+\\w+\\s+on\\s+public\\.${table}\\s`, "i"));
  });

  it("gives signed-in users no write policy on the ledger, redemptions or codes", () => {
    for (const table of ["points_ledger", "redemptions", "redemption_codes"]) {
      expect(sql, table).not.toMatch(new RegExp(`create\\s+policy\\s+\\w+\\s+on\\s+public\\.${table}\\s+for\\s+(insert|update|delete|all)`, "i"));
    }
  });

  it("locks the person being charged before reading their ledger (concurrent calls serialize)", () => {
    const functions = readMigrations().find((m) => m.file.includes("points_functions"))!.sql;
    for (const name of ["create_kudos_with_points", "request_redemption", "adjust_points"]) {
      const body = functions.slice(functions.indexOf(`function public.${name}(`));
      const end = body.indexOf("$$;", body.indexOf("$$") + 2);
      expect(body.slice(0, end), name).toMatch(/from public\.people p where p\.id = p_\w+_id[^;]*for update/);
    }
  });
});

describe("points and prizes in Postgres (PGlite)", () => {
  let db: PGlite;
  const admin = PLACEHOLDER_OWNER_EMAILS[0]!;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const n = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(text, params)).n;

  async function available(personId: string) {
    await actAsSuperuser(db);
    return n("select public.points_available($1) as n", [personId]);
  }
  async function stock(variantId: string) {
    await actAsSuperuser(db);
    return n("select stock as n from public.prize_variants where id = $1", [variantId]);
  }

  async function give(giver: string, recipients: string[], points: number[]) {
    await asService();
    return one<{ id: string }>(
      "select (public.create_kudos_with_points($1, $2::uuid[], $3::int[], null, 'thanks!', 'slash_command', null, $4)).id as id",
      [giver, `{${recipients.join(",")}}`, `{${points.join(",")}}`, TZ],
    );
  }

  /**
   * As if a minute had passed since this person's earlier requests: these tests are about other
   * rules, and asking for the same prize again within 60 seconds is refused (checkout_once tests).
   */
  async function aMinuteLater(person: string) {
    await actAsSuperuser(db);
    await db.query("update public.redemptions set requested_at = requested_at - interval '61 seconds' where person_id = $1", [person]);
  }

  async function request(person: string, prize: string, options: { denom?: string; variant?: string; ship?: object } = {}) {
    await aMinuteLater(person);
    await asService();
    return one<{ id: string; status: string; points: number; option_label: string | null }>(
      "select * from public.request_redemption($1, $2, $3, $4, $5)",
      [person, prize, options.denom ?? null, options.variant ?? null, options.ship ? JSON.stringify(options.ship) : null],
    );
  }

  async function transition(id: string, to: string, extra: { note?: string; tracking?: string; code?: string } = {}) {
    await asService();
    return one<{ status: string }>("select * from public.transition_redemption($1, $2, $3, $4, $5, $6, null)", [
      id,
      to,
      admin,
      extra.note ?? null,
      extra.tracking ?? null,
      extra.code ?? null,
    ]);
  }

  async function credit(person: string, amount: number) {
    await asService();
    await db.query("select public.adjust_points($1, $2, 'test credit', $3)", [person, amount, admin]);
  }

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name) values
        ($1, 'gil.giver@example.com', 'Gil'), ($2, 'alice.adams@example.com', 'Alice'),
        ($3, 'bob.brown@example.com', 'Bob'), ($4, 'cara.chen@example.com', 'Cara')`,
      [GIVER, ALICE, BOB, CARA],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, point_cost, stock, is_published) values
        ($1, 'custom', 'experiences', 'Extra PTO half-day', 200, null, true),
        ($2, 'custom', 'experiences', 'Hidden draft', 50, null, false),
        ($3, 'apparel', 'apparel', 'Team T-shirt', 150, null, true),
        ($4, 'custom', 'experiences', 'Lunch with the CEO', 100, 1, true)`,
      [PRIZE(1), PRIZE(2), PRIZE(3), PRIZE(4)],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, point_cost, is_published) values ($1, 'donation', 'give_back', 'Food bank donation', 'Local food bank', 100, true)`,
      [PRIZE(6)],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee gift card', 'Corner Coffee', true)`,
      [PRIZE(5)],
    );
    await db.query(
      `insert into public.prize_denominations (id, prize_id, value_cents, point_cost, is_active) values
        ($1, $3, 1000, 100, true), ($2, $3, 2500, 250, false)`,
      [OPT(1), OPT(2), PRIZE(5)],
    );
    await db.query(
      `insert into public.prize_variants (id, prize_id, size, color, stock) values
        ($1, $3, 'M', 'Navy', 1), ($2, $3, 'L', 'Navy', 0)`,
      [OPT(11), OPT(12), PRIZE(3)],
    );
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
  });

  describe("schema", () => {
    it("has row level security on every new table, with policies", async () => {
      const res = await db.query<{ relname: string; rls: boolean; policies: number }>(
        `select c.relname, c.relrowsecurity as rls,
           (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
         from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
         where ns.nspname = 'public' and c.relkind = 'r' and c.relname = any($1::text[])
         order by c.relname`,
        [`{${PHASE2_TABLES.join(",")}}`],
      );
      expect(res.rows.map((r) => r.relname)).toEqual(PHASE2_TABLES);
      for (const row of res.rows) {
        expect(row.rls, row.relname).toBe(true);
        expect(row.policies, row.relname).toBeGreaterThan(0);
      }
    });

    it("has the write functions, executable by the service role only", async () => {
      for (const fn of WRITE_FUNCTIONS) {
        const privileges = await one<{ service: boolean; authed: boolean; anon: boolean }>(
          `select has_function_privilege('service_role', $1, 'execute') as service,
                  has_function_privilege('authenticated', $1, 'execute') as authed,
                  has_function_privilege('anon', $1, 'execute') as anon`,
          [`public.${fn}`],
        );
        expect(privileges, fn).toEqual({ service: true, authed: false, anon: false });
      }
    });

    it("adds the points settings with the spec defaults", async () => {
      const s = await one<Record<string, unknown>>(
        "select points_enabled, monthly_allowance, point_options, leaderboard_enabled, dollars_per_point::float8 as rate, fulfillment_channel_id from public.settings",
      );
      expect(s).toEqual({
        points_enabled: true,
        monthly_allowance: 100,
        point_options: [0, 10, 25, 50],
        leaderboard_enabled: true,
        rate: 0.1,
        fulfillment_channel_id: null,
      });
    });

    it("creates the private prize image bucket", async () => {
      expect(await one("select id, public from storage.buckets where id = 'kudos-prize-images'")).toEqual({
        id: "kudos-prize-images",
        public: false,
      });
    });
  });

  describe("give with points", () => {
    it("0 points saves a plain kudos and no ledger entries", async () => {
      const k = await give(GIVER, [ALICE], [0]);
      await actAsSuperuser(db);
      expect(await n("select count(*)::int as n from public.kudos_recipients where kudos_id = $1", [k.id])).toBe(1);
      expect(await n("select count(*)::int as n from public.points_ledger where kudos_id = $1", [k.id])).toBe(0);
    });

    it("records a give per recipient with their own amount, using the giver's allowance", async () => {
      const k = await give(GIVER, [ALICE, BOB], [25, 10]);
      await actAsSuperuser(db);
      const rows = await db.query<{ person_id: string; amount: number; giver_id: string }>(
        "select person_id, amount, giver_id from public.points_ledger where kudos_id = $1 order by amount desc",
        [k.id],
      );
      expect(rows.rows).toEqual([
        { person_id: ALICE, amount: 25, giver_id: GIVER },
        { person_id: BOB, amount: 10, giver_id: GIVER },
      ]);
      expect(await n("select public.points_given_since($1, public.points_month_start(now(), $2)) as n", [GIVER, TZ])).toBe(35);
    });

    it("refuses to exceed the monthly allowance and saves nothing", async () => {
      const before = await n("select count(*)::int as n from public.kudos");
      // 35 used so far; 50 + 25 would make 110 of 100.
      await expect(give(GIVER, [ALICE, CARA], [50, 25])).rejects.toThrow(/Not enough points left this month: 35 of 100 used/);
      await actAsSuperuser(db);
      expect(await n("select count(*)::int as n from public.kudos")).toBe(before);
      // Anything up to the allowance is fine: 35 + 50 + 10 = 95 of 100.
      await give(GIVER, [CARA, ALICE], [50, 10]);
      await expect(give(GIVER, [ALICE], [10])).rejects.toThrow(/95 of 100 used, 10 more requested/);
    });

    it("never lets someone give points (or kudos) to themselves", async () => {
      await expect(give(ALICE, [ALICE], [10])).rejects.toThrow(/yourself/);
      await expect(give(ALICE, [BOB, ALICE], [0, 0])).rejects.toThrow(/yourself/);
    });

    it("only accepts the configured point options", async () => {
      await expect(give(BOB, [ALICE], [30])).rejects.toThrow(/allowed amounts \(0, 10, 25, 50\)/);
      await expect(give(BOB, [ALICE], [-10])).rejects.toThrow(/negative/);
    });

    it("refuses attached points when points are off, but plain kudos still work", async () => {
      await db.query("update public.settings set points_enabled = false");
      try {
        await expect(give(BOB, [ALICE], [10])).rejects.toThrow(/Points are turned off/);
        await expect(give(BOB, [ALICE], [0])).resolves.toHaveProperty("id");
      } finally {
        await actAsSuperuser(db);
        await db.query("update public.settings set points_enabled = true");
      }
    });

    it("resets on the 1st of the month in the app timezone, with no rollover", async () => {
      // Dana gave her whole allowance last month (just before local midnight on the 1st).
      const dana = P(5);
      await db.query("insert into public.people (id, email, display_name) values ($1, 'dana.diaz@example.com', 'Dana')", [dana]);
      const lastMonthKudos = await give(dana, [ALICE], [0]);
      await actAsSuperuser(db);
      await db.query(
        `insert into public.points_ledger (kind, person_id, amount, giver_id, kudos_id, created_at)
         values ('give', $1, 100, $2, $3, public.points_month_start(now(), $4) - interval '1 minute')`,
        [ALICE, dana, lastMonthKudos.id, TZ],
      );
      expect(await n("select public.points_given_since($1, public.points_month_start(now(), $2)) as n", [dana, TZ])).toBe(0);
      // The full allowance is back, and not a point more.
      await give(dana, [BOB, CARA], [50, 50]);
      await expect(give(dana, [ALICE], [10])).rejects.toThrow(/100 of 100 used/);
    });

    it("computes the month start in the given timezone", async () => {
      // 2026-10-31 22:30 UTC is already Nov 1 (00:30) in Hebron (UTC+2 in winter).
      const start = await one<{ t: Date }>("select public.points_month_start('2026-10-31T22:30:00Z', 'Asia/Hebron') as t");
      expect(start.t.toISOString()).toBe("2026-10-31T22:00:00.000Z");
      const utc = await one<{ t: Date }>("select public.points_month_start('2026-10-31T22:30:00Z', 'UTC') as t");
      expect(utc.t.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    });
  });

  describe("redemptions", () => {
    it("holds the points on request and refuses to overspend", async () => {
      const earned = await available(ALICE);
      expect(earned).toBeGreaterThan(0);
      await expect(request(ALICE, PRIZE(1))).rejects.toThrow(/Not enough points: \d+ available, 200 needed/);
      await credit(ALICE, 200 - earned + 50); // Alice now has 250.
      const r = await request(ALICE, PRIZE(1));
      expect(r).toMatchObject({ status: "requested", points: 200, option_label: null });
      expect(await available(ALICE)).toBe(50);
      // A second one would go below zero.
      await expect(request(ALICE, PRIZE(1))).rejects.toThrow(/50 available, 200 needed/);
    });

    it("approve keeps the hold; decline returns it", async () => {
      await credit(BOB, 400);
      const before = await available(BOB);
      const r = await request(BOB, PRIZE(1));
      expect(await available(BOB)).toBe(before - 200);
      await transition(r.id, "approved");
      expect(await available(BOB)).toBe(before - 200);
      expect(await transition(r.id, "declined", { note: "Out of PTO budget this quarter" })).toMatchObject({ status: "declined" });
      expect(await available(BOB)).toBe(before);
      await actAsSuperuser(db);
      expect(await one("select admin_note, declined_at is not null as stamped from public.redemptions where id = $1", [r.id])).toEqual({
        admin_note: "Out of PTO budget this quarter",
        stamped: true,
      });
    });

    it("ordered makes the spend final; shipped and delivered never charge again", async () => {
      await credit(CARA, 300);
      const before = await available(CARA);
      const r = await request(CARA, PRIZE(1));
      await transition(r.id, "approved");
      await transition(r.id, "ordered");
      expect(await available(CARA)).toBe(before - 200);
      await transition(r.id, "shipped", { tracking: "https://tracking.example.com/abc" });
      await transition(r.id, "delivered");
      expect(await available(CARA)).toBe(before - 200);
      await actAsSuperuser(db);
      const kinds = await db.query<{ kind: string; amount: number }>(
        "select kind, amount from public.points_ledger where redemption_id = $1 order by created_at, kind",
        [r.id],
      );
      expect(kinds.rows.map((k) => k.kind).sort()).toEqual(["hold", "spend"]);
    });

    it("refuses to decline after the order is placed, and refuses skipped or repeated steps", async () => {
      await credit(CARA, 200);
      const r = await request(CARA, PRIZE(1));
      await expect(transition(r.id, "ordered")).rejects.toThrow(/from requested to ordered/);
      await transition(r.id, "approved");
      await expect(transition(r.id, "approved")).rejects.toThrow(/from approved to approved/);
      await transition(r.id, "ordered");
      await expect(transition(r.id, "ordered")).rejects.toThrow(/from ordered to ordered/);
      await expect(transition(r.id, "declined")).rejects.toThrow(/Cannot decline once the order is placed/);
      await transition(r.id, "delivered");
      await expect(transition(r.id, "declined")).rejects.toThrow(/Cannot decline/);
    });

    it("the ledger itself refuses a second spend or a release after a spend (no double spend)", async () => {
      await credit(CARA, 200);
      const r = await request(CARA, PRIZE(1));
      await transition(r.id, "approved");
      await transition(r.id, "ordered");
      await actAsSuperuser(db);
      for (const kind of ["spend", "release"]) {
        await expect(
          db.query("insert into public.points_ledger (kind, person_id, amount, redemption_id) values ($1, $2, 200, $3)", [kind, CARA, r.id]),
        ).rejects.toThrow(/duplicate key/);
      }
    });

    it("gift cards need an active denomination, cost its points and keep the code private", async () => {
      await credit(ALICE, 100);
      await expect(request(ALICE, PRIZE(5))).rejects.toThrow(/Pick one of the gift card amounts/);
      await expect(request(ALICE, PRIZE(5), { denom: OPT(2) })).rejects.toThrow(/Pick one of the gift card amounts/);
      await expect(request(ALICE, PRIZE(5), { variant: OPT(11) })).rejects.toThrow(/not sizes/);
      const r = await request(ALICE, PRIZE(5), { denom: OPT(1) });
      expect(r).toMatchObject({ points: 100, option_label: "$10" });
      await transition(r.id, "approved");
      await transition(r.id, "ordered");
      await transition(r.id, "shipped", { code: "TEST-CODE-0001" });

      await actAs(db, "alice.adams@example.com");
      expect((await db.query("select code from public.redemption_codes")).rows).toEqual([{ code: "TEST-CODE-0001" }]);
      await actAs(db, "bob.brown@example.com");
      expect((await db.query("select code from public.redemption_codes")).rows).toEqual([]);
      await actAs(db, admin);
      expect((await db.query("select code from public.redemption_codes")).rows).toHaveLength(1);
      await actAsAnon(db);
      expect((await db.query("select code from public.redemption_codes")).rows).toEqual([]);
    });

    it("only gift cards take a code", async () => {
      await credit(BOB, 200);
      const r = await request(BOB, PRIZE(1));
      await transition(r.id, "approved");
      await transition(r.id, "ordered");
      await expect(transition(r.id, "shipped", { code: "NOPE" })).rejects.toThrow(/Only gift cards/);
    });

    it("apparel needs a variant and a full shipping address, and reserves per-variant stock", async () => {
      // The checkout the app uses; the first version can't order something we ship any more.
      let keys = 0;
      const order = async (person: string, variant: string | null, ship: unknown) => {
        await asService();
        return (await one<{ r: { redemption: { id: string; points: number; option_label: string } } }>("select public.kudos_request_redemption($1, $2, null, $3, $4::jsonb, $5) as r", [
          person, PRIZE(3), variant, ship === null ? null : JSON.stringify(ship), `apparel-checkout-${(keys += 1)}`,
        ])).r.redemption;
      };
      await credit(BOB, 400);
      await expect(request(BOB, PRIZE(3), { variant: OPT(11), ship: ADDRESS })).rejects.toThrow(/shipping address is required/);
      await expect(order(BOB, null, DELIVERY_JSON)).rejects.toThrow(/Pick one of the sizes and colors/);
      await expect(order(BOB, OPT(11), null)).rejects.toThrow(/shipping address is required/);
      await expect(order(BOB, OPT(11), { ...DELIVERY_JSON, phone: " " })).rejects.toThrow(/phone number/);
      // A failed request leaves the stock alone.
      expect(await stock(OPT(11))).toBe(1);
      await expect(order(BOB, OPT(12), DELIVERY_JSON)).rejects.toThrow(/out of stock/);

      const r = await order(BOB, OPT(11), DELIVERY_JSON);
      expect(r).toMatchObject({ points: 150, option_label: "M · Navy" });
      expect(await stock(OPT(11))).toBe(0);
      await actAsSuperuser(db);
      expect(await one("select ship_name, ship_line2, ship_country from public.redemptions where id = $1", [r.id])).toEqual({
        ship_name: "Alice Adams",
        ship_line2: null,
        ship_country: "United States",
      });
      // Sold out: the next person can't get it, and stock never goes negative.
      await credit(CARA, 150);
      await expect(order(CARA, OPT(11), DELIVERY_JSON)).rejects.toThrow(/out of stock/);
      expect(await stock(OPT(11))).toBe(0);
      await expect(db.query("update public.prize_variants set stock = -1 where id = $1", [OPT(11)])).rejects.toThrow(/check/);
      // Declining returns the unit.
      await transition(r.id, "declined");
      expect(await stock(OPT(11))).toBe(1);
    });

    it("declining only gives back stock the request actually took", async () => {
      // Requested while unlimited; the admin limits it to 0 afterwards; the decline adds nothing.
      await db.query("update public.prizes set stock = null where id = $1", [PRIZE(1)]);
      await credit(ALICE, 200);
      const r = await request(ALICE, PRIZE(1));
      await actAsSuperuser(db);
      expect(await n("select stock_reserved::int as n from public.redemptions where id = $1", [r.id])).toBe(0);
      await db.query("update public.prizes set stock = 0 where id = $1", [PRIZE(1)]);
      await transition(r.id, "declined");
      await actAsSuperuser(db);
      expect(await n("select stock as n from public.prizes where id = $1", [PRIZE(1)])).toBe(0);
      await db.query("update public.prizes set stock = null where id = $1", [PRIZE(1)]);
    });

    it("custom prizes with limited stock run out", async () => {
      await credit(ALICE, 200);
      await credit(BOB, 200);
      await request(ALICE, PRIZE(4));
      await expect(request(BOB, PRIZE(4))).rejects.toThrow(/out of stock/);
      await actAsSuperuser(db);
      expect(await n("select stock as n from public.prizes where id = $1", [PRIZE(4)])).toBe(0);
    });

    it("options only fit their own prize type", async () => {
      await credit(ALICE, 300);
      await expect(request(ALICE, PRIZE(1), { denom: OPT(1) })).rejects.toThrow(/no options/);
      await expect(request(ALICE, PRIZE(3), { denom: OPT(1), variant: OPT(11), ship: ADDRESS })).rejects.toThrow(/not amounts/);
      await expect(request(ALICE, PRIZE(6))).resolves.toMatchObject({ points: 100 });
    });

    it("unpublished or archived prizes can't be requested, and the shop can be closed", async () => {
      await credit(ALICE, 100);
      await expect(request(ALICE, PRIZE(2))).rejects.toThrow(/not available/);
      await actAsSuperuser(db);
      await db.query("update public.settings set points_enabled = false");
      try {
        await expect(request(ALICE, PRIZE(6))).rejects.toThrow(/shop is closed/);
      } finally {
        await actAsSuperuser(db);
        await db.query("update public.settings set points_enabled = true");
      }
    });

    it("many requests at once never spend more than the balance", async () => {
      const eve = P(6);
      await db.query("insert into public.people (id, email, display_name) values ($1, 'eve.evans@example.com', 'Eve')", [eve]);
      await credit(eve, 250);
      // Five different 100-point prizes (the same one twice within a minute is refused anyway).
      const prizes = [8, 9, 10, 11, 12].map(PRIZE);
      for (const [i, id] of prizes.entries()) {
        await db.query(
          "insert into public.prizes (id, type, category, name, point_cost, is_published) values ($1, 'custom', 'experiences', $2, 100, true)",
          [id, `Test prize ${i + 1}`],
        );
      }
      await asService();
      const attempts = await Promise.allSettled(
        prizes.map((id) => db.query("select public.request_redemption($1, $2, null, null, null)", [eve, id])),
      );
      expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(2);
      expect(await available(eve)).toBe(50);
    });

    it("a give and a redemption at once both land, and neither overdraws", async () => {
      const finn = P(7);
      await db.query("insert into public.people (id, email, display_name) values ($1, 'finn.fox@example.com', 'Finn')", [finn]);
      await credit(finn, 100);
      await asService();
      const [gave, redeemed] = await Promise.allSettled([
        db.query(
          "select public.create_kudos_with_points($1, $2::uuid[], '{50}'::int[], null, 'thanks', 'modal', null, $3)",
          [finn, `{${ALICE}}`, TZ],
        ),
        db.query("select public.request_redemption($1, $2, null, null, null)", [finn, PRIZE(6)]),
      ]);
      expect(gave.status).toBe("fulfilled");
      expect(redeemed.status).toBe("fulfilled");
      // Giving uses the monthly allowance, not earned points, so Finn's balance only paid for the prize.
      expect(await available(finn)).toBe(0);
    });
  });

  describe("adjustments and the append-only ledger", () => {
    it("requires a reason and never takes a balance below zero", async () => {
      await asService();
      await expect(db.query("select public.adjust_points($1, 10, '  ', $2)", [BOB, admin])).rejects.toThrow(/reason is required/);
      await expect(db.query("select public.adjust_points($1, 0, 'zero', $2)", [BOB, admin])).rejects.toThrow(/other than zero/);
      const balance = await available(BOB);
      await asService();
      await expect(db.query("select public.adjust_points($1, $2, 'claw back', $3)", [BOB, -(balance + 1), admin])).rejects.toThrow(
        /below zero/,
      );
      await db.query("select public.adjust_points($1, -5, 'Duplicate kudos removed', $2)", [BOB, admin]);
      expect(await available(BOB)).toBe(balance - 5);
    });

    it("refuses updates and deletes, even for the service role", async () => {
      await asService();
      await expect(db.query("update public.points_ledger set amount = 999")).rejects.toThrow(/append-only/);
      await expect(db.query("delete from public.points_ledger")).rejects.toThrow(/append-only/);
      await expect(db.query("truncate public.points_ledger")).rejects.toThrow(/append-only|permission denied/);
    });
  });

  describe("row level security", () => {
    it("members can't call the write functions or write the ledger directly", async () => {
      await actAs(db, "alice.adams@example.com");
      await expect(db.query("select public.adjust_points($1, 1000, 'free points', 'me')", [ALICE])).rejects.toThrow(
        /permission denied/,
      );
      await expect(db.query("select public.request_redemption($1, $2, null, null, null)", [ALICE, PRIZE(6)])).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        db.query("insert into public.points_ledger (kind, person_id, amount, reason) values ('adjust', $1, 1000, 'free points')", [ALICE]),
      ).rejects.toThrow(/row-level security/);
      expect((await db.query("update public.redemptions set status = 'delivered'")).affectedRows).toBe(0);
      expect((await db.query("update public.prize_variants set stock = 99")).affectedRows).toBe(0);
    });

    it("members see published prizes only, with their options", async () => {
      await actAs(db, "alice.adams@example.com");
      const names = (await db.query<{ name: string }>("select name from public.prizes order by name")).rows.map((r) => r.name);
      expect(names).toContain("Extra PTO half-day");
      expect(names).not.toContain("Hidden draft");
      expect((await db.query("select * from public.prize_variants")).rows).toHaveLength(2);
      await actAsSuperuser(db);
      await db.query("update public.prizes set is_archived = true where id = $1", [PRIZE(3)]);
      await actAs(db, "alice.adams@example.com");
      expect((await db.query("select * from public.prize_variants")).rows).toHaveLength(0);
      await actAsSuperuser(db);
      await db.query("update public.prizes set is_archived = false where id = $1", [PRIZE(3)]);
    });

    it("members see only their own ledger entries and redemptions; admins see everything", async () => {
      await actAs(db, "bob.brown@example.com");
      const mine = await db.query<{ person_id: string }>("select person_id from public.redemptions");
      expect(mine.rows.length).toBeGreaterThan(0);
      expect(new Set(mine.rows.map((r) => r.person_id))).toEqual(new Set([BOB]));
      const ledger = await db.query<{ kind: string; person_id: string; giver_id: string | null }>("select kind, person_id, giver_id from public.points_ledger");
      expect(ledger.rows.length).toBeGreaterThan(0);
      for (const row of ledger.rows) expect(row.person_id === BOB || row.giver_id === BOB, JSON.stringify(row)).toBe(true);
      // Gifts between other people stay private (e.g. Gil → Alice).
      expect(ledger.rows.some((r) => r.person_id === ALICE && r.giver_id === GIVER)).toBe(false);

      await actAs(db, admin);
      const all = await db.query<{ person_id: string }>("select distinct person_id from public.redemptions");
      expect(all.rows.length).toBeGreaterThan(1);
      expect((await db.query("select * from public.points_ledger where person_id = $1 and giver_id = $2", [ALICE, GIVER])).rows.length).toBeGreaterThan(0);
    });

    it("the leaderboard function gives totals only, and members only while it's turned on", async () => {
      await actAs(db, "bob.brown@example.com");
      const rows = await db.query<{ person_id: string; earned: number; givers: number }>("select * from public.points_leaderboard(null, null, 10)");
      expect(rows.rows.length).toBeGreaterThan(1);
      expect(Object.keys(rows.rows[0]!).sort()).toEqual(["earned", "givers", "person_id"]);
      const alice = rows.rows.find((r) => r.person_id === ALICE)!;
      expect(alice.earned).toBeGreaterThanOrEqual(35);
      const sorted = [...rows.rows].sort((a, b) => b.earned - a.earned);
      expect(rows.rows.map((r) => r.earned)).toEqual(sorted.map((r) => r.earned));
      // A time window and a limit.
      expect((await db.query("select * from public.points_leaderboard(now() + interval '1 day', null, 10)")).rows).toEqual([]);
      expect((await db.query("select * from public.points_leaderboard(null, null, 1)")).rows).toHaveLength(1);

      await actAsSuperuser(db);
      await db.query("update public.settings set leaderboard_enabled = false");
      try {
        await actAs(db, "bob.brown@example.com");
        expect((await db.query("select * from public.points_leaderboard(null, null, 10)")).rows).toEqual([]);
        await actAs(db, admin);
        expect((await db.query("select * from public.points_leaderboard(null, null, 10)")).rows.length).toBeGreaterThan(1);
        // The service role (Slack, cron, staging open access) has no signed-in user.
        await actAsSuperuser(db);
        await db.query("select set_config('request.jwt.claim.sub', '', false)");
        await db.exec("set role service_role");
        expect((await db.query("select * from public.points_leaderboard(null, null, 10)")).rows.length).toBeGreaterThan(1);
      } finally {
        await actAsSuperuser(db);
        await db.query("update public.settings set leaderboard_enabled = true");
      }

      await actAs(db, "stranger@example.com");
      expect((await db.query("select * from public.points_leaderboard(null, null, 10)")).rows).toEqual([]);
      await actAsAnon(db);
      await expect(db.query("select * from public.points_leaderboard(null, null, 10)")).rejects.toThrow(/permission denied/);
    });

    it("strangers and anonymous visitors see nothing", async () => {
      for (const who of ["stranger", "anon"] as const) {
        if (who === "anon") await actAsAnon(db);
        else await actAs(db, "stranger@example.com");
        for (const table of PHASE2_TABLES) {
          expect((await db.query(`select * from public.${table}`)).rows, `${who}: ${table}`).toHaveLength(0);
        }
      }
    });

    it("lets admins manage the catalogue but not the ledger", async () => {
      await actAs(db, admin);
      const prize = await one<{ id: string }>(
        "insert into public.prizes (type, category, name, point_cost) values ('custom', 'experiences', 'Pick the playlist', 40) returning id",
      );
      expect((await db.query("update public.prizes set is_published = true where id = $1", [prize.id])).affectedRows).toBe(1);
      await db.query("insert into public.prize_images (prize_id, url) values ($1, '/prize-placeholders/playlist.svg')", [prize.id]);
      await expect(
        db.query("insert into public.points_ledger (kind, person_id, amount, reason) values ('adjust', $1, 5, 'sneaky')", [ALICE]),
      ).rejects.toThrow(/row-level security/);
    });

    it("lets everyone signed in read the points config, but not anonymous visitors", async () => {
      await actAs(db, "alice.adams@example.com");
      expect(await one("select points_enabled, monthly_allowance, point_options, leaderboard_enabled from public.points_config()")).toEqual({
        points_enabled: true,
        monthly_allowance: 100,
        point_options: [0, 10, 25, 50],
        leaderboard_enabled: true,
      });
      expect((await db.query("select * from public.settings")).rows).toHaveLength(0);
      await actAsAnon(db);
      await expect(db.query("select * from public.points_config()")).rejects.toThrow(/permission denied/);
    });
  });

  describe("Storage policies (kudos-prize-images)", () => {
    it("only admins upload; members read images of published prizes only", async () => {
      await db.query(
        `insert into public.prize_images (prize_id, storage_path) values ($1, 'prizes/pto/photo.png'), ($2, 'prizes/draft/photo.png')`,
        [PRIZE(1), PRIZE(2)],
      );
      await actAs(db, "alice.adams@example.com");
      await expect(
        db.query("insert into storage.objects (bucket_id, name) values ('kudos-prize-images', 'prizes/sneaky.png')"),
      ).rejects.toThrow(/row-level security/);

      await actAs(db, admin);
      await db.query(
        "insert into storage.objects (bucket_id, name) values ('kudos-prize-images', 'prizes/pto/photo.png'), ('kudos-prize-images', 'prizes/draft/photo.png')",
      );

      await actAs(db, "alice.adams@example.com");
      const visible = await db.query<{ name: string }>("select name from storage.objects where bucket_id = 'kudos-prize-images'");
      expect(visible.rows.map((r) => r.name)).toEqual(["prizes/pto/photo.png"]);
      expect((await db.query("delete from storage.objects")).affectedRows).toBe(0);

      await actAsAnon(db);
      expect((await db.query("select name from storage.objects")).rows).toHaveLength(0);
    });
  });
});
