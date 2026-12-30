/**
 * The member product page, /rewards/[id] (old /prizes/[id] links redirect there): the gallery
 * (up to 6, ?image=i, previous / next), brand, name, points (and a sale), the description with
 * its highlights, and Redeem. As a member, nothing about buying (cost, buy link, supplier, price
 * checks, markup) is in the HTML. MemoryStore with the starter shelf; no network.
 */
import { renderHtml } from "./render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { formatDescription, MAX_DESCRIPTION_LENGTH, parseDescription } from "@/lib/points/description";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows, STARTER_SHELF } from "@/lib/seed/premium-shelf";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, params: new URLSearchParams() }));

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
  useSearchParams: () => ctx.params,
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  permanentRedirect: (url: string) => {
    throw new Error(`PERMANENT_REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: RewardPage } = await import("@/app/rewards/[id]/page");
const { default: OldPrizePage } = await import("@/app/prizes/[id]/page");
const { default: RewardsPage } = await import("@/app/rewards/page");

const MAYA: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack" };
const NOW = new Date("2026-11-29T10:00:00Z");
const JBL = "premium-jbl-charge-6";
const STANLEY = "premium-stanley-quencher-h2-0-flowstate-40-oz";
const DRAFT = "premium-ninja-air-fryer-4-qt";
const page = async (id: string, query: Record<string, string> = {}) => {
  ctx.params = new URLSearchParams(query);
  return renderHtml(RewardPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) }));
};
const gift = (id: string) => ctx.store.prizes.find((p) => p.id === id)!;
const jpeg = () => {
  const body = new Uint8Array(500);
  body.set([0xff, 0xd8, 0xff, 0xe0]);
  return new Blob([body], { type: "image/jpeg" });
};

/** Everything admin-only about a gift: none of it may reach a member's page. */
function secretsOf(id: string): string[] {
  const s = ctx.store.sourcing.get(id)!;
  const item = STARTER_SHELF.find((i) => `premium-${i.key}` === id)!;
  const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  return [
    s.buyUrl!,
    new URL(s.buyUrl!).hostname,
    s.supplier!,
    item.price_source,
    item.variant ?? "",
    item.note ?? "",
    dollars(item.regular_cents),
    dollars(item.today_cents),
    String(item.regular_cents),
    item.tier,
    "markup",
    "1.07",
    "supplier",
    "Buy link",
    "price check",
    "Regular price",
    "compare",
  ].filter((x) => x.length > 0);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
  const shelf = premiumShelfRows({ now: NOW, published: ["jbl-charge-6", "stanley-quencher-h2-0-flowstate-40-oz"] });
  ctx.store.prizes.push(...shelf.prizes);
  for (const s of shelf.sourcing) ctx.store.sourcing.set(s.prizeId, s);
  ctx.store.priceChecks.push(...shelf.checks);
  ctx.user = MAYA;
  // Three real photos for the JBL (the placeholder goes, as the import does).
  const g = gift(JBL);
  g.images = [];
  for (const n of [1, 2, 3]) {
    const path = `prizes/${JBL}/jbl-charge-6-0${n}.jpg`;
    await ctx.store.uploadPrizeImage(path, jpeg(), "image/jpeg");
    await ctx.store.addPrizeImages(JBL, [{ storagePath: path, url: null, alt: `JBL Charge 6, photo ${n}` }]);
  }
  g.description = formatDescription("A rugged speaker for the park.\n\nIt floats.", ["IP68 waterproof", "28-hour battery", "<script>alert(1)</script>"]);
  return () => vi.useRealTimers();
});

describe("the description format", () => {
  it("splits paragraphs on blank lines and turns \"- \" lines into a list", () => {
    expect(parseDescription("One.\nStill one.\n\nTwo.\n\n- A\n- B\n\nThree.")).toEqual([
      { kind: "paragraph", text: "One.\nStill one." },
      { kind: "paragraph", text: "Two." },
      { kind: "list", items: ["A", "B"] },
      { kind: "paragraph", text: "Three." },
    ]);
    expect(parseDescription("Text\n- right after")).toEqual([
      { kind: "paragraph", text: "Text" },
      { kind: "list", items: ["right after"] },
    ]);
    expect(parseDescription("")).toEqual([]);
    expect(parseDescription("  \n\n ")).toEqual([]);
    expect(parseDescription("-not a bullet\n-- nor this")).toEqual([{ kind: "paragraph", text: "-not a bullet\n-- nor this" }]);
  });

  it("writes text + a blank line + one \"- \" line per highlight, within 2000 characters", () => {
    expect(formatDescription("Hot coffee.", ["20 oz", " Slider   lid "])).toBe("Hot coffee.\n\n- 20 oz\n- Slider lid");
    expect(formatDescription("Only text.")).toBe("Only text.");
    const long = formatDescription("x".repeat(1990), ["short", "another"]);
    expect([...long].length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
    expect(long).toBe(`${"x".repeat(1990)}\n\n- short`);
    expect([...formatDescription("🎁".repeat(2100))]).toHaveLength(MAX_DESCRIPTION_LENGTH);
    expect(formatDescription("🎁".repeat(2100)).endsWith("🎁")).toBe(true);
  });
});

describe("/rewards/[id] as a member", () => {
  it("shows the gallery, brand, name, points, the description with its highlights and Redeem", async () => {
    const html = await page(JBL);
    expect(html).toContain('<p class="eyebrow">JBL');
    expect(html).toContain("<h1>JBL Charge 6</h1>");
    expect(html).toContain("<p>A rugged speaker for the park.</p><p>It floats.</p>");
    expect(html).toContain('<ul class="prize-highlights"><li>IP68 waterproof</li><li>28-hour battery</li>');
    expect(html).toContain("10 points = $1");
    expect(html).toContain(">Redeem</button>");
    expect(html.match(/class="thumb( selected)?"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Previous photo"');
    expect(html).toContain('aria-label="Next photo"');
    expect(html).toContain(`href="/rewards/${JBL}?image=1"`);
    expect(html).toContain(`href="/rewards/${JBL}?image=2"`);
    expect(html).toContain("1 / 3");
    expect(html).toContain('alt="JBL Charge 6, photo 1"');
  });

  it("a description can't add HTML: <script> stays text", async () => {
    const html = await page(JBL);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("?image=i picks the photo (server-rendered, no JavaScript needed), and the arrows wrap around", async () => {
    const html = await page(JBL, { image: "2", option: "x" });
    expect(html).toContain('alt="JBL Charge 6, photo 3"');
    expect(html).toContain("3 / 3");
    expect(html).toMatch(new RegExp(`aria-label="Next photo"[^>]*href="/rewards/${JBL}\\?option=x"`));
    expect(html).toMatch(new RegExp(`aria-label="Previous photo"[^>]*href="/rewards/${JBL}\\?image=1&amp;option=x"`));
    // Out of range or junk falls back to a real photo.
    expect(await page(JBL, { image: "99" })).toContain("3 / 3");
    expect(await page(JBL, { image: "-4" })).toContain("1 / 3");
    expect(await page(JBL, { image: "abc" })).toContain("1 / 3");
  });

  it("a sale shows the regular points struck through, the sale points, the Sale badge and when it ends", async () => {
    const html = await page(STANLEY);
    const item = STARTER_SHELF.find((i) => i.key === "stanley-quencher-h2-0-flowstate-40-oz")!;
    expect(html).toContain('<span class="sale-tag">Sale</span>');
    expect(html).toMatch(new RegExp(`<s[^>]*>${item.points}</s>\\s*<strong>${item.sale_points}</strong> points`));
    expect(html).toContain("Sale ends Dec 1, 2026");
  });

  it("says how many more points are needed, or that they can redeem it", async () => {
    const short = await page(JBL);
    expect(short).toMatch(/[\d,]+ more points to go/);
    expect(short).toMatch(/<button type="submit" class="button primary wide" disabled="">Redeem<\/button>/);
    const maya = ctx.store.people.find((p) => p.email === MAYA.email)!;
    await ctx.store.adjustPoints({ personId: maya.id, amount: 5000, reason: "Test balance", actor: "test@example.com" });
    const rich = await page(JBL);
    expect(rich).toContain("✓ You can redeem this");
    expect(rich).toMatch(/<button type="submit" class="button primary wide">Redeem<\/button>/);
  });

  for (const id of [JBL, STANLEY]) {
    it(`never shows a cost, buy link, supplier, price check or markup (${id})`, async () => {
      const html = await page(id);
      for (const secret of secretsOf(id)) expect(html, secret).not.toContain(secret);
      expect(html).not.toMatch(/amazon|best ?buy|walmart|target\.com/i);
    });
  }

  it("the grid's cards link to /rewards/{id} (the store home's rows, Premium gifts and All rewards)", async () => {
    const home = await renderHtml(RewardsPage({ searchParams: Promise.resolve({}) }));
    for (const html of [home, await storePageHtml({ category: "premium_gifts" }), await storePageHtml()]) {
      expect(html).toContain(`href="/rewards/${JBL}"`);
      expect(html).not.toMatch(/href="\/prizes\/[^"/]+"/);
    }
  });

  it("a draft, stock-hidden or archived gift, or an unknown id, is a 404", async () => {
    await expect(page(DRAFT)).rejects.toThrow("NOT_FOUND");
    gift(STANLEY).stockHidden = true;
    await expect(page(STANLEY)).rejects.toThrow("NOT_FOUND");
    gift(JBL).isArchived = true;
    await expect(page(JBL)).rejects.toThrow("NOT_FOUND");
    await expect(page("no-such-prize")).rejects.toThrow("NOT_FOUND");
  });

  it("gift cards use the same page with their one picture", async () => {
    const card = ctx.store.prizes.find((p) => p.type === "gift_card" && p.isPublished && !p.isArchived)!;
    const html = await page(card.id);
    expect(html).toContain(`<h1>${card.name}</h1>`);
    expect(html).not.toContain('aria-label="Next photo"');
  });
});

describe("old /prizes/[id] links", () => {
  it("redirect permanently (308) to /rewards/[id], keeping the option and photo", async () => {
    const old = (id: string, query: Record<string, string> = {}) => OldPrizePage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) });
    await expect(old(JBL)).rejects.toThrow(`PERMANENT_REDIRECT:/rewards/${JBL}`);
    await expect(old(JBL, { option: "denom-1", image: "2", other: "dropped" })).rejects.toThrow(`PERMANENT_REDIRECT:/rewards/${JBL}?option=denom-1&image=2`);
  });
});

describe("review round 3 fixes (product page)", () => {
  it("a sold-out reward says Out of stock, never \"0 more points to go\", even when they have enough points (Neon F1)", async () => {
    const maya = ctx.store.people.find((p) => p.email === MAYA.email)!;
    await ctx.store.adjustPoints({ personId: maya.id, amount: 5000, reason: "Test balance", actor: "test@example.com" });
    const sold = await ctx.store.savePrize(null, { type: "custom", category: "experiences", name: "Sold-out lunch", description: "", brand: null, pointCost: 10, stock: 0, isPublished: true, denominations: [], variants: [] });
    const html = await page(sold.id);
    expect(html).toContain('<span class="pill warn">Out of stock</span>');
    expect(html).not.toContain("more points to go");
    expect(html).not.toContain("You can redeem this");
    expect(html).toMatch(/<button type="submit" class="button primary wide" disabled="">Redeem<\/button>/);
  });
});
