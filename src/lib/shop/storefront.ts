/**
 * Pure helpers for the Rewards store: the home (category tiles, the New gift cards and Featured and
 * new rows), the category pages' addresses, old `?category=` links, and the balance line.
 *
 * The category pages live at /rewards/<slug> (hyphens; the database values use underscores), next
 * to the item pages at /rewards/<id>: the slugs are static route folders, which Next serves before
 * the dynamic [id] one, and a slug is never a prize id (ids are UUIDs).
 */
import type { Prize, PrizeCategory, PrizeImage } from "@/lib/domain/types";
import { adminOrder, CATEGORIES, CATEGORY_LABELS, filterPrizes, isVisibleInShop, NO_FILTERS, parseShopFilters, shopHref, type ShopFilters } from "@/lib/points/catalogue";
import { dollarsFor, formatUsd } from "@/lib/points/math";
import { PRODUCT_TYPE_LABELS } from "@/lib/points/product-types";

export const STORE_HOME = "/rewards";

/** Each category's address segment. */
export const CATEGORY_SLUGS: Readonly<Record<PrizeCategory, string>> = {
  gift_cards: "gift-cards",
  premium_gifts: "premium-gifts",
  apparel: "apparel",
  experiences: "experiences",
  give_back: "give-back",
};

/** Every category at once, with the toolbar (the home's search lands here, and old links with filters). */
export const ALL_REWARDS_PATH = `${STORE_HOME}/all`;
export const ALL_REWARDS_LABEL = "All rewards";
/** Every featured and new reward (the home's row shows the first few). */
export const FEATURED_PATH = `${STORE_HOME}/featured`;
export const FEATURED_LABEL = "Featured and new";
export const NEW_GIFT_CARDS_LABEL = "New gift cards";

/** A reward counts as new for this many days after it was added. */
export const NEW_FOR_DAYS = 30;
/** Cards in each of the home's rows (one row on a wide screen). */
export const HOME_ROW_SIZE = 4;
/** Pictures in a category tile (a 2 × 2 mosaic; fewer = the first one alone). */
export const TILE_PICTURES = 4;

/** The category behind an address segment, or null (an unknown segment is a 404). */
export function categoryFromSlug(slug: string): PrizeCategory | null {
  return CATEGORIES.find((c) => CATEGORY_SLUGS[c] === slug) ?? null;
}

/** A category's page; null = All rewards. */
export function categoryPath(category: PrizeCategory | null): string {
  return category ? `${STORE_HOME}/${CATEGORY_SLUGS[category]}` : ALL_REWARDS_PATH;
}

/** Every store page (revalidated with the shop after an admin changes a reward). */
export const STORE_PATHS: readonly string[] = [...CATEGORIES.map((c) => categoryPath(c)), ALL_REWARDS_PATH, FEATURED_PATH];

/**
 * A category page's link with the current search, filters, sort and grouping, changed by `patch`.
 * The same query as shopHref() (so every filter keeps its parameter and its default is left out),
 * with the category in the path instead of `?category=`; the gift card subcategory (`?group=`)
 * only on Gift cards.
 */
export function storeHref(filters: ShopFilters, patch: Partial<ShopFilters> = {}): string {
  const f = { ...filters, ...patch };
  const query = shopHref("", f, {});
  const params = new URLSearchParams(query.startsWith("?") ? query.slice(1) : "");
  params.delete("category");
  const rest = params.toString();
  return rest ? `${categoryPath(f.category)}?${rest}` : categoryPath(f.category);
}

/** One filter that's on: what its pill says, and the change that takes just that one off. */
export interface ActiveFilter {
  key: "brand" | "productType" | "query" | "points" | "stock";
  label: string;
  without: Partial<ShopFilters>;
}

/** Every pill at once ("Clear all"). The gift card subcategory, the sort and the grouping stay. */
export const CLEAR_FILTERS: Partial<ShopFilters> = { brand: null, productType: null, query: null, minPoints: null, maxPoints: null, inStockOnly: false };

