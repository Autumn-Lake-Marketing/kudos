/** Pure helpers for the prize catalogue: labels, options, stock, filters and checkout input. */
import type { Prize, PrizeCategory, PrizeDenomination, PrizeType, PrizeVariant } from "@/lib/domain/types";
import { amountLabel, amountRange, pointsForAmount } from "./amounts";
import { groupLabel } from "@/lib/fulfillment/tremendous/catalog-items";
import { activePointCost } from "./premium";
import { GIFT_CARDS_TYPE, isStoreType, STORE_TYPE_LABELS, STORE_TYPES, storeTypeOf, type StoreType } from "./product-types";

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

/** Cheapest option that can still be redeemed (or the cheapest at all, if everything is out). Sale points count. */
export function minCost(prize: Prize, dollarsPerPoint = 0, now: Date = new Date()): number | null {
  const options = prizeOptions(prize, dollarsPerPoint, now);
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
  /** One brand's rewards (?brand=JBL; any case and spacing, as groupByBrand()). */
  brand?: string | null;
  /** One kind of product (?product_type=drinkware; storeTypeOf()): the home, All rewards and Premium gifts; gift_cards only where categories mix. */
  productType?: StoreType | null;
  minPoints: number | null;
  maxPoints: number | null;
  inStockOnly: boolean;
  /** The order (?sort=; missing = featured). */
  sort?: ShopSort;
  /** ?view=brand: sections by brand (groupByBrand()). */
  byBrand?: boolean;
}

export const NO_FILTERS: ShopFilters = { category: null, group: null, brand: null, productType: null, minPoints: null, maxPoints: null, inStockOnly: false, query: null, sort: "featured", byBrand: false };

/**
 * Rewards' "Sort by" (?sort=). Featured is the admins' order (the Gift cards tab: A to Z), not the
 * admins' Featured flag (that's the Featured and new page). Newest: last added first.
 */
export const SHOP_SORTS = ["featured", "points_asc", "points_desc", "brand", "name", "newest"] as const;
export type ShopSort = (typeof SHOP_SORTS)[number];
export const SHOP_SORT_LABELS: Readonly<Record<ShopSort, string>> = {
  featured: "Featured",
  points_asc: "Points: low to high",
  points_desc: "Points: high to low",
  brand: "Brand (A to Z)",
  name: "Name (A to Z)",
  newest: "Newest first",
};
/** The "Group by brand" section for brands with one item (and items without a brand). */
export const MORE_BRANDS_LABEL = "More brands";

/** ?sort= → a sort; anything else is featured. */
export function parseShopSort(value: string | string[] | undefined | null): ShopSort {
  const one = Array.isArray(value) ? value[0] : value;
  return (SHOP_SORTS as readonly string[]).includes(one ?? "") ? (one as ShopSort) : "featured";
}

const byText = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
const brandText = (brand: string | null | undefined) => brand?.replace(/\s+/g, " ").trim() || null;
const brandKey = (p: Pick<Prize, "brand">) => brandText(p.brand);
/** Brands match ignoring case and extra spaces. */
const brandMatch = (brand: string) => brand.toLocaleLowerCase("en");
const byName = (a: Prize, b: Prize) => byText(a.name, b.name) || a.id.localeCompare(b.id);
const added = (p: Prize) => (p.createdAt instanceof Date && !Number.isNaN(p.createdAt.getTime()) ? p.createdAt.getTime() : 0);
/** Brand A to Z (no brand last), then name. */
function byBrandThenName(a: Prize, b: Prize): number {
  const x = brandKey(a);
  const y = brandKey(b);
  if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
  return byText(x, y) || byName(a, b);
}

/**
 * Rewards in the chosen order. featured: `featured` (adminOrder, or giftCardOrder on the Gift
 * cards tab); points: the cheapest option that can be redeemed (minCost(), so sale points count),
 * ties by name; brand: brand A to Z (no brand last), then name; name: A to Z, any case; newest: the
 * last added first (created_at), ties by name.
 */
