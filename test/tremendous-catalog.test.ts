import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { CATALOG_TTL_MS, catalogProduct, clearCatalogCache, loadCatalog } from "@/lib/fulfillment/tremendous/catalog";
import {
  amountAllowed,
  amountProblem,
  catalogGroups,
  denominationProblem,
  filterCatalog,
  formatDollars,
  groupLabel,
  isGiftCardProduct,
  plainText,
  prizeDefaults,
  rangeText,
  toCatalogProduct,
  type CatalogProduct,
} from "@/lib/fulfillment/tremendous/catalog-items";
import { parsePrizeForm } from "@/lib/points/prize-form";
import { GIFT_CARD_LIST_ERROR_TEXT, GIFT_CARD_LIST_OFF_TEXT } from "@/components/admin/PrizeFields";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FAKE_KEY, FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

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

const { default: NewPrizePage } = await import("@/app/admin/prizes/new/page");
const { default: EditPrizePage } = await import("@/app/admin/prizes/[id]/page");

const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const ENV_NAMES = ["KUDOS_TREMENDOUS_ENABLED", "KUDOS_TREMENDOUS_API_KEY", "KUDOS_TREMENDOUS_FUNDING_SOURCE_ID", "KUDOS_TREMENDOUS_BASE_URL"];

let fake: FakeTremendous;
const productCalls = () => fake.calls.filter((c) => c.method === "GET" && c.path === "/products").length;
function useEnv(env: Record<string, string>) {
  for (const name of ENV_NAMES) vi.stubEnv(name, env[name] ?? "");
}
const coffeeCard = () => ctx.store.prizes.find((p) => p.type === "gift_card")!;

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.user = ADMIN;
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  clearCatalogCache();
  useEnv({});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("catalog products (pure)", () => {
  const coffee = () => toCatalogProduct(fake.products[0]!)!;

  it("maps the fields the picker shows: logo first, card image, plain blurb, USD amounts", () => {
    expect(coffee()).toEqual({
      id: "FAKECOFFEE1",
      name: "Example Coffee eGift",
      blurb: "Good for coffee & pastries at any example café.",
      category: "merchant_card",
      subcategory: "food_and_drink",
      group: "food_and_drink",
      logoUrl: "https://images.example.com/fake/coffee-logo.png",
      cardUrl: "https://images.example.com/fake/coffee-card.png",
      bands: [{ min: 5, max: 100 }],
      countries: ["US"],
    });
    // Only a card image: it's the logo too. No images: no logo.
    expect(toCatalogProduct(fake.products[1]!)).toMatchObject({ logoUrl: "https://images.example.com/fake/books-card.png", cardUrl: "https://images.example.com/fake/books-card.png" });
    expect(toCatalogProduct(fake.products[2]!)).toMatchObject({ logoUrl: null, cardUrl: null, group: "visa_card" });
  });

  it("keeps US-dollar products only, and only their USD amounts; ignores non-https images", () => {
    expect(toCatalogProduct({ id: "FAKEEURO01", name: "Euro only", currency_codes: ["EUR"], skus: [{ min: 5, max: 50, currency_code: "EUR" }] })).toBeNull();
    const mixed = toCatalogProduct({
      id: "FAKEMIX001",
      name: "Mixed",
      currency_codes: ["EUR", "USD"],
      skus: [
        { min: 5, max: 50, currency_code: "EUR" },
        { min: 100, max: 100, currency_code: "USD" },
        { min: 10, max: 25, currency_code: "USD" },
      ],
      images: [{ src: "http://images.example.com/fake/plain-http.png", type: "logo" }],
    })!;
    expect(mixed.bands).toEqual([
      { min: 10, max: 25 },
      { min: 100, max: 100 },
    ]);
    expect(mixed.logoUrl).toBeNull();
  });

  it("writes amounts the way people read them", () => {
    expect(rangeText([{ min: 5, max: 100 }])).toBe("$5–$100");
    expect(rangeText([{ min: 1, max: 2000 }])).toBe("$1–$2,000");
    expect(rangeText([{ min: 10, max: 10 }, { min: 25, max: 25 }])).toBe("$10, $25");
    expect(rangeText([])).toBe("Amounts not listed");
    expect(formatDollars(12.5)).toBe("$12.50");
  });

  it("checks Kudos amounts against the product's skus, with a clear message", () => {
    const books = toCatalogProduct(fake.products[1]!)!;
    expect(amountAllowed(books, 1000)).toBe(true);
    expect(amountAllowed(books, 5000)).toBe(true);
    expect(amountAllowed(books, 5001)).toBe(false);
    expect(amountProblem(books, [1000, 2500])).toBeNull();
    expect(amountProblem(books, [300000])).toBe("Example Books Card allows $10–$50; $3,000 isn't available.");
    expect(amountProblem(books, [500, 10000, 500])).toBe("Example Books Card allows $10–$50; $5 and $100 aren't available.");
    expect(amountAllowed({ bands: [] }, 999999)).toBe(true);
  });

  it("checks a whole prize: unknown products and amounts out of range", () => {
    const products = fake.products.map(toCatalogProduct) as CatalogProduct[];
    expect(denominationProblem([{ valueCents: 2500, tremendousProductId: "FAKECOFFEE1" }, { valueCents: 2500, tremendousProductId: null }], products)).toBeNull();
    expect(denominationProblem([{ valueCents: 2500, tremendousProductId: "NOSUCHPROD1" }], products)).toBe("That gift card isn't in the list anymore. Choose another one.");
    expect(denominationProblem([{ valueCents: 20000, tremendousProductId: "FAKECOFFEE1" }], products)).toBe("Example Coffee eGift allows $5–$100; $200 isn't available.");
  });

  it("search by name or exact id, filter by category, A to Z", () => {
    const products = fake.products.map(toCatalogProduct) as CatalogProduct[];
    expect(filterCatalog(products, {}).map((p) => p.id)).toEqual(["FAKEBOOKS01", "FAKECOFFEE1", "FAKEVISA001"]);
    expect(filterCatalog(products, { query: "  COFFEE " }).map((p) => p.id)).toEqual(["FAKECOFFEE1"]);
    expect(filterCatalog(products, { query: "fakevisa001" }).map((p) => p.id)).toEqual(["FAKEVISA001"]);
    expect(filterCatalog(products, { query: "fakevisa" })).toEqual([]);
    expect(filterCatalog(products, { group: "entertainment" }).map((p) => p.id)).toEqual(["FAKEBOOKS01"]);
    expect(catalogGroups(products)).toEqual([
      { id: "entertainment", label: "Entertainment", count: 1 },
      { id: "food_and_drink", label: "Food and drink", count: 1 },
      { id: "visa_card", label: "Prepaid cards", count: 1 },
    ]);
    expect(groupLabel("travel_and_hospitality")).toBe("Travel and hospitality");
  });

  it("gift cards only in the picker (store and prepaid cards, not charities or cash-outs)", () => {
    expect(isGiftCardProduct({ category: "merchant_card" })).toBe(true);
    expect(isGiftCardProduct({ category: "visa_card" })).toBe(true);
    for (const category of ["charity", "paypal", "venmo", "ach"]) expect(isGiftCardProduct({ category })).toBe(false);
  });

  it("a new prize starts from the product: name, brand, short description, image", () => {
    expect(prizeDefaults(coffee())).toEqual({
      name: "Example Coffee eGift",
      brand: "Example Coffee",
      description: "Good for coffee & pastries at any example café.",
      imageUrl: "https://images.example.com/fake/coffee-card.png",
      imageAlt: "Example Coffee gift card",
    });
    expect(prizeDefaults({ ...coffee(), name: "Example Bakery" }).name).toBe("Example Bakery gift card");
  });

  it("plain text: no tags, entities decoded once, cut at a word", () => {
    expect(plainText("<p>A&amp;B &amp;lt;tag&amp;gt;</p><script>alert(1)</script>")).toBe("A&B &lt;tag&gt;");
    const long = plainText(`${"word ".repeat(60)}end`, 40);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("loadCatalog (server-side, cached)", () => {
  it("Tremendous off: a friendly notice and no HTTP at all", async () => {
    const result = await loadCatalog({});
    expect(result).toEqual({ state: "off", message: expect.stringMatching(/^Turn on Tremendous in Settings to browse the catalog\./) });
    expect(fake.calls).toHaveLength(0);
  });

  it("on without a key: says what's missing (by name) and makes no HTTP call", async () => {
    const result = await loadCatalog({ KUDOS_TREMENDOUS_ENABLED: "1", KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: "FAKEFUND01" });
    expect(result).toMatchObject({ state: "unconfigured", message: expect.stringMatching(/KUDOS_TREMENDOUS_API_KEY is empty/) });
    expect(fake.calls).toHaveLength(0);
  });

  it("loads USD products with the key in the Authorization header only", async () => {
    const result = await loadCatalog(TREMENDOUS_ON);
    expect(result.state).toBe("ok");
    expect(result.state === "ok" && result.products.map((p) => p.id)).toEqual(["FAKECOFFEE1", "FAKEBOOKS01", "FAKEVISA001"]);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ method: "GET", path: "/products", authorization: `Bearer ${FAKE_KEY}` });
    expect(fake.calls[0]!.url).toBe("https://testflight.tremendous.com/api/v2/products?currency=USD");
    expect(fake.calls[0]!.url).not.toContain(FAKE_KEY);
    expect(catalogProduct(result, "FAKEBOOKS01")?.name).toBe("Example Books Card");
    expect(catalogProduct(result, "NOPE0001")).toBeNull();
  });

  it("a second load within the hour makes no HTTP call; after it, or on refresh, it reloads", async () => {
    let now = 1_000_000;
    const clock = { now: () => now };
    await loadCatalog(TREMENDOUS_ON, clock);
    await loadCatalog(TREMENDOUS_ON, clock);
    now += CATALOG_TTL_MS - 1;
    await loadCatalog(TREMENDOUS_ON, clock);
    expect(productCalls()).toBe(1);
    await loadCatalog(TREMENDOUS_ON, { ...clock, refresh: true });
    expect(productCalls()).toBe(2);
    now += CATALOG_TTL_MS;
    await loadCatalog(TREMENDOUS_ON, clock);
    expect(productCalls()).toBe(3);
  });

  it("a different key or account doesn't reuse the cache", async () => {
    await loadCatalog(TREMENDOUS_ON);
    const other = await loadCatalog({ ...TREMENDOUS_ON, KUDOS_TREMENDOUS_API_KEY: "another-test-key" });
    expect(productCalls()).toBe(2);
    expect(other).toMatchObject({ state: "error", message: expect.stringMatching(/didn't accept the API key \(401\)/) });
  });

  it("errors are clear and never include the key or a stack trace", async () => {
    for (const [failure, pattern] of [
      [503, /server problem \(503\)/],
      ["timeout", /didn't answer in time/],
      ["network", /Couldn't reach Tremendous/],
      ["garbage", /couldn't read/],
      [429, /limiting how fast/],
    ] as const) {
      clearCatalogCache();
      fake.failNext(/GET \/products/, failure);
      const result = await loadCatalog(TREMENDOUS_ON);
      expect(result).toMatchObject({ state: "error", message: expect.stringMatching(pattern) });
      if (result.state === "error") {
        expect(result.message).not.toContain(FAKE_KEY);
        expect(result.message).not.toMatch(/at \w+ \(|Error:/);
      }
    }
  });

  it("if a refresh fails, the last catalog keeps working with a warning", async () => {
    await loadCatalog(TREMENDOUS_ON);
    fake.failNext(/GET \/products/, 500);
    const result = await loadCatalog(TREMENDOUS_ON, { refresh: true });
    expect(result).toMatchObject({ state: "ok", warning: expect.stringMatching(/server problem \(500\)/) });
    expect(result.state === "ok" && result.products).toHaveLength(3);
  });
});

describe("the prize form takes the catalog pick", () => {
  const read = (fields: Record<string, string>) => (name: string) => fields[name] ?? "";
  const base = { name: "Example Coffee eGift", brand: "Example Coffee", "denom.0.amount": "10", "denom.0.points": "100", "denom.1.amount": "25", "denom.1.points": "250" };

  it("every amount without its own product ID gets the picked one; a typed ID wins", () => {
    const picked = parsePrizeForm("gift_card", read({ ...base, catalogProduct: "FAKECOFFEE1" }));
    expect(picked.ok && picked.input.denominations.map((d) => d.tremendousProductId)).toEqual(["FAKECOFFEE1", "FAKECOFFEE1"]);
    const typed = parsePrizeForm("gift_card", read({ ...base, catalogProduct: "FAKECOFFEE1", "denom.1.product": "fakebooks01" }));
    expect(typed.ok && typed.input.denominations.map((d) => d.tremendousProductId)).toEqual(["FAKECOFFEE1", "FAKEBOOKS01"]);
    const none = parsePrizeForm("gift_card", read(base));
    expect(none.ok && none.input.denominations.map((d) => d.tremendousProductId)).toEqual([null, null]);
  });

  it("an empty row stays empty, and a broken pick is refused", () => {
    const result = parsePrizeForm("gift_card", read({ ...base, catalogProduct: "FAKECOFFEE1" }));
    expect(result.ok && result.input.denominations).toHaveLength(2);
    expect(parsePrizeForm("gift_card", read({ ...base, catalogProduct: "bad id!" }))).toMatchObject({ ok: false, message: expect.stringMatching(/Choose the gift card again/) });
  });
});

describe("gift card prize pages", () => {
  const newPage = async () => renderToStaticMarkup(await NewPrizePage({ searchParams: Promise.resolve({ type: "gift_card" }) }));
  const editPage = async (id = coffeeCard().id) =>
    renderToStaticMarkup(await EditPrizePage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));

  /** The prize form only (the page header and photos list may name the prize). */
  const formOf = (html: string) => html.slice(html.indexOf('<form'), html.lastIndexOf("</form>"));

  it("Tremendous off: a short note, no HTTP, and no product ID fields, Advanced or vendor words anywhere in the form", async () => {
    const html = await newPage();
    const form = formOf(html);
    expect(form).toContain(GIFT_CARD_LIST_OFF_TEXT.replace("'", "&#x27;"));
    expect(form).toContain("Gift card: <strong>none chosen yet</strong>");
    // Any amount needs a card from the list, so a new gift card starts on fixed amounts (review r1).
    expect(form).toContain('<input type="radio" name="amountMode" checked="" value="fixed"/>');
    expect(form).not.toMatch(/name="(anyProduct|denom\.\d\.product)"/);
    expect(form).not.toMatch(/Advanced|Budget rate|Tremendous|product ID/i);
    expect(html).not.toContain("Refresh");
    expect(fake.calls).toHaveLength(0);
  });

  it("Tremendous on: a new gift card starts with the searchable list (logos, names, descriptions, amounts); the key stays on the server", async () => {
    useEnv(TREMENDOUS_ON);
    const html = await newPage();
    expect(html).toContain("Search gift cards");
    expect(html).toContain("All gift cards (3)");
    expect(html).toContain("Food and drink (1)");
    expect(html).toContain('src="https://images.example.com/fake/coffee-logo.png"');
    expect(html).toContain("Example Coffee eGift");
    expect(html).toContain("Good for coffee &amp; pastries at any example café.");
    expect(html).toContain("$5–$100");
    expect(html).toContain("$1–$2,000");
    expect(html).toContain(">Refresh</button>");
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('id="prize-form"');
    // The list is inside the form now (no separate catalog card above it).
    expect(html).not.toContain("Choose from catalog");
    expect(formOf(html)).not.toMatch(/Tremendous/);
    expect(html).not.toContain(FAKE_KEY);
    expect(productCalls()).toBe(1);
  });

  it("the edit page shows the card on one line (logo and name, no raw ID), and the form sends it", async () => {
    useEnv(TREMENDOUS_ON);
    const card = coffeeCard();
    await ctx.store.savePrize(card.id, {
      ...card,
      denominations: card.denominations.map((d) => ({ ...d, tremendousProductId: "FAKECOFFEE1" })),
      variants: [],
    });
    const html = await editPage();
    expect(html).toMatch(/<p class="gift-card-line"><span><img class="catalog-logo" src="https:\/\/images\.example\.com\/fake\/coffee-logo\.png"[^>]*\/> Gift card: <strong>Example Coffee eGift<\/strong> \(\$5–\$100\)<\/span> <span class="gift-card-action">· <button[^>]*aria-expanded="false"[^>]*>Change<\/button><\/span>/);
    // Collapsed: no list on the page until Change.
    expect(html).not.toContain("Search gift cards");
    // The raw ID only appears as the hidden field the Save form sends.
    expect(html.match(/FAKECOFFEE1/g)).toEqual(["FAKECOFFEE1"]);
    expect(html).toContain('<input type="hidden" name="catalogProduct" value="FAKECOFFEE1"/>');
    expect(html).not.toContain("<code>");
    expect(formOf(html)).not.toMatch(/Tremendous|Advanced|Budget rate|Not linked/);
    expect(html).not.toContain(FAKE_KEY);
  });

  it("an amount the chosen card doesn't sell is flagged on the edit page", async () => {
    useEnv(TREMENDOUS_ON);
    fake.products[0]!.skus = [{ min: 5, max: 20, currency_code: "USD" }];
    const card = coffeeCard();
    await ctx.store.savePrize(card.id, { ...card, denominations: card.denominations.map((d) => ({ ...d, tremendousProductId: "FAKECOFFEE1" })), variants: [] });
    expect(await editPage()).toContain("Not sold by this card");
  });

  it("if the catalog can't load, the page says so in plain words and saving keeps the card", async () => {
    useEnv(TREMENDOUS_ON);
    fake.failNext(/GET \/products/, 503);
    const card = coffeeCard();
    await ctx.store.savePrize(card.id, { ...card, denominations: card.denominations.map((d) => ({ ...d, tremendousProductId: "FAKECOFFEE1" })), variants: [] });
    const html = await editPage();
    expect(html).toContain(GIFT_CARD_LIST_ERROR_TEXT.replace("'", "&#x27;"));
    expect(html).toContain(">Refresh</button>");
    expect(html).toContain('<input type="hidden" name="catalogProduct" value="FAKECOFFEE1"/>');
    expect(html).toContain('name="denom.0.amount"');
    expect(formOf(html)).not.toMatch(/Tremendous/);
  });

  it("other prize types don't load the catalog", async () => {
    useEnv(TREMENDOUS_ON);
    const lunch = ctx.store.prizes.find((p) => p.type === "custom")!;
    const html = await editPage(lunch.id);
    expect(html).not.toContain("Choose from catalog");
    expect(fake.calls).toHaveLength(0);
  });
});
