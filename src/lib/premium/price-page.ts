/**
 * Reads a store's product page for the daily price check (pure, no network, no AI): the price, list
 * price, stock and shipping from its structured data. schema.org JSON-LD first (Product offers), then
 * the Open Graph / product meta tags, only when there's no JSON-LD offer to read. It never guesses:
 * a page with several prices and no way to tell which is ours, a price that isn't said to be in US
 * dollars, or no price at all is "needs a manual check", with why. The page is untrusted (any store
 * a link redirects to), so every scan is linear in its length, long values aren't read, and what its
 * lists and references may add up to has one limit (MAX_STEPS).
 */
import type { StockStatus } from "@/lib/domain/types";

export interface PageFacts {
  priceCents: number | null;
  /** The regular (list) price when the page shows one above the price. */
  listCents: number | null;
  /** Never "discontinued": that's an admin's word, and only an admin undoes it. */
  stock: Exclude<StockStatus, "discontinued">;
  /** Shipping to the US, when the page says (0 = free). */
  shippingCents: number | null;
}

export type PageReading = { ok: true; facts: PageFacts } | { ok: false; reason: string };

type Json = Record<string, unknown>;
const MAX_CENTS = 100_000_000;
/** Longer than any real price, currency, country or schema.org word, or than any real address: not read. */
const MAX_VALUE_LENGTH = 40;
const MAX_TERM_LENGTH = 200;
const MAX_URL_LENGTH = 2_048;
/**
 * List items and references followed for one page. A few kilobytes can point at the same things from
 * everywhere (each product at every offer, each offer at every rate), so a page's size alone doesn't
 * limit the work. Far more than a real page needs, and still a fraction of a second.
 */
const MAX_STEPS = 200_000;
class TooManyStepsError extends Error {}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
/** "https://schema.org/InStock", "schema:InStock" → "instock". */
const term = (v: unknown) => (typeof v === "string" && v.length <= MAX_TERM_LENGTH ? v.replace(/^.*[/#:]/, "").trim().toLowerCase() : "");
const hasType = (node: Json, ...types: string[]) => list(node["@type"]).slice(0, 10).some((t) => types.includes(term(t)));
/** A currency or country as written, in capitals ("" when it isn't one). */
const code = (v: unknown) => (typeof v === "string" && v.length <= MAX_VALUE_LENGTH ? v.trim().toUpperCase() : "");

/** 35, "35.00", "$1,299.99" → cents (0 allowed when `zero`), or null for anything else. */
export function priceToCents(value: unknown, zero = false): number | null {
  if (typeof value === "string" && value.length > MAX_VALUE_LENGTH) return null;
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim().replace(/^(?:USD|US\$|\$)\s*/i, "").replace(/\s*USD$/i, "") : "";
  const m = /^(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d+))?$/.exec(text);
  if (!m) return null;
  const cents = Math.round(Number(`${m[1]!.replace(/,/g, "")}.${m[2] ?? "0"}`) * 100);
  return cents <= MAX_CENTS && (cents > 0 || zero) ? cents : null;
}

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

/** Every JSON-LD block that parses, as one list of top-level nodes (@graph opened up). */
function jsonLdNodes(html: string): Json[] {
  const nodes: Json[] = [];
  const open = /<script\b[^<>]*>/gi;
  const close = /<\/script/gi;
  for (let tag = open.exec(html); tag; tag = open.exec(html)) {
    close.lastIndex = open.lastIndex;
    const end = close.exec(html);
    // Never closed: nothing after it can be read as a script either.
    if (!end) break;
    const body = html.slice(open.lastIndex, end.index);
    open.lastIndex = close.lastIndex;
    if (!/\btype\s*=\s*["']?application\/ld\+json/i.test(tag[0])) continue;
    try {
      const parsed: unknown = JSON.parse(body.replace(/^\s*(?:<!--|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)|(?:-->|\/\/\s*\]\]>|\]\]>)\s*$/g, "").trim());
      for (const node of list(parsed).filter(isObject)) {
        for (const n of [node, ...list(node["@graph"]), ...list(node.mainEntity)]) if (isObject(n)) nodes.push(n);
      }
    } catch {
      // Not valid JSON: nothing to read in this block.
    }
  }
  return nodes;
}