export function sortPrizes(prizes: readonly Prize[], sort: ShopSort, dollarsPerPoint = 0, now: Date = new Date(), featured: (a: Prize, b: Prize) => number = adminOrder): Prize[] {
  const list = [...prizes];
  if (sort === "featured") return list.sort(featured);
  if (sort === "name") return list.sort(byName);
  if (sort === "brand") return list.sort(byBrandThenName);
  if (sort === "newest") return list.sort((a, b) => added(b) - added(a) || byName(a, b));
  const dir = sort === "points_asc" ? 1 : -1;
  // A reward with no options (no price) goes last either way.
  const cost = new Map(list.map((p) => [p.id, minCost(p, dollarsPerPoint, now) ?? dir * Number.MAX_SAFE_INTEGER]));
  return list.sort((a, b) => dir * (cost.get(a.id)! - cost.get(b.id)!) || byName(a, b));
}

export interface BrandSection {
  /** null = "More brands". */
  brand: string | null;
  label: string;
  prizes: Prize[];
  count: number;
}

/**
 * "Group by brand": a section per brand with two or more of `prizes`, A to Z, each keeping the
 * order it was given (the chosen sort); brands with one item, and items without a brand, go into
 * a last "More brands" section, A to Z by brand. Brands match ignoring case and extra spaces.
 */
export function groupByBrand(prizes: readonly Prize[]): BrandSection[] {
  const groups = new Map<string, { label: string; prizes: Prize[] }>();
  const more: Prize[] = [];
  for (const p of prizes) {
    const brand = brandKey(p);
    if (!brand) {
      more.push(p);
      continue;
    }
    const key = brandMatch(brand);
    const group = groups.get(key) ?? { label: brand, prizes: [] };
    group.prizes.push(p);
    groups.set(key, group);
  }
  const sections: BrandSection[] = [];
  for (const g of [...groups.values()].sort((a, b) => byText(a.label, b.label))) {
    if (g.prizes.length > 1) sections.push({ brand: g.label, label: g.label, prizes: g.prizes, count: g.prizes.length });
    else more.push(g.prizes[0]!);
  }
  if (more.length > 0) {
    const sorted = more.sort(byBrandThenName);
    sections.push({ brand: null, label: MORE_BRANDS_LABEL, prizes: sorted, count: sorted.length });
  }
  return sections;
}

function wholeNumber(value: string | undefined): number | null {
  if (!value || !/^\d{1,7}$/.test(value.trim())) return null;
  return Number(value.trim());
}

