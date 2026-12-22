/**
 * Rewards as a member after the Tremendous catalog sync: the synced gift cards are there (with the
 * subcategory filter, A to Z after everything else), hidden ones never are, and nothing about
 * costs, buy links, suppliers or Tremendous product ids reaches the page. Fake data and the fake
 * Tremendous only; no network.
 */
import { renderHtml } from "./render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { clearCatalogCache } from "@/lib/fulfillment/tremendous/catalog";
import { syncTremendousCatalog } from "@/lib/fulfillment/tremendous/sync";
import { catalogPrizeId } from "@/lib/fulfillment/tremendous/sync-plan";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { redeemablePrizes, redeemModal } from "@/lib/slack/redeem";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, slack: null as unknown as FakeSlackClient }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: RewardsPage } = await import("@/app/rewards/page");
const { default: PrizePage } = await import("@/app/rewards/[id]/page");
const { default: EditPrizePage } = await import("@/app/admin/prizes/[id]/page");

const MAYA = "maya.cohen@example.com";
/** The grid an old /rewards?… link lands on: All rewards, or the category's page (test/store-pages.ts). */
const html = (q: Record<string, string> = {}) => storePageHtml(q);
const home = async () => await renderHtml(RewardsPage({ searchParams: Promise.resolve({}) }));
const SECRETS = ["Secret Supplier Co", "https://shop.example.com/secret-tumbler", "Buy the blue one", "Admin-only note"];
let fake: FakeTremendous;

async function sync() {
  clearCatalogCache();
  const result = await syncTremendousCatalog({ ...TREMENDOUS_ON }, ctx.store, { fetchImpl: fake.fetch });
  expect(result.ok).toBe(true);
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  // These cards are in food_and_drink, blocked by default; this suite covers the other rules
  // (blocked groups: test/blocked-groups.test.ts).
  ctx.store.settings.blockedGiftCardGroups = [];
  ctx.slack = new FakeSlackClient();
  ctx.user = { id: "u-maya", email: MAYA, emailVerified: true };
  fake = new FakeTremendous();
  fake.products.push({
    id: "FAKEGONE001",
    name: "Example Gone Card",
    description: "Soon gone.",
    category: "merchant_card",
    subcategory: "fashion",
    disclosure: "",
    currency_codes: ["USD"],
    countries: [{ abbr: "US" }],
    skus: [{ min: 10, max: 10, currency_code: "USD" }, { min: 20, max: 20, currency_code: "USD" }],
    images: [{ src: "https://images.example.com/fake/gone-card.png", type: "card", content_type: "image/png" }],
  });
  // A published premium gift with admin-only buying details (and a regular cost).
  const gift = await ctx.store.savePrize(null, { type: "premium_gift", category: "premium_gifts", name: "Travel tumbler", description: "Keeps coffee hot.", brand: "Example Co", pointCost: 375, stock: null, isPublished: true, denominations: [], variants: [] });
  await ctx.store.savePrizeSourcing({ prizeId: gift.id, buyUrl: SECRETS[1]!, supplier: SECRETS[0]!, buyNote: SECRETS[2]!, tier: null, compareCoins: 2750, notes: SECRETS[3]!, actor: "test@example.com" });
  await ctx.store.setRegularCost({ prizeId: gift.id, cents: 3517, actor: "test@example.com" });
  await sync();
});
afterEach(() => vi.restoreAllMocks());

