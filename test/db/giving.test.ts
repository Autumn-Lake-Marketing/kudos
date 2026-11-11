import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import { WEEK_STARTS_ON } from "@/lib/config";
import type { AllowancePeriod } from "@/lib/domain/types";
import { ALLOWANCE_PERIODS, allowanceWindow } from "@/lib/points/giving";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { ALL_TABLES } from "./tables";

// Test-only people (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `74000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const GIVER = P(1);
const ALICE = P(2);
const BOB = P(3);
const OFFIE = P(4);
// One fresh giver per allowance test, so earlier gives in the same window don't count.
const WEEKLY = P(5);
const QUARTERLY = P(6);
const OLD_RESET = P(7);
const TZ = "Asia/Hebron";

const MIGRATION = readMigrations().find((m) => m.file.includes("giving_controls"))!;

describe("giving controls migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is safe to run twice: every create is guarded or replaces, every policy and trigger is dropped first", () => {
    expect(sql).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/create\s+function\s+public\.(?!points_config\()/i);
    expect(sql).toMatch(/drop\s+function\s+if\s+exists\s+public\.points_config\(\);\s*create\s+function\s+public\.points_config\(\)/i);
    for (const m of sql.matchAll(/create\s+(policy|trigger)\s+(\w+)\s/gi)) {
      expect(sql, m[2]).toMatch(new RegExp(`drop\\s+${m[1]}\\s+if\\s+exists\\s+${m[2]}\\s`, "i"));
    }
  });

  it("never drops a table or a column, or deletes or rewrites rows when it's applied", () => {
    // Function bodies ($$ … $$) only run when they're called later.
    const statements = sql.replace(/\$\$[\s\S]*?\$\$/g, "$$$$");
    expect(statements).not.toMatch(/drop\s+(table|column)/i);
    expect(statements).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bupdate\s+public\./i);
  });

  it("only touches Kudos tables", () => {
    const touched = [
      ...sql.matchAll(/alter\s+table\s+public\.(\w+)/gi),
      ...sql.matchAll(/\bon\s+public\.(\w+)/gi),
      ...sql.matchAll(/create\s+table\s+if\s+not\s+exists\s+public\.(\w+)/gi),
    ].map((m) => m[1]!);
    expect(touched.length).toBeGreaterThan(0);
    for (const table of touched) expect(ALL_TABLES, table).toContain(table);
  });

  it("weeks start on Sunday in Postgres as in the app (extract(dow) is 0 on Sunday)", () => {
    expect(WEEK_STARTS_ON).toBe(0);
    expect(sql).toMatch(/extract\(dow from local\.day\)/);
  });
});