/** Shop filters from the URL (?category=gift_cards&min=50&max=300&stock=1). Unknown values are ignored. */
export function parseShopFilters(params: Record<string, string | string[] | undefined>): ShopFilters {
  const first = (k: string) => (Array.isArray(params[k]) ? params[k][0] : params[k]);
  const category = first("category");
  const group = first("group")?.trim() ?? "";
  const productType = first("product_type")?.trim();
  return {
    category: CATEGORIES.includes(category as PrizeCategory) ? (category as PrizeCategory) : null,
    group: /^[a-z0-9_]{1,60}$/.test(group) ? group : null,
    brand: brandText(first("brand"))?.slice(0, 120) || null,
    productType: isStoreType(productType) ? productType : null,
    minPoints: wholeNumber(first("min")),
    maxPoints: wholeNumber(first("max")),
    inStockOnly: first("stock") === "1",
    query: first("q")?.trim().replace(/\s+/g, " ").slice(0, 80) || null,
    sort: parseShopSort(first("sort")),
    byBrand: first("view") === "brand",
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

/** One choice in a store filter: how many of the given rewards it would leave. */
export interface FilterOption<T extends string = string> {
  value: T;
  label: string;
  count: number;
}

/**
 * The page's brands, A to Z, with how many of `shown` (the rewards the other filters leave) each has;
 * none with zero but `chosen`, the one that's on. Each is spelled as the page's first reward has it,
 * whatever the filters leave, so a brand saved as both "JBL" and "jbl" is one choice.
 */
export function brandOptions(page: readonly Prize[], shown: readonly Prize[] = page, chosen: string | null = null): FilterOption[] {
  const found = new Map<string, FilterOption>();
  for (const p of page) {
    const brand = brandKey(p);
    if (brand && isVisibleInShop(p) && !found.has(brandMatch(brand))) found.set(brandMatch(brand), { value: brand, label: brand, count: 0 });
  }
  for (const p of shown) {
    const option = isVisibleInShop(p) ? found.get(brandMatch(brandKey(p) ?? "")) : undefined;
    if (option) option.count += 1;
  }
  return [...found.values()].filter((o) => o.count > 0 || o.value === chosen).sort((a, b) => byText(a.label, b.label));
}

/** A `?brand=` as the page's rewards spell it, or null when none of them has it (then it's ignored). */
export function knownBrand(prizes: readonly Prize[], brand: string | null | undefined): string | null {
  const wanted = brandText(brand);
  if (!wanted) return null;
  return brandOptions(prizes).find((o) => brandMatch(o.value) === brandMatch(wanted))?.value ?? null;
}

/** The store's types among `shown` (gift cards, then the product types), with counts; none with zero but `chosen`, the one that's on. */
export function productTypeOptions(shown: readonly Prize[], chosen: StoreType | null = null): FilterOption<StoreType>[] {
  const types = shown.filter(isVisibleInShop).map(storeTypeOf);
  return STORE_TYPES.map((type) => ({ value: type, label: STORE_TYPE_LABELS[type], count: types.filter((t) => t === type).length })).filter((o) => o.count > 0 || o.value === chosen);
}

/**
 * Shop grid: visible prizes matching the filters, in the chosen sort (featured: admin order, the
 * Gift cards tab giftCardOrder()). A prize matches the cost range if any option does.
 */
export function filterPrizes(prizes: Prize[], filters: ShopFilters, dollarsPerPoint = 0, now: Date = new Date()): Prize[] {
  const brand = brandText(filters.brand);
  const shown = prizes
    .filter(isVisibleInShop)
    .filter((p) => !filters.category || p.category === filters.category)
    .filter((p) => !filters.group || (p.type === "gift_card" && p.giftCardGroup === filters.group))
    .filter((p) => !brand || brandMatch(brandKey(p) ?? "") === brandMatch(brand))
    .filter((p) => !filters.productType || storeTypeOf(p) === filters.productType)
    .filter((p) => !filters.query || matchesQuery(p, filters.query))
    .filter((p) => !filters.inStockOnly || isInStock(p))
    .filter((p) => {
      if (filters.minPoints === null && filters.maxPoints === null) return true;
      return prizeOptions(p, dollarsPerPoint, now).some(
        (o) => (filters.minPoints === null || o.pointCost >= filters.minPoints) && (filters.maxPoints === null || o.pointCost <= filters.maxPoints),
      );
    });
  return sortPrizes(shown, filters.sort ?? "featured", dollarsPerPoint, now, filters.category === "gift_cards" || filters.group ? giftCardOrder : adminOrder);
}

/**
 * A Rewards link with the current filters, sort and grouping, changed by `patch` (category,
 * subcategory, brand, product type, search and filter links all keep the sort and "Group by brand").
 */
export function shopHref(basePath: string, filters: ShopFilters, patch: Partial<ShopFilters>): string {
  const f = { ...filters, ...patch };
  const params = new URLSearchParams();
  if (f.query) params.set("q", f.query);
  if (f.category) params.set("category", f.category);
  if (f.group && f.category === "gift_cards") params.set("group", f.group);
  if (f.brand) params.set("brand", f.brand);
  // Only where there's more than one: the home and All rewards, and Premium gifts (never gift cards).
  if (f.productType && (f.category === null || (f.category === "premium_gifts" && f.productType !== GIFT_CARDS_TYPE))) params.set("product_type", f.productType);
  if (f.minPoints !== null) params.set("min", String(f.minPoints));
  if (f.maxPoints !== null) params.set("max", String(f.maxPoints));
  if (f.inStockOnly) params.set("stock", "1");
  if (f.sort && f.sort !== "featured") params.set("sort", f.sort);
  if (f.byBrand) params.set("view", "brand");
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}