describe("Rewards (member GET) after the catalog sync", () => {
  it("shows the synced gift cards with their points; never a cost, buy link, supplier or product id", async () => {
    const page = await html();
    for (const name of ["Example Coffee eGift", "Example Books Card", "Example Prepaid Card", "Example Gone Card"]) expect(page).toContain(name);
    expect(page).toContain("Travel tumbler");
    for (const secret of [...SECRETS, "$35.17", "35.17", "2750", "2,750"]) expect(page).not.toContain(secret);
    for (const id of ["FAKECOFFEE1", "FAKEBOOKS01", "FAKEVISA001", "FAKEGONE001"]) expect(page).not.toContain(id);
    expect(page).not.toMatch(/tremendous|testflight|supplier|buy link|regular cost/i);
    // Gift cards at face value: the $10 set amount is 100 points.
    expect(page).toMatch(/Example Gone Card[\s\S]*?100<\/strong> pts/);
  });

  it("the gift card's own page shows its amounts, not where it's bought", async () => {
    const page = await renderHtml(PrizePage({ params: Promise.resolve({ id: catalogPrizeId("FAKEGONE001") }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("Example Gone Card");
    expect(page).not.toMatch(/tremendous|testflight|FAKEGONE001|supplier/i);
  });

  it("premium gifts and the rest come first (the sync adds cards at the end, A to Z); the Gift cards tab is A to Z", async () => {
    const cards = ["Example Books Card", "Example Coffee eGift", "Example Gone Card", "Example Prepaid Card"];
    for (const page of [await html(), await html({ category: "gift_cards" })]) {
      const at = (name: string) => page.indexOf(`<h2>${name}</h2>`);
      const positions = cards.map(at);
      expect(positions.every((p) => p > -1)).toBe(true);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    }
    const all = await html();
    for (const c of cards) expect(all.indexOf(`<h2>${c}</h2>`), c).toBeGreaterThan(all.indexOf("<h2>Travel tumbler</h2>"));
  });

  it("the store home: freshly synced cards fill New gift cards (with the New badge) and the Gift cards tile counts them", async () => {
    const page = await home();
    const row = page.slice(page.indexOf('id="store-new-gift-cards"'));
    expect(page).toContain('id="store-new-gift-cards"');
    expect(row).toContain('href="/rewards/gift-cards?sort=newest"');
    expect((row.split("</section>")[0]!.match(/class="store-card"/g) ?? []).length).toBeGreaterThan(0);
    expect(row.split("</section>")[0]).toContain('<span class="prize-tag new">New</span>');
    const visibleCards = (await ctx.store.listPrizes()).filter((p) => p.category === "gift_cards").length;
    expect(page).toMatch(new RegExp(`<h3>Gift cards</h3><span class="store-tile-count">${visibleCards} items</span>`));
    for (const secret of ["FAKECOFFEE1", "testflight", "Tremendous"]) expect(page).not.toContain(secret);
  });

  it("Gift cards has a subcategory filter (Food and drink, Fashion, …) that narrows the grid", async () => {
    const cards = await html({ category: "gift_cards" });
    expect(cards).toContain('aria-label="Gift card types"');
    for (const label of ["All gift cards", "Entertainment", "Fashion", "Food and drink", "Prepaid cards"]) expect(cards).toContain(label);
    expect(cards).toContain('href="/rewards/gift-cards?group=food_and_drink"');
    const food = await html({ category: "gift_cards", group: "food_and_drink" });
    expect(food).toContain("Example Coffee eGift");
    expect(food).not.toContain("Example Books Card");
    expect(food).not.toContain("Travel tumbler");
    expect(food).toContain('<input type="hidden" name="group" value="food_and_drink"/>');
    // No subcategory row outside Gift cards, and a stray ?group= is ignored there.
    expect(await html()).not.toContain("Gift card types");
    expect(await html({ group: "food_and_drink" })).toContain("Travel tumbler");
  });

  it("a card whose product is gone is hidden from the grid, its filter count and its page, then comes back", async () => {
    fake.products = fake.products.filter((p) => p.id !== "FAKEGONE001");
    await sync();
    const page = await html();
    expect(page).not.toContain("Example Gone Card");
    expect(await html({ category: "gift_cards" })).not.toMatch(/Fashion/);
    await expect(PrizePage({ params: Promise.resolve({ id: catalogPrizeId("FAKEGONE001") }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
    fake.products = new FakeTremendous().products;
    fake.products.push({
      id: "FAKEGONE001",
      name: "Example Gone Card",
      description: "Soon gone.",
      category: "merchant_card",
      subcategory: "fashion",
      disclosure: "",
      currency_codes: ["USD"],
      countries: [{ abbr: "US" }],
      skus: [{ min: 10, max: 10, currency_code: "USD" }],
      images: [],
    });
    await sync();
    expect(await html()).toContain("Example Gone Card");
  });

  it("an unpublished synced card stays out of Rewards after the next sync", async () => {
    await ctx.store.setPrizeFlags(catalogPrizeId("FAKECOFFEE1"), { isPublished: false });
    await sync();
    expect(await html()).not.toContain("Example Coffee eGift");
  });

  it("Slack's redeem list (100 at most) keeps every other reward when hundreds of gift cards are synced", async () => {
    fake.products = Array.from({ length: 150 }, (_, i) => ({
      ...new FakeTremendous().products[0]!,
      id: `FAKEMANY${String(i).padStart(3, "0")}`,
      name: `Example Card ${String(i).padStart(3, "0")}`,
    }));
    await sync();
    // A prize added after the sync goes to the end of the list.
    const later = await ctx.store.savePrize(null, { type: "custom", category: "experiences", name: "Late lunch", description: "", brand: null, pointCost: 10, stock: null, isPublished: true, denominations: [], variants: [] });
    const redeemable = redeemablePrizes(await ctx.store.listPrizes());
    expect(redeemable.length).toBeGreaterThan(100);
    const modal = redeemModal({ prizes: redeemable, available: 0, dollarsPerPoint: 0.1, approvalMode: "manual" }, null) as { blocks: { block_id?: string; element?: { options: { value: string }[] } }[] };
    const options = modal.blocks.find((b) => b.block_id === "redeem_prize")!.element!.options.map((o) => o.value);
    expect(options).toHaveLength(100);
    expect(options).toContain(later.id);
    for (const p of redeemable.filter((r) => r.type !== "gift_card")) expect(options).toContain(p.id);
    // Still in the admins' order.
    const order = redeemable.map((p) => p.id);
    expect(options.map((id) => order.indexOf(id))).toEqual([...options.map((id) => order.indexOf(id))].sort((a, b) => a - b));
  });

  it("picking a gift card past Slack's 100 makes room by dropping a gift card, never another reward", async () => {
    fake.products = Array.from({ length: 101 }, (_, i) => ({
      ...new FakeTremendous().products[0]!,
      id: `FAKEMANY${String(i).padStart(3, "0")}`,
      name: `Example Card ${String(i).padStart(3, "0")}`,
    }));
    await sync();
    const later = await ctx.store.savePrize(null, { type: "custom", category: "experiences", name: "Late lunch", description: "", brand: null, pointCost: 10, stock: null, isPublished: true, denominations: [], variants: [] });
    const redeemable = redeemablePrizes(await ctx.store.listPrizes());
    const first = (sel: string | null) =>
      (redeemModal({ prizes: redeemable, available: 0, dollarsPerPoint: 0.1, approvalMode: "manual" }, sel) as { blocks: { block_id?: string; element?: { options: { value: string }[] } }[] }).blocks
        .find((b) => b.block_id === "redeem_prize")!
        .element!.options.map((o) => o.value);
    const offered = new Set(first(null));
    const outside = redeemable.find((p) => p.type === "gift_card" && !offered.has(p.id))!;
    const options = first(outside.id);
    expect(options).toHaveLength(100);
    expect(options[0]).toBe(outside.id);
    expect(options).toContain(later.id);
    for (const p of redeemable.filter((r) => r.type !== "gift_card")) expect(options).toContain(p.id);
  });

  it("the admin's edit page says a hidden card is hidden and has no shop link", async () => {
    fake.products = fake.products.filter((p) => p.id !== "FAKEGONE001");
    await sync();
    ctx.user = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
    const page = await renderHtml(EditPrizePage({ params: Promise.resolve({ id: catalogPrizeId("FAKEGONE001") }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("Hidden: Tremendous can");
    expect(page).not.toContain("View in shop");
    // A card the sync added says its words and picture follow Tremendous; a hand-added one doesn't.
    expect(page).toContain("Added by the gift card sync");
    // The seeded "Coffee gift card" was made by hand.
    const own = ctx.store.prizes.find((p) => p.name === "Coffee gift card")!;
    const ownPage = await renderHtml(EditPrizePage({ params: Promise.resolve({ id: own.id }), searchParams: Promise.resolve({}) }));
    expect(ownPage).not.toContain("Added by the gift card sync");
    const saved = await renderHtml(EditPrizePage({ params: Promise.resolve({ id: catalogPrizeId("FAKEGONE001") }), searchParams: Promise.resolve({ saved: "1" }) }));
    expect(saved).toContain("Prize saved (hidden from the shop for now).");
    // Archived: the sync never touches it, so no such note.
    await ctx.store.setPrizeFlags(catalogPrizeId("FAKEGONE001"), { isArchived: true });
    const archived = await renderHtml(EditPrizePage({ params: Promise.resolve({ id: catalogPrizeId("FAKEGONE001") }), searchParams: Promise.resolve({ saved: "1" }) }));
    expect(archived).not.toContain("Added by the gift card sync");
    // The saved banner agrees with the Archived badge (it's checked before the hide).
    expect(archived).toContain("Prize saved (archived, so not in the shop).");
    expect(archived).not.toContain("live in the shop");
  });
});