describe("giving controls in Postgres (PGlite)", () => {
  let db: PGlite;
  const admin = ADMIN_EMAILS[0]!;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const n = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(text, params)).n;

  async function give(giver: string, recipients: string[], points: number[]) {
    await asService();
    return one<{ id: string }>(
      "select (public.create_kudos_with_points($1, $2::uuid[], $3::int[], null, 'thanks!', 'slash_command', null, $4)).id as id",
      [giver, `{${recipients.join(",")}}`, `{${points.join(",")}}`, TZ],
    );
  }

  /** A give dated `at` (backfilled by the superuser; the ledger is otherwise append-only). */
  async function gaveAt(giver: string, to: string, amount: number, at: string) {
    const k = await give(giver, [to], [0]);
    await actAsSuperuser(db);
    await db.query("insert into public.points_ledger (kind, person_id, amount, giver_id, kudos_id, created_at) values ('give', $1, $2, $3, $4, $5)", [
      to,
      amount,
      giver,
      k.id,
      at,
    ]);
  }

  async function setGiving(person: string, fields: { can_give?: boolean | null; allowance?: number | null; reset_period?: string | null; manual_reset_at?: string | null }) {
    await actAsSuperuser(db);
    await db.query(
      `insert into public.people_giving_settings (person_id, can_give, allowance, reset_period, manual_reset_at)
       values ($1, $2, $3, $4, $5)
       on conflict (person_id) do update set can_give = excluded.can_give, allowance = excluded.allowance,
         reset_period = excluded.reset_period, manual_reset_at = excluded.manual_reset_at`,
      [person, fields.can_give ?? null, fields.allowance ?? null, fields.reset_period ?? null, fields.manual_reset_at ?? null],
    );
  }

  async function clearGiving() {
    await actAsSuperuser(db);
    await db.exec("delete from public.people_giving_settings");
    await db.exec(
      "update public.settings set giving_enabled_default = true, monthly_allowance = 100, allowance_period = 'monthly', allowance_reset_at = null",
    );
  }

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, email, display_name) values
        ($1, 'gia.giver@example.com', 'Gia'), ($2, 'ali.adams@example.com', 'Ali'),
        ($3, 'bea.brown@example.com', 'Bea'), ($4, 'olly.off@example.com', 'Olly'),
        ($5, 'wes.weekly@example.com', 'Wes'), ($6, 'quinn.quarter@example.com', 'Quinn'), ($7, 'rae.reset@example.com', 'Rae')`,
      [GIVER, ALICE, BOB, OFFIE, WEEKLY, QUARTERLY, OLD_RESET],
    );
  }, 60_000);

  afterAll(async () => db?.close());

  beforeEach(async () => {
    await clearGiving();
  });

  describe("schema and defaults", () => {
    it("keeps today's behavior by default: giving on, 100 points, monthly, gift cards approved by hand", async () => {
      expect(
        await one("select giving_enabled_default, monthly_allowance, allowance_period, allowance_reset_at, gift_card_approval from public.settings"),
      ).toEqual({ giving_enabled_default: true, monthly_allowance: 100, allowance_period: "monthly", allowance_reset_at: null, gift_card_approval: "manual" });
    });

    it("validates the new settings and per-person values", async () => {
      await expect(db.query("update public.settings set allowance_period = 'daily'")).rejects.toThrow(/check constraint/);
      await expect(db.query("update public.settings set gift_card_approval = 'always'")).rejects.toThrow(/check constraint/);
      await expect(setGiving(ALICE, { allowance: -1 })).rejects.toThrow(/check constraint/);
      await expect(setGiving(ALICE, { allowance: 100_001 })).rejects.toThrow(/check constraint/);
      await expect(setGiving(ALICE, { reset_period: "yearly" })).rejects.toThrow(/check constraint/);
      await expect(db.query("insert into public.people_giving_settings (person_id) values ($1)", [P(99)])).rejects.toThrow(/foreign key/);
    });

    it("running the migration again changes nothing and keeps every row", async () => {
      await setGiving(ALICE, { can_give: false, allowance: 40, reset_period: "weekly", manual_reset_at: "2026-11-02T08:00:00Z" });
      await db.query("update public.settings set monthly_allowance = 150, allowance_period = 'quarterly', gift_card_approval = 'auto', giving_enabled_default = false");
      const before = {
        settings: await one("select * from public.settings"),
        rows: (await db.query("select * from public.people_giving_settings order by person_id")).rows,
      };
      await db.exec(MIGRATION.sql);
      await db.exec(MIGRATION.sql);
      expect(await one("select * from public.settings")).toEqual(before.settings);
      expect((await db.query("select * from public.people_giving_settings order by person_id")).rows).toEqual(before.rows);
      // Functions and grants are back too.
      expect(
        await one(
          `select has_function_privilege('authenticated', 'public.points_config()', 'execute') as config,
                  has_function_privilege('service_role', 'public.create_kudos_with_points(uuid,uuid[],integer[],uuid,text,text,text,text)', 'execute') as give,
                  has_function_privilege('authenticated', 'public.create_kudos_with_points(uuid,uuid[],integer[],uuid,text,text,text,text)', 'execute') as member_give`,
        ),
      ).toEqual({ config: true, give: true, member_give: false });
    });

    it("the new helper functions are for the service role only", async () => {
      for (const fn of ["points_period_start(timestamptz,text,text)", "points_period_phrase(text)", "claim_redemption_link_dm(uuid)", "release_redemption_link_dm(uuid)"]) {
        expect(
          await one(
            `select has_function_privilege('service_role', $1, 'execute') as service,
                    has_function_privilege('authenticated', $1, 'execute') as authed,
                    has_function_privilege('anon', $1, 'execute') as anon`,
            [`public.${fn}`],
          ),
          fn,
        ).toEqual({ service: true, authed: false, anon: false });
      }
    });

    it("points_config() still returns the Phase 2 columns first, plus the giving defaults", async () => {
      await asService();
      const row = await one<Record<string, unknown>>("select * from public.points_config()");
      expect(Object.keys(row)).toEqual([
        "points_enabled",
        "monthly_allowance",
        "point_options",
        "leaderboard_enabled",
        "giving_enabled_default",
        "allowance_period",
        "allowance_reset_at",
      ]);
    });
  });

  describe("row level security", () => {
    it("members read only their own giving row and can't write any; admins manage all; anon sees nothing", async () => {
      await setGiving(ALICE, { allowance: 30 });
      await setGiving(BOB, { can_give: false });
      await actAs(db, "ali.adams@example.com");
      expect((await db.query<{ person_id: string }>("select person_id from public.people_giving_settings")).rows).toEqual([{ person_id: ALICE }]);
      await expect(db.query("insert into public.people_giving_settings (person_id, allowance) values ($1, 500)", [GIVER])).rejects.toThrow(/row-level security/);
      await db.query("update public.people_giving_settings set allowance = 500");
      await db.query("delete from public.people_giving_settings");
      await actAsSuperuser(db);
      expect(await n("select allowance as n from public.people_giving_settings where person_id = $1", [ALICE])).toBe(30);
      expect(await n("select count(*)::int as n from public.people_giving_settings")).toBe(2);

      await actAs(db, admin);
      expect(await n("select count(*)::int as n from public.people_giving_settings")).toBe(2);
      await db.query("insert into public.people_giving_settings (person_id, can_give) values ($1, false)", [GIVER]);
      await db.query("update public.people_giving_settings set allowance = 75 where person_id = $1", [ALICE]);
      await db.query("delete from public.people_giving_settings where person_id = $1", [GIVER]);
      await actAsSuperuser(db);
      expect(await n("select allowance as n from public.people_giving_settings where person_id = $1", [ALICE])).toBe(75);

      await actAsAnon(db);
      expect((await db.query("select * from public.people_giving_settings")).rows).toEqual([]);
    });

    it("a stranger (signed in, not in the directory) sees no giving rows", async () => {
      await setGiving(ALICE, { allowance: 30 });
      await actAs(db, "stranger@example.com");
      expect((await db.query("select * from public.people_giving_settings")).rows).toEqual([]);
    });

    it("everyone signed in can read the giving defaults through points_config()", async () => {
      await db.query("update public.settings set allowance_period = 'weekly'");
      await actAs(db, "ali.adams@example.com");
      expect(await one("select giving_enabled_default, allowance_period from public.points_config()")).toEqual({ giving_enabled_default: true, allowance_period: "weekly" });
    });
  });

  describe("give with points uses the effective setting", () => {
    it("giving off refuses points but still saves plain kudos", async () => {
      await setGiving(OFFIE, { can_give: false });
      await expect(give(OFFIE, [ALICE], [10])).rejects.toThrow(/Giving points is turned off for you/);
      await expect(give(OFFIE, [ALICE], [0])).resolves.toHaveProperty("id");
      await actAsSuperuser(db);
      expect(await n("select count(*)::int as n from public.points_ledger where giver_id = $1", [OFFIE])).toBe(0);
    });

    it("the company default switch applies to people without their own setting, and a person's own setting wins", async () => {
      await db.query("update public.settings set giving_enabled_default = false");
      await expect(give(BOB, [ALICE], [10])).rejects.toThrow(/turned off for you/);
      await setGiving(BOB, { can_give: true });
      await expect(give(BOB, [ALICE], [10])).resolves.toHaveProperty("id");
      // A row with can_give null still follows the default.
      await setGiving(BOB, { can_give: null, allowance: 500 });
      await expect(give(BOB, [ALICE], [10])).rejects.toThrow(/turned off for you/);
    });

    it("a person's own amount replaces the default amount", async () => {
      await setGiving(GIVER, { allowance: 20 });
      await give(GIVER, [ALICE], [10]);
      await expect(give(GIVER, [ALICE], [25])).rejects.toThrow(/Not enough points left this month: \d+ of 20 used, 25 more requested/);
      await setGiving(GIVER, { allowance: 0 });
      await expect(give(GIVER, [BOB], [10])).rejects.toThrow(/of 0 used/);
    });

    it("weekly: last week's gives don't count", async () => {
      const lastWeek = (await one<{ t: Date }>("select public.points_period_start(now(), $1, 'weekly') - interval '1 minute' as t", [TZ])).t.toISOString();
      await setGiving(WEEKLY, { allowance: 50, reset_period: "weekly" });
      await gaveAt(WEEKLY, ALICE, 50, lastWeek);
      await give(WEEKLY, [ALICE], [50]);
      await expect(give(WEEKLY, [ALICE], [10])).rejects.toThrow(/Not enough points left this week: 50 of 50 used/);
    });

    it("quarterly counts the whole calendar quarter", async () => {
      const quarterStart = (await one<{ t: Date }>("select public.points_period_start(now(), $1, 'quarterly') as t", [TZ])).t.toISOString();
      await db.query("update public.settings set allowance_period = 'quarterly', monthly_allowance = 60");
      await gaveAt(QUARTERLY, BOB, 50, quarterStart);
      await expect(give(QUARTERLY, [BOB], [25])).rejects.toThrow(/Not enough points left this quarter: 50 of 60 used/);
      await give(QUARTERLY, [BOB], [10]);
    });

    it("manual never resets on its own; a person's reset or a company reset starts a fresh window", async () => {
      await setGiving(OFFIE, { can_give: true, allowance: 25, reset_period: "manual" });
      await gaveAt(OFFIE, ALICE, 25, "2025-01-15T10:00:00Z");
      await expect(give(OFFIE, [ALICE], [10])).rejects.toThrow(/Not enough points left since the last reset: 25 of 25 used/);
      // Person reset (a minute ago).
      await setGiving(OFFIE, { can_give: true, allowance: 25, reset_period: "manual", manual_reset_at: new Date(Date.now() - 60_000).toISOString() });
      await give(OFFIE, [ALICE], [25]);
      await expect(give(OFFIE, [ALICE], [10])).rejects.toThrow(/25 of 25 used/);
      // Company reset (now) is later still.
      await actAsSuperuser(db);
      await db.query("update public.settings set allowance_reset_at = now() + interval '1 second'");
      await new Promise((r) => setTimeout(r, 1100));
      await give(OFFIE, [ALICE], [25]);
    });

    it("an old reset doesn't stretch the window back past the period start", async () => {
      await setGiving(OLD_RESET, { allowance: 30, manual_reset_at: "2025-06-01T00:00:00Z" });
      const lastMonth = (await one<{ t: Date }>("select public.points_month_start(now(), $1) - interval '1 day' as t", [TZ])).t.toISOString();
      await gaveAt(OLD_RESET, BOB, 30, lastMonth);
      await expect(give(OLD_RESET, [BOB], [25])).resolves.toHaveProperty("id");
    });
  });

  describe("sending a gift card's link: one sender at a time", () => {
    async function shippedCard(provider: "tremendous" | "manual" = "tremendous") {
      await actAsSuperuser(db);
      const prize = await one<{ id: string }>(
        "insert into public.prizes (type, category, name, brand, is_published) values ('gift_card', 'gift_cards', 'Test card', 'Example', true) returning id",
      );
      const denom = await one<{ id: string }>("insert into public.prize_denominations (prize_id, value_cents, point_cost) values ($1, 1000, 10) returning id", [prize.id]);
      await db.query("select public.adjust_points($1, 10, 'test credit', $2)", [BOB, admin]);
      await asService();
      const r = await one<{ id: string }>("select id from public.request_redemption($1, $2, $3, null, null)", [BOB, prize.id, denom.id]);
      await db.query("select public.transition_redemption($1, 'approved', $2, null, null, null, null)", [r.id, admin]);
      if (provider === "tremendous") await db.query("select public.record_redemption_provider($1, 'tremendous', 'placed', 'ORD1', null)", [r.id]);
      await db.query("select public.transition_redemption($1, 'ordered', $2, null, null, null, null)", [r.id, admin]);
      await db.query("select public.transition_redemption($1, 'shipped', $2, null, null, 'https://example.com/link', null)", [r.id, admin]);
      return r.id;
    }
    const claim = async (id: string) => {
      await asService();
      return (await one<{ ok: boolean }>("select public.claim_redemption_link_dm($1) as ok", [id])).ok;
    };

    it("only the first claim wins; a release (the DM failed) lets the next one through; a stale claim can be taken again", async () => {
      const id = await shippedCard();
      expect(await claim(id)).toBe(true);
      expect(await claim(id)).toBe(false);
      await db.query("select public.release_redemption_link_dm($1)", [id]);
      expect(await claim(id)).toBe(true);
      await actAsSuperuser(db);
      await db.query("update public.redemptions set link_dm_at = now() - interval '3 minutes' where id = $1", [id]);
      expect(await claim(id)).toBe(true);
      expect(await claim(id)).toBe(false);
    });

    it("only shipped Tremendous cards can be claimed, and claiming never touches points or status", async () => {
      const manual = await shippedCard("manual");
      expect(await claim(manual)).toBe(false);
      const id = await shippedCard();
      await actAsSuperuser(db);
      const ledger = await n("select count(*)::int as n from public.points_ledger where redemption_id = $1", [id]);
      expect(await claim(id)).toBe(true);
      await actAsSuperuser(db);
      expect(await one("select status, link_dm_at is not null as claimed from public.redemptions where id = $1", [id])).toEqual({ status: "shipped", claimed: true });
      expect(await n("select count(*)::int as n from public.points_ledger where redemption_id = $1", [id])).toBe(ledger);
      await asService();
      await db.query("select public.transition_redemption($1, 'delivered', $2, null, null, null, null)", [id, admin]);
      expect(await claim(id)).toBe(false);
    });
  });

  describe("window starts agree with the app (src/lib/points/giving.ts)", () => {
    const instants: string[] = [];
    // Every 61 hours from late 2025 to early 2028 (lands on every weekday and hour of day), plus edges.
    for (let t = Date.UTC(2025, 11, 20); t < Date.UTC(2028, 1, 1); t += 61 * 3_600_000) instants.push(new Date(t).toISOString());
    instants.push(
      "2026-01-03T21:59:59Z", // Sat 23:59:59 in Hebron, the day before the biweekly epoch
      "2026-01-03T22:00:00Z", // Sun 00:00 in Hebron: the epoch itself
      "2026-03-31T21:30:00Z", // the first hours of Q2 locally, still Q1 in UTC
      "2026-12-31T22:30:00Z",
      "2026-10-24T22:30:00Z",
      "2027-03-27T23:30:00Z",
    );
    const zones = ["Asia/Hebron", "UTC", "America/New_York", "Pacific/Auckland"];

    it.each(ALLOWANCE_PERIODS.filter((p) => p !== "manual"))("%s", async (period: AllowancePeriod) => {
      await asService();
      for (const tz of zones) {
        const rows = (
          await db.query<{ at: Date; start: Date }>("select at, public.points_period_start(at, $2, $3) as start from unnest($1::timestamptz[]) as at", [
            `{${instants.join(",")}}`,
            tz,
            period,
          ])
        ).rows;
        for (const row of rows) {
          const expected = allowanceWindow(row.at, tz, period).start!;
          expect(row.start.toISOString(), `${period} ${tz} ${row.at.toISOString()}`).toBe(expected.toISOString());
        }
      }
    });

    it("manual starts at the beginning (-infinity) until someone resets it", async () => {
      await asService();
      expect(await one("select public.points_period_start(now(), $1, 'manual') = '-infinity'::timestamptz as ok", [TZ])).toEqual({ ok: true });
      expect(allowanceWindow(new Date(), TZ, "manual")).toMatchObject({ start: null, end: null, resetsOn: null });
      expect(await one("select public.points_period_start(now(), $1, 'yearly') as t", [TZ])).toEqual({ t: null });
    });
  });
});
