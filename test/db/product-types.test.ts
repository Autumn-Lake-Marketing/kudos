import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_TYPES } from "@/lib/points/product-types";
import { FIRST_SHELF } from "@/lib/seed/premium-shelf";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

// prizes.product_type: the column and its fixed list, save_prize() with it (same callers as before),
// and the starter shelf's 30 filled in without touching an admin's own choice.

const FILE = "20261229000100_kudos_product_types.sql";
const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;

const HEAD = "96000000-0000-4000-8000-000000000001";
const MEMBER = "96000000-0000-4000-8000-000000000002";
const HEAD_EMAIL = "pt.head@example.com";
const MEMBER_EMAIL = "pt.member@example.com";
const NEW_PRIZE = "97000000-0000-4000-8000-000000000001";

const plan = (prize: Record<string, unknown>) => JSON.stringify({ prize: { type: "premium_gift", category: "premium_gifts", name: "A gift", description: "", brand: "E2E", point_cost: 100, is_published: true, ...prize } });

describe("product types migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("comes right after order tracking, says how it's applied, and only touches prizes and save_prize()", () => {
    const files = MIGRATIONS.map((m) => m.file);
    expect(files.indexOf(FILE)).toBe(files.indexOf("20261228000100_kudos_order_tracking.sql") + 1);
    expect(MIGRATION.sql).toMatch(/Repo file only: apply it by hand[\s\S]*BEFORE the code that uses it\. Safe to run\n-- more than once/);
    expect([...sql.matchAll(/(?:alter\s+table|update|insert\s+into|delete\s+from)\s+public\.(\w+)/gi)].map((m) => m[1]).every((t) => ["prizes", "prize_denominations", "prize_variants", "prize_images"].includes(t!))).toBe(true);
    expect([...sql.matchAll(/function\s+public\.(\w+)\(/gi)].every((m) => m[1] === "save_prize")).toBe(true);
    expect(sql).not.toMatch(/\b(drop\s+(table|column|function|policy)|create\s+policy|truncate|delete\s+from)\b/i);
    // No later migration puts an older save_prize() back.
    for (const m of MIGRATIONS.filter((x) => x.file > FILE)) expect(stripComments(m.sql), m.file).not.toMatch(/function\s+public\.save_prize/i);
  });

  it("save_prize() is the one before it, plus product_type", () => {
    const fn = (text: string) => /create or replace function public\.save_prize\([\s\S]*?\n\$\$;/.exec(text)![0];
    const before = fn(MIGRATIONS.find((m) => m.file === "20261125000100_kudos_premium_gifts.sql")!.sql);
    const undo = fn(MIGRATION.sql)
      .replace("tremendous_product_id, questions, product_type\n", "tremendous_product_id, questions\n")
      .replace("'[]'::jsonb), p ->> 'product_type'\n", "'[]'::jsonb)\n")
      .replace(" else z.questions end,\n      product_type = case when p ? 'product_type' then p ->> 'product_type' else z.product_type end\n", " else z.questions end\n");
    expect(undo).toBe(before);
  });
});

