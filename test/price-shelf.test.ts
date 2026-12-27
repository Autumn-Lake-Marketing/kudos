/**
 * Admin > Rewards > Gift shelf and the daily price check's cron: when the bot last looked, which
 * gifts need a manual check, shipping that changed (with Got it), and that only the cron secret runs
 * it. MemoryStore with the starter shelf; page reads are faked (no network).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { PageResult } from "@/lib/premium/fetch-page";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { renderHtml } from "./render";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, page: null as unknown as (url: string) => PageResult }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
  getAdminDeps: async () => ({ store: ctx.store, slack: null }),
}));
vi.mock("@/lib/premium/fetch-page", () => ({ fetchProductPage: async (url: string) => ctx.page(url) }));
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
const { default: GiftShelfPage } = await import("@/app/admin/rewards/gift-shelf/page");
const { default: GiftPage } = await import("@/app/admin/rewards/gift-shelf/[id]/page");
const { ackShippingChangeAction, decidePriceReviewAction } = await import("@/app/admin/rewards/actions");
const route = await import("@/app/api/cron/price-check/route");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const MAYA: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack" };
const JBL = "premium-jbl-charge-6";
const YETI = "premium-yeti-rambler-20-oz-tumbler";
const DAY = 86_400_000;
const NOW = new Date();
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const shelf = (show = "all") => renderHtml(GiftShelfPage({ searchParams: Promise.resolve({ show }) }));
const giftPage = (id: string) => renderHtml(GiftPage({ params: Promise.resolve({ id }) }));
const cron = (auth?: string) => route.GET(new Request("https://kudos.example.com/api/cron/price-check", auth ? { headers: { authorization: auth } } : undefined));
const product = (price: number, shipping?: number): PageResult => ({
  ok: true,
  url: "https://shop.example.com/x",
  html: `<script type="application/ld+json">${JSON.stringify({
    "@type": "Product",
    offers: { price, priceCurrency: "USD", availability: "InStock", ...(shipping === undefined ? {} : { shippingDetails: { shippingRate: { value: shipping, currency: "USD" } } }) },
  })}</script>`,
});
/** The row of one gift in the shelf's table. */
const row = (html: string, name: string) => html.slice(html.indexOf(`<strong>${name}</strong>`, html.indexOf("shelf-table"))).split("</tr>")[0]!;

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "test-cron-secret");
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW);
  const rows = premiumShelfRows({ now: NOW, published: ["jbl-charge-6", "yeti-rambler-20-oz-tumbler"] });
  ctx.store.prizes.push(...rows.prizes);
  // From stores Kudos may look at (the starter shelf links to Amazon, which it never does).
  for (const s of rows.sourcing) ctx.store.sourcing.set(s.prizeId, { ...s, buyUrl: `https://shop.example.com/${s.prizeId}`, lastCheckedAt: new Date(NOW.getTime() - 26 * DAY) });
  ctx.user = OWNER;
  ctx.page = (url) => (url === ctx.store.sourcing.get(JBL)!.buyUrl ? product(ctx.store.sourcing.get(JBL)!.regularCostCents! / 100, 0) : { ok: false, reason: "The store blocked the check (HTTP 403)." });
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/cron/price-check", () => {
  it("answers only with CRON_SECRET, and records nothing otherwise", async () => {
    const before = ctx.store.priceChecks.length;
    for (const auth of [undefined, "Bearer wrong", "test-cron-secret"]) expect((await cron(auth)).status, String(auth)).toBe(401);
    expect(ctx.store.priceChecks).toHaveLength(before);
  });

  it("checks the published gifts and answers with counts only", async () => {
    const res = await cron("Bearer test-cron-secret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "checked", read: 1, manual: 1, reviews: 0, shippingChanged: 0, left: 0, errors: [] });
  });
});

describe("the Gift shelf", () => {
  it("says when each gift was last looked at, and which need a manual check", async () => {
    expect(row(await shelf(), "JBL Charge 6")).toContain("Daily check: not yet");
    await cron("Bearer test-cron-secret");
    const html = await shelf();
    expect(row(html, "JBL Charge 6")).toMatch(/Daily check: \w+ \d+, \d{4}/);
    expect(row(html, "JBL Charge 6")).not.toContain("Needs a manual check");
    expect(row(html, "YETI Rambler 20 oz Tumbler")).toContain("Needs a manual check");
    expect(html).toMatch(/Needs a manual check <span>1<\/span>/);
    const only = await shelf("manual");
    expect(only).toContain("YETI Rambler");
    expect(only.slice(only.indexOf("shelf-table"))).not.toContain("JBL Charge 6");
    const page = await giftPage(YETI);
    expect(page).toContain("<h2>Needs a manual check</h2>");
    expect(page).toContain("The store blocked the check (HTTP 403).");
    expect(page).toContain("Daily check");
  });

  it("once an admin records what they saw, it isn't asked for again that week", async () => {
    await cron("Bearer test-cron-secret");
    await ctx.store.recordPriceCheck({ prizeId: YETI, observedCents: 3500, regularCents: null, stockStatus: "in_stock", onSale: false, source: null, checkedBy: "admin", actor: "a@example.com", note: null });
    const html = await shelf();
    expect(row(html, "YETI Rambler 20 oz Tumbler")).not.toContain("Needs a manual check");
    expect(row(html, "YETI Rambler 20 oz Tumbler")).toContain("Couldn&#x27;t read the store&#x27;s page");
    expect(await giftPage(YETI)).not.toContain("<h2>Needs a manual check</h2>");
  });

  it("a changed price waits under Price reviews with the points as they were; Accept changes them", async () => {
    const before = ctx.store.prizes.find((p) => p.id === JBL)!.pointCost;
    ctx.page = () => product(500);
    await cron("Bearer test-cron-secret");
    const html = await shelf();
    expect(html).toContain("Price reviews waiting (2)");
    expect(ctx.store.prizes.find((p) => p.id === JBL)!.pointCost).toBe(before);
    const review = (await ctx.store.listPriceReviews({ prizeId: JBL, statuses: ["pending"] }))[0]!;
    expect(await decidePriceReviewAction(null, form({ reviewId: review.id, decision: "accept" }))).toMatchObject({ ok: true });
    expect(ctx.store.prizes.find((p) => p.id === JBL)!.pointCost).toBe(review.newPoints);
  });

  it("shipping that changed shows until an admin says Got it; members can't", async () => {
    await cron("Bearer test-cron-secret");
    ctx.store.sourcing.get(JBL)!.botCheckedAt = new Date(NOW.getTime() - 2 * DAY);
    ctx.page = () => product(ctx.store.sourcing.get(JBL)!.regularCostCents! / 100, 7.5);
    await cron("Bearer test-cron-secret");
    const html = await shelf();
    expect(html).toContain("Shipping changed (1)");
    expect(html).toMatch(/Shipping free → <strong>\$7\.50<\/strong>/);
    expect(await giftPage(JBL)).toContain("<h2>Shipping changed</h2>");
    ctx.user = MAYA;
    await expect(ackShippingChangeAction(null, form({ prizeId: JBL, seenCents: "750" }))).rejects.toThrow(/Admin access required/);
    ctx.user = OWNER;
    expect(await ackShippingChangeAction(null, form({ prizeId: JBL, seenCents: "0" }))).toMatchObject({ message: expect.stringContaining("changed again") });
    expect(await ackShippingChangeAction(null, form({ prizeId: JBL, seenCents: "750" }))).toEqual({ ok: true, message: "Got it." });
    expect(await shelf()).not.toContain("Shipping changed (");
  });
});
