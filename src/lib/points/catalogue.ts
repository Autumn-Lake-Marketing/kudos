/** Pure helpers for the prize catalogue: labels, options, stock, filters and checkout input. */
import type { Prize, PrizeCategory, PrizeDenomination, PrizeType, PrizeVariant, ShippingAddress } from "@/lib/domain/types";
import { amountLabel, amountRange, pointsForAmount } from "./amounts";
import { groupLabel } from "@/lib/fulfillment/tremendous/catalog-items";
import { activePointCost } from "./premium";

export const CATEGORY_LABELS: Readonly<Record<PrizeCategory, string>> = {
  gift_cards: "Gift cards",
  apparel: "Apparel",
  experiences: "Experiences",
  give_back: "Give back",
  premium_gifts: "Premium gifts",
};

/** The shop's categories (premium gifts are a category of their own, set by their type). */
export const CATEGORIES: readonly PrizeCategory[] = ["gift_cards", "premium_gifts", "apparel", "experiences", "give_back"];
/** What a custom prize can be filed under (premium gifts are their own type). */
export const CUSTOM_CATEGORIES: readonly PrizeCategory[] = ["gift_cards", "apparel", "experiences", "give_back"];

/** Our own names for the prize types. */
export const TYPE_LABELS: Readonly<Record<PrizeType, string>> = {
  custom: "Custom reward",
  gift_card: "Gift card",
  apparel: "Apparel & swag",
  donation: "Donation",
  premium_gift: "Premium gift",
};

export const TYPE_DESCRIPTIONS: Readonly<Record<PrizeType, string>> = {
  custom: "Anything you run in-house: extra PTO, a team lunch, picking the playlist.",
  gift_card: "A brand with one or more amounts, each with its own point cost. Delivered as an email code.",
  apparel: "T-shirts and swag with sizes, colors and stock per variant. Ships to an address.",
  donation: "Points turn into a donation to a charity you list.",
  premium_gift: "A real product we buy and ship (headphones, a tumbler). Buying details are on the Gift shelf.",
};

export const PRIZE_TYPES: readonly PrizeType[] = ["custom", "gift_card", "apparel", "donation", "premium_gift"];

/** Every type but custom always lives in the same category. */
export function categoryForType(type: PrizeType, chosen: PrizeCategory = "experiences"): PrizeCategory {
  if (type === "gift_card") return "gift_cards";
  if (type === "apparel") return "apparel";
  if (type === "donation") return "give_back";
  if (type === "premium_gift") return "premium_gifts";
  return chosen === "premium_gifts" ? "experiences" : chosen;
}

/** Apparel and premium gifts are shipped, so their checkout asks for an address. */
export function requiresShipping(prize: Pick<Prize, "type">): boolean {
  return prize.type === "apparel" || prize.type === "premium_gift";
}

export function formatDenomination(valueCents: number): string {
  return valueCents % 100 === 0 ? `$${valueCents / 100}` : `$${(valueCents / 100).toFixed(2)}`;
}

export function variantLabel(v: Pick<PrizeVariant, "size" | "color">): string {
  return `${v.size} · ${v.color}`;
}

export function isVisibleInShop(prize: Pick<Prize, "isPublished" | "isArchived"> & Partial<Pick<Prize, "stockHidden">>): boolean {
  return prize.isPublished && !prize.isArchived && !prize.stockHidden;
}

/** Something a person can pick at checkout: a denomination, a variant, the prize itself, or an amount they type. */
export interface PrizeOption {
  /** Denomination or variant id; null for prizes without options (and any-amount gift cards). */
  id: string | null;
  /** amount: an any-amount gift card ("$5–$100"); its cost is the smallest amount's. */
  kind: "denomination" | "variant" | "single" | "amount";
  label: string | null;
  pointCost: number;
  /** null = unlimited. */
  stock: number | null;
}

/**
 * What can be picked. An any-amount gift card is one "amount" option costing what its smallest
 * amount costs at `dollarsPerPoint` (the Settings point value; 0 when it isn't known or set).
 */
