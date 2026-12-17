/**
 * The Tremendous catalogue as the admin picker shows it: plain fields, USD amounts, a logo.
 * Pure (no keys, no HTTP), so the browser-side picker can use it too; loading the catalogue is
 * server-only (catalog.ts).
 */
import type { TremendousProduct } from "./client";

/** Kudos gift-card amounts are US dollars. */
export const CATALOG_CURRENCY = "USD";

/** Categories the picker lists: store gift cards and prepaid cards (not cash-outs or charities). */
export const GIFT_CARD_CATEGORIES: readonly string[] = ["merchant_card", "visa_card"];

export interface CatalogProduct {
  id: string;
  name: string;
  /** Short plain-text description (HTML stripped). */
  blurb: string;
  category: string;
  subcategory: string | null;
  /** The picker's filter: a merchant card's subcategory, or the category itself. */
  group: string;
  /** Logo first (falls back to the card image); https only. */
  logoUrl: string | null;
  /** Card image first (falls back to the logo). */
  cardUrl: string | null;
  /** Allowed USD amounts, in dollars: each band runs from min to max. Empty = not listed. */
  bands: { min: number; max: number }[];
  /** Where it can be sent (country codes, upper case). Empty = not listed (no limit given). */
  countries: string[];
}

const GROUP_LABELS: Record<string, string> = {
  visa_card: "Prepaid cards",
  merchant_card: "Other stores",
  charity: "Charities",
};

