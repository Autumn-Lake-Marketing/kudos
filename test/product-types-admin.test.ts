/**
 * A gift's product type in admin: the prize form (parsed and checked on the server), the Gift shelf's
 * own form, who may change it, and what SupabaseStore sends. Then the starter shelf's data: unique,
 * priced by the rule, with a product type each and, for the added gifts, a backup link that isn't
 * Amazon. MemoryStore and a fake database; no network.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { duplicatePrizeInput, parsePrizeForm, prizeInputOf } from "@/lib/points/prize-form";
import { isProductType, PRODUCT_TYPES } from "@/lib/points/product-types";
import { isAmazonUrl } from "@/lib/premium/amazon";
import { premiumPoints } from "@/lib/points/premium";
import { buildFakeData } from "@/lib/seed/fake-data";
import { ADDED_SHELF, premiumShelfRows, STARTER_SHELF } from "@/lib/seed/premium-shelf";
import { FakeSupabase } from "./fake-supabase";
import { renderHtml } from "./render";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getAdminDeps: async () => ({ store: ctx.store, slack: null }),
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { savePrizeAction } = await import("@/app/admin/points-actions");
const { saveProductTypeAction } = await import("@/app/admin/rewards/actions");
const { default: EditPrizePage } = await import("@/app/admin/prizes/[id]/page");
const { default: GiftPage } = await import("@/app/admin/rewards/gift-shelf/[id]/page");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const MAYA: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack" };
const ID = "premium-jbl-charge-6";
const PREV = { ok: false, message: "" };
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const saved = () => ctx.store.prizes.find((p) => p.id === ID)!;
const FIELDS = { id: ID, type: "premium_gift", name: "JBL Charge 6", description: "Loud.", brand: "JBL", pointCost: "1695", isPublished: "on" };

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  const rows = premiumShelfRows({ published: ["jbl-charge-6"] });
  ctx.store.prizes.push(...rows.prizes);
  for (const s of rows.sourcing) ctx.store.sourcing.set(s.prizeId, s);
  ctx.user = OWNER;
});

describe("the prize form", () => {
  const read = (fields: Record<string, string>) => (name: string) => fields[name] ?? "";

  it("takes a type from the list, or none, for things we ship; anything else is refused", () => {
    const parse = (type: "premium_gift" | "apparel" | "custom", fields: Record<string, string>) =>
      parsePrizeForm(type, read({ name: "A gift", pointCost: "100", category: "experiences", "variant.0.size": "M", "variant.0.color": "Navy", productTypeShown: "1", ...fields }));
    expect(parse("premium_gift", { productType: "wellness" })).toMatchObject({ ok: true, input: { productType: "wellness" } });
    expect(parse("premium_gift", { productType: "" })).toMatchObject({ ok: true, input: { productType: null } });
    expect(parse("apparel", { productType: "drinkware" })).toMatchObject({ ok: true, input: { productType: "drinkware" } });
    expect(parse("premium_gift", { productType: "weapons" })).toEqual({ ok: false, message: "Pick a product type from the list." });
    // Not a thing we ship: never read, even when sent.
    const lunch = parse("custom", { productType: "wellness" });
    expect(lunch.ok && "productType" in lunch.input).toBe(false);
  });

  it("a form opened before the field keeps what's saved; a copy takes it along", async () => {
    const old = parsePrizeForm("premium_gift", read({ name: "A gift", pointCost: "100" }));
    expect(old.ok && "productType" in old.input).toBe(false);
    expect(await savePrizeAction(PREV, form(FIELDS))).toMatchObject({ ok: true });
    expect(saved().productType).toBe("tech_audio");
    expect("productType" in prizeInputOf(saved())).toBe(false);
    expect(duplicatePrizeInput(saved()).productType).toBe("tech_audio");
  });

  it("saves the choice, the store shows it, and a forged one changes nothing", async () => {
    expect(await savePrizeAction(PREV, form({ ...FIELDS, productTypeShown: "1", productType: "travel_carry" }))).toMatchObject({ ok: true });
    expect(saved().productType).toBe("travel_carry");
    ctx.user = MAYA;
    expect(await storePageHtml({ category: "premium_gifts", product_type: "travel_carry" })).toContain("JBL Charge 6");
    ctx.user = OWNER;
    expect(await savePrizeAction(PREV, form({ ...FIELDS, name: "Forged", productTypeShown: "1", productType: "weapons" }))).toMatchObject({ ok: false });
    expect(saved()).toMatchObject({ name: "JBL Charge 6", productType: "travel_carry" });
  });

  it("the edit page shows the saved type picked, with every choice", async () => {
    const page = await renderHtml(EditPrizePage({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) }));
    expect(page).toContain('<select name="productType">');
    expect(page).toContain('<option value="tech_audio" selected="">Tech &amp; Audio</option>');
    for (const t of PRODUCT_TYPES) expect(page, t).toContain(`<option value="${t}"`);
    const lunch = ctx.store.prizes.find((p) => p.type === "custom")!;
    expect(await renderHtml(EditPrizePage({ params: Promise.resolve({ id: lunch.id }), searchParams: Promise.resolve({}) }))).not.toContain('name="productType"');
  });
});

describe("the Gift shelf's product type", () => {
  it("an admin sets it, clears it, and can't set one that isn't on the list or on another kind of prize", async () => {
    expect(await renderHtml(GiftPage({ params: Promise.resolve({ id: ID }) }))).toContain('<option value="tech_audio" selected="">Tech &amp; Audio</option>');
    expect(await saveProductTypeAction(PREV, form({ prizeId: ID, productType: "wellness" }))).toEqual({ ok: true, message: "Product type saved." });
    expect(saved().productType).toBe("wellness");
    expect(await saveProductTypeAction(PREV, form({ prizeId: ID, productType: "weapons" }))).toMatchObject({ ok: false });
    expect(saved().productType).toBe("wellness");
    expect(await saveProductTypeAction(PREV, form({ prizeId: ID, productType: "" }))).toMatchObject({ ok: true });
    expect(saved().productType).toBeNull();
    const lunch = ctx.store.prizes.find((p) => p.type === "custom")!;
    for (const id of [lunch.id, "nope"]) expect(await saveProductTypeAction(PREV, form({ prizeId: id, productType: "wellness" })), id).toMatchObject({ ok: false });
    expect(lunch.productType ?? null).toBeNull();
  });

  it("members and signed-out callers are refused and nothing changes", async () => {
    for (const user of [MAYA, null]) {
      ctx.user = user;
      await expect(saveProductTypeAction(PREV, form({ prizeId: ID, productType: "wellness" }))).rejects.toThrow();
      expect(saved().productType).toBe("tech_audio");
    }
  });
});

describe("SupabaseStore", () => {
  const row = (over: Record<string, unknown>) => ({ id: "11111111-2222-4333-8444-555555555555", type: "premium_gift", category: "premium_gifts", name: "Gift", description: "", brand: null, point_cost: 100, stock: null, is_published: true, is_archived: false, is_example: false, sort_order: 0, created_at: "2026-12-28T00:00:00Z", ...over });
  const storeWith = (...rows: Record<string, unknown>[]) => {
    const db = new FakeSupabase();
    db.table("prizes").push(...rows);
    return { db, store: new SupabaseStore(db as unknown as SupabaseClient) };
  };

  it("reads the column; missing (before the migration), null or unknown is not set", async () => {
    for (const [over, want] of [[{ product_type: "drinkware" }, "drinkware"], [{}, null], [{ product_type: null }, null], [{ product_type: "later_type" }, null]] as const) {
      expect((await storeWith(row(over)).store.listPrizes())[0]!.productType).toBe(want);
    }
  });

  it("sends it to save_prize() only when it was in the form, and sets it alone from the Gift shelf", async () => {
    const { db, store } = storeWith(row({ product_type: "drinkware" }));
    db.rpcs.set("save_prize", (args) => args.p_prize_id);
    const prize = (await store.listPrizes())[0]!;
    await store.savePrize(prize.id, prizeInputOf(prize));
    await store.savePrize(prize.id, { ...prizeInputOf(prize), productType: null });
    const plans = db.calls.filter((c) => c.table === "save_prize").map((c) => (c.payload as { p_plan: { prize: Record<string, unknown> } }).p_plan.prize);
    expect("product_type" in plans[0]!).toBe(false);
    expect(plans[1]).toMatchObject({ product_type: null });
    await store.setProductType(prize.id, "wellness");
    expect(db.calls.at(-1)).toMatchObject({ table: "prizes", action: "update", payload: { product_type: "wellness" } });
  });
});

describe("the starter shelf's data", () => {
  it("48 gifts, each once (key, name, brand and name ignoring case)", () => {
    expect(STARTER_SHELF).toHaveLength(48);
    expect(ADDED_SHELF).toHaveLength(18);
    expect(new Set(STARTER_SHELF.map((i) => i.key)).size).toBe(48);
    expect(new Set(STARTER_SHELF.map((i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())).size).toBe(48);
    for (const i of STARTER_SHELF) expect(i.key, i.key).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("every gift: points by the rule, a product type, an https source and the day it was checked; the added ones in the tier their price falls in", () => {
    const tierOf = (cents: number) => (cents < 50_00 ? "Under $50" : cents < 150_00 ? "$50-150" : cents < 400_00 ? "$150-400" : "$400+");
    for (const i of STARTER_SHELF) {
      expect(premiumPoints(i.regular_cents, 1.07, 0.1), i.key).toBe(i.points);
      expect(isProductType(i.product_type), i.key).toBe(true);
      expect(i.price_source, i.key).toMatch(/^https:\/\/\S+$/);
      expect(i.checked, i.key).toMatch(/^2026-(11-25|12-28)$/);
      expect(i.today_cents, i.key).toBeLessThanOrEqual(i.regular_cents);
    }
    for (const i of ADDED_SHELF) {
      expect(tierOf(i.regular_cents), i.key).toBe(i.tier);
      expect(i.on_sale, i.key).toBe(i.today_cents < i.regular_cents);
    }
  });

  it("the added gifts cover every product type, and are bought and backed up from two stores, never Amazon", () => {
    expect(new Set(ADDED_SHELF.map((i) => i.product_type))).toEqual(new Set(PRODUCT_TYPES));
    for (const i of ADDED_SHELF) {
      for (const link of [i.buy_url, i.backup_buy_url!, i.price_source]) {
        expect(link, i.key).toMatch(/^https:\/\/\S+$/);
        expect(isAmazonUrl(link), i.key).toBe(false);
      }
      expect(i.backup_supplier?.trim(), i.key).toBeTruthy();
      expect(new URL(i.backup_buy_url!).hostname, i.key).not.toBe(new URL(i.buy_url).hostname);
      // No running sale: nothing here ends one on its own.
      expect(i.sale_points, i.key).toBeNull();
    }
  });

  it("the demo store has them all, as drafts unless asked, with their backup links on the admins' side only", () => {
    const rows = premiumShelfRows({ published: ["sonos-roam-2"] });
    expect(rows.prizes).toHaveLength(48);
    expect(rows.prizes.filter((p) => p.isPublished).map((p) => p.name)).toEqual(["Sonos Roam 2"]);
    const roam = rows.sourcing.find((s) => s.seedKey === "sonos-roam-2")!;
    expect(roam).toMatchObject({ backupSupplier: "Best Buy", lastCheckedAt: new Date("2026-12-28T10:00:00.000Z") });
    expect(JSON.stringify(rows.prizes)).not.toContain("bestbuy.com");
  });
});