describe("prizes.product_type (PGlite)", () => {
  let db: PGlite;
  const asSuper = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => {
    await actAsSuperuser(db);
    return (await db.query<T>(text, params)).rows;
  };
  const save = async (id: string, isNew: boolean, p: string) => {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      await db.query("select public.save_prize($1, $2, $3::jsonb)", [id, isNew, p]);
    } finally {
      await actAsSuperuser(db);
    }
  };
  const typeOf = async (where: string, value: string) => (await asSuper<{ product_type: string | null }>(`select z.product_type from public.prizes z left join public.prize_sourcing s on s.prize_id = z.id where ${where} = $1`, [value]))[0]!.product_type;

  beforeAll(async () => {
    // As it is on staging: the shelf's 30 gifts, one renamed and one published by an admin; then the migration.
    db = await createDatabase({ before: FILE });
    await db.query("insert into public.people (id, email, display_name, is_active) values ($1, $3, 'Hadas Head', true), ($2, $4, 'Rina Member', true)", [HEAD, MEMBER, HEAD_EMAIL, MEMBER_EMAIL]);
    await db.query("insert into public.people_giving_settings (person_id, role) values ($1, 'admin')", [HEAD]);
    await db.query("update public.prizes set name = 'Our tumbler', is_published = true where name = 'YETI Rambler 20 oz Tumbler'");
    await db.exec(MIGRATION.sql);
  }, 60_000);
  afterAll(async () => db?.close());

  it("fills in the 30 starter shelf gifts by seed key (a renamed one too) and nothing else", async () => {
    const rows = await asSuper<{ seed_key: string; product_type: string }>("select s.seed_key, z.product_type from public.prizes z join public.prize_sourcing s on s.prize_id = z.id where s.seed_key is not null");
    expect(Object.fromEntries(rows.map((r) => [r.seed_key, r.product_type]))).toEqual(Object.fromEntries(FIRST_SHELF.map((i) => [i.key, i.product_type])));
    expect(rows).toHaveLength(30);
    expect(await asSuper("select 1 from public.prizes z where z.product_type is not null and not exists (select 1 from public.prize_sourcing s where s.prize_id = z.id and s.seed_key is not null)")).toEqual([]);
  });

  it("run again: an admin's own choice stays and nothing changes", async () => {
    await asSuper("update public.prizes z set product_type = 'wellness' from public.prize_sourcing s where s.prize_id = z.id and s.seed_key = 'jbl-go-4'");
    const before = await asSuper("select * from public.prizes order by id");
    await db.exec(MIGRATION.sql);
    expect(await asSuper("select * from public.prizes order by id")).toEqual(before);
    expect(await typeOf("s.seed_key", "jbl-go-4")).toBe("wellness");
  });

  it("only the eight values, or none", async () => {
    const id = (await asSuper<{ id: string }>("select id from public.prizes where name = 'Our tumbler'"))[0]!.id;
    for (const type of [...PRODUCT_TYPES, null]) await asSuper("update public.prizes set product_type = $2 where id = $1", [id, type]);
    for (const bad of ["other", "Drinkware", ""]) await expect(asSuper("update public.prizes set product_type = $2 where id = $1", [id, bad]), bad).rejects.toThrow(/prizes_product_type_check/);
    await asSuper("update public.prizes set product_type = 'drinkware' where id = $1", [id]);
  });

  it("save_prize() sets it, keeps it when it's left out, clears it when it's null, and refuses one that isn't on the list", async () => {
    await save(NEW_PRIZE, true, plan({ product_type: "travel_carry" }));
    expect(await typeOf("z.id::text", NEW_PRIZE)).toBe("travel_carry");
    await save(NEW_PRIZE, false, plan({ name: "Renamed" }));
    expect(await typeOf("z.id::text", NEW_PRIZE)).toBe("travel_carry");
    await expect(save(NEW_PRIZE, false, plan({ product_type: "weapons" }))).rejects.toThrow(/prizes_product_type_check/);
    await save(NEW_PRIZE, false, plan({ product_type: null }));
    expect(await typeOf("z.id::text", NEW_PRIZE)).toBeNull();
    // Points of a premium gift still never change here.
    await save(NEW_PRIZE, false, plan({ point_cost: 5 }));
    expect(await asSuper("select point_cost from public.prizes where id = $1", [NEW_PRIZE])).toEqual([{ point_cost: 100 }]);
  });

  it("save_prize() is still for the server only; an admin sets the type through their own session, a member can't", async () => {
    for (const act of [() => actAs(db, HEAD_EMAIL), () => actAs(db, MEMBER_EMAIL), () => actAsAnon(db)]) {
      await act();
      await expect(db.query("select public.save_prize($1, false, $2::jsonb)", [NEW_PRIZE, plan({})])).rejects.toThrow(/permission denied/);
    }
    await actAs(db, HEAD_EMAIL);
    expect((await db.query("update public.prizes set product_type = 'wellness' where id = $1", [NEW_PRIZE])).affectedRows).toBe(1);
    await actAs(db, MEMBER_EMAIL);
    expect((await db.query("update public.prizes set product_type = 'apparel' where id = $1", [NEW_PRIZE])).affectedRows).toBe(0);
    // Members read it on what the shop shows them, and still none of the buying details.
    expect((await db.query("select product_type from public.prizes where id = $1", [NEW_PRIZE])).rows).toEqual([{ product_type: "wellness" }]);
    expect((await db.query("select * from public.prize_sourcing")).rows).toEqual([]);
    await actAsSuperuser(db);
  });
});
