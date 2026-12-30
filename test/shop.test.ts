import { deliveryForm, reviewedForm } from "./delivery";
import { randomUUID } from "node:crypto";
import { renderHtml } from "./render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  deferred: [] as (() => Promise<void>)[],
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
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

const { requestRedemptionAction, reviewDeliveryAction } = await import("@/app/prizes/actions");
const { default: HomePage } = await import("@/app/page");
const { default: PrizesPage } = await import("@/app/prizes/page");
const { default: PrizePage } = await import("@/app/rewards/[id]/page");
const { default: CheckoutPage } = await import("@/app/prizes/[id]/checkout/page");
const { default: MyRedemptionsPage } = await import("@/app/redemptions/page");
const { default: RedemptionPage } = await import("@/app/redemptions/[id]/page");
const { default: LeaderboardPage } = await import("@/app/leaderboard/page");

const data = buildFakeData();
const MAYA = "maya.cohen@example.com";
const prize = (name: string) => ctx.store.prizes.find((p) => p.name === name)!;
const personByEmail = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const html = async (page: Promise<React.ReactNode>) => await renderHtml(page);
const sp = (q: Record<string, string> = {}) => Promise.resolve(q);
const ADDRESS = deliveryForm({ name: "Maya Cohen", city: "Sampletown" });

const topUp = (amount: number) =>
  ctx.store.adjustPoints({ personId: personByEmail(MAYA).id, amount, reason: "test top-up", actor: "test" });

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

async function redeem(fields: Record<string, string>) {
  try {
    return { result: await requestRedemptionAction(null, form({ requestKey: randomUUID(), ...fields })), redirect: null };
  } catch (error) {
    const m = /^REDIRECT:(.*)$/.exec((error as Error).message);
    if (!m) throw error;
    return { result: null, redirect: m[1]! };
  }
}

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(data, new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.user = { id: "u-maya", email: MAYA, emailVerified: true };
});

