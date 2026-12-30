import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMigrations, stripComments } from "./migrations";
import { actAs, actAsAnon, actAsSuperuser, createDatabase } from "./pglite";

// The Rewards store's one migration: prizes.is_featured, the admins' Featured flag. One column on
// this repo's own prizes table, no policy, grant or function changes; admins set it through the
// existing prizes_update_admins policy, members only read it on what the shop shows them.

const FILE = "20261215000100_kudos_rewards_featured.sql";
const MIGRATIONS = readMigrations();
const MIGRATION = MIGRATIONS.find((m) => m.file === FILE)!;

const P = (n: number) => `94000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const MEMBER = P(1);
const HEAD = P(2); // the admin role (not super)
const MEMBER_EMAIL = "rf.member@example.com";
const HEAD_EMAIL = "rf.head@example.com";
const LIVE = "95000000-0000-4000-8000-000000000001";
const DRAFT = "95000000-0000-4000-8000-000000000002";
const CARD = "95000000-0000-4000-8000-000000000003";
const NEW_PRIZE = "95000000-0000-4000-8000-000000000004";

describe("Rewards store migration (static)", () => {
  const sql = stripComments(MIGRATION?.sql ?? "");

  it("is the one new migration, after every other", () => {
    expect(MIGRATION).toBeDefined();
    expect(MIGRATIONS.at(-12)!.file).toBe(FILE);
    // Then only the kudos types and GIFs build's migration.
    expect(MIGRATIONS.at(-11)!.file).toBe("20261216000100_kudos_types_messages_gifs.sql");
    // Then the admin layout build's (the Rewards manager role, request notifications).
    expect(MIGRATIONS.at(-10)!.file).toBe("20261217000100_kudos_rewards_manager.sql");
    // Then the Kudos Coach connector build's.
    expect(MIGRATIONS.at(-9)!.file).toBe("20261218000100_kudos_coach_connector.sql");
    // Then the scheduled announcements and holiday sets build's.
    expect(MIGRATIONS.at(-8)!.file).toBe("20261220000100_kudos_scheduled_announcements.sql");
    // Then the V1 launch hardening one (policies rewritten with the same conditions, new columns).
    expect(MIGRATIONS.at(-7)!.file).toBe("20261221000100_kudos_v1_launch_hardening.sql");
    // Then the order tracking build's.
    expect(MIGRATIONS.at(-6)!.file).toBe("20261228000100_kudos_order_tracking.sql");
    // Then the store upgrade build's two (product types, more starter shelf gifts).
    expect(MIGRATIONS.at(-5)!.file).toBe("20261229000100_kudos_product_types.sql");
    expect(MIGRATIONS.at(-4)!.file).toBe("20261229000200_kudos_starter_shelf_more.sql");
    expect(MIGRATIONS.at(-13)!.file).toBe("20261213000100_kudos_slack_signin.sql");
  });

  it("only adds the column, if it's missing: no rows, policies, grants, functions or drops", () => {
    expect(sql.trim().replace(/\s+/g, " ")).toBe("alter table public.prizes add column if not exists is_featured boolean not null default false;");
    expect(sql).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|truncate|drop|grant|revoke|policy|function|trigger)\b/i);
  });
});

describe("prizes.is_featured (PGlite)", () => {
  let db: PGlite;

  async function asSuper<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    return db.query<T>(text, params);
  }
  async function svc<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    await db.exec("set role service_role");
    try {
      return await db.query<T>(text, params);
    } finally {
      await actAsSuperuser(db);
    }
  }
  const featured = async (id: string) => (await asSuper<{ is_featured: boolean }>("select is_featured from public.prizes where id = $1", [id])).rows[0]!.is_featured;

  beforeAll(async () => {
    // The database as it was before this migration, with rewards in it; then the migration.
    db = await createDatabase({ before: FILE });
    await db.query(`insert into public.people (id, email, display_name, is_active) values ($1, $3, 'Rina Member', true), ($2, $4, 'Hadas Head', true)`, [MEMBER, HEAD, MEMBER_EMAIL, HEAD_EMAIL]);
    await db.query(`insert into public.people_giving_settings (person_id, role) values ($1, 'admin')`, [HEAD]);
    await db.query(
      `insert into public.prizes (id, type, category, name, description, brand, point_cost, is_published, is_archived) values
        ($1, 'custom', 'experiences', 'Live lunch', 'Shown.', null, 300, true, false),
        ($2, 'custom', 'experiences', 'Draft lunch', 'Not yet.', null, 300, false, false)`,
      [LIVE, DRAFT],
    );
    await db.query(
      `insert into public.prizes (id, type, category, name, description, brand, is_published, amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id) values
        ($1, 'gift_card', 'gift_cards', 'Example Coffee eGift', 'Coffee.', 'Example Coffee', true, 'any', 500, 10000, 'FAKECOFFEE1')`,
      [CARD],
    );
    await db.exec(MIGRATION.sql);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("is a boolean, not null, default false; rewards that were already there start unfeatured", async () => {
    const column = (
      await asSuper<{ data_type: string; is_nullable: string; column_default: string }>(
        "select data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'prizes' and column_name = 'is_featured'",
      )
    ).rows[0]!;
    expect(column).toEqual({ data_type: "boolean", is_nullable: "NO", column_default: "false" });
    for (const id of [LIVE, DRAFT, CARD]) expect(await featured(id)).toBe(false);
    await expect(asSuper("update public.prizes set is_featured = null where id = $1", [LIVE])).rejects.toThrow(/null/);
  });

  it("is safe to run twice, and running it again keeps what admins chose", async () => {
    await asSuper("update public.prizes set is_featured = true where id = $1", [LIVE]);
    await db.exec(MIGRATION.sql);
    await db.exec(MIGRATION.sql);
    expect(await featured(LIVE)).toBe(true);
    expect(await featured(DRAFT)).toBe(false);
    await asSuper("update public.prizes set is_featured = false where id = $1", [LIVE]);
  });

  it("a member can't change it (or anything else on a reward); an admin can, on any reward", async () => {
    await actAs(db, MEMBER_EMAIL);
    expect((await db.query("update public.prizes set is_featured = true where id = $1", [LIVE])).affectedRows).toBe(0);
    expect((await db.query("update public.prizes set is_featured = true where id = $1", [DRAFT])).affectedRows).toBe(0);
    expect(await featured(LIVE)).toBe(false);
    await actAs(db, HEAD_EMAIL);
    expect((await db.query("update public.prizes set is_featured = true where id = $1", [LIVE])).affectedRows).toBe(1);
    expect((await db.query("update public.prizes set is_featured = true where id = $1", [DRAFT])).affectedRows).toBe(1);
    expect(await featured(LIVE)).toBe(true);
    expect((await db.query("update public.prizes set is_featured = false where id = $1", [DRAFT])).affectedRows).toBe(1);
    expect(await featured(DRAFT)).toBe(false);
    await actAsSuperuser(db);
  });

  it("members read it only on what the shop shows them (the existing policies); visitors read nothing", async () => {
    await actAs(db, MEMBER_EMAIL);
    const rows = (await db.query<{ id: string; is_featured: boolean }>("select id, is_featured from public.prizes where id in ($1, $2) order by id", [LIVE, DRAFT])).rows;
    expect(rows).toEqual([{ id: LIVE, is_featured: true }]);
    await actAsAnon(db);
    expect((await db.query("select is_featured from public.prizes")).rows).toEqual([]);
    await actAsSuperuser(db);
  });

  it("save_prize() never sets it: an edit keeps it, a new reward starts unfeatured", async () => {
    const plan = (name: string) => ({ prize: { type: "custom", category: "experiences", name, description: "", brand: null, point_cost: 300, is_published: true } });
    await svc("select public.save_prize($1, false, $2::jsonb)", [LIVE, JSON.stringify(plan("Live lunch, renamed"))]);
    expect(await featured(LIVE)).toBe(true);
    await svc("select public.save_prize($1, true, $2::jsonb)", [NEW_PRIZE, JSON.stringify(plan("Brand new lunch"))]);
    expect(await featured(NEW_PRIZE)).toBe(false);
  });

  it("the gift card sync never touches it (kudos_sync_gift_card() names its columns)", async () => {
    await asSuper("update public.prizes set is_featured = true where id = $1", [CARD]);
    const sync = async (patch: unknown) => (await svc<{ r: boolean }>("select public.kudos_sync_gift_card($1, $2::jsonb) as r", [CARD, JSON.stringify(patch)])).rows[0]!.r;
    expect(await sync({ name: "Example Coffee eGift, new name" })).toBe(true);
    expect(await sync({ hide: true })).toBe(true);
    expect(await sync({ show_again: true })).toBe(true);
    expect(await featured(CARD)).toBe(true);
  });
});
