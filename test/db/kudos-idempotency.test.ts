import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";
import { readMigrations, stripComments } from "./migrations";

const P = (n: number) => `75000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const GIVER = P(1);
const ALICE = P(2);
const BOB = P(3);
const GONE = P(4);
const ROBOT = P(5);
const TZ = "Asia/Hebron";

const MIGRATION = readMigrations().find((m) => m.file.includes("slack_idempotency"))!;

describe("Slack idempotency migration (static)", () => {
  const sql = stripComments(MIGRATION.sql);

  it("is additive and safe to run twice", () => {
    expect(sql).not.toMatch(/create\s+table\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/add\s+column\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/create\s+(unique\s+)?index\s+(?!if\s+not\s+exists)/i);
    expect(sql).not.toMatch(/drop\s+(table|column)/i);
    for (const m of sql.matchAll(/create\s+policy\s+(\w+)\s/gi)) expect(sql, m[1]).toMatch(new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+${m[1]}\\s`, "i"));
  });
});

describe("create_kudos_once() and the Slack request key (PGlite)", () => {
  let db: PGlite;
  const one = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows[0] as T;
  const n = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(text, params)).n;

  async function asService() {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
  }

  async function once(key: string, recipients: string[], points: number[] | null, giver = GIVER) {
    await asService();
    return one<{ r: { created: boolean; kudos: { id: string; slack_request_key: string } } }>(
      "select public.create_kudos_once($1, $2, $3::uuid[], $4::int[], null, 'thanks!', 'modal', null, $5) as r",
      [key, giver, `{${recipients.join(",")}}`, points ? `{${points.join(",")}}` : null, TZ],
    ).then((row) => row.r);
  }

  beforeAll(async () => {
    db = await createDatabase();
    await db.query(
      `insert into public.people (id, slack_user_id, email, display_name, is_active, is_bot) values
        ($1, 'U1', 'giver@example.com', 'Giver', true, false),
        ($2, 'U2', 'alice@example.com', 'Alice', true, false),
        ($3, 'U3', 'bob@example.com', 'Bob', true, false),
        ($4, 'U4', 'gone@example.com', 'Gone', false, false),
        ($5, 'U5', null, 'Robot', true, true)`,
      [GIVER, ALICE, BOB, GONE, ROBOT],
    );
  }, 60_000);
  afterAll(async () => db?.close());

  beforeEach(async () => {
    await actAsSuperuser(db);
  });

  it("the same key twice makes one kudos and one set of give rows, and returns the same id", async () => {
    const first = await once("V0VIEW00001", [ALICE, BOB], [10, 25]);
    const again = await once("V0VIEW00001", [ALICE, BOB], [10, 25]);
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.kudos.id).toBe(first.kudos.id);
    expect(first.kudos.slack_request_key).toBe("V0VIEW00001");
    await actAsSuperuser(db);
    expect(await n("select count(*)::int as n from public.kudos where slack_request_key = 'V0VIEW00001'")).toBe(1);
    expect(await n("select count(*)::int as n from public.points_ledger where kudos_id = $1", [first.kudos.id])).toBe(2);
    expect(await n("select coalesce(sum(amount), 0)::int as n from public.points_ledger where giver_id = $1", [GIVER])).toBe(35);
  });

  it("a repeat still succeeds after the allowance ran out (its points were already counted)", async () => {
    await actAsSuperuser(db);
    const used = await n("select coalesce(sum(amount), 0)::int as n from public.points_ledger where giver_id = $1", [GIVER]);
    // Use up the rest of the 100-point allowance with other kudos.
    let left = 100 - used;
    let i = 0;
    for (const amount of [50, 25, 10]) {
      while (left >= amount) {
        await once(`T0FILL${(i += 1)}`, [ALICE], [amount]);
        left -= amount;
      }
    }
    await expect(once("T0NEWKEY", [ALICE], [10])).rejects.toThrow(/Not enough points left/);
    const again = await once("V0VIEW00001", [ALICE, BOB], [10, 25]);
    expect(again.created).toBe(false);
  });

  it("plain kudos (no points) are deduplicated too", async () => {
    const first = await once("T0TRIGGER01", [ALICE], null);
    const again = await once("T0TRIGGER01", [ALICE], null);
    expect(again).toMatchObject({ created: false, kudos: { id: first.kudos.id } });
    await actAsSuperuser(db);
    expect(await n("select count(*)::int as n from public.kudos where slack_request_key = 'T0TRIGGER01'")).toBe(1);
  });

  it("the key is unique in the table, whoever tries to reuse it", async () => {
    await once("T0TRIGGER02", [ALICE], null);
    await expect(once("T0TRIGGER02", [GIVER], null, BOB)).rejects.toThrow(/duplicate key|unique/i);
  });

  it("refuses a missing key", async () => {
    await expect(once("", [ALICE], null)).rejects.toThrow(/missing its id/);
  });

  it("the old functions still work without a key (older callers)", async () => {
    await asService();
    const row = await one<{ id: string }>(
      "select (public.create_kudos($1, $2::uuid[], null, 'thanks!', 'modal', null)).id as id",
      [GIVER, `{${ALICE}}`],
    );
    expect(row.id).toBeTruthy();
  });

  it("cannot be called by signed-in users", async () => {
    await actAs(db, "giver@example.com");
    await expect(db.query("select public.create_kudos_once('X', $1, $2::uuid[], null, null, 'x', 'modal', null, 'UTC')", [GIVER, `{${ALICE}}`])).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.query("select public.claim_slack_event('Ev1')")).rejects.toThrow(/permission denied/);
  });

  describe("F20: the giver and recipients must be active teammates, not bots", () => {
    it.each([
      ["an inactive recipient", GIVER, [GONE], /active teammates/],
      ["a bot recipient", GIVER, [ROBOT], /active teammates/],
      ["an unknown recipient", GIVER, [P(99)], /active teammates/],
      ["an inactive giver", GONE, [ALICE], /Only active teammates can give/],
      ["a bot giver", ROBOT, [ALICE], /Only active teammates can give/],
    ])("refuses %s, with or without points", async (_label, giver, recipients, message) => {
      await asService();
      const before = await n("select count(*)::int as n from public.kudos");
      await expect(
        db.query("select public.create_kudos($1, $2::uuid[], null, 'x', 'modal', null)", [giver, `{${recipients.join(",")}}`]),
      ).rejects.toThrow(message);
      await expect(
        db.query("select public.create_kudos_with_points($1, $2::uuid[], $3::int[], null, 'x', 'modal', null, 'UTC')", [
          giver,
          `{${recipients.join(",")}}`,
          `{${recipients.map(() => 0).join(",")}}`,
        ]),
      ).rejects.toThrow(message);
      expect(await n("select count(*)::int as n from public.kudos")).toBe(before);
    });
  });

  describe("claim_slack_event()", () => {
    it("is true the first time an event id is seen and false after", async () => {
      await asService();
      expect((await one<{ c: boolean }>("select public.claim_slack_event('Ev0001') as c")).c).toBe(true);
      expect((await one<{ c: boolean }>("select public.claim_slack_event('Ev0001') as c")).c).toBe(false);
      expect((await one<{ c: boolean }>("select public.claim_slack_event('Ev0002') as c")).c).toBe(true);
    });

    it("forgets receipts older than a week", async () => {
      await actAsSuperuser(db);
      await db.query("update public.slack_event_receipts set received_at = now() - interval '8 days' where event_id = 'Ev0001'");
      await asService();
      expect((await one<{ c: boolean }>("select public.claim_slack_event('Ev0003') as c")).c).toBe(true);
      expect((await one<{ c: boolean }>("select public.claim_slack_event('Ev0001') as c")).c).toBe(true);
    });
  });
});
