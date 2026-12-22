import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, SKIP_MESSAGE, TEST_DATABASE_URL, type TestDatabase } from "./harness";

if (!TEST_DATABASE_URL) console.warn(SKIP_MESSAGE);

/**
 * Blocking a gift card group under real concurrency (each call on its own connection): the Tremendous
 * sync adding cards of that group at the same moment never leaves one in the shop, whichever gets
 * there first; and an admin reordering prizes at the same moment never deadlocks with it.
 */
describe.skipIf(!TEST_DATABASE_URL)("blocking a gift card group under real concurrency (Postgres, many connections)", () => {
  let db: TestDatabase;
  let n = 0;
  const nextId = () => `b10c0000-0000-4000-8000-${String((n += 1)).padStart(12, "0")}`;
  const plan = (name: string) => JSON.stringify({ prize: { type: "gift_card", category: "gift_cards", name, brand: name, is_published: true, amount_mode: "any", amount_min_cents: 500, amount_max_cents: 5000, tremendous_product_id: "PGCARD00001" } });
  const add = async (id: string, group: string) => (await db.service<{ r: boolean }>("select public.kudos_add_catalog_gift_card($1, $2::jsonb, $3) as r", [id, plan(id), group])).rows[0]!.r;
  const block = (group: string, on: boolean) => db.service("select public.kudos_set_gift_card_group_block($1, $2)", [group, on]);
  const inShop = async (group: string) => (await db.service<{ n: number }>("select count(*)::int as n from public.prizes where gift_card_group = $1 and is_published and not is_archived", [group])).rows[0]!.n;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 120_000);
  afterAll(async () => db?.close());

  it("cards added while an admin blocks their group are refused or archived, never left in the shop", async () => {
    let refused = 0;
    let added = 0;
    for (let round = 0; round < 12; round++) {
      const group = `race_${round}`;
      const results = await Promise.all([...Array.from({ length: 4 }, () => add(nextId(), group)), block(group, true), ...Array.from({ length: 4 }, () => add(nextId(), group))]);
      for (const r of results) if (r === true) added += 1;
      for (const r of results) if (r === false) refused += 1;
      expect(await inShop(group), `round ${round}`).toBe(0);
      await block(group, false);
    }
    expect(added + refused).toBe(12 * 8);
  });

  it("blocking while an admin reorders the prizes: both finish, no deadlock", async () => {
    for (let i = 0; i < 40; i++) await add(nextId(), "reorder");
    const ids = (await db.service<{ id: string }>("select id from public.prizes where not is_archived order by sort_order desc, id desc")).rows.map((r) => r.id);
    for (let round = 0; round < 8; round++) {
      const [reorder] = await Promise.allSettled([db.service("select public.kudos_reorder_prizes($1::uuid[])", [ids]), block("reorder", true)]);
      // Blocked first: the list the admin sent is out of date, which is said (never a deadlock).
      if (reorder.status === "rejected") expect(String(reorder.reason)).not.toMatch(/deadlock/i);
      await db.service("update public.prizes set is_archived = false where gift_card_group = 'reorder'");
      await block("reorder", false);
    }
  });
});
