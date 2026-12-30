/**
 * The Rewards store as a member and an admin: the home (balance, search, category links, the grid of
 * everything; its brands and pill bar are in store-landing.test.ts), the category pages (one uniform card,
 * the toolbar with the same filters, the breadcrumb), All rewards, Featured and new, old links,
 * the admins' Feature switch and the tab titles. Fake data and the memory store only.
 */
import type { Metadata } from "next";
import { renderHtml } from "./render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { ROOT_TITLE } from "@/lib/meta/titles";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/points/catalogue";
import { duplicatePrizeInput, prizeInputOf } from "@/lib/points/prize-form";
import { balanceOf, dollarsFor, formatUsd } from "@/lib/points/math";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { CATEGORY_SLUGS } from "@/lib/shop/storefront";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getAdminDeps: async () => ({ store: ctx.store }),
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

const RewardsHome = await import("@/app/rewards/page");
const PrizesHome = await import("@/app/prizes/page");
const AllRewards = await import("@/app/rewards/all/page");
const Featured = await import("@/app/rewards/featured/page");
const CategoryPages = {
  gift_cards: await import("@/app/rewards/gift-cards/page"),
  premium_gifts: await import("@/app/rewards/premium-gifts/page"),
  apparel: await import("@/app/rewards/apparel/page"),
  experiences: await import("@/app/rewards/experiences/page"),
  give_back: await import("@/app/rewards/give-back/page"),
};
const { default: RewardPage } = await import("@/app/rewards/[id]/page");
const { default: AdminPrizesPage } = await import("@/app/admin/prizes/page");
const actions = await import("@/app/admin/points-actions");

const NOW = new Date("2026-12-15T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const MAYA: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack" };
const STRANGER: SessionUser = { id: "u-x", email: "not.on.the.team@example.com", emailVerified: true, signInMethod: "slack" };
const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };

