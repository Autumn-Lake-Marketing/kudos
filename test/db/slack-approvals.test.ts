import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { DELIVERY_JSON } from "../delivery";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";
import { ALL_TABLES } from "./tables";

// Test-only people and prizes (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `76000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const PRIZE = (n: number) => `76100000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const OPT = (n: number) => `76200000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const KEY = (n: number) => `slack-approve-key-${n.toString().padStart(8, "0")}`;

const MIGRATIONS = readMigrations();
const NEW = MIGRATIONS.filter((m) => m.file.startsWith("20261119"));
const FILES = [
  "20261119000100_kudos_slack_approvals.sql",
  "20261119000200_kudos_cancel_redemption.sql",
  "20261119000300_kudos_custom_amounts.sql",
  "20261119000400_kudos_approval_modes.sql",
  "20261119000500_kudos_low_balance.sql",
];

/** Each `create or replace function public.name(` … `$$;` in the new migrations. */
function newFunctions(): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  for (const m of NEW) {
    const sql = stripComments(m.sql);
    for (const match of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\(/gi)) {
      const start = match.index!;
      const open = sql.indexOf("$$", start);
      const end = sql.indexOf("$$;", open + 2);
      out.push({ name: match[1]!, body: sql.slice(start, end) });
    }
  }
  return out;
}

describe("Slack approvals migrations (static)", () => {
  it("are the five kudos_* files, in order, after the roles and giving mode migration", () => {
    expect(NEW.map((m) => m.file)).toEqual(FILES);
    const files = MIGRATIONS.map((m) => m.file);
    expect(files.indexOf(FILES[0]!)).toBeGreaterThan(files.indexOf("20261117000300_kudos_roles_and_giving_mode.sql"));
  });

  it("are additive and safe to run twice", () => {
    for (const m of NEW) {
      const sql = stripComments(m.sql);
      expect(sql, m.file).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
      expect(sql, m.file).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
      expect(sql, m.file).not.toMatch(/drop\s+(table|column)\b/i);
      expect(sql, m.file).not.toMatch(/\bdelete\s+from\b|\btruncate\b/i);
      for (const c of sql.matchAll(/create\s+(policy|trigger)\s+(\w+)/gi)) {
        expect(sql, `${m.file} ${c[2]}`).toMatch(new RegExp(`drop\\s+${c[1]}\\s+if\\s+exists\\s+${c[2]}\\b`, "i"));
      }
    }
  });

  it("only touch Kudos tables", () => {
    for (const m of NEW) {
      const sql = stripComments(m.sql);
      const touched = [...sql.matchAll(/alter\s+table\s+public\.(\w+)/gi), ...sql.matchAll(/\bon\s+(?:table\s+)?public\.(\w+)/gi)].map((x) => x[1]!);
      for (const table of touched) expect(ALL_TABLES, `${m.file}: ${table}`).toContain(table);
    }
  });

  it("every new function except the settings trigger is security definer with an empty search_path, and is revoked from public and anon", () => {
    const fns = newFunctions();
    expect(fns.map((f) => f.name).sort()).toEqual(
      [
        "kudos_act_on_redemption",
        "kudos_cancel_redemption",
        "kudos_cancel_redemption_for",
        "kudos_low_balance_check",
        "kudos_request_redemption",
        "points_config",
        "save_prize",
        "settings_giving_guard",
      ].sort(),
    );
    const all = NEW.map((m) => stripComments(m.sql)).join("\n");
    for (const fn of fns) {
      expect(fn.body, fn.name).toMatch(/set\s+search_path\s*=\s*''/i);
      expect(all, fn.name).toMatch(new RegExp(`revoke\\s+(all|execute)\\s+on\\s+function\\s+public\\.${fn.name}\\([^)]*\\)\\s+from\\s+public,\\s*anon`, "i"));
      // The trigger (security invoker, like before) and save_prize (unchanged signature, invoker) are the only exceptions.
      if (fn.name.startsWith("kudos_")) expect(fn.body, fn.name).toMatch(/security\s+definer/i);
    }
  });

  it("the functions that change a request lock its row first", () => {
    for (const name of ["kudos_act_on_redemption", "kudos_cancel_redemption_for"]) {
      const fn = newFunctions().find((f) => f.name === name)!.body;
      const lock = fn.search(/from public\.redemptions x where x\.id = p_redemption_id for update/);
      expect(lock, name).toBeGreaterThan(0);
      expect(lock, name).toBeLessThan(fn.search(/transition_redemption|insert into public\.points_ledger/));
    }
    const request = newFunctions().find((f) => f.name === "kudos_request_redemption")!.body;
    expect(request.search(/for no key update/)).toBeLessThan(request.indexOf("from public.redemptions r"));
  });
});