/** "food_and_drink" → "Food and drink"; "visa_card" → "Prepaid cards". */
export function groupLabel(group: string): string {
  if (GROUP_LABELS[group]) return GROUP_LABELS[group];
  const words = group.replace(/_/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : "Other";
}

/** HTML or text → short plain text, cut at a word. */
export function plainText(text: string | null | undefined, max = 180): string {
  const plain = (text ?? "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

/** An https URL that fits prize_images.url (no spaces, up to 1,000 characters), or null. */
function httpsUrl(src: unknown): string | null {
  if (typeof src !== "string") return null;
  try {
    const url = new URL(src.trim());
    const text = url.toString();
    return url.protocol === "https:" && text.length <= 1000 && !/\s/.test(text) ? text : null;
  } catch {
    return null;
  }
}

/** The picker's view of a product, or null if it isn't sold in US dollars. */
export function toCatalogProduct(p: TremendousProduct): CatalogProduct | null {
  const usdBands = (p.skus ?? [])
    .filter((s) => (s.currency_code ?? CATALOG_CURRENCY) === CATALOG_CURRENCY && typeof s.min === "number" && typeof s.max === "number" && s.max >= s.min)
    .map((s) => ({ min: s.min!, max: s.max! }))
    .sort((a, b) => a.min - b.min);
  const usd = (p.currency_codes ?? []).includes(CATALOG_CURRENCY) || usdBands.length > 0;
  if (!usd) return null;
  const image = (type: string) => httpsUrl(p.images?.find((i) => i.type === type && httpsUrl(i.src))?.src);
  const logo = image("logo");
  const card = image("card");
  const category = p.category ?? "merchant_card";
  const subcategory = p.subcategory ?? null;
  return {
    id: p.id,
    name: p.name.trim(),
    blurb: plainText(p.description),
    category,
    subcategory,
    group: category === "merchant_card" && subcategory ? subcategory : category,
    logoUrl: logo ?? card,
    cardUrl: card ?? logo,
    bands: usdBands,
    countries: [...new Set((p.countries ?? []).map((c) => (typeof c?.abbr === "string" ? c.abbr.trim().toUpperCase() : "")).filter(Boolean))],
  };
}

/** $5, $2,000, $12.50 */
export function formatDollars(amount: number): string {
  const whole = Number.isInteger(amount);
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** "$5–$500", "$10, $25, $50", or "Amounts not listed". */
export function rangeText(bands: readonly { min: number; max: number }[]): string {
  if (bands.length === 0) return "Amounts not listed";
  const parts = bands.map((b) => (b.min === b.max ? formatDollars(b.min) : `${formatDollars(b.min)}–${formatDollars(b.max)}`));
  return parts.length > 4 ? `${parts.slice(0, 4).join(", ")}, …` : parts.join(", ");
}

/** Whether Tremendous sells this product at `valueCents` (no bands listed = assume yes; ordering checks again). */
export function amountAllowed(product: Pick<CatalogProduct, "bands">, valueCents: number): boolean {
  if (product.bands.length === 0) return true;
  const dollars = valueCents / 100;
  return product.bands.some((b) => dollars >= b.min && dollars <= b.max);
}

/** "Example Coffee eGift allows $5–$100; $250 isn't available." or null when every amount is fine. */
export function amountProblem(product: Pick<CatalogProduct, "name" | "bands">, valueCents: readonly number[]): string | null {
  const bad = [...new Set(valueCents)].filter((v) => !amountAllowed(product, v)).sort((a, b) => a - b);
  if (bad.length === 0) return null;
  const amounts = bad.map((v) => formatDollars(v / 100));
  const list = amounts.length === 1 ? amounts[0]! : `${amounts.slice(0, -1).join(", ")} and ${amounts.at(-1)}`;
  return `${product.name} allows ${rangeText(product.bands)}; ${list} ${amounts.length === 1 ? "isn't" : "aren't"} available.`;
}

export function isGiftCardProduct(p: Pick<CatalogProduct, "category">): boolean {
  return GIFT_CARD_CATEGORIES.includes(p.category);
}

/** The picker's category filter: every group with gift cards in it, A to Z. */
export function catalogGroups(products: readonly CatalogProduct[]): { id: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const p of products) counts.set(p.group, (counts.get(p.group) ?? 0) + 1);
  return [...counts.entries()].map(([id, count]) => ({ id, label: groupLabel(id), count })).sort((a, b) => a.label.localeCompare(b.label));
}

/** Search by name (or an exact product id) within one group ("all" for every group), A to Z. */
export function filterCatalog(products: readonly CatalogProduct[], { query = "", group = "all" }: { query?: string; group?: string }): CatalogProduct[] {
  const q = query.trim().toLowerCase();
  return products
    .filter((p) => group === "all" || p.group === group)
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase() === q)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** What a new gift-card prize starts with when its product is picked from the catalogue. */
export function prizeDefaults(p: CatalogProduct): { name: string; brand: string; description: string; imageUrl: string; imageAlt: string } {
  const brand = p.name.replace(/\s*(e-?gift( card)?|gift card|card)$/i, "").trim() || p.name;
  const name = /gift|card/i.test(p.name) ? p.name : `${p.name} gift card`;
  return {
    // Cut, then trimmed (as it's saved), so a re-sync compares like with like.
    name: name.slice(0, 120).trim(),
    brand: brand.slice(0, 120).trim(),
    description: p.blurb,
    imageUrl: p.cardUrl ?? p.logoUrl ?? "",
    imageAlt: `${brand} gift card`.slice(0, 200),
  };
}

/**
 * Checks a gift card's amounts against the catalogue: every product id must be a USD product
 * Tremendous lists, and every amount one it sells. The first problem, or null.
 */
export function denominationProblem(
  denominations: readonly { valueCents: number; tremendousProductId?: string | null }[],
  products: readonly CatalogProduct[],
): string | null {
  const byProduct = new Map<string, number[]>();
  for (const d of denominations) {
    if (d.tremendousProductId) byProduct.set(d.tremendousProductId, [...(byProduct.get(d.tremendousProductId) ?? []), d.valueCents]);
  }
  for (const [id, amounts] of byProduct) {
    const product = products.find((p) => p.id === id);
    // Shown in the prize editor: plain words, no product id.
    if (!product) return "That gift card isn't in the list anymore. Choose another one.";
    const problem = amountProblem(product, amounts);
    if (problem) return problem;
  }
  return null;
}

/**
 * Any-amount gift cards: the one band that sells every amount from `minCents` to `maxCents`, or
 * null. Checking only the two ends isn't enough: a card sold at $10, $25 and $50 has both $10 and
 * $50, but not $30.
 */
export function coveringBand(product: Pick<CatalogProduct, "bands">, minCents: number, maxCents: number): { min: number; max: number } | null {
  // A set value (min = max) never counts: "any amount" needs a range to type in.
  return product.bands.find((b) => b.max > b.min && Math.round(b.min * 100) <= minCents && maxCents <= Math.round(b.max * 100)) ?? null;
}

/** Why a product can't sell every amount in this range (null = it can, or its amounts aren't listed). */
export function rangeProblem(product: Pick<CatalogProduct, "name" | "bands">, minCents: number, maxCents: number): string | null {
  if (product.bands.length === 0 || coveringBand(product, minCents, maxCents)) return null;
  if (!product.bands.some((b) => b.max > b.min)) {
    return `${product.name} only comes in set amounts (${rangeText(product.bands)}), so it can't take any amount. Use fixed amounts for it.`;
  }
  if (minCents === maxCents) return `${product.name} sells ${rangeText(product.bands)}; ${formatDollars(minCents / 100)} isn't inside one of those ranges.`;
  return `${product.name} sells ${rangeText(product.bands)}; not every amount from ${formatDollars(minCents / 100)} to ${formatDollars(maxCents / 100)}. Pick a range inside one of those.`;
}

/**
 * An empty end of an any-amount range, filled from the product: the band holding the end that was
 * typed, or (both empty) its widest continuous band. Null = nothing to fill from.
 */
export function fillRange(product: Pick<CatalogProduct, "bands">, minCents: number | null, maxCents: number | null): { minCents: number; maxCents: number } | null {
  const cents = (b: { min: number; max: number }) => ({ min: Math.round(b.min * 100), max: Math.round(b.max * 100) });
  const bands = product.bands.map(cents).filter((b) => b.max > b.min);
  const typed = minCents ?? maxCents;
  const band =
    typed !== null
      ? bands.find((b) => b.min <= typed && typed <= b.max)
      : [...bands].sort((a, b) => b.max - b.min - (a.max - a.min))[0];
  if (!band) return null;
  return { minCents: minCents ?? band.min, maxCents: maxCents ?? band.max };
}