const q = (query: Record<string, string> = {}) => ({ searchParams: Promise.resolve(query) });
const home = async (query: Record<string, string> = {}) => await renderHtml(RewardsHome.default(q(query)));
const byName = (name: string) => ctx.store.prizes.find((p) => p.name === name)!;
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const cards = (html: string) => (html.match(/<a class="store-card( sold-out)?" href="\/rewards\/[^"]+"/g) ?? []).length;

/** Five fake gift cards added this month (new), with our own placeholder pictures. */
function addNewGiftCards(count = 5): Prize[] {
  const added = Array.from({ length: count }, (_, i): Prize => {
    const id = `store-card-${i + 1}`;
    return {
      id,
      type: "gift_card",
      category: "gift_cards",
      name: `Example Card ${i + 1}`,
      description: "",
      brand: `Example Brand ${i + 1}`,
      pointCost: null,
      stock: null,
      isPublished: true,
      isArchived: false,
      isExample: false,
      sortOrder: 200 + i,
      denominations: [{ id: `${id}-25`, prizeId: id, valueCents: 2500, pointCost: 250, isActive: true, sortOrder: 0, tremendousProductId: null }],
      variants: [],
      images: [{ id: `${id}-img`, prizeId: id, storagePath: null, url: "/prize-placeholders/coffee-card.svg", alt: "", sortOrder: 0 }],
      createdAt: new Date(NOW.getTime() - (i + 1) * DAY),
      giftCardGroup: "food_and_drink",
    };
  });
  ctx.store.prizes.push(...added);
  return added;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  // The fake catalogue was added 60 days ago: nothing is new or featured until a test says so.
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
  const shelf = premiumShelfRows({ now: new Date(NOW.getTime() - 90 * DAY), published: ["jbl-charge-6", "yeti-rambler-20-oz-tumbler"] });
  ctx.store.prizes.push(...shelf.prizes);
  for (const s of shelf.sourcing) ctx.store.sourcing.set(s.prizeId, s);
  ctx.user = MAYA;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the store home", () => {
  it("shows Rewards, the balance in points only (never its dollar value), My redemptions and a search that stays on the home", async () => {
    const page = await home();
    const maya = ctx.store.people.find((p) => p.email === MAYA.email)!;
    const available = balanceOf(ctx.store.ledger, maya.id).available;
    const config = await ctx.store.getPointsConfig();
    expect(config.dollarsPerPoint).toBeGreaterThan(0);
    expect(page).toContain("<h1>Rewards</h1>");
    // Avi's rule (the admin layout build): the store's balance shows points only, even with a point value.
    const balance = page.match(/<p class="store-balance">[\s\S]*?<\/p>/)![0];
    expect(balance).toBe(`<p class="store-balance"><span class="store-balance-label">Your balance</span> <span class="store-balance-value"><strong>${available.toLocaleString("en-US")}</strong> points</span></p>`);
    expect(balance).not.toContain("$");
    expect(page).not.toContain("store-balance-usd");
    expect(page).not.toContain(formatUsd(dollarsFor(available, config.dollarsPerPoint)));
    expect(page).toMatch(/<a class="button secondary small" href="\/rewards\/history">My redemptions<\/a>/);
    expect(page).toMatch(/<form class="store-search" role="search" aria-label="Search all rewards" action="\/rewards" method="get">/);
    expect(page).toContain('<label class="visually-hidden" for="store-search">Search all rewards</label>');
    // The pill bar is the home's; the category pages' toolbar isn't here.
    expect(page).toContain('class="store-pillbar"');
    expect(page).not.toContain('class="store-toolbar"');
  });

  it("the category pages' balance is points only too; gift cards keep their dollar amounts", async () => {
    for (const category of ["gift_cards", "premium_gifts"] as const) {
      const page = await storePageHtml({ category });
      const balance = page.match(/<p class="store-balance compact">[\s\S]*?<\/p>/)?.[0];
      expect(balance, category).toMatch(/<strong>[\d,]+<\/strong> points<\/span><\/p>$/);
      expect(balance, category).not.toContain("$");
    }
    // A gift card's own page still says what it's worth (the redeem flow is unchanged).
    const card = ctx.store.prizes.find((p) => p.type === "gift_card" && p.isPublished && !p.isArchived)!;
    expect(await renderHtml(RewardPage({ params: Promise.resolve({ id: card.id }), searchParams: Promise.resolve({}) }))).toMatch(/\$\d/);
  });

  it("without a point value the balance is just the points", async () => {
    ctx.store.settings.dollarsPerPoint = 0;
    const page = await home();
    expect(page).toMatch(/<strong>[\d,]+<\/strong> points<\/span>/);
    expect(page).not.toContain("store-balance-usd");
  });

  it("an unmatched sign-in can browse: the notice, no balance and no \"can redeem\" lines", async () => {
    ctx.user = STRANGER;
    addNewGiftCards(2);
    const page = await home();
    expect(page).toContain("We couldn&#x27;t match your sign-in email to a teammate, so you can browse but not redeem.");
    expect(page).not.toContain("Your balance");
    expect(page).toContain("Example Card 1");
    expect(page).not.toMatch(/You can redeem this|more points to go/);
  });

  const tiles = (html: string) => [...html.matchAll(/<a class="(store-tile[^"]*)" href="([^"]+)">(?:<svg class="store-tile-art"[^>]*aria-hidden="true"[\s\S]*?<\/svg>)?([^<]+?)(?: <span class="store-tile-count">([^<]*)<\/span>)?<\/a>/g)].map((m) => [m[3], m[4] ?? null, m[2], m[1]]);

  it("a slim link per category with items, to its page with its count, and Featured and new; members never see an empty one", async () => {
    byName("Donate to a local food bank").isArchived = true;
    expect(tiles(await home())).toEqual([
      ["Gift cards", "1", "/rewards/gift-cards", "store-tile"],
      ["Premium gifts", "2", "/rewards/premium-gifts", "store-tile"],
      ["Apparel", "1", "/rewards/apparel", "store-tile"],
      ["Experiences", "3", "/rewards/experiences", "store-tile"],
      ["Featured and new", null, "/rewards/featured", "store-tile"],
    ]);
  });

  it("admins see every category, an empty one marked Empty, and it still links to its page", async () => {
    byName("Donate to a local food bank").isArchived = true;
    ctx.user = OWNER;
    const all = tiles(await home());
    expect(all.map((t) => t[0])).toEqual([...CATEGORIES.map((c) => CATEGORY_LABELS[c]), "Featured and new"]);
    expect(all).toContainEqual(["Give back", "Empty", "/rewards/give-back", "store-tile empty"]);
  });

  it("the grid has every reward in the shop once, in the admins' order, with its badges and category; drafts and hidden ones never", async () => {
    addNewGiftCards(6);
    byName("Team lunch on us").isFeatured = true;
    byName("JBL Charge 6").stockHidden = true;
    const page = await home();
    const ids = [...page.matchAll(/<a class="store-card[^"]*" href="\/rewards\/([^"]+)"/g)].map((m) => m[1]);
    const shop = (await ctx.store.listPrizes()).filter((p) => p.isPublished && !p.isArchived && !p.stockHidden);
    expect(ids).toEqual([...shop].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)).map((p) => p.id));
    expect(shop.length).toBeGreaterThan(10);
    expect(page).toContain('<span class="store-card-tags"><span class="prize-tag">Experiences</span><span class="prize-tag featured">Featured</span></span>');
    expect(page).toContain('<span class="prize-tag">Gift cards</span><span class="prize-tag new">New</span>');
    expect(page).not.toContain("JBL Charge 6");
  });

  it("/prizes is the same home", async () => {
    addNewGiftCards(1);
    const page = await renderHtml(PrizesHome.default(q()));
    expect(page).toContain("<h1>Rewards</h1>");
    expect(page).toContain('href="/rewards/gift-cards"');
    expect(page).toContain("Example Card 1");
  });

  it("never shows what a gift costs us, where it's bought or the buying notes", async () => {
    byName("JBL Charge 6").isFeatured = true;
    const pages = [await home(), await storePageHtml({ category: "premium_gifts" }), await storePageHtml(), await renderHtml(Featured.default())];
    for (const id of ["premium-jbl-charge-6", "premium-yeti-rambler-20-oz-tumbler"]) {
      const s = ctx.store.sourcing.get(id)!;
      for (const secret of [s.buyUrl!, new URL(s.buyUrl!).hostname, s.supplier!, s.buyNote ?? "", "markup", "supplier", "Buy link"].filter(Boolean)) {
        for (const page of pages) expect(page, secret).not.toContain(secret);
      }
    }
  });
});

