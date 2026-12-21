/**
 * Blocked gift card groups (Avi, Dec 21, 2026: the restaurants aren't kosher, so Panera Bread and the
 * rest of food and drink must go and stay gone). The Tremendous sync adds and shows nothing from a
 * blocked group, admins see and change the block, a blocked card can't be published, and neither the
 * shop, Slack nor the Coach bot shows one. MemoryStore with fake people and the fake Tremendous.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { COACH_TOOLS } from "@/lib/coach/tools";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole, Prize } from "@/lib/domain/types";
import { clearCatalogCache } from "@/lib/fulfillment/tremendous/catalog";
import type { CatalogProduct } from "@/lib/fulfillment/tremendous/catalog-items";
import { syncTremendousCatalog } from "@/lib/fulfillment/tremendous/sync";
import { catalogPrizeId, planCatalogSync } from "@/lib/fulfillment/tremendous/sync-plan";
import { DEFAULT_BLOCKED_GIFT_CARD_GROUPS, giftCardGroupRows } from "@/lib/points/blocked-groups";
import { buildFakeData } from "@/lib/seed/fake-data";
import { redeemablePrizes } from "@/lib/slack/redeem";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { prizesReply } from "@/lib/slack/shop";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";
import { renderHtml } from "./render";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: null }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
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

const { default: AdminPrizesPage } = await import("@/app/admin/prizes/page");
const { savePrizeAction, setGiftCardGroupBlockAction, setPrizeFlagsAction, setPrizeProductAction } = await import("@/app/admin/points-actions");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const DANIEL = "daniel.levi@example.com";
const MAYA = "maya.cohen@example.com";
const role = (email: string, r: KudosRole) => ctx.store.setRole(ctx.store.people.find((p) => p.email === email)!.id, r);
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const product = (id: string, name: string, group: string, extra: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id,
  name,
  blurb: `${name} card.`,
  category: "merchant_card",
  subcategory: group,
  group,
  logoUrl: null,
  cardUrl: null,
  bands: [{ min: 5, max: 100 }],
  countries: ["US"],
  ...extra,
});
const PANERA = product("PANERA00001", "Panera Bread", "food_and_drink");
const KROGER = product("KROGER00001", "Kroger", "grocery_and_supermarkets");
const VISA = product("VISA0000001", "Virtual Visa", "visa_card", { category: "visa_card" });

/** A gift card as the sync adds it. */
const card = (p: CatalogProduct, extra: Partial<Prize> = {}): Prize => ({
  id: catalogPrizeId(p.id),
  type: "gift_card",
  category: "gift_cards",
  name: `${p.name} gift card`,
  description: p.blurb,
  brand: p.name,
  pointCost: null,
  stock: null,
  isPublished: true,
  isArchived: false,
  isExample: false,
  sortOrder: 500,
  denominations: [],
  variants: [],
  images: [],
  amountMode: "any",
  amountMinCents: 500,
  amountMaxCents: 10_000,
  tremendousProductId: p.id,
  giftCardGroup: p.group,
  stockHidden: false,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  ...extra,
});

beforeEach(() => {
  clearCatalogCache();
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  ctx.user = OWNER;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the sync plan", () => {
  const plan = (prizes: Prize[], blocked: readonly string[]) => planCatalogSync([PANERA, KROGER, VISA], prizes, 0.1, blocked);
  const added = (p: ReturnType<typeof plan>) => p.add.map((a) => a.productId);

  it("food and drink is blocked by default: a new restaurant card is skipped with the reason; grocery and Visa are added", () => {
    const p = plan([], DEFAULT_BLOCKED_GIFT_CARD_GROUPS);
    expect(added(p)).toEqual([KROGER.id, VISA.id]);
    expect(p.skipped).toEqual([{ productId: PANERA.id, name: "Panera Bread", reason: "blocked_group" }]);
  });

  it("unblocked, it's added", () => {
    const p = plan([], []);
    expect(added(p)).toEqual([KROGER.id, PANERA.id, VISA.id]);
    expect(p.skipped).toEqual([]);
  });

  it("an archived card is never touched or added again, blocked or not", () => {
    for (const blocked of [["food_and_drink"], []]) {
      const p = plan([card(PANERA, { isArchived: true })], blocked);
      expect(added(p)).not.toContain(PANERA.id);
      expect([...p.update, ...p.hide, ...p.unhide]).toEqual([]);
    }
  });

  it("a blocked card that isn't archived (restored, or added by hand) is hidden, stays hidden, and comes back only when unblocked", () => {
    const byHand = card(PANERA, { id: "by-hand", giftCardGroup: null });
    const [hide] = plan([byHand], ["food_and_drink"]).hide;
    expect(hide).toMatchObject({ prizeId: "by-hand", patch: { hide: true, giftCardGroup: "food_and_drink" } });
    const hidden = card(PANERA, { stockHidden: true });
    const still = plan([hidden], ["food_and_drink"]);
    expect([...still.hide, ...still.unhide, ...still.update]).toEqual([]);
    expect(still.unchanged).toBe(1);
    expect(plan([hidden], []).unhide.map((u) => u.prizeId)).toEqual([hidden.id]);
  });

  it("goes by the group Tremendous has it in now", () => {
    const moved = { ...PANERA, group: "general_retail", subcategory: "general_retail" };
    expect(planCatalogSync([moved], [], 0.1, ["food_and_drink"]).add).toHaveLength(1);
  });
});

