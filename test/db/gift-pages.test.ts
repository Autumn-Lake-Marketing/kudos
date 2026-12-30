import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMigrations } from "./migrations";
import { actAs, actAsSuperuser, createDatabase } from "./pglite";

// Gift photos and product pages: no migration, the existing private kudos-prize-images bucket and
// prize_images rows. Members read the photos of shop gifts only (draft, archived and stock-hidden
// gifts' rows and Storage objects stay hidden); only admins change the gallery (order, alt,
// removal) or upload. On a real Postgres (PGlite).

const P = (n: number) => `91000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const MEMBER = P(1);
const HEAD = P(2); // admin role (not super)
const MEMBER_EMAIL = "gp.member@example.com";
const HEAD_EMAIL = "gp.head@example.com";
const LIVE = "92000000-0000-4000-8000-000000000001";
const DRAFT = "92000000-0000-4000-8000-000000000002";
const HIDDEN = "92000000-0000-4000-8000-000000000003";
const ARCHIVED = "92000000-0000-4000-8000-000000000004";

describe("gift photos (PGlite)", () => {
  let db: PGlite;

  async function asSuper<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
    await actAsSuperuser(db);
    return db.query<T>(text, params);
  }

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
    await db.query(`insert into public.people (id, email, display_name, is_active) values ($1, $3, 'Gil Member', true), ($2, $4, 'Hana Head', true)`, [MEMBER, HEAD, MEMBER_EMAIL, HEAD_EMAIL]);
    await db.query(`insert into public.people_giving_settings (person_id, role) values ($1, 'admin')`, [HEAD]);
    await db.query(
      `insert into public.prizes (id, type, category, name, description, brand, point_cost, is_published, is_archived, stock_hidden) values
        ($1, 'premium_gift', 'premium_gifts', 'Live gift', 'Shown.', 'Example Co', 375, true, false, false),
        ($2, 'premium_gift', 'premium_gifts', 'Draft gift', 'Not yet.', 'Example Co', 375, false, false, false),
        ($3, 'premium_gift', 'premium_gifts', 'Hidden gift', 'Out of stock.', 'Example Co', 375, true, false, true),
        ($4, 'premium_gift', 'premium_gifts', 'Archived gift', 'Gone.', 'Example Co', 375, true, true, false)`,
      [LIVE, DRAFT, HIDDEN, ARCHIVED],
    );
    for (const [id, slug] of [[LIVE, "live"], [DRAFT, "draft"], [HIDDEN, "hidden"], [ARCHIVED, "archived"]] as const) {
      for (const n of [1, 2]) {
        const path = `prizes/${id}/${slug}-0${n}.jpg`;
        await db.query("insert into public.prize_images (prize_id, storage_path, alt, sort_order) values ($1, $2, $3, $4)", [id, path, `${slug} ${n}`, n - 1]);
        await db.query("insert into storage.objects (bucket_id, name) values ('kudos-prize-images', $1)", [path]);
      }
    }
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("adds no migration (the gift card catalog one is followed only by the surveys build's and the awards and challenges, QR recognition, celebrations and export, security pass, Slack sign-in, Rewards store, kudos types, admin layout, Coach connector and scheduled announcements builds')", () => {
    const files = readMigrations().map((m) => m.file);
    expect(files.filter((f) => f > "20261126000100_kudos_gift_card_catalog.sql")).toEqual(["20261130000100_kudos_surveys.sql", "20261130000200_kudos_awards_challenges.sql", "20261130000300_kudos_qr_recognition.sql", "20261201000300_kudos_celebrations_export.sql", "20261209000100_kudos_security_pass.sql", "20261213000100_kudos_slack_signin.sql", "20261215000100_kudos_rewards_featured.sql", "20261216000100_kudos_types_messages_gifs.sql", "20261217000100_kudos_rewards_manager.sql", "20261218000100_kudos_coach_connector.sql", "20261220000100_kudos_scheduled_announcements.sql", "20261221000100_kudos_v1_launch_hardening.sql", "20261228000100_kudos_order_tracking.sql", "20261229000100_kudos_product_types.sql", "20261229000200_kudos_starter_shelf_more.sql", "20261230000100_kudos_catalog_drafts.sql", "20261230000200_kudos_catalog_expansion.sql", "20261230000300_kudos_catalog_refresh.sql"]);
    expect(files).toContain("20261126000100_kudos_gift_card_catalog.sql");
  });

  it("the bucket is still private with the 2 MB limit and image types only", async () => {
    const bucket = (await asSuper<{ public: boolean; file_size_limit: number; allowed_mime_types: string[] }>("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'kudos-prize-images'")).rows[0]!;
    expect(bucket).toEqual({ public: false, file_size_limit: 2097152, allowed_mime_types: ["image/png", "image/jpeg", "image/webp", "image/gif"] });
  });

  it("a member reads the photos (rows and Storage objects) of a shop gift only, never a draft, hidden or archived one's", async () => {
    await actAs(db, MEMBER_EMAIL);
    const rows = (await db.query<{ prize_id: string }>("select prize_id from public.prize_images where prize_id in ($1, $2, $3, $4)", [LIVE, DRAFT, HIDDEN, ARCHIVED])).rows;
    expect(new Set(rows.map((r) => r.prize_id))).toEqual(new Set([LIVE]));
    const objects = (await db.query<{ name: string }>("select name from storage.objects where bucket_id = 'kudos-prize-images' and name like 'prizes/9200%' order by name")).rows.map((r) => r.name);
    expect(objects).toEqual([`prizes/${LIVE}/live-01.jpg`, `prizes/${LIVE}/live-02.jpg`]);
    for (const [id, slug] of [[DRAFT, "draft"], [HIDDEN, "hidden"], [ARCHIVED, "archived"]] as const) {
      expect((await db.query("select 1 from storage.objects where name = $1", [`prizes/${id}/${slug}-01.jpg`])).rows, slug).toHaveLength(0);
    }
    await actAsSuperuser(db);
  });

  it("an admin sees every gift's photos (for the gallery and the Gift shelf)", async () => {
    await actAs(db, HEAD_EMAIL);
    expect((await db.query("select 1 from storage.objects where name like 'prizes/9200%'")).rows).toHaveLength(8);
    expect((await db.query("select 1 from public.prize_images where prize_id = $1", [DRAFT])).rows).toHaveLength(2);
    await actAsSuperuser(db);
  });

  it("a member can't reorder, re-describe, remove or upload photos; an admin can", async () => {
    await actAs(db, MEMBER_EMAIL);
    expect((await db.query("update public.prize_images set sort_order = 9, alt = 'Hacked' where prize_id = $1", [LIVE])).affectedRows).toBe(0);
    expect((await db.query("delete from public.prize_images where prize_id = $1", [LIVE])).affectedRows).toBe(0);
    await expect(db.query("insert into public.prize_images (prize_id, url, alt) values ($1, 'https://images.example.com/x.png', 'x')", [LIVE])).rejects.toThrow(/row-level security/);
    await expect(db.query("insert into storage.objects (bucket_id, name) values ('kudos-prize-images', $1)", [`prizes/${LIVE}/evil.png`])).rejects.toThrow(/row-level security/);
    expect((await db.query("delete from storage.objects where name = $1", [`prizes/${LIVE}/live-01.jpg`])).affectedRows).toBe(0);
    expect((await db.query("update public.prizes set description = 'Hacked' where id = $1", [LIVE])).affectedRows).toBe(0);
    await actAs(db, HEAD_EMAIL);
    expect((await db.query("update public.prize_images set sort_order = case sort_order when 0 then 1 else 0 end where prize_id = $1", [LIVE])).affectedRows).toBe(2);
    expect((await db.query("update public.prize_images set alt = 'Front' where prize_id = $1 and sort_order = 0", [LIVE])).affectedRows).toBe(1);
    expect((await db.query("update public.prizes set description = 'Shown.\n\n- One' where id = $1", [LIVE])).affectedRows).toBe(1);
    expect((await db.query("insert into storage.objects (bucket_id, name) values ('kudos-prize-images', $1)", [`prizes/${LIVE}/live-03.jpg`])).affectedRows).toBe(1);
    await actAsSuperuser(db);
    const alts = (await db.query<{ alt: string; sort_order: number }>("select alt, sort_order from public.prize_images where prize_id = $1 order by sort_order", [LIVE])).rows;
    expect(alts).toEqual([
      { alt: "Front", sort_order: 0 },
      { alt: "live 1", sort_order: 1 },
    ]);
  });

  it("a description over 2000 characters is refused by the table", async () => {
    await expect(asSuper("update public.prizes set description = $2 where id = $1", [LIVE, "x".repeat(2001)])).rejects.toThrow(/check/);
  });
});