/** The filters that are on, as the pills above the grid show them. */
export function activeFilters(f: ShopFilters): ActiveFilter[] {
  const points = (n: number) => n.toLocaleString("en-US");
  const { minPoints: min, maxPoints: max } = f;
  const range = min !== null && max !== null ? `${points(min)} to ${points(max)} points` : min !== null ? `${points(min)} points or more` : max !== null ? `Up to ${points(max)} points` : null;
  const all: (ActiveFilter | null)[] = [
    f.productType ? { key: "productType", label: PRODUCT_TYPE_LABELS[f.productType], without: { productType: null } } : null,
    f.brand ? { key: "brand", label: f.brand, without: { brand: null } } : null,
    f.query ? { key: "query", label: `“${f.query}”`, without: { query: null } } : null,
    range ? { key: "points", label: range, without: { minPoints: null, maxPoints: null } } : null,
    f.inStockOnly ? { key: "stock", label: "In stock", without: { inStockOnly: false } } : null,
  ];
  return all.filter((x) => x !== null);
}

/** Whether a filter, sort or grouping is chosen. */
function hasChoices(f: ShopFilters): boolean {
  return activeFilters(f).length > 0 || (f.sort ?? "featured") !== "featured" || f.byBrand === true;
}

/**
 * Where an old Rewards link goes (/rewards?category=gift_cards&q=…, /prizes?category=…): the
 * category's page with the same search, filters, sort, grouping and subcategory; a link with
 * choices but no category goes to All rewards with them. Null = nothing to keep (the home).
 */
export function legacyShopHref(params: Record<string, string | string[] | undefined>): string | null {
  const filters = parseShopFilters(params);
  if (filters.category === null && !hasChoices(filters)) return null;
  return storeHref(filters);
}

// ---------------------------------------------------------------------------
// New and featured
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
const time = (d: Date | null | undefined) => (d instanceof Date ? d.getTime() : Number.NaN);
const giftCardBrand = (p: Prize) => (p.type === "gift_card" ? p.brand?.replace(/\s+/g, " ").trim().toLocaleLowerCase("en") || null : null);

/**
 * When each reward counts as added: its own created_at, but a gift card's is its brand's earliest
 * card (so a brand is new only while its first card is, and a new amount or a second card of an
 * old brand isn't). Brands match ignoring case and extra spaces. Only the cards given count: the
 * pages pass what the shop shows (a member's session can't read archived or hidden cards).
 */
function addedTimes(prizes: readonly Prize[]): Map<string, number> {
  const firstOfBrand = new Map<string, number>();
  for (const p of prizes) {
    const brand = giftCardBrand(p);
    const t = time(p.createdAt);
    if (brand === null || Number.isNaN(t)) continue;
    firstOfBrand.set(brand, Math.min(firstOfBrand.get(brand) ?? t, t));
  }
  return new Map(prizes.map((p) => [p.id, firstOfBrand.get(giftCardBrand(p) ?? "") ?? time(p.createdAt)]));
}

/** The rewards (of `prizes`) added in the last NEW_FOR_DAYS days; see addedTimes(). */
export function newPrizeIds(prizes: readonly Prize[], now: Date): Set<string> {
  const since = now.getTime() - NEW_FOR_DAYS * DAY_MS;
  return new Set([...addedTimes(prizes)].filter(([, t]) => t > since).map(([id]) => id));
}

export const isFeatured = (p: Pick<Prize, "isFeatured">): boolean => p.isFeatured === true;

/** Newest first (its own created_at), then name A to Z. */
function newestFirst(a: Prize, b: Prize): number {
  return (time(b.createdAt) || 0) - (time(a.createdAt) || 0) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id);
}

/**
 * Featured and new: what the shop shows (published, not archived or hidden), the featured ones
 * first in the admins' order, then the new ones, newest first. Each reward once.
 */