describe("the sync", () => {
  it("leaves new restaurant cards out and says so; unblocked, the next run adds them", async () => {
    const fake = new FakeTremendous();
    const run = () => {
      clearCatalogCache();
      return syncTremendousCatalog({ ...TREMENDOUS_ON }, ctx.store, { fetchImpl: fake.fetch });
    };
    const has = (id: string) => ctx.store.prizes.some((p) => p.id === catalogPrizeId(id));
    const first = await run();
    expect(first).toMatchObject({ ok: true, counts: { skipped: 1, blocked: 1 } });
    expect(first.message).toContain("1 new card left out: its group is blocked.");
    expect([has("FAKECOFFEE1"), has("FAKEBOOKS01"), has("FAKEVISA001")]).toEqual([false, true, true]);
    await ctx.store.setGiftCardGroupBlock("food_and_drink", false);
    const second = await run();
    expect(second).toMatchObject({ ok: true, counts: { added: 1, skipped: 0 } });
    expect(second.message).not.toContain("blocked");
    expect(has("FAKECOFFEE1")).toBe(true);
  });
});

describe("a group blocked while a sync runs (review r1)", () => {
  it("its cards that weren't added yet are left out, and counted as blocked", async () => {
    const fake = new FakeTremendous();
    // The plan is made from the settings as they were; the admin blocks Visa before the cards are saved.
    const real = ctx.store.savePrize.bind(ctx.store);
    let first = true;
    vi.spyOn(ctx.store, "savePrize").mockImplementation(async (...args) => {
      if (first) await ctx.store.setGiftCardGroupBlock("visa_card", true);
      first = false;
      return real(...args);
    });
    const result = await syncTremendousCatalog({ ...TREMENDOUS_ON }, ctx.store, { fetchImpl: fake.fetch, concurrency: 1 });
    expect(result).toMatchObject({ ok: true, counts: { failed: 0, blocked: 2, skipped: 2 }, errors: [] });
    expect(ctx.store.prizes.some((p) => p.id === catalogPrizeId("FAKEVISA001"))).toBe(false);
    // Every card that was added has its group from the start.
    expect(ctx.store.prizes.find((p) => p.id === catalogPrizeId("FAKEBOOKS01"))!.giftCardGroup).toBeTruthy();
  });
});