interface Offer {
  price: number | null;
  list: number | null;
  currency: string | null;
  availability: PageFacts["stock"];
  shipping: number | null;
  url: string | null;
}

const IN_STOCK = new Set(["instock", "onlineonly", "limitedavailability", "madetoorder"]);
const OUT_OF_STOCK = new Set(["outofstock", "soldout", "oos", "discontinued"]);

function stockOf(availability: unknown): PageFacts["stock"] {
  const word = term(availability).replace(/[\s_-]/g, "");
  if (IN_STOCK.has(word)) return "in_stock";
  if (OUT_OF_STOCK.has(word)) return "out_of_stock";
  // Pre-order, back order, in store only, nothing said: not something to hide or show a gift for.
  return "unknown";
}

/** A value's items with their references followed. The only way lists on the page are walked: it counts. */
type Items = (value: unknown) => unknown[];

function itemsOf(nodes: Json[]): Items {
  const byId = new Map(nodes.flatMap((n) => (typeof n["@id"] === "string" ? [[n["@id"], n] as const] : [])));
  /** `{"@id": "#x"}` on its own points at another node on the page. Looked at once per object. */
  const resolved = new Map<Json, Json>();
  let left = MAX_STEPS;
  return (value) =>
    list(value).map((v) => {
      if (--left < 0) throw new TooManyStepsError();
      if (!isObject(v)) return v;
      let node = resolved.get(v);
      if (!node) {
        node = (typeof v["@id"] === "string" && Object.keys(v).length === 1 ? byId.get(v["@id"]) : undefined) ?? v;
        resolved.set(v, node);
      }
      return node;
    });
}

const US = new Set(["US", "USA", "UNITED STATES"]);

/** The cheapest shipping to anywhere in the US that the offer lists, in cents; null when it lists none. */
function shippingOf(details: unknown, items: Items): number | null {
  let cheapest: number | null = null;
  for (const d of items(details).filter(isObject)) {
    if (d.doesNotShip === true) continue;
    const places = items(d.shippingDestination).filter(isObject);
    const toUs = (p: Json) => items(p.addressCountry).some((c) => US.has(code(isObject(c) ? c.name : c)));
    // A rate for one state, or for other countries only, isn't what shipping costs us.
    if (places.length > 0 && !places.some((p) => list(p.addressRegion).length === 0 && list(p.postalCode).length === 0 && toUs(p))) continue;
    for (const rate of items(d.shippingRate).filter(isObject)) {
      const cents = priceToCents(rate.value ?? rate.price, true);
      if (cents === null || (typeof rate.currency === "string" && code(rate.currency) !== "USD")) continue;
      cheapest = cheapest === null ? cents : Math.min(cheapest, cents);
    }
  }
  return cheapest;
}

const LIST_PRICE = new Set(["listprice", "strikethroughprice", "msrp", "srp"]);

/** One offer; what it doesn't say itself comes from the `parent` offer it's listed in. */
function readOffer(o: Json, items: Items, parent: Json = {}): Offer {
  const specs = items(o.priceSpecification).filter(isObject);
  const typeOf = (s: Json) => term(s.priceType);
  const spec = specs.find((s) => !LIST_PRICE.has(typeOf(s)) && priceToCents(s.price) !== null);
  const listed = specs.find((s) => LIST_PRICE.has(typeOf(s)));
  return {
    price: priceToCents(o.price) ?? priceToCents(spec?.price),
    list: priceToCents(listed?.price),
    currency: code(o.priceCurrency ?? spec?.priceCurrency ?? parent.priceCurrency) || null,
    availability: stockOf(o.availability ?? parent.availability),
    shipping: shippingOf(o.shippingDetails ?? parent.shippingDetails, items),
    url: typeof o.url === "string" ? o.url : null,
  };
}

