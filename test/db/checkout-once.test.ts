import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";
import { ALL_TABLES } from "./tables";

// Test-only people and prizes (ids that never clash with the seed or the other DB tests).
const P = (n: number) => `75000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const PRIZE = (n: number) => `75100000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const OPT = (n: number) => `75200000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const KEY = (n: number) => `checkout-key-${n.toString().padStart(8, "0")}`;

const MIGRATION = readMigrations().find((m) => m.file.includes("checkout_once"))!;

describe("checkout-once migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is additive and safe to run twice", () => {
    expect(sql).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/create\s+(unique\s+)?index\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/create\s+function\s/i);
    expect(sql).not.toMatch(/drop\s+(table|column)/i);
    // (The only updates are the existing stock reservation inside request_redemption().)
    expect(sql).not.toMatch(/\bdelete\s+from\b|\btruncate\b/i);
    expect([...sql.matchAll(/\bupdate\s+public\.(\w+)/gi)].map((m) => m[1])).toEqual(["prize_variants", "prizes"]);
  });

  it("only touches Kudos tables", () => {
    const touched = [...sql.matchAll(/alter\s+table\s+public\.(\w+)/gi), ...sql.matchAll(/\bon\s+public\.(\w+)/gi)].map((m) => m[1]!);
    expect(touched.length).toBeGreaterThan(0);
    for (const table of touched) expect(ALL_TABLES, table).toContain(table);
  });

  it("both functions lock the person before reading their redemptions", () => {
    for (const name of ["request_redemption", "request_redemption_once"]) {
      const body = sql.slice(sql.indexOf(`function public.${name}(`));
      const end = body.indexOf("$$;", body.indexOf("$$") + 2);
      const fn = body.slice(0, end);
      const lock = fn.search(/from public\.people p where p\.id = p_person_id[^;]*for update/);
      expect(lock, name).toBeGreaterThan(0);
      expect(lock, name).toBeLessThan(fn.indexOf("from public.redemptions"));
    }
  });
});

describe("one checkout, one redemption (PGlite)", () => {
  let db: PGlite;
  const admin = PLACEHOLDER_OWNER_EMAILS[0]!;
  const ALICE = P(1);

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }
  const rows = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;

  /** request_redemption_once() as the checkout calls it. */
  async function checkout(person: string, prize: string, key: string, options: { denom?: string } = {}) {
    await asService();
    const [row] = await rows<{ r: { created: boolean; redemption: { id: string; status: string; request_key: string } } }>(
      "select public.request_redemption_once($1, $2, $3, null, null, $4) as r",
      [person, prize, options.denom ?? null, key],
    );
    return row!.r;
  }

  async function holds(person: string) {
    await actAsSuperuser(db);
    return (await rows<{ n: number }>("select count(*)::int as n from public.points_ledger where person_id = $1 and kind = 'hold'", [person]))[0]!.n;
  }
  async function redemptions(person: string) {
    await actAsSuperuser(db);
    return (await rows<{ n: number }>("select count(*)::int as n from public.redemptions where person_id = $1", [person]))[0]!.n;
  }
  /** As if a minute had passed since this person's requests. */
  async function aMinuteLater(person: string) {
    await actAsSuperuser(db);
    await db.query("update public.redemptions set requested_at = requested_at - interval '61 seconds' where person_id = $1", [person]);
  }
  async function newPerson(n: number, points: number) {
    await actAsSuperuser(db);
    await db.query("insert into public.people (id, email, display_name) values ($1, $2, $3)", [P(n), `person.${n}@example.com`, `Person ${n}`]);
    await asService();
    await db.query("select public.adjust_points($1, $2, 'test credit', $3)", [P(n), points, admin]);
    return P(n);
  }

  beforeAll(async () => {
    db = await createDatabase();
    // Run the migration a second time: it must be safe to apply again.
    await db.exec(MIGRATION.sql);
    await db.query(
      `insert into public.prizes (id, type, category, name, point_cost, is_published) values
        ($1, 'custom', 'experiences', 'Team lunch', 100, true),
        ($2, 'custom', 'experiences', 'Pick the playlist', 100, true)`,
      [PRIZE(1), PRIZE(2)],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, brand, is_published) values ($1, 'gift_card', 'gift_cards', 'Coffee card', 'Corner Coffee', true)`,
      [PRIZE(3)],
    );
    await db.query(
      `insert into public.prize_denominations (id, prize_id, value_cents, point_cost, is_active) values ($1, $3, 1000, 100, true), ($2, $3, 2500, 250, true)`,
      [OPT(1), OPT(2), PRIZE(3)],
    );
    await db.query("insert into public.people (id, email, display_name) values ($1, 'alice.adams@example.com', 'Alice')", [ALICE]);
    await asService();
    await db.query("select public.adjust_points($1, 1000, 'test credit', $2)", [ALICE, admin]);
  }, 60_000);

  afterAll(async () => db?.close());

  it("the same key twice (a double click) gives back the first redemption: one row, one hold", async () => {
    const first = await checkout(ALICE, PRIZE(1), KEY(1));
    const again = await checkout(ALICE, PRIZE(1), KEY(1));
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.redemption.id).toBe(first.redemption.id);
    expect(first.redemption.request_key).toBe(KEY(1));
    expect(await redemptions(ALICE)).toBe(1);
    expect(await holds(ALICE)).toBe(1);
  });

  it("the same key still replays a minute later (a resubmitted page), never a second redemption", async () => {
    await aMinuteLater(ALICE);
    const again = await checkout(ALICE, PRIZE(1), KEY(1));
    expect(again.created).toBe(false);
    expect(await redemptions(ALICE)).toBe(1);
  });

  it("a second tab (new key, same prize and option) within a minute is refused with a friendly message", async () => {
    const person = await newPerson(10, 1000);
    await checkout(person, PRIZE(1), KEY(10));
    await expect(checkout(person, PRIZE(1), KEY(11))).rejects.toThrow(/less than a minute ago, so we didn't place it twice/);
    expect(await redemptions(person)).toBe(1);
    expect(await holds(person)).toBe(1);
    // A different prize, or a different amount of the same gift card, is fine.
    await expect(checkout(person, PRIZE(2), KEY(12))).resolves.toMatchObject({ created: true });
    await expect(checkout(person, PRIZE(3), KEY(13), { denom: OPT(1) })).resolves.toMatchObject({ created: true });
    await expect(checkout(person, PRIZE(3), KEY(14), { denom: OPT(2) })).resolves.toMatchObject({ created: true });
    await expect(checkout(person, PRIZE(3), KEY(15), { denom: OPT(1) })).rejects.toThrow(/less than a minute ago/);
  });

  it("the plain request_redemption() refuses the same prize within a minute too (whatever calls it)", async () => {
    const person = await newPerson(20, 500);
    await asService();
    await db.query("select public.request_redemption($1, $2, null, null, null)", [person, PRIZE(1)]);
    await expect(db.query("select public.request_redemption($1, $2, null, null, null)", [person, PRIZE(1)])).rejects.toThrow(
      /less than a minute ago/,
    );
    // Five arguments by name (the app before this change) still work.
    await expect(
      db.query("select id from public.request_redemption(p_person_id => $1, p_prize_id => $2, p_denomination_id => null, p_variant_id => null, p_shipping => null)", [
        person,
        PRIZE(2),
      ]),
    ).resolves.toBeTruthy();
  });

  it("asking again after a minute, or after the first was declined, works", async () => {
    const person = await newPerson(30, 500);
    const first = await checkout(person, PRIZE(1), KEY(30));
    await aMinuteLater(person);
    await expect(checkout(person, PRIZE(1), KEY(31))).resolves.toMatchObject({ created: true });

    const other = await newPerson(31, 500);
    const declined = await checkout(other, PRIZE(1), KEY(32));
    await asService();
    await db.query("select public.transition_redemption($1, 'declined', $2, null, null, null, null)", [declined.redemption.id, admin]);
    await expect(checkout(other, PRIZE(1), KEY(33))).resolves.toMatchObject({ created: true });
    expect(first.created).toBe(true);
  });

  it("someone who can't afford a second one hears 'not enough points', not the duplicate message", async () => {
    const person = await newPerson(40, 100);
    await checkout(person, PRIZE(1), KEY(40));
    await expect(checkout(person, PRIZE(1), KEY(41))).rejects.toThrow(/Not enough points: 0 available, 100 needed/);
  });

  it("two tabs at once: exactly one redemption, whatever the keys", async () => {
    const person = await newPerson(50, 1000);
    await asService();
    const attempts = await Promise.allSettled([
      db.query("select public.request_redemption_once($1, $2, null, null, null, $3)", [person, PRIZE(1), KEY(50)]),
      db.query("select public.request_redemption_once($1, $2, null, null, null, $3)", [person, PRIZE(1), KEY(51)]),
      db.query("select public.request_redemption_once($1, $2, null, null, null, $3)", [person, PRIZE(1), KEY(50)]),
    ]);
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(2);
    expect(await redemptions(person)).toBe(1);
    expect(await holds(person)).toBe(1);
  });

  it("the key is required, well-formed, and unique per person", async () => {
    await asService();
    await expect(db.query("select public.request_redemption_once($1, $2, null, null, null, null)", [ALICE, PRIZE(2)])).rejects.toThrow(
      /missing its key/,
    );
    await expect(checkout(ALICE, PRIZE(2), "short")).rejects.toThrow(/request_key/);
    await actAsSuperuser(db);
    const [first] = await rows<{ id: string }>("select id from public.redemptions where request_key = $1", [KEY(1)]);
    await expect(
      db.query(
        "insert into public.redemptions (person_id, prize_id, prize_name, points, request_key) values ($1, $2, 'x', 1, $3)",
        [ALICE, PRIZE(1), KEY(1)],
      ),
    ).rejects.toThrow(/duplicate key|unique/);
    expect(first?.id).toBeTruthy();
  });

  it("members can't call either function", async () => {
    await actAs(db, "alice.adams@example.com");
    await expect(db.query("select public.request_redemption_once($1, $2, null, null, null, $3)", [ALICE, PRIZE(2), KEY(90)])).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.query("select public.request_redemption($1, $2, null, null, null, $3)", [ALICE, PRIZE(2), KEY(91)])).rejects.toThrow(
      /permission denied/,
    );
  });
});
