/** Pure helpers for the prize catalogue: labels, options, stock, filters and checkout input. */
import type { Prize, PrizeCategory, PrizeDenomination, PrizeType, PrizeVariant, ShippingAddress } from "@/lib/domain/types";

export const CATEGORY_LABELS: Readonly<Record<PrizeCategory, string>> = {
  gift_cards: "Gift cards",
  apparel: "Apparel",
  experiences: "Experiences",
  give_back: "Give back",
};

export const CATEGORIES: readonly PrizeCategory[] = ["gift_cards", "apparel", "experiences", "give_back"];

/** Our own names for the prize types. */
export const TYPE_LABELS: Readonly<Record<PrizeType, string>> = {
  custom: "Custom reward",
  gift_card: "Gift card",
  apparel: "Apparel & swag",
  donation: "Donation",
};

export const TYPE_DESCRIPTIONS: Readonly<Record<PrizeType, string>> = {
  custom: "Anything you run in-house: extra PTO, a team lunch, picking the playlist.",
  gift_card: "A brand with one or more amounts, each with its own point cost. Delivered as an email code.",
  apparel: "T-shirts and swag with sizes, colors and stock per variant. Ships to an address.",
  donation: "Points turn into a donation to a charity you list.",
};

export const PRIZE_TYPES: readonly PrizeType[] = ["custom", "gift_card", "apparel", "donation"];

/** Every type but custom always lives in the same category. */
export function categoryForType(type: PrizeType, chosen: PrizeCategory = "experiences"): PrizeCategory {
  if (type === "gift_card") return "gift_cards";
  if (type === "apparel") return "apparel";
  if (type === "donation") return "give_back";
  return chosen;
}

export function requiresShipping(prize: Pick<Prize, "type">): boolean {
  return prize.type === "apparel";
}

export function formatDenomination(valueCents: number): string {
  return valueCents % 100 === 0 ? `$${valueCents / 100}` : `$${(valueCents / 100).toFixed(2)}`;
}

export function variantLabel(v: Pick<PrizeVariant, "size" | "color">): string {
  return `${v.size} · ${v.color}`;
}

export function isVisibleInShop(prize: Pick<Prize, "isPublished" | "isArchived">): boolean {
  return prize.isPublished && !prize.isArchived;
}

/** Something a person can pick at checkout: a denomination, a variant, or the prize itself. */
export interface PrizeOption {
  /** Denomination or variant id; null for prizes without options. */
  id: string | null;
  kind: "denomination" | "variant" | "single";
  label: string | null;
  pointCost: number;
  /** null = unlimited. */
  stock: number | null;
}

export function prizeOptions(prize: Prize): PrizeOption[] {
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
export function minCost(prize: Prize): number | null {
  const options = prizeOptions(prize);
  const available = options.filter(inStock);
  const pool = available.length > 0 ? available : options;
  return pool.length === 0 ? null : Math.min(...pool.map((o) => o.pointCost));
}

export function isInStock(prize: Prize): boolean {
  return prizeOptions(prize).some(inStock);
}

export function findOption(prize: Prize, optionId: string | null): PrizeOption | null {
  const options = prizeOptions(prize);
  if (options.length === 1 && options[0]!.kind === "single") return optionId ? null : options[0]!;
  return options.find((o) => o.id === optionId) ?? null;
}

export interface ShopFilters {
  category: PrizeCategory | null;
  minPoints: number | null;
  maxPoints: number | null;
  inStockOnly: boolean;
}

export const NO_FILTERS: ShopFilters = { category: null, minPoints: null, maxPoints: null, inStockOnly: false };

function wholeNumber(value: string | undefined): number | null {
  if (!value || !/^\d{1,7}$/.test(value.trim())) return null;
  return Number(value.trim());
}

/** Shop filters from the URL (?category=gift_cards&min=50&max=300&stock=1). Unknown values are ignored. */
export function parseShopFilters(params: Record<string, string | string[] | undefined>): ShopFilters {
  const first = (k: string) => (Array.isArray(params[k]) ? params[k][0] : params[k]);
  const category = first("category");
  return {
    category: CATEGORIES.includes(category as PrizeCategory) ? (category as PrizeCategory) : null,
    minPoints: wholeNumber(first("min")),
    maxPoints: wholeNumber(first("max")),
    inStockOnly: first("stock") === "1",
  };
}

/** Shop grid: visible prizes matching the filters, in admin order. A prize matches the cost range if any option does. */
export function filterPrizes(prizes: Prize[], filters: ShopFilters): Prize[] {
  return prizes
    .filter(isVisibleInShop)
    .filter((p) => !filters.category || p.category === filters.category)
    .filter((p) => !filters.inStockOnly || isInStock(p))
    .filter((p) => {
      if (filters.minPoints === null && filters.maxPoints === null) return true;
      return prizeOptions(p).some(
        (o) => (filters.minPoints === null || o.pointCost >= filters.minPoints) && (filters.maxPoints === null || o.pointCost <= filters.maxPoints),
      );
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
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
    return { ok: true, url: url.toString() };
  } catch {
    return { ok: false, message: "Tracking links must start with https://" };
  }
}