describe("Admin > Prizes", () => {
  const cards = () => ctx.store.prizes.filter((p) => p.giftCardGroup === "food_and_drink" || p.giftCardGroup === "grocery_and_supermarkets");
  beforeEach(() => {
    ctx.store.prizes.push(card(PANERA, { isArchived: true }), card(KROGER));
  });

  it("shows what's blocked with how many cards it keeps out, and its archived cards in the Archived list", async () => {
    const html = await renderHtml(AdminPrizesPage());
    const section = html.slice(html.indexOf('id="blocked-groups"'), html.indexOf("Catalogue ("));
    expect(section).toContain("<strong>Food and drink</strong>");
    expect(section).toContain("1 card archived");
    expect(section).toContain("Unblock");
    expect(section).toMatch(/<option value="grocery_and_supermarkets">Grocery and supermarkets \(1 card\)<\/option>/);
    expect(html.slice(html.indexOf("Archived ("))).toContain("Panera Bread gift card");
  });

  it("a regular admin can block and unblock; blocking takes the group's cards out of the shop, unblocking restores none", async () => {
    await role(DANIEL, "admin");
    ctx.user = as(DANIEL);
    expect(await setGiftCardGroupBlockAction(null, form({ group: "grocery_and_supermarkets", blocked: "1" }))).toEqual({ ok: true, message: "Grocery and supermarkets is blocked. 1 card left the shop." });
    expect(cards().every((p) => p.isArchived)).toBe(true);
    expect((await ctx.store.getSettings()).blockedGiftCardGroups).toEqual(["food_and_drink", "grocery_and_supermarkets"]);
    expect(await setGiftCardGroupBlockAction(null, form({ group: "grocery_and_supermarkets", blocked: "0" }))).toMatchObject({ ok: true, message: expect.stringContaining("Restore the cards you want back") });
    expect(cards().every((p) => p.isArchived)).toBe(true);
    expect((await setGiftCardGroupBlockAction(null, form({ group: "Not a group!", blocked: "1" })))?.ok).toBe(false);
  });

  it("a member or a rewards manager can't", async () => {
    await role(DANIEL, "rewards_manager");
    for (const email of [MAYA, DANIEL]) {
      ctx.user = as(email);
      await expect(setGiftCardGroupBlockAction(null, form({ group: "food_and_drink", blocked: "0" })), email).rejects.toThrow(/Admin access required/);
    }
    expect((await ctx.store.getSettings()).blockedGiftCardGroups).toEqual(["food_and_drink"]);
  });

  it("a blocked card can't be restored or published until its group is unblocked; other cards can", async () => {
    const id = catalogPrizeId(PANERA.id);
    for (const change of ["unarchive", "publish"]) {
      expect(await setPrizeFlagsAction(null, form({ id, change })), change).toEqual({ ok: false, message: "Food and drink gift cards are blocked. Unblock the group on Admin → Prizes first." });
    }
    expect(ctx.store.prizes.find((p) => p.id === id)!.isArchived).toBe(true);
    expect((await setPrizeFlagsAction(null, form({ id: catalogPrizeId(KROGER.id), change: "publish" })))?.ok).toBe(true);
    await ctx.store.setGiftCardGroupBlock("food_and_drink", false);
    expect((await setPrizeFlagsAction(null, form({ id, change: "unarchive" })))?.ok).toBe(true);
  });

  it("a restaurant card picked by hand from the catalog can be a draft, not published", async () => {
    vi.stubGlobal("fetch", new FakeTremendous().fetch);
    for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
    const fields = { type: "gift_card", name: "Coffee card", brand: "Example Coffee", description: "", sortOrder: "0", amountMode: "any", catalogProduct: "FAKECOFFEE1" };
    const refused = await savePrizeAction(null, form({ ...fields, isPublished: "on" }));
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("Food and drink gift cards are blocked") });
    await expect(savePrizeAction(null, form(fields))).rejects.toThrow(/REDIRECT:\/admin\/prizes\//);
    await expect(savePrizeAction(null, form({ ...fields, catalogProduct: "FAKEBOOKS01", isPublished: "on" }))).rejects.toThrow(/REDIRECT:\/admin\/prizes\//);
    // Nor can a card that's in the shop be moved to one.
    const live = ctx.store.prizes.find((p) => p.tremendousProductId === "FAKEBOOKS01")!;
    expect(await setPrizeProductAction(null, form({ prizeId: live.id, productId: "FAKECOFFEE1" }))).toMatchObject({ ok: false, message: expect.stringContaining("are blocked") });
    expect(ctx.store.prizes.find((p) => p.id === live.id)!.tremendousProductId).toBe("FAKEBOOKS01");
  });

  it("the rows: every group with a card and every blocked one, A to Z", () => {
    expect(giftCardGroupRows([card(KROGER), card(PANERA, { isArchived: true }), card(VISA)], ["food_and_drink", "travel"]).map((r) => [r.label, r.blocked, r.active, r.archived])).toEqual([
      ["Food and drink", true, 0, 1],
      ["Grocery and supermarkets", false, 1, 0],
      ["Prepaid cards", false, 1, 0],
      ["Travel", true, 0, 0],
    ]);
  });
});

describe("where people could meet a card", () => {
  beforeEach(async () => {
    ctx.store.prizes = [card(PANERA), card(KROGER), card(VISA)];
    await ctx.store.setGiftCardGroupBlock("food_and_drink", true);
    ctx.user = as(MAYA);
  });

  it("the shop shows grocery and Visa, no Panera Bread and no food and drink filter", async () => {
    const html = await storePageHtml({ category: "gift_cards" });
    expect(html).toContain("Kroger gift card");
    expect(html).toContain("Virtual Visa");
    expect(html).not.toContain("Panera");
    expect(html).not.toContain("group=food_and_drink");
  });

  it("Slack's prize list and redeem form have the same ones", async () => {
    expect(redeemablePrizes(await ctx.store.listPrizes()).map((p) => p.brand)).toEqual(["Kroger", "Virtual Visa"]);
    const maya = ctx.store.people.find((p) => p.email === MAYA)!;
    maya.slackUserId = "U0MAYA";
    await ctx.store.adjustPoints({ personId: maya.id, amount: 5000, reason: "test", actor: "t" });
    const slack = new FakeSlackClient();
    slack.users.push({ id: "U0MAYA", profile: { email: MAYA, display_name: "Maya" } });
    const reply = JSON.stringify(await prizesReply({ store: ctx.store, slack }, "U0MAYA"));
    expect(reply).toContain("Kroger");
    expect(reply).not.toContain("Panera");
  });

  it("the Coach bot has no tool that lists rewards at all", () => {
    expect(COACH_TOOLS.map((t) => t.name)).toEqual(["kudos_recent_activity", "kudos_quiet_people", "kudos_quiet_teams", "kudos_point_budget", "kudos_upcoming_dates", "kudos_draft_announcement", "kudos_draft_proposal"]);
    const dir = path.resolve(import.meta.dirname, "..", "src", "lib", "coach");
    for (const file of readdirSync(dir)) expect(readFileSync(path.join(dir, file), "utf8"), file).not.toMatch(/listPrizes|getPrize\(/);
  });
});