describe("Slack approvals, cancel, custom amounts, approval modes, low balance (PGlite)", () => {
  let db: PGlite;
  const owner = PLACEHOLDER_OWNER_EMAILS[0]!;
  const ALICE = P(1);
  const BOB = P(2);
  const HEAD = P(3); // admin
  const BOSS = P(4); // super admin
  const HEAD_EMAIL = "hd.head@example.com";
  const BOSS_EMAIL = "bo.boss@example.com";
  const ALICE_EMAIL = "alice.adams@example.com";
  const BOB_EMAIL = "bob.brown@example.com";
  const LUNCH = PRIZE(1);
  const TEE = PRIZE(2);
  const COFFEE = PRIZE(3);
  const ANY = PRIZE(4);
  const HOODIE = PRIZE(5);

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const rows = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;
  const one = async <T>(text: string, params: unknown[] = []) => (await rows<T>(text, params))[0]!;

  type Row = { id: string; status: string; points: number; value_cents: number | null; currency: string | null; option_label: string | null; answers: unknown; decided_by: string | null; decided_by_person_id: string | null; tremendous_product_id: string | null };
  let keys = 0;
  async function request(person: string, prize: string, options: { denom?: string | null; amount?: string | number | null; answers?: unknown; key?: string } = {}) {
    await asService();
    keys += 1;
    const { r } = await one<{ r: { created: boolean; redemption: Row } }>(
      "select public.kudos_request_redemption($1, $2, $3, null, null, $4, $5, $6) as r",
      [person, prize, options.denom ?? null, options.key ?? KEY(keys), options.amount ?? null, options.answers === undefined ? null : JSON.stringify(options.answers)],
    );
    return r;
  }
  async function act(id: string, action: string, actor = owner, personId: string | null = null) {
    await asService();
    return (await one<{ r: { acted: boolean; redemption: Row } }>("select public.kudos_act_on_redemption($1, $2, $3, $4) as r", [id, action, actor, personId])).r;
  }
  async function ledger(redemptionId: string) {
    await actAsSuperuser(db);
    return (await rows<{ kind: string; amount: number; created_by: string | null }>("select kind, amount, created_by from public.points_ledger where redemption_id = $1 order by created_at, kind", [redemptionId])).map((r) => r.kind);
  }
  async function available(person: string) {
    await actAsSuperuser(db);
    return (await one<{ n: number }>("select public.points_available($1) as n", [person])).n;
  }
  async function stock(prize: string) {
    await actAsSuperuser(db);
    return (await one<{ stock: number | null }>("select stock from public.prizes where id = $1", [prize])).stock;
  }
  /** As if a minute had passed (the one-minute duplicate check). */
  async function later() {
    await actAsSuperuser(db);
    await db.query("update public.redemptions set requested_at = requested_at - interval '61 seconds'");
  }

  beforeAll(async () => {
    db = await createDatabase();
    // Every new migration must be safe to apply a second time.
    for (const m of NEW) await db.exec(m.sql);
    // Then the order tracking one again: it replaces two of their functions.
    await db.exec(readMigrations().find((m) => m.file === "20261228000100_kudos_order_tracking.sql")!.sql);
    await db.query(
      `insert into public.people (id, email, display_name, slack_user_id) values
        ($1, $5, 'Alice', 'U0ALICE'), ($2, $6, 'Bob', 'U0BOB'), ($3, $7, 'Head', 'U0HEAD'), ($4, $8, 'Boss', 'U0BOSS')`,
      [ALICE, BOB, HEAD, BOSS, ALICE_EMAIL, BOB_EMAIL, HEAD_EMAIL, BOSS_EMAIL],
    );
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin'), ($2, 'super_admin')", [HEAD, BOSS]);
    await db.query(
      `insert into public.prizes (id, type, category, name, point_cost, stock, is_published, questions) values
        ($1, 'custom', 'experiences', 'Team lunch', 100, 10, true, '[]'),
        ($2, 'custom', 'experiences', 'Kudos tee', 50, 5, true, '[{"label": "Size", "choices": ["S", "M", "L"], "required": true}, {"label": "Colour", "choices": [], "required": false}]')`,
      [LUNCH, TEE],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee card', 'Corner Coffee', true)`,
      [COFFEE],
    );
    await db.query(
      `insert into public.prize_denominations (id, prize_id, value_cents, point_cost, is_active, tremendous_product_id) values ($1, $2, 2500, 250, true, 'ABCD1234')`,
      [OPT(1), COFFEE],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, is_published, amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id)
       values ($1, 'gift_card', 'gift_cards', 'Any store card', 'Example Store', true, 'any', 500, 10000, 'ANYC0001')`,
      [ANY],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, point_cost, is_published) values ($1, 'apparel', 'apparel', 'Hoodie', 80, true)`,
      [HOODIE],
    );
    await db.query(`insert into public.prize_variants (id, prize_id, size, color, stock, is_active) values ($1, $2, 'M', 'Navy', 1, true)`, [OPT(2), HOODIE]);
    await asService();
    await db.query("select public.adjust_points($1, 5000, 'test credit', $2)", [ALICE, owner]);
    await db.query("select public.adjust_points($1, 5000, 'test credit', $2)", [BOB, owner]);
  }, 60_000);

  afterAll(async () => db?.close());

  describe("kudos_act_on_redemption()", () => {
    it("approves a request once and records who; a second click changes nothing and says who got there first", async () => {
      const { redemption } = await request(ALICE, LUNCH);
      const first = await act(redemption.id, "approve", HEAD_EMAIL, HEAD);
      expect(first.acted).toBe(true);
      expect(first.redemption).toMatchObject({ status: "approved", decided_by: HEAD_EMAIL, decided_by_person_id: HEAD });
      const second = await act(redemption.id, "decline", BOSS_EMAIL, BOSS);
      expect(second.acted).toBe(false);
      expect(second.redemption).toMatchObject({ status: "approved", decided_by: HEAD_EMAIL });
      expect(await ledger(redemption.id)).toEqual(["hold"]);
    });

    it("declines once: the points and the stock go back exactly once", async () => {
      await later();
      const before = await available(ALICE);
      const stockBefore = await stock(LUNCH);
      const { redemption } = await request(ALICE, LUNCH);
      expect(await stock(LUNCH)).toBe(stockBefore! - 1);
      expect((await act(redemption.id, "decline")).acted).toBe(true);
      expect((await act(redemption.id, "decline")).acted).toBe(false);
      expect((await act(redemption.id, "approve")).acted).toBe(false);
      expect(await ledger(redemption.id)).toEqual(["hold", "release"]);
      expect(await available(ALICE)).toBe(before);
      expect(await stock(LUNCH)).toBe(stockBefore);
    });

    it("refuses an unknown action, a missing actor or a missing request", async () => {
      await later();
      const { redemption } = await request(ALICE, LUNCH);
      await expect(act(redemption.id, "delete")).rejects.toThrow(/Unknown action/);
      await expect(act(redemption.id, "approve", "  ")).rejects.toThrow(/Who is acting/);
      await expect(act(P(999), "approve")).rejects.toThrow(/Redemption not found/);
      await act(redemption.id, "decline");
    });

    it("is for the service role only: signed-in people (even owners) and anon can't run it", async () => {
      await later();
      const { redemption } = await request(ALICE, LUNCH);
      for (const email of [owner, ALICE_EMAIL]) {
        await actAs(db, email);
        await expect(db.query("select public.kudos_act_on_redemption($1, 'approve', 'x')", [redemption.id])).rejects.toThrow(/permission denied/);
      }
      await actAsAnon(db);
      await expect(db.query("select public.kudos_act_on_redemption($1, 'approve', 'x')", [redemption.id])).rejects.toThrow(/permission denied/);
      await act(redemption.id, "decline");
    });
  });

  describe("redemption_admin_messages", () => {
    it("is the service role's only: signed-in people see nothing and can't write", async () => {
      await later();
      const { redemption } = await request(ALICE, LUNCH);
      await asService();
      await db.query("insert into public.redemption_admin_messages (redemption_id, channel, ts) values ($1, 'D0HEAD', '1700000000.000100')", [redemption.id]);
      await expect(db.query("insert into public.redemption_admin_messages (redemption_id, channel, ts) values ($1, 'D0HEAD', '1700000000.000200')", [redemption.id])).rejects.toThrow(/duplicate key/);
      for (const email of [owner, ALICE_EMAIL]) {
        await actAs(db, email);
        expect((await db.query("select * from public.redemption_admin_messages")).rows).toHaveLength(0);
        await expect(db.query("insert into public.redemption_admin_messages (redemption_id, channel, ts) values ($1, 'D0X', '1.2')", [redemption.id])).rejects.toThrow(/row-level security/);
        await db.query("delete from public.redemption_admin_messages");
      }
      await actAsAnon(db);
      expect((await db.query("select * from public.redemption_admin_messages")).rows).toHaveLength(0);
      await actAsSuperuser(db);
      expect((await one<{ n: number }>("select count(*)::int as n from public.redemption_admin_messages")).n).toBe(1);
      await actAsSuperuser(db);
      const rls = await one<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where relname = 'redemption_admin_messages'");
      expect(rls.relrowsecurity).toBe(true);
      await act(redemption.id, "decline");
    });
  });

  describe("cancel", () => {
    // beforeAll re-applies these files after every migration, and 20261119000200 grants the member
    // variant, kudos_cancel_redemption(), to signed-in users, so these tests still reach its own
    // requester-only checks. The security pass (20261209000100) locks it to the service role and the
    // web now cancels through kudos_cancel_redemption_for(); test/db/security-pass.test.ts checks
    // that final state.
    it("the requester cancels under their own session (as these files grant it): points and stock back once; a repeat changes nothing", async () => {
      await later();
      const before = await available(ALICE);
      const stockBefore = await stock(LUNCH);
      const { redemption } = await request(ALICE, LUNCH);
      await actAs(db, ALICE_EMAIL);
      const first = (await one<{ r: { cancelled: boolean; redemption: Row & { cancelled_at: string | null } } }>("select public.kudos_cancel_redemption($1) as r", [redemption.id])).r;
      expect(first.cancelled).toBe(true);
      expect(first.redemption).toMatchObject({ status: "cancelled", decided_by: "requester", decided_by_person_id: ALICE });
      expect(first.redemption.cancelled_at).not.toBeNull();
      const again = (await one<{ r: { cancelled: boolean } }>("select public.kudos_cancel_redemption($1) as r", [redemption.id])).r;
      expect(again.cancelled).toBe(false);
      expect(await ledger(redemption.id)).toEqual(["hold", "release"]);
      expect(await available(ALICE)).toBe(before);
      expect(await stock(LUNCH)).toBe(stockBefore);
      // An admin can't act on it afterwards, and it can't be ordered.
      expect((await act(redemption.id, "approve")).acted).toBe(false);
      await asService();
      await expect(db.query("select public.transition_redemption($1, 'ordered', 'x', null, null, null, null)", [redemption.id])).rejects.toThrow(/Cannot move a redemption from cancelled/);
    });

    it("someone else can't cancel it (web or Slack), and it can't be cancelled once approved", async () => {
      await later();
      const { redemption } = await request(ALICE, LUNCH);
      await actAs(db, BOB_EMAIL);
      await expect(db.query("select public.kudos_cancel_redemption($1)", [redemption.id])).rejects.toThrow(/Only the person who asked/);
      await actAs(db, owner);
      // An owner with no person row isn't the requester either.
      await expect(db.query("select public.kudos_cancel_redemption($1)", [redemption.id])).rejects.toThrow(/Only the person who asked/);
      await asService();
      await expect(db.query("select public.kudos_cancel_redemption_for($1, $2)", [redemption.id, BOB])).rejects.toThrow(/Only the person who asked/);
      await act(redemption.id, "approve");
      const late = (await one<{ r: { cancelled: boolean; redemption: Row } }>("select public.kudos_cancel_redemption_for($1, $2) as r", [redemption.id, ALICE])).r;
      expect(late).toMatchObject({ cancelled: false, redemption: { status: "approved" } });
      expect(await ledger(redemption.id)).toEqual(["hold"]);
    });

    it("from Slack (service role, the verified user's person) restores a size and colour's stock", async () => {
      await later();
      const { redemption } = await (async () => {
        await asService();
        return (await one<{ r: { redemption: Row } }>(
          "select public.kudos_request_redemption($1, $2, null, $3, $5::jsonb, $4) as r",
          [ALICE, HOODIE, OPT(2), KEY(900), JSON.stringify(DELIVERY_JSON)],
        )).r;
      })();
      await actAsSuperuser(db);
      expect((await one<{ stock: number }>("select stock from public.prize_variants where id = $1", [OPT(2)])).stock).toBe(0);
      await asService();
      const done = (await one<{ r: { cancelled: boolean } }>("select public.kudos_cancel_redemption_for($1, $2) as r", [redemption.id, ALICE])).r;
      expect(done.cancelled).toBe(true);
      await actAsSuperuser(db);
      expect((await one<{ stock: number }>("select stock from public.prize_variants where id = $1", [OPT(2)])).stock).toBe(1);
    });

    it("signed-in people can't call the Slack variant; anon can't call either", async () => {
      await later();
      const { redemption } = await request(ALICE, LUNCH);
      await actAs(db, ALICE_EMAIL);
      await expect(db.query("select public.kudos_cancel_redemption_for($1, $2)", [redemption.id, ALICE])).rejects.toThrow(/permission denied/);
      await actAsAnon(db);
      await expect(db.query("select public.kudos_cancel_redemption($1)", [redemption.id])).rejects.toThrow(/permission denied/);
      await act(redemption.id, "decline");
    });
  });

  describe("custom gift card amounts", () => {
    it("prices it on the server: ceil(amount / dollars per point), stores the amount, USD and the product", async () => {
      await later();
      const { redemption } = await request(ALICE, ANY, { amount: "20" });
      expect(redemption).toMatchObject({ points: 200, value_cents: 2000, currency: "USD", option_label: "$20", tremendous_product_id: "ANYC0001" });
      await act(redemption.id, "decline");
      const odd = await request(ALICE, ANY, { amount: "20.05" });
      expect(odd.redemption).toMatchObject({ points: 201, value_cents: 2005, option_label: "$20.05" });
      await act(odd.redemption.id, "decline");
    });

    it("refuses below the minimum, above the maximum, three decimals, zero or negative, and no amount", async () => {
      await later();
      await expect(request(ALICE, ANY, { amount: "4.99" })).rejects.toThrow(/Enter an amount from \$5\.00 to \$100\.00/);
      await expect(request(ALICE, ANY, { amount: "100.01" })).rejects.toThrow(/Enter an amount from \$5\.00 to \$100\.00/);
      await expect(request(ALICE, ANY, { amount: "12.345" })).rejects.toThrow(/dollars and cents/);
      await expect(request(ALICE, ANY, { amount: "0" })).rejects.toThrow(/dollars and cents/);
      await expect(request(ALICE, ANY, { amount: "-5" })).rejects.toThrow(/dollars and cents/);
      await expect(request(ALICE, ANY)).rejects.toThrow(/Enter an amount/);
      // A non-number never gets past the parameter's type.
      await expect(request(ALICE, ANY, { amount: "twenty" })).rejects.toThrow(/invalid input syntax/);
      // An amount list on an any-amount card, or an amount on a fixed one, is refused.
      await expect(request(ALICE, ANY, { denom: OPT(1), amount: "20" })).rejects.toThrow(/takes an amount you type/);
      await expect(request(ALICE, COFFEE, { amount: "25" })).rejects.toThrow(/Pick one of the gift card amounts/);
      await actAsSuperuser(db);
      expect((await one<{ n: number }>("select count(*)::int as n from public.redemptions where prize_id = $1 and status = 'requested'", [ANY])).n).toBe(0);
    });

    it("needs a point value and a product, and enough points", async () => {
      await later();
      await actAsSuperuser(db);
      await db.query("update public.settings set dollars_per_point = 0");
      await expect(request(ALICE, ANY, { amount: "20" })).rejects.toThrow(/need a point value/);
      await db.query("update public.settings set dollars_per_point = 0.10");
      await expect(request(BOB, ANY, { amount: "100" })).resolves.toMatchObject({ created: true });
      await later();
      await actAsSuperuser(db);
      await db.query("update public.settings set dollars_per_point = 0.01");
      await expect(request(BOB, ANY, { amount: "100" })).rejects.toThrow(/Not enough points: \d+ available, 10000 needed/);
      await db.query("update public.settings set dollars_per_point = 0.10");
    });

    it("fixed amounts still work as before (the listed amount's points and product)", async () => {
      await later();
      const { redemption } = await request(ALICE, COFFEE, { denom: OPT(1) });
      expect(redemption).toMatchObject({ points: 250, value_cents: 2500, currency: "USD", option_label: "$25", tremendous_product_id: "ABCD1234" });
      await act(redemption.id, "decline");
    });

    it("one checkout key, one redemption; the same amount from another tab within a minute is refused, another amount isn't", async () => {
      await later();
      const first = await request(ALICE, ANY, { amount: "30", key: KEY(500) });
      const again = await request(ALICE, ANY, { amount: "30", key: KEY(500) });
      expect(again.created).toBe(false);
      expect(again.redemption.id).toBe(first.redemption.id);
      await expect(request(ALICE, ANY, { amount: "30" })).rejects.toThrow(/less than a minute ago/);
      await expect(request(ALICE, ANY, { amount: "31" })).resolves.toMatchObject({ created: true });
      // A cancelled request doesn't count as a duplicate.
      await asService();
      await db.query("select public.kudos_cancel_redemption_for($1, $2)", [first.redemption.id, ALICE]);
      await expect(request(ALICE, ANY, { amount: "30" })).resolves.toMatchObject({ created: true });
    });

    it("the prize's range is checked by the table: any amount only for gift cards, min ≤ max", async () => {
      await actAsSuperuser(db);
      await expect(db.query("update public.prizes set amount_mode = 'any' where id = $1", [LUNCH])).rejects.toThrow(/prizes_amount_mode_check/);
      await expect(db.query("update public.prizes set amount_min_cents = 20000 where id = $1", [ANY])).rejects.toThrow(/prizes_amount_mode_check/);
    });
  });

  describe("redeem-time questions", () => {
    it("saves the answers in the prize's order; a required one is needed and a choice must be one of them", async () => {
      await later();
      await expect(request(ALICE, TEE)).rejects.toThrow(/Answer “Size”/);
      await expect(request(ALICE, TEE, { answers: [{ label: "Size", value: "XXL" }] })).rejects.toThrow(/Pick one of the choices for “Size”/);
      await expect(request(ALICE, TEE, { answers: [{ label: "Size", value: "M" }, { label: "Shoe", value: "9" }] })).rejects.toThrow(/don't match/);
      await expect(request(ALICE, TEE, { answers: [{ label: "Size", value: "M" }, { label: "Colour", value: "x".repeat(201) }] })).rejects.toThrow(/under 200/);
      const { redemption } = await request(ALICE, TEE, { answers: [{ label: "Colour", value: " Navy " }, { label: "Size", value: "M" }] });
      expect(redemption.answers).toEqual([
        { label: "Size", value: "M" },
        { label: "Colour", value: "Navy" },
      ]);
      await act(redemption.id, "decline");
      await later();
      const plain = await request(ALICE, TEE, { answers: [{ label: "Size", value: "S" }] });
      expect(plain.redemption.answers).toEqual([{ label: "Size", value: "S" }]);
      await act(plain.redemption.id, "decline");
      await later();
      await expect(request(ALICE, LUNCH, { answers: [{ label: "Size", value: "S" }] })).rejects.toThrow(/don't match/);
    });

    it("save_prize() saves the new columns and keeps them when left out", async () => {
      await asService();
      const id = PRIZE(50);
      const plan = (prize: Record<string, unknown>) => JSON.stringify({ prize, denominations: {}, variants: {}, images: [] });
      await db.query("select public.save_prize($1, true, $2)", [
        id,
        plan({ type: "gift_card", category: "gift_cards", name: "Any card", brand: "Example", point_cost: null, is_published: false, sort_order: 0, amount_mode: "any", amount_min_cents: 1000, amount_max_cents: 5000, tremendous_product_id: "ANYC0002" }),
      ]);
      await db.query("select public.save_prize($1, false, $2)", [id, plan({ type: "gift_card", category: "gift_cards", name: "Any card 2", brand: "Example", point_cost: null, is_published: false, sort_order: 0 })]);
      await actAsSuperuser(db);
      expect(await one("select name, amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id from public.prizes where id = $1", [id])).toEqual({
        name: "Any card 2",
        amount_mode: "any",
        amount_min_cents: 1000,
        amount_max_cents: 5000,
        tremendous_product_id: "ANYC0002",
      });
    });
  });

  describe("approval mode and low-balance settings are super admins' and owners' only", () => {
    it("starts manual, with no threshold", async () => {
      await actAsSuperuser(db);
      expect(await one("select redemption_approval_mode, low_balance_threshold, low_balance_alerted_at from public.settings")).toEqual({
        redemption_approval_mode: "manual",
        low_balance_threshold: null,
        low_balance_alerted_at: null,
      });
      await expect(db.query("update public.settings set redemption_approval_mode = 'always'")).rejects.toThrow(/check constraint/);
    });

    it("an admin can't change them (the rest of the row still saves); a super admin and an owner can", async () => {
      await actAs(db, HEAD_EMAIL);
      await expect(db.query("update public.settings set redemption_approval_mode = 'auto_notify'")).rejects.toThrow(/Only super admins can change how prize requests are approved/);
      await expect(db.query("update public.settings set low_balance_threshold = 50")).rejects.toThrow(/Only super admins can change the low balance alert/);
      await db.query("update public.settings set leaderboard_enabled = true");
      await actAs(db, BOSS_EMAIL);
      await db.query("update public.settings set redemption_approval_mode = 'auto_silent', low_balance_threshold = 50");
      await actAs(db, owner);
      await db.query("update public.settings set redemption_approval_mode = 'auto_notify'");
      await actAsSuperuser(db);
      expect(await one("select redemption_approval_mode, low_balance_threshold::text as t from public.settings")).toEqual({ redemption_approval_mode: "auto_notify", t: "50.00" });
      await db.query("update public.settings set redemption_approval_mode = 'manual', low_balance_threshold = null");
    });

    it("re-running the approval modes migration after the low balance one keeps every guard", async () => {
      await db.exec(MIGRATIONS.find((m) => m.file === "20261119000400_kudos_approval_modes.sql")!.sql);
      await actAs(db, HEAD_EMAIL);
      await expect(db.query("update public.settings set low_balance_threshold = 5")).rejects.toThrow(/Only super admins can change the low balance alert/);
      await expect(db.query("update public.settings set redemption_approval_mode = 'auto_silent'")).rejects.toThrow(/Only super admins/);
    });

    it("old 'auto' becomes auto_notify when the column is first added", async () => {
      const fresh = await createDatabase({ before: "20261119000400_kudos_approval_modes.sql" });
      await fresh.query("update public.settings set gift_card_approval = 'auto'");
      await fresh.exec(MIGRATIONS.find((m) => m.file === "20261119000400_kudos_approval_modes.sql")!.sql);
      expect((await fresh.query<{ m: string }>("select redemption_approval_mode as m from public.settings")).rows[0]!.m).toBe("auto_notify");
      // Running it again keeps a later choice.
      await fresh.query("update public.settings set redemption_approval_mode = 'manual'");
      await fresh.exec(MIGRATIONS.find((m) => m.file === "20261119000400_kudos_approval_modes.sql")!.sql);
      expect((await fresh.query<{ m: string }>("select redemption_approval_mode as m from public.settings")).rows[0]!.m).toBe("manual");
      await fresh.close();
    }, 60_000);
  });

  describe("kudos_low_balance_check()", () => {
    const check = async (balance: number) => {
      await asService();
      return (await one<{ r: string }>("select public.kudos_low_balance_check($1) ->> 'result' as r", [balance])).r;
    };

    it("alerts once per drop below the threshold, re-arms when it's back up, and is off without one", async () => {
      await actAsSuperuser(db);
      await db.query("update public.settings set low_balance_threshold = null, low_balance_alerted_at = null");
      expect(await check(5)).toBe("off");
      await actAsSuperuser(db);
      await db.query("update public.settings set low_balance_threshold = 100");
      expect(await check(150)).toBe("ok");
      expect(await check(99.99)).toBe("alert");
      expect(await check(50)).toBe("below");
      expect(await check(10)).toBe("below");
      expect(await check(100)).toBe("rearmed");
      expect(await check(120)).toBe("ok");
      expect(await check(20)).toBe("alert");
      expect(await check(20)).toBe("below");
      await actAsSuperuser(db);
      await db.query("update public.settings set low_balance_threshold = null");
      expect(await check(20)).toBe("off");
      await actAsSuperuser(db);
      expect((await one<{ a: string | null }>("select low_balance_alerted_at as a from public.settings")).a).toBeNull();
    });

    it("returns the claim it wrote (to the millisecond), the same one stored, so the app can give back exactly it", async () => {
      await actAsSuperuser(db);
      await db.query("update public.settings set low_balance_threshold = 100, low_balance_alerted_at = null");
      await asService();
      const { r } = await one<{ r: { result: string; alerted_at: string } }>("select public.kudos_low_balance_check(1) as r");
      expect(r.result).toBe("alert");
      await actAsSuperuser(db);
      const stored = (await one<{ a: Date }>("select low_balance_alerted_at as a from public.settings")).a;
      expect(new Date(r.alerted_at).getTime()).toBe(new Date(stored).getTime());
      await asService();
      expect((await one<{ r: { alerted_at: string | null } }>("select public.kudos_low_balance_check(1) as r")).r).toEqual({ result: "below", alerted_at: null });
      await actAsSuperuser(db);
      await db.query("update public.settings set low_balance_threshold = null, low_balance_alerted_at = null");
    });

    it("is for the service role only", async () => {
      await actAs(db, owner);
      await expect(db.query("select public.kudos_low_balance_check(1)")).rejects.toThrow(/permission denied/);
    });
  });
});