export function prizeOptions(prize: Prize, dollarsPerPoint = 0, now: Date = new Date()): PrizeOption[] {
  const range = amountRange(prize);
  if (range) {
    const label = range.minCents === range.maxCents ? amountLabel(range.minCents) : `${amountLabel(range.minCents)}–${amountLabel(range.maxCents)}`;
    return [{ id: null, kind: "amount", label, pointCost: pointsForAmount(range.minCents, dollarsPerPoint) ?? 0, stock: null }];
  }
  if (prize.type === "gift_card") {
    return activeDenominations(prize).map((d) => ({
      id: d.id,
      kind: "denomination",
      label: formatDenomination(d.valueCents),
      pointCost: d.pointCost,
      stock: null,
    }));
  }
  if (prize.type === "apparel") {
    return activeVariants(prize).map((v) => ({ id: v.id, kind: "variant", label: variantLabel(v), pointCost: prize.pointCost ?? 0, stock: v.stock }));
  }
  if (prize.type === "premium_gift") {
    // The sale points while a sale is on (the server prices it again at checkout).
    return [{ id: null, kind: "single", label: null, pointCost: activePointCost(prize, now) ?? 0, stock: null }];
  }
  return [{ id: null, kind: "single", label: null, pointCost: prize.pointCost ?? 0, stock: prize.stock }];
}

export function activeDenominations(prize: Pick<Prize, "denominations">): PrizeDenomination[] {
  return prize.denominations.filter((d) => d.isActive).sort((a, b) => a.sortOrder - b.sortOrder || a.valueCents - b.valueCents);
}

export function activeVariants(prize: Pick<Prize, "variants">): PrizeVariant[] {
  return prize.variants.filter((v) => v.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
}

const inStock = (o: PrizeOption) => o.stock === null || o.stock > 0;

/** Cheapest option that can still be redeemed (or the cheapest at all, if everything is out). */
export function minCost(prize: Prize, dollarsPerPoint = 0): number | null {
  const options = prizeOptions(prize, dollarsPerPoint);
  const available = options.filter(inStock);
  const pool = available.length > 0 ? available : options;
  return pool.length === 0 ? null : Math.min(...pool.map((o) => o.pointCost));
}

export function isInStock(prize: Prize): boolean {
  return prizeOptions(prize).some(inStock);
}

/** The option picked at checkout (an any-amount gift card has none: the amount is typed instead). */
export function findOption(prize: Prize, optionId: string | null): PrizeOption | null {
  const options = prizeOptions(prize);
  if (options.length === 1 && options[0]!.kind === "amount") return null;
  if (options.length === 1 && options[0]!.kind === "single") return optionId ? null : options[0]!;
  return options.find((o) => o.id === optionId) ?? null;
}

export interface ShopFilters {
  /** Search words (name, brand or description; ?q=). */
  query?: string | null;
  category: PrizeCategory | null;
  /** Gift cards of one subcategory (?group=food_and_drink; Prize.giftCardGroup). */
  group?: string | null;
  minPoints: number | null;
  maxPoints: number | null;
  inStockOnly: boolean;
}

export const NO_FILTERS: ShopFilters = { category: null, group: null, minPoints: null, maxPoints: null, inStockOnly: false, query: null };

function wholeNumber(value: string | undefined): number | null {
  if (!value || !/^\d{1,7}$/.test(value.trim())) return null;
  return Number(value.trim());
}

/** Shop filters from the URL (?category=gift_cards&min=50&max=300&stock=1). Unknown values are ignored. */
export function parseShopFilters(params: Record<string, string | string[] | undefined>): ShopFilters {
  const first = (k: string) => (Array.isArray(params[k]) ? params[k][0] : params[k]);
  const category = first("category");
  const group = first("group")?.trim() ?? "";
  return {
    category: CATEGORIES.includes(category as PrizeCategory) ? (category as PrizeCategory) : null,
    group: /^[a-z0-9_]{1,60}$/.test(group) ? group : null,
    minPoints: wholeNumber(first("min")),
    maxPoints: wholeNumber(first("max")),
    inStockOnly: first("stock") === "1",
    query: first("q")?.trim().replace(/\s+/g, " ").slice(0, 80) || null,
  };
}

/** Every word of the search is in the name, brand or description (any case). */
export function matchesQuery(prize: Pick<Prize, "name" | "brand" | "description">, query: string): boolean {
  const hay = `${prize.name} ${prize.brand ?? ""} ${prize.description}`.toLowerCase();
  return query.toLowerCase().split(" ").filter(Boolean).every((w) => hay.includes(w));
}

/** The admins' order (Admin > Prizes drag and drop), as listPrizes() returns it. */
export function adminOrder(a: Prize, b: Prize): number {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);
}

/**
 * The Gift cards tab's order, for 100+ synced cards: anything filed under gift cards that isn't a
 * gift card first (admin order), then the gift cards A to Z. Everywhere else the shop keeps the
 * admins' order; the catalog sync adds new cards at the end of it, A to Z, so premium gifts and the
 * rest stay up front.
 */