interface UrlKeys {
  page: string;
  full: string;
}

/** A URL's host and path, and its query sorted, for comparing (null: not a URL). */
function urlKeys(url: string, base: string): UrlKeys | null {
  if (url.length > MAX_URL_LENGTH || base.length > MAX_URL_LENGTH) return null;
  try {
    const u = new URL(url, base);
    const page = `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/(?<!\/)\/+$/, "")}`.toLowerCase();
    u.searchParams.sort();
    return { page, full: `${page}?${u.searchParams.toString()}` };
  } catch {
    return null;
  }
}

/** Picks what is this page's: the ones for its exact address, else for its path, else all of them. */
function oursAt(pageUrl: string): <T extends { url: string | null }>(all: T[]) => T[] {
  const here = urlKeys(pageUrl, pageUrl);
  /** Each address is worked out once, without its #part (many of those can share one long address). */
  const known = new Map<string, UrlKeys | null>();
  const keysOf = (url: string | null): UrlKeys | null => {
    if (!url || url.length > MAX_URL_LENGTH) return null;
    const hash = url.indexOf("#");
    const address = hash < 0 ? url : url.slice(0, hash);
    let keys = known.get(address);
    if (keys === undefined) known.set(address, (keys = urlKeys(address, pageUrl)));
    return keys;
  };
  return (all) => {
    // A page address too long to compare with: no way to tell which are ours.
    if (!here) return all;
    const exact = all.filter((i) => keysOf(i.url)?.full === here.full);
    if (exact.length > 0) return exact;
    const samePath = all.filter((i) => keysOf(i.url)?.page === here.page);
    return samePath.length > 0 ? samePath : all;
  };
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
/** Why a price in this currency isn't one we can use (null = US dollars). */
const currencyProblem = (currency: string | null | undefined) =>
  currency === "USD" ? null : currency ? `The page's price is in ${currency}, not US dollars.` : "The page doesn't say its price is in US dollars.";

function fromJsonLd(html: string, pageUrl: string): PageReading | null {
  const nodes = jsonLdNodes(html);
  const items = itemsOf(nodes);
  const ours = oursAt(pageUrl);

  // A product and its variants (sizes, colors), each with its own offers.
  const products: { url: string | null; offers: Offer[] }[] = [];
  for (const node of new Set(nodes.filter((n) => hasType(n, "product", "productgroup", "individualproduct", "productmodel")))) {
    const parts = [node, ...items(node.hasVariant).filter(isObject)];
    const offers = parts.flatMap((part) => {
      const partUrl = typeof part.url === "string" ? part.url : null;
      return items(part.offers)
        .filter(isObject)
        .flatMap((o): Offer[] => {
          const inner = items(o.offers).filter(isObject);
          if (inner.length > 0) return inner.map((i) => readOffer(i, items, o));
          const offer = readOffer(o, items);
          if (!hasType(o, "aggregateoffer") || offer.price !== null) return [offer];
          // A price range on its own: both ends, so different ones read as several prices. "From $35"
          // with no top isn't a price, unless there's just the one offer.
          const low = priceToCents(o.lowPrice);
          const high = priceToCents(o.highPrice) ?? (Number(o.offerCount) === 1 ? low : null);
          return low !== null && high !== null ? [low, high].map((price) => ({ ...offer, price })) : [offer];
        })
        .map((offer) => ({ ...offer, url: offer.url ?? partUrl }));
    });
    if (offers.length > 0) products.push({ url: typeof node.url === "string" ? node.url : typeof node["@id"] === "string" ? node["@id"] : null, offers });
  }
  if (products.length === 0) return null;

  const mine = products.length === 1 ? products : ours(products);
  const offers = ours(mine.flatMap((p) => p.offers));
  // Another currency counts even when its price can't be read ("19,99").
  const foreign = offers.find((o) => (o.price !== null || o.currency !== null) && currencyProblem(o.currency) !== null);
  if (foreign) return { ok: false, reason: currencyProblem(foreign.currency)! };
  const stocks = offers.map((o) => o.availability);
  const stock = stocks.includes("in_stock") ? "in_stock" : stocks.length > 0 && stocks.every((s) => s === stocks[0]) ? stocks[0]! : "unknown";
  const prices = [...new Set(offers.flatMap((o) => (o.price === null ? [] : [o.price])))].sort((a, b) => a - b);
  if (prices.length > 1) return { ok: false, reason: `The page lists several prices (${money(prices[0]!)} to ${money(prices.at(-1)!)}).` };
  const priceCents = prices[0] ?? null;
  // Sold out often comes without a price. Anything else without one ("from $35") is for an admin, not
  // for the meta tags to fill in.
  if (priceCents === null && stock !== "out_of_stock") return { ok: false, reason: "The page doesn't give one price for it." };
  const lists = [...new Set(offers.flatMap((o) => (o.list !== null && priceCents !== null && o.list > priceCents ? [o.list] : [])))];
  const shipping = [...new Set(offers.flatMap((o) => (o.shipping === null ? [] : [o.shipping])))];
  return { ok: true, facts: { priceCents, listCents: lists.length === 1 ? lists[0]! : null, stock, shippingCents: shipping.length === 1 ? shipping[0]! : null } };
}

// ---------------------------------------------------------------------------
// Open Graph / product meta tags
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'", "&#x27;": "'", "&#36;": "$", "&nbsp;": " " };
const decode = (text: string) => text.replace(/&(?:amp|quot|nbsp|#39|#x27|#36);/gi, (e) => ENTITIES[e.toLowerCase()] ?? e);

function metaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const m of html.matchAll(/<meta\b[^<>]*>/gi)) {
    const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(m[0])?.slice(1).find((v) => v !== undefined);
    const key = (attr("property") ?? attr("name"))?.trim().toLowerCase();
    const content = attr("content");
    if (key && content !== undefined && !tags.has(key)) tags.set(key, decode(content).trim());
  }
  return tags;
}

function fromMeta(html: string): PageReading | null {
  const tags = metaTags(html);
  const first = (...keys: string[]) => keys.map((k) => tags.get(k)).find((v) => v);
  const currency = code(first("product:sale_price:currency", "product:price:currency", "og:price:currency"));
  const price = priceToCents(first("product:sale_price:amount")) ?? priceToCents(first("product:price:amount", "og:price:amount"));
  const stock = stockOf(first("product:availability", "og:availability"));
  if (price === null && stock !== "out_of_stock") return null;
  const problem = price === null ? null : currencyProblem(currency);
  if (problem) return { ok: false, reason: problem };
  const original = priceToCents(first("product:original_price:amount")) ?? (first("product:sale_price:amount") ? priceToCents(first("product:price:amount", "og:price:amount")) : null);
  return { ok: true, facts: { priceCents: price, listCents: original !== null && price !== null && original > price ? original : null, stock, shippingCents: null } };
}

// ---------------------------------------------------------------------------

const ROBOT_CHECK =
  /captcha|robot check|are you a (?:human|robot)|verify (?:that )?you(?:'|&#39;|’)?(?: a)?re (?:a )?human|unusual traffic|access (?:to this page has been )?denied|pardon our interruption|enter the characters you see below|automated access|cf-challenge|px-captcha|just a moment\.\.\./i;

/** What a product page says, or why an admin has to look at it. */
export function readProductPage(html: string, pageUrl: string): PageReading {
  // What the JSON-LD says is final, a refusal too: the meta tags of a page with several prices (or a
  // foreign one) would only hide that behind one of them.
  try {
    const reading = fromJsonLd(html, pageUrl) ?? fromMeta(html);
    if (reading) return reading;
  } catch (error) {
    if (error instanceof TooManyStepsError) return { ok: false, reason: "The page lists too many offers to read." };
    throw error;
  }
  // Only now: a normal page can mention a captcha script and still show its price.
  if (ROBOT_CHECK.test(html)) return { ok: false, reason: "The store showed a robot check instead of the page." };
  return { ok: false, reason: "The page has no price the check can read." };
}
