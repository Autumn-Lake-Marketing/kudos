import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEGACY_TEMPLATES as DEFAULT_TEMPLATES } from "@/lib/domain/legacy-templates";
import { buildFakeData } from "@/lib/seed/fake-data";
import { renderSeedSql } from "@/lib/seed/seed-sql";
import { readMigrations, readSeed } from "./migrations";
import { createDatabase } from "./pglite";

describe("seed", () => {
  it("supabase/seed.sql is up to date with the generator (run `npm run seed:generate`)", () => {
    expect(readSeed()).toBe(renderSeedSql());
  });

  it("uses fake people only", () => {
    const { people } = buildFakeData();
    expect(people.length).toBeGreaterThanOrEqual(15);
    for (const p of people) expect(p.email).toMatch(/@example\.com$/);
  });

  it("includes a Feb 29 birthday so leap-day handling shows up on staging", () => {
    expect(buildFakeData().celebrations.some((c) => c.kind === "birthday" && c.month === 2 && c.day === 29)).toBe(true);
  });

  it("default values migration matches DEFAULT_TEMPLATES (names, emoji, descriptions, order)", () => {
    const sql = readMigrations().find((m) => m.file.includes("default_values"))!.sql;
    expect(DEFAULT_TEMPLATES.map((v) => v.name)).toEqual([
      "Teamwork",
      "Compassion",
      "Going the Extra Mile",
      "Integrity",
      "Growth",
    ]);
    for (const v of DEFAULT_TEMPLATES) {
      expect(sql).toContain(`('${v.id}', '${v.name}', '${v.emoji}', '${v.description}', ${v.sortOrder})`);
    }
  });
});