export function giftCardOrder(a: Prize, b: Prize): number {
  const card = (p: Prize) => (p.type === "gift_card" ? 1 : 0);
  if (card(a) !== card(b)) return card(a) - card(b);
  if (card(a) === 1) return a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id);
  return adminOrder(a, b);
}

/** The gift card subcategories in the shop (visible gift cards only), A to Z by label, with counts. */
export function giftCardGroups(prizes: readonly Prize[]): { id: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const p of prizes) {
    if (p.type !== "gift_card" || !p.giftCardGroup || !isVisibleInShop(p)) continue;
    counts.set(p.giftCardGroup, (counts.get(p.giftCardGroup) ?? 0) + 1);
  }
  return [...counts.entries()].map(([id, count]) => ({ id, label: groupLabel(id), count })).sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Shop grid: visible prizes matching the filters, in admin order (the Gift cards tab: giftCardOrder()).
 * A prize matches the cost range if any option does.
 */
export function filterPrizes(prizes: Prize[], filters: ShopFilters, dollarsPerPoint = 0): Prize[] {
  return prizes
    .filter(isVisibleInShop)
    .filter((p) => !filters.category || p.category === filters.category)
    .filter((p) => !filters.group || (p.type === "gift_card" && p.giftCardGroup === filters.group))
    .filter((p) => !filters.query || matchesQuery(p, filters.query))
    .filter((p) => !filters.inStockOnly || isInStock(p))
    .filter((p) => {
      if (filters.minPoints === null && filters.maxPoints === null) return true;
      return prizeOptions(p, dollarsPerPoint).some(
        (o) => (filters.minPoints === null || o.pointCost >= filters.minPoints) && (filters.maxPoints === null || o.pointCost <= filters.maxPoints),
      );
    })
    .sort(filters.category === "gift_cards" || filters.group ? giftCardOrder : adminOrder);
}

// ---------------------------------------------------------------------------
// Checkout input
// ---------------------------------------------------------------------------

export const SHIPPING_FIELDS = [
  { key: "name", label: "Full name", required: true, max: 200, autoComplete: "name" },
  { key: "line1", label: "Address line 1", required: true, max: 200, autoComplete: "address-line1" },
  { key: "line2", label: "Address line 2 (optional)", required: false, max: 200, autoComplete: "address-line2" },
  { key: "city", label: "City", required: true, max: 120, autoComplete: "address-level2" },
  { key: "region", label: "State / region (optional)", required: false, max: 120, autoComplete: "address-level1" },
  { key: "postalCode", label: "Postal code", required: true, max: 40, autoComplete: "postal-code" },
  { key: "country", label: "Country", required: true, max: 120, autoComplete: "country-name" },
  { key: "phone", label: "Phone (for the courier)", required: true, max: 40, autoComplete: "tel" },
] as const satisfies readonly { key: keyof ShippingAddress; label: string; required: boolean; max: number; autoComplete: string }[];

export type ShippingInput = Partial<Record<keyof ShippingAddress, string>>;

export function parseShipping(input: ShippingInput): { ok: true; address: ShippingAddress } | { ok: false; message: string } {
  const out: Record<string, string | null> = {};
  for (const f of SHIPPING_FIELDS) {
    const value = (input[f.key] ?? "").trim();
    if (f.required && !value) return { ok: false, message: `${f.label.replace(/ \(.*\)$/, "")} is required for shipping.` };
    if (value.length > f.max) return { ok: false, message: `${f.label.replace(/ \(.*\)$/, "")} is too long.` };
    out[f.key] = value || null;
  }
  if (out.phone && !/^[+()\d\s.-]{5,40}$/.test(out.phone)) return { ok: false, message: "Use digits, spaces and + ( ) - for the phone number." };
  return { ok: true, address: out as unknown as ShippingAddress };
}

/** Tracking links must be https so they're safe to show as links. */
export function parseTrackingUrl(text: string): { ok: true; url: string | null } | { ok: false; message: string } {
  const value = text.trim();
  if (!value) return { ok: true, url: null };
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || /\s/.test(value)) throw new Error("not https");
    // "|" ends a link's address in Slack's <url|label> (and URL() keeps it), so it's encoded.
    return { ok: true, url: url.toString().replace(/\|/g, "%7C") };
  } catch {
    return { ok: false, message: "Tracking links must start with https://" };
  }
}