describe("old links", () => {
  it("/rewards?category=… and /prizes?category=… go to the category's page, keeping the search, filters, sort, grouping and subcategory", async () => {
    const query = { category: "gift_cards", group: "food_and_drink", q: "tea", min: "10", max: "900", stock: "1", sort: "points_asc", view: "brand" };
    const target = "/rewards/gift-cards?q=tea&group=food_and_drink&min=10&max=900&stock=1&sort=points_asc&view=brand";
    await expect(RewardsHome.default(q(query))).rejects.toThrow(`REDIRECT:${target}`);
    await expect(PrizesHome.default(q(query))).rejects.toThrow(`REDIRECT:${target}`);
    for (const c of CATEGORIES) await expect(RewardsHome.default(q({ category: c }))).rejects.toThrow(`REDIRECT:/rewards/${CATEGORY_SLUGS[c]}`);
    // Without a category it's the home, at either address, with the choices; an unknown category is ignored.
    const mugs = await renderHtml(PrizesHome.default(q({ q: "rambler", sort: "name" })));
    expect(cards(mugs)).toBe(1);
    expect(mugs).toContain('href="/rewards?sort=name">Clear all</a>');
    expect(cards(await home({ category: "bogus" }))).toBe((await ctx.store.listPrizes()).length);
  });

  it("the item page's breadcrumb links to its category's page", async () => {
    const page = await renderHtml(RewardPage({ params: Promise.resolve({ id: byName("Team T-shirt").id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain('<a href="/rewards">Rewards</a> <span aria-hidden="true">/</span> <a href="/rewards/apparel">Apparel</a>');
    expect(page).not.toContain("?category=");
  });

  it("a word that's neither a category nor a reward is a 404 (an item page that finds nothing)", async () => {
    await expect(RewardPage({ params: Promise.resolve({ id: "gift_cards" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
    await expect(RewardPage({ params: Promise.resolve({ id: "no-such-category" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
  });
});

describe("category pages", () => {
  it("each shows only its category, with the breadcrumb, its count, the balance and the toolbar", async () => {
    for (const c of CATEGORIES) {
      const page = await renderHtml(CategoryPages[c].default(q()));
      const label = CATEGORY_LABELS[c];
      const own = (await ctx.store.listPrizes()).filter((p) => p.category === c);
      expect(page, c).toContain(`<nav class="breadcrumb" aria-label="Breadcrumb"><a href="/rewards">Rewards</a> <span aria-hidden="true">/</span> <span aria-current="page">${label}</span></nav>`);
      expect(page, c).toContain(`<h1>${label}</h1>`);
      expect(page, c).toContain(`${own.length} item${own.length === 1 ? "" : "s"}`);
      expect(page, c).toContain("Your balance");
      expect(page, c).toMatch(new RegExp(`<form class="store-toolbar" role="search" aria-label="Search and filter ${label.toLowerCase()}" action="/rewards/${CATEGORY_SLUGS[c]}" method="get">`));
      expect(cards(page), c).toBe(own.length);
      for (const other of (await ctx.store.listPrizes()).filter((p) => p.category !== c)) expect(page, `${c}: ${other.name}`).not.toContain(`href="/rewards/${other.id}"`);
    }
  });

  it("every card has the same parts in the same order: square picture box, brand line (kept when empty), name, points, status", async () => {
    const page = await storePageHtml();
    const all = [...page.matchAll(/<li class="store-item"><a class="store-card( sold-out)?" href="[^"]+">([\s\S]*?)<\/a><\/li>/g)];
    expect(all.length).toBe((await ctx.store.listPrizes()).length);
    for (const [, , inner] of all) {
      expect(inner).toMatch(
        /^<div class="store-card-media">(<img class="prize-image store-card-image"[^>]*\/>|<span class="prize-image placeholder store-card-image" aria-hidden="true">[^<]*<\/span>)[\s\S]*?<\/div><div class="store-card-body"><p class="store-card-brand muted small">[^<]*<\/p><h2>[^<]+<\/h2><p class="prize-cost">[\s\S]*?<\/p><p class="prize-status small">[\s\S]*?<\/p><\/div>$/,
      );
    }
    // A reward without a brand keeps the (empty) line, so its card is as tall as the others.
    expect(page).toMatch(/<p class="store-card-brand muted small"><\/p><h2>Team lunch on us<\/h2>/);
  });

  it("filters, search, sort, grouping and the gift card subcategory work as before, on the category's own address", async () => {
    addNewGiftCards(2);
    byName("Coffee gift card").giftCardGroup = "food_and_drink";
    const cheap = await storePageHtml({ category: "experiences", max: "100" });
    expect(cheap).toContain("Pick the next team playlist");
    expect(cheap).not.toContain("Team lunch on us");
    expect(cheap).toContain('placeholder="Any" name="max" value="100"/>');
    const sorted = await storePageHtml({ category: "experiences", sort: "points_desc" });
    expect(sorted.indexOf("Extra PTO half-day")).toBeLessThan(sorted.indexOf("Pick the next team playlist"));
    const newest = await storePageHtml({ category: "gift_cards", sort: "newest" });
    expect(newest.indexOf("Example Card 1")).toBeLessThan(newest.indexOf("Example Card 2"));
    expect(newest.indexOf("Example Card 2")).toBeLessThan(newest.indexOf("Coffee gift card"));
    expect(newest).toContain('<option value="newest" selected="">Newest first</option>');
    const food = await storePageHtml({ category: "gift_cards", group: "food_and_drink" });
    expect(food).toContain('aria-label="Gift card types"');
    expect(food).toContain('<input type="hidden" name="group" value="food_and_drink"/>');
    const grouped = await storePageHtml({ category: "premium_gifts", view: "brand" });
    expect(grouped).toContain('class="brand-heading"');
    expect(grouped).toMatch(/<h3>JBL Charge 6<\/h3>/);
    const search = await storePageHtml({ q: "playlist" });
    expect(search).toContain("Pick the next team playlist");
    expect(search).not.toContain("Team lunch on us");
    expect(search).toContain('href="/rewards/all"');
    // A stray ?category= on a category page is ignored: the page's own category wins.
    const stray = await renderHtml(CategoryPages.apparel.default(q({ category: "experiences" })));
    expect(stray).toContain("Team T-shirt");
    expect(stray).not.toContain("Team lunch on us");
  });

  it("the category tag shows only where categories mix (All rewards, Featured and new), not on a category's own page", async () => {
    expect(await storePageHtml({ category: "experiences" })).not.toContain('<span class="prize-tag">Experiences</span>');
    expect(await storePageHtml()).toContain('<span class="prize-tag">Experiences</span>');
  });

  it("an empty category says so and points to All rewards", async () => {
    byName("Donate to a local food bank").isArchived = true;
    const page = await renderHtml(CategoryPages.give_back.default(q()));
    expect(page).toContain("0 items");
    expect(page).toContain('Nothing here yet. <a href="/rewards/all">See all rewards</a>');
  });
});

describe("Featured and new (/rewards/featured)", () => {
  it("lists every featured reward first, then every new one, with the breadcrumb", async () => {
    addNewGiftCards(6);
    byName("Team lunch on us").isFeatured = true;
    const page = await renderHtml(Featured.default());
    expect(page).toContain('<span aria-current="page">Featured and new</span>');
    expect(page).toContain("<h1>Featured and new</h1>");
    expect(cards(page)).toBe(7);
    expect(page.indexOf("Team lunch on us")).toBeLessThan(page.indexOf("Example Card 1"));
    expect(page.indexOf("Example Card 1")).toBeLessThan(page.indexOf("Example Card 6"));
  });

  it("says when there's nothing featured or new", async () => {
    const page = await renderHtml(Featured.default());
    expect(page).toContain('Nothing featured or new right now. <a href="/rewards/all">See all rewards</a>');
  });

  it("a featured reward that isn't in the shop isn't shown anywhere", async () => {
    const lunch = byName("Team lunch on us");
    lunch.isFeatured = true;
    lunch.isPublished = false;
    expect(await renderHtml(Featured.default())).not.toContain("Team lunch on us");
    expect(await home()).not.toContain("Team lunch on us");
  });
});

describe("the admins' Feature switch", () => {
  it("members and signed-out callers are refused and nothing changes", async () => {
    const lunch = byName("Team lunch on us");
    ctx.user = MAYA;
    await expect(actions.setPrizeFlagsAction(null, form({ id: lunch.id, change: "feature" }))).rejects.toThrow(/not_allowlisted/);
    ctx.user = null;
    await expect(actions.setPrizeFlagsAction(null, form({ id: lunch.id, change: "feature" }))).rejects.toThrow(/signed_out/);
    expect(byName("Team lunch on us").isFeatured).toBeFalsy();
  });

  it("an admin features a reward (it leads Featured and new with its badge) and unfeatures it", async () => {
    const lunch = byName("Team lunch on us");
    ctx.user = OWNER;
    expect(await actions.setPrizeFlagsAction(null, form({ id: lunch.id, change: "feature" }))).toEqual({ ok: true, message: "Featured: it leads the store's Featured and new page while it's in the shop." });
    const admin = await renderHtml(AdminPrizesPage());
    expect(admin).toMatch(/Team lunch on us<\/strong><\/a><span class="pill warn">Example<\/span><span class="pill featured">Featured<\/span>/);
    expect(admin).toContain('<input type="hidden" name="change" value="unfeature"/>');
    ctx.user = MAYA;
    const featured = await renderHtml(Featured.default());
    expect(featured).toContain("Team lunch on us");
    expect(featured).toContain('<span class="prize-tag featured">Featured</span>');
    ctx.user = OWNER;
    expect(await actions.setPrizeFlagsAction(null, form({ id: lunch.id, change: "unfeature" }))).toEqual({ ok: true, message: "No longer featured." });
    expect(byName("Team lunch on us").isFeatured).toBe(false);
    ctx.user = MAYA;
    expect(await renderHtml(Featured.default())).toContain("Nothing featured or new right now.");
  });

  it("saving a reward keeps its Featured switch; a copy starts unfeatured (as save_prize())", async () => {
    const lunch = byName("Team lunch on us");
    lunch.isFeatured = true;
    const saved = await ctx.store.savePrize(lunch.id, { ...prizeInputOf(lunch), name: "Team lunch on us, renamed" });
    expect(saved.isFeatured).toBe(true);
    expect(byName("Team lunch on us, renamed").isFeatured).toBe(true);
    const copy = await ctx.store.savePrize(null, duplicatePrizeInput(lunch));
    expect(copy.isFeatured).toBe(false);
  });

  it("archived rewards have no Feature button; the rest have Feature or Unfeature", async () => {
    ctx.user = OWNER;
    byName("Pick the next team playlist").isArchived = true;
    const admin = await renderHtml(AdminPrizesPage());
    const listed = (await ctx.store.listPrizes({ includeHidden: true })).filter((p) => !p.isArchived).length;
    expect((admin.match(/name="change" value="(un)?feature"/g) ?? []).length).toBe(listed);
  });
});

describe("points off and titles", () => {
  it("every store page is a 404 while points are off", async () => {
    ctx.store.settings.pointsEnabled = false;
    const pages = [RewardsHome.default(q()), PrizesHome.default(q()), AllRewards.default(q()), Featured.default(), ...CATEGORIES.map((c) => CategoryPages[c].default(q()))];
    for (const page of pages) await expect(page).rejects.toThrow("NOT_FOUND");
  });

  it('each page names its tab: "Kudos – Rewards", "Kudos – Gift cards", …', () => {
    const tab = (m: { metadata: Metadata }) => (ROOT_TITLE.template as string).replace("%s", m.metadata.title as string);
    expect(tab(RewardsHome)).toBe("Kudos – Rewards");
    expect(tab(PrizesHome)).toBe("Kudos – Rewards");
    expect(tab(AllRewards)).toBe("Kudos – All rewards");
    expect(tab(Featured)).toBe("Kudos – Featured and new");
    for (const c of CATEGORIES) expect(tab(CategoryPages[c])).toBe(`Kudos – ${CATEGORY_LABELS[c]}`);
  });
});

it("loads the grid's first pictures first, and the rest as they scroll in", async () => {
  const page = await home();
  const loading = [...page.matchAll(/<img class="prize-image store-card-image"[^>]*loading="(eager|lazy)"/g)].map((m) => m[1]);
  expect(loading.slice(0, 5)).toEqual(["eager", "eager", "eager", "eager", "lazy"]);
  expect(loading.filter((l) => l === "eager")).toHaveLength(4);
  expect(page).toMatch(/class="store-hero"[\s\S]+class="store-search"[\s\S]+class="store-balance"/);
});