export function featuredAndNew(prizes: readonly Prize[], now: Date): Prize[] {
  const shown = prizes.filter(isVisibleInShop);
  const fresh = newPrizeIds(shown, now);
  const featured = shown.filter(isFeatured).sort(adminOrder);
  const added = shown.filter((p) => !isFeatured(p) && fresh.has(p.id)).sort(newestFirst);
  return [...featured, ...added];
}

/** New gift cards: what the shop shows under Gift cards that's new (a gift card by its brand), newest first. */
export function newGiftCards(prizes: readonly Prize[], now: Date): Prize[] {
  const shown = prizes.filter(isVisibleInShop);
  const fresh = newPrizeIds(shown, now);
  return shown.filter((p) => p.category === "gift_cards" && fresh.has(p.id)).sort(newestFirst);
}

/**
 * The home's two rows, HOME_ROW_SIZE cards each: New gift cards, then Featured and new without
 * what the first row already shows (each reward once on the home). An empty row is left out.
 */
export function homeRows(prizes: readonly Prize[], now: Date): { newGiftCards: Prize[]; featuredAndNew: Prize[] } {
  const cards = newGiftCards(prizes, now).slice(0, HOME_ROW_SIZE);
  const shown = new Set(cards.map((p) => p.id));
  return { newGiftCards: cards, featuredAndNew: featuredAndNew(prizes, now).filter((p) => !shown.has(p.id)).slice(0, HOME_ROW_SIZE) };
}

// ---------------------------------------------------------------------------
// Category tiles
// ---------------------------------------------------------------------------

export interface CategoryTile {
  category: PrizeCategory;
  label: string;
  href: string;
  /** Rewards the shop shows in it. */
  count: number;
  /** Up to TILE_PICTURES first photos of its rewards (featured ones first, then the category's order). */
  pictures: PrizeImage[];
}

/**
 * The home's category tiles, in the shop's category order, each with its count (what the shop
 * shows) and pictures. A category with nothing in it is left out for members; admins see it (the
 * page says it's empty), so they know it's there to fill.
 */
export function categoryTiles(prizes: readonly Prize[], options: { isAdmin: boolean; now: Date }): CategoryTile[] {
  return CATEGORIES.flatMap((category) => {
    const items = filterPrizes([...prizes], { ...NO_FILTERS, category }, 0, options.now);
    if (items.length === 0 && !options.isAdmin) return [];
    const ordered = [...items.filter(isFeatured), ...items.filter((p) => !isFeatured(p))];
    return [
      {
        category,
        label: CATEGORY_LABELS[category],
        href: categoryPath(category),
        count: items.length,
        pictures: ordered.flatMap((p) => p.images.slice(0, 1)).slice(0, TILE_PICTURES),
      },
    ];
  });
}

/** "1 item", "157 items". */
export function itemCount(n: number): string {
  return `${n.toLocaleString("en-US")} item${n === 1 ? "" : "s"}`;
}

/** How many rewards the filters leave: "1 reward", "12 rewards". */
export function rewardCount(n: number): string {
  return `${n.toLocaleString("en-US")} reward${n === 1 ? "" : "s"}`;
}

// ---------------------------------------------------------------------------
// The balance
// ---------------------------------------------------------------------------

/**
 * Their balance and what it's worth: "1,250 points" and "$125.00" at the Settings point value
 * (dollarsFor(); none when no point value is set).
 */
export function balanceParts(points: number, dollarsPerPoint: number): { points: string; dollars: string | null } {
  return {
    points: `${points.toLocaleString("en-US")} point${points === 1 ? "" : "s"}`,
    dollars: dollarsPerPoint > 0 ? formatUsd(dollarsFor(points, dollarsPerPoint)) : null,
  };
}

/** "1,250 points · $125.00" (just the points without a point value). */
export function balanceText(points: number, dollarsPerPoint: number): string {
  const { points: p, dollars } = balanceParts(points, dollarsPerPoint);
  return dollars ? `${p} · ${dollars}` : p;
}