describe("redeeming a prize (checkout action)", () => {
  it("holds the points, notifies admins and opens the request page", async () => {
    const maya = personByEmail(MAYA);
    ctx.store.settings.fulfillmentChannelId = "C0FULFIL";
    const before = ctx.store.ledger.length;
    const { redirect } = await redeem({ prizeId: prize("Pick the next team playlist").id });
    const created = ctx.store.redemptions.find((r) => r.personId === maya.id && r.prizeName === "Pick the next team playlist")!;
    expect(redirect).toBe(`/redemptions/${created.id}?placed=1`);
    expect(created).toMatchObject({ status: "requested", points: 50 });
    expect(ctx.store.ledger.slice(before)).toMatchObject([{ kind: "hold", personId: maya.id, amount: 50, redemptionId: created.id }]);
    for (const task of ctx.deferred) await task();
    expect(ctx.slack.postsTo("C0FULFIL")[0]!.text).toContain("New prize request");
  });

  it("always redeems for the signed-in person, whatever the form says", async () => {
    const someoneElse = personByEmail("daniel.levi@example.com");
    await redeem({ prizeId: prize("Pick the next team playlist").id, personId: someoneElse.id });
    const latest = ctx.store.redemptions.at(-1)!;
    expect(latest.personId).toBe(personByEmail(MAYA).id);
  });

  it("gift cards need an amount, and cost that amount's points", async () => {
    await topUp(500);
    const card = prize("Coffee gift card");
    expect((await redeem({ prizeId: card.id })).result).toEqual({ ok: false, message: "Pick an amount first." });
    await redeem({ prizeId: card.id, optionId: card.denominations[0]!.id });
    expect(ctx.store.redemptions.at(-1)).toMatchObject({ optionLabel: "$10", points: 100 });
  });

  it("apparel needs a shipping address and takes one unit of the variant's stock", async () => {
    await topUp(500);
    const shirt = prize("Team T-shirt");
    const variant = shirt.variants.find((v) => v.size === "S" && v.color === "Navy")!;
    expect((await redeem({ prizeId: shirt.id, optionId: variant.id, ...ADDRESS, city: "" })).result).toMatchObject({
      ok: false,
      message: "City: Enter the city.",
      errors: { city: "Enter the city." },
    });
    const stock = variant.stock;
    const reviewed = await reviewedForm(reviewDeliveryAction, { name: "Maya Cohen", city: "Sampletown" });
    const { redirect } = await redeem({ prizeId: shirt.id, optionId: variant.id, ...reviewed });
    expect(redirect).toMatch(/^\/redemptions\//);
    expect(prize("Team T-shirt").variants.find((v) => v.id === variant.id)!.stock).toBe(stock - 1);
    expect(ctx.store.redemptions.at(-1)!.shipping).toMatchObject({ city: "Sampletown", line2: null });
  });

  it("refuses sold-out variants", async () => {
    const shirt = prize("Team T-shirt");
    const soldOut = shirt.variants.find((v) => v.stock === 0)!;
    expect((await redeem({ prizeId: shirt.id, optionId: soldOut.id, ...ADDRESS })).result).toEqual({
      ok: false,
      message: "Sorry, that one just ran out of stock.",
    });
  });

  it("refuses to overspend and saves nothing", async () => {
    const count = ctx.store.redemptions.length;
    const card = prize("Coffee gift card");
    // Maya already has a $25 request on hold; $50 is more than she has left.
    const { result } = await redeem({ prizeId: card.id, optionId: card.denominations[2]!.id });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/^You need 500 points but have \d+ points available\.$/) });
    expect(ctx.store.redemptions).toHaveLength(count);
  });

  it("refuses signed-out visitors, strangers, and everyone when points are off", async () => {
    const id = prize("Pick the next team playlist").id;
    ctx.user = null;
    expect((await redeem({ prizeId: id })).result).toMatchObject({ ok: false, message: expect.stringMatching(/sign in/) });
    ctx.user = { id: "u-x", email: "stranger@example.com", emailVerified: true };
    expect((await redeem({ prizeId: id })).result).toMatchObject({ ok: false, message: expect.stringMatching(/couldn't match/) });
    ctx.user = { id: "u-maya", email: MAYA, emailVerified: true };
    ctx.store.settings.pointsEnabled = false;
    expect((await redeem({ prizeId: id })).result).toMatchObject({ ok: false, message: expect.stringMatching(/turned off/) });
  });

  it("refuses unpublished or archived prizes", async () => {
    const lunch = prize("Team lunch on us");
    lunch.isArchived = true;
    expect((await redeem({ prizeId: lunch.id })).result).toEqual({ ok: false, message: "That prize isn't available anymore." });
  });
});

describe("shop pages", () => {
  it("home shows the balance and the allowance left to give", async () => {
    const page = await html(HomePage());
    expect(page).toContain("Your balance");
    expect(page).toContain("Left to give this month");
    expect(page).toMatch(/<strong>[\d,]+<\/strong> points received all time/);
    expect(page).toContain('href="/prizes"');
  });

  it("the store home shows every category and the balance; the grid shows affordability; filters narrow it", async () => {
    // /prizes is the store's home: links to each category, the balance and the grid of every reward.
    const home = await html(PrizesPage({ searchParams: sp() }));
    for (const label of ["Gift cards", "Apparel", "Experiences", "Give back"]) expect(home).toMatch(new RegExp(`<a class="store-tile" [^>]*>.*?</svg>${label} <span`));
    expect(home).toContain("<h3>Coffee gift card</h3>");
    expect(home).toMatch(/Your balance<\/span> <span class="store-balance-value"><strong>[\d,]+<\/strong> points/);
    const all = await storePageHtml();
    for (const label of ["Gift cards", "Apparel", "Experiences", "Give back"]) expect(all).toContain(label);
    expect(all).toContain("Coffee gift card");
    expect(all).toContain("Example");
    expect(all).toMatch(/You can redeem this|more points to go/);
    // An old link with a category lands on that category's page, keeping the filter.
    await expect(PrizesPage({ searchParams: sp({ category: "experiences", max: "100" }) })).rejects.toThrow("REDIRECT:/rewards/experiences?max=100");
    const experiences = await storePageHtml({ category: "experiences", max: "100" });
    expect(experiences).toContain("Pick the next team playlist");
    expect(experiences).not.toContain("Team lunch on us");
    expect(experiences).not.toContain("Coffee gift card");
  });

  it("the detail page offers denominations or size × color variants (sold out disabled)", async () => {
    const card = await html(PrizePage({ params: Promise.resolve({ id: prize("Coffee gift card").id }), searchParams: sp() }));
    expect(card).toContain("Choose an amount");
    for (const label of ["$10", "$25", "$50"]) expect(card).toContain(label);
    const shirt = await html(PrizePage({ params: Promise.resolve({ id: prize("Team T-shirt").id }), searchParams: sp() }));
    expect(shirt).toContain("Choose a size and color");
    expect(shirt).toContain("Heather grey");
    expect(shirt).toMatch(/disabled="" [^>]*aria-label="XL, Navy, out of stock"/);
  });

  it("checkout asks for a shipping address only for physical items", async () => {
    const shirt = prize("Team T-shirt");
    const physical = await html(
      CheckoutPage({ params: Promise.resolve({ id: shirt.id }), searchParams: sp({ option: shirt.variants[0]!.id }) }),
    );
    expect(physical).toContain("Delivery details");
    for (const name of ["name", "phone", "line1", "line2", "noUnit", "city", "region", "postalCode", "addressType", "leaveAt", "gateCode"]) expect(physical).toContain(`name="${name}"`);
    expect(physical).toContain("United States");
    expect(physical).toContain("Review delivery details");
    expect(physical).toContain("Order summary");
    const card = prize("Coffee gift card");
    const digital = await html(CheckoutPage({ params: Promise.resolve({ id: card.id }), searchParams: sp({ option: card.denominations[0]!.id }) }));
    expect(digital).not.toContain("Delivery details");
    expect(digital).toContain("gift card code shows up in a Slack DM");
    await expect(CheckoutPage({ params: Promise.resolve({ id: card.id }), searchParams: sp() })).rejects.toThrow(`REDIRECT:/rewards/${card.id}`);
  });

  it("My redemptions lists only your own requests with their status", async () => {
    const page = await html(MyRedemptionsPage());
    expect(page).toContain("Coffee gift card");
    expect(page).toContain("Requested");
    expect(page).not.toContain("Team lunch on us"); // someone else's
  });

  it("a redemption page is visible to its requester and admins only, and shows the code once shipped", async () => {
    const maya = personByEmail(MAYA);
    const mine = ctx.store.redemptions.find((r) => r.personId === maya.id)!;
    for (const to of ["approved", "ordered", "shipped"] as const) {
      await ctx.store.transitionRedemption({ redemptionId: mine.id, to, actor: "admin@example.com", giftCardCode: to === "shipped" ? "TEST-CODE-4242" : null });
    }
    const page = await html(RedemptionPage({ params: Promise.resolve({ id: mine.id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("TEST-CODE-4242");
    expect(page).toContain("Shipped");
    const someoneElses = ctx.store.redemptions.find((r) => r.personId !== maya.id)!;
    await expect(RedemptionPage({ params: Promise.resolve({ id: someoneElses.id }), searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
    ctx.user = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
    await expect(RedemptionPage({ params: Promise.resolve({ id: someoneElses.id }), searchParams: Promise.resolve({}) })).resolves.toBeTruthy();
  });

  it("F29: a code no key can open is never shown; the requester is told to ask, an admin sees why", async () => {
    const key = (n: number) => Buffer.alloc(32, n).toString("base64");
    vi.stubEnv("KUDOS_GIFT_CODE_KEY", key(1));
    const maya = personByEmail(MAYA);
    const mine = ctx.store.redemptions.find((r) => r.personId === maya.id)!;
    for (const to of ["approved", "ordered", "shipped"] as const) {
      await ctx.store.transitionRedemption({ redemptionId: mine.id, to, actor: "admin@example.com", giftCardCode: to === "shipped" ? "TEST-CODE-9191" : null });
    }
    vi.stubEnv("KUDOS_GIFT_CODE_KEY", key(2));
    const page = () => html(RedemptionPage({ params: Promise.resolve({ id: mine.id }), searchParams: Promise.resolve({}) }));
    const asMaya = await page();
    expect(asMaya).not.toContain("TEST-CODE-9191");
    expect(asMaya).toContain("We can&#x27;t show this gift card right now. Please ask an admin to check it.");
    ctx.user = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
    const asAdmin = await page();
    expect(asAdmin).not.toContain("TEST-CODE-9191");
    expect(asAdmin).toContain("can&#x27;t be read with the current KUDOS_GIFT_CODE_KEY");
    vi.unstubAllEnvs();
  });

  it("the leaderboard ranks this month or all time, and disappears when turned off", async () => {
    const month = await html(LeaderboardPage({ searchParams: Promise.resolve({}) }));
    expect(month).toContain("Leaderboard");
    const all = await html(LeaderboardPage({ searchParams: Promise.resolve({ range: "all" }) }));
    expect(all).toContain("🥇");
    expect(all).toMatch(/<span><strong>\d+<\/strong> pts<\/span>/);
    ctx.store.settings.leaderboardEnabled = false;
    await expect(LeaderboardPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
    expect(await html(HomePage())).not.toContain('href="/leaderboard"');
  });
});

describe("points turned off hides the shop", () => {
  beforeEach(() => {
    ctx.store.settings.pointsEnabled = false;
  });

  it("home is the Phase 1 page: no balance, allowance or shop links", async () => {
    const page = await html(HomePage());
    expect(page).not.toContain("Your balance");
    expect(page).not.toContain("Left to give this month");
    expect(page).not.toContain('href="/prizes"');
    expect(page).not.toContain('href="/redemptions"');
    expect(page).not.toContain('href="/leaderboard"');
    expect(page).toContain("Team feed");
  });

  it("every shop page is a 404", async () => {
    const id = prize("Coffee gift card").id;
    const pages = [
      PrizesPage({ searchParams: sp() }),
      PrizePage({ params: Promise.resolve({ id }), searchParams: sp() }),
      CheckoutPage({ params: Promise.resolve({ id }), searchParams: sp() }),
      MyRedemptionsPage(),
      RedemptionPage({ params: Promise.resolve({ id: ctx.store.redemptions[0]!.id }), searchParams: Promise.resolve({}) }),
      LeaderboardPage({ searchParams: Promise.resolve({}) }),
    ];
    for (const page of pages) await expect(page).rejects.toThrow("NOT_FOUND");
  });
});