describe("Phase 2 seed: example catalogue, points history, redemptions", () => {
  const data = buildFakeData();
  const root = path.resolve(import.meta.dirname, "..", "..");

  it("has one prize of every type, matching the spec's examples, all labeled as editable examples", () => {
    const byName = new Map(data.prizes.map((p) => [p.name, p]));
    expect([...byName.keys()]).toEqual([
      "Extra PTO half-day",
      "Team lunch on us",
      "Pick the next team playlist",
      "Team T-shirt",
      "Coffee gift card",
      "Donate to a local food bank",
    ]);
    expect(new Set(data.prizes.map((p) => p.type))).toEqual(new Set(["custom", "gift_card", "apparel", "donation"]));
    for (const name of ["Extra PTO half-day", "Team lunch on us", "Pick the next team playlist"]) {
      expect(byName.get(name)).toMatchObject({ type: "custom", category: "experiences" });
    }
    expect(byName.get("Team T-shirt")).toMatchObject({ type: "apparel", category: "apparel" });
    expect(byName.get("Donate to a local food bank")).toMatchObject({ type: "donation", category: "give_back" });
    for (const p of data.prizes) {
      expect(p.isExample, p.name).toBe(true);
      expect(p.isPublished && !p.isArchived, p.name).toBe(true);
      expect(p.description, p.name).toMatch(/Example prize/);
    }
  });

  it("prices the coffee gift card at $10 / $25 / $50 and gives the T-shirt sizes and colors with stock", () => {
    const card = data.prizes.find((p) => p.type === "gift_card")!;
    expect(card.pointCost).toBeNull();
    expect(card.denominations.map((d) => d.valueCents)).toEqual([1000, 2500, 5000]);
    expect(card.denominations.every((d) => d.pointCost > 0)).toBe(true);
    const shirt = data.prizes.find((p) => p.type === "apparel")!;
    expect(new Set(shirt.variants.map((v) => v.size))).toEqual(new Set(["S", "M", "L", "XL"]));
    expect(new Set(shirt.variants.map((v) => v.color)).size).toBeGreaterThanOrEqual(2);
    expect(shirt.variants.every((v) => v.stock >= 0)).toBe(true);
    expect(shirt.variants.some((v) => v.stock === 0)).toBe(true);
    expect(shirt.images.length).toBeGreaterThanOrEqual(2);
  });

  it("uses only generic placeholder images that exist in public/", () => {
    const images = data.prizes.flatMap((p) => p.images);
    expect(images.length).toBeGreaterThanOrEqual(data.prizes.length);
    for (const img of images) {
      expect(img.storagePath).toBeNull();
      expect(img.url).toMatch(/^\/prize-placeholders\/[a-z-]+\.svg$/);
      const svg = readFileSync(path.join(root, "public", img.url!), "utf8");
      expect(svg, img.url!).toMatch(/^<svg /);
      // Pictures only: no words, so no brand names or logos.
      expect(svg, img.url!).not.toMatch(/<text|<image|href=/);
    }
  });

  it("has a points history for every fake person, without self-gifts or over-allowance months", () => {
    const people = new Set(data.people.map((p) => p.id));
    const gives = data.ledger.filter((e) => e.kind === "give");
    expect(gives.length).toBeGreaterThan(30);
    const recipients = new Set(gives.map((g) => g.personId));
    expect(recipients.size).toBeGreaterThanOrEqual(12);
    for (const g of gives) {
      expect(people.has(g.personId) && people.has(g.giverId!)).toBe(true);
      expect(g.giverId).not.toBe(g.personId);
      expect([10, 25, 50]).toContain(g.amount);
      const kudos = data.kudos.find((k) => k.id === g.kudosId)!;
      expect(kudos.recipientIds).toContain(g.personId);
      expect(kudos.giverId).toBe(g.giverId);
    }
    // Every giver stays within one monthly allowance over the whole history, so any calendar
    // month is within the limit whenever the seed is loaded.
    const perGiver = new Map<string, number>();
    for (const g of gives) perGiver.set(g.giverId!, (perGiver.get(g.giverId!) ?? 0) + g.amount);
    for (const total of perGiver.values()) expect(total).toBeLessThanOrEqual(100);
    expect(data.ledger.filter((e) => e.kind === "adjust")).toHaveLength(data.people.length);
  });

  it("has at least one redemption in each status, with matching ledger entries", () => {
    const statuses = ["requested", "approved", "ordered", "shipped", "delivered", "declined"] as const;
    for (const status of statuses) expect(data.redemptions.some((r) => r.status === status), status).toBe(true);
    for (const r of data.redemptions) {
      const kinds = data.ledger.filter((e) => e.redemptionId === r.id).map((e) => e.kind).sort();
      const finalized = ["ordered", "shipped", "delivered"].includes(r.status);
      expect(kinds, r.status).toEqual(finalized ? ["hold", "spend"] : r.status === "declined" ? ["hold", "release"] : ["hold"]);
      const prize = data.prizes.find((p) => p.id === r.prizeId)!;
      expect(r.prizeName).toBe(prize.name);
      expect(Boolean(r.shipping), r.prizeName).toBe(prize.type === "apparel");
      if (prize.type === "gift_card") expect(prize.denominations.find((d) => d.id === r.denominationId)!.pointCost).toBe(r.points);
      else if (prize.type === "apparel") expect(prize.variants.some((v) => v.id === r.variantId)).toBe(true);
      else expect(prize.pointCost).toBe(r.points);
    }
    expect(data.redemptions.find((r) => r.status === "shipped")!.trackingUrl).toMatch(/^https:\/\/tracking\.example\.com\//);
    expect(data.redemptions.find((r) => r.status === "declined")!.adminNote).toBeTruthy();
  });

  it("never seeds a gift-card code", () => {
    expect(readSeed()).not.toMatch(/redemption_codes/);
  });
});

describe("Phase 2 seed in Postgres (PGlite)", () => {
  let db: Awaited<ReturnType<typeof createDatabase>>;
  const data = buildFakeData();

  beforeAll(async () => {
    db = await createDatabase({ seed: true });
  }, 60_000);
  afterAll(async () => db?.close());

  it("loads the catalogue, ledger and redemptions", async () => {
    const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from public.${table}`)).rows[0]!.n;
    // The six example prizes from the seed (the 49 premium gifts come from the two starter shelf migrations).
    expect(await count("prizes where type <> 'premium_gift'")).toBe(6);
    expect(await count("prizes where type = 'premium_gift'")).toBe(49);
    expect(await count("prize_denominations")).toBe(3);
    expect(await count("prize_variants")).toBe(8);
    expect(await count("points_ledger")).toBe(data.ledger.length);
    expect(await count("redemptions")).toBe(data.redemptions.length);
    expect(await count("redemption_codes")).toBe(0);
    const statuses = await db.query<{ status: string }>("select distinct status from public.redemptions order by status");
    expect(statuses.rows.map((r) => r.status)).toEqual(["approved", "declined", "delivered", "ordered", "requested", "shipped"]);
  });

  it("ledger totals: every balance is the sum of its entries and never below zero", async () => {
    const expected = new Map<string, number>();
    for (const e of data.ledger) {
      const delta = e.kind === "give" || e.kind === "adjust" || e.kind === "release" ? e.amount : e.kind === "hold" ? -e.amount : 0;
      expected.set(e.personId, (expected.get(e.personId) ?? 0) + delta);
    }
    const res = await db.query<{ id: string; available: number }>(
      "select id, public.points_available(id) as available from public.people order by id",
    );
    expect(res.rows).toHaveLength(15);
    for (const row of res.rows) {
      expect(row.available, row.id).toBe(expected.get(row.id) ?? 0);
      expect(row.available, row.id).toBeGreaterThanOrEqual(0);
    }
    const totals = await db.query<{ kind: string; total: number }>(
      "select kind, sum(amount)::int as total from public.points_ledger group by kind order by kind",
    );
    const sum = (kind: string) => data.ledger.filter((e) => e.kind === kind).reduce((n, e) => n + e.amount, 0);
    expect(totals.rows).toEqual(["adjust", "give", "hold", "release", "spend"].map((kind) => ({ kind, total: sum(kind) })));
  });

  it("no giver is over this month's allowance", async () => {
    const res = await db.query<{ used: number }>(
      `select public.points_given_since(id, public.points_month_start(now(), 'Asia/Hebron')) as used from public.people`,
    );
    for (const row of res.rows) expect(row.used).toBeLessThanOrEqual(100);
  });
});

describe("kudos types and GIFs in the fake seed", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");

  it("recent fake kudos have kudos types, older ones keep their old template; one placeholder GIF of our own on Teamwork", () => {
    const data = buildFakeData();
    expect(data.kudos.some((k) => k.typeKey && !k.templateId)).toBe(true);
    expect(data.kudos.some((k) => k.templateId && !k.typeKey)).toBe(true);
    expect(data.kudos.every((k) => !(k.typeKey && k.templateId))).toBe(true);
    // Never the admins-only type (the fake givers aren't admins).
    expect(data.kudos.some((k) => k.typeKey === "shining-star")).toBe(false);
    const sql = renderSeedSql();
    expect(sql).toContain("(select t.id from public.kudos_types t where t.builtin_key = 'teamwork')");
    expect(sql).toMatch(/insert into public\.kudos_type_gifs \(id, type_id, image_url, alt, created_by\)\nselect '[0-9a-f-]{36}', t\.id, '\/kudos-gifs\/confetti\.gif'/);
    const gif = readFileSync(path.join(root, "public", "kudos-gifs", "confetti.gif"));
    expect(gif.subarray(0, 6).toString("latin1")).toBe("GIF89a");
    expect(gif.length).toBeLessThan(100_000);
  });
});
