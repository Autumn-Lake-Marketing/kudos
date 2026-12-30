/**
 * The admin "Add prize" / edit form, parsed and validated without touching the database. Field
 * names: name, description, brand, category, productType (things we ship), pointCost, stock, isPublished (the list order is set by drag and drop on Admin > Prizes);
 * denom.N.{id,amount,points}; catalogProduct (the gift card chosen in the form, new and edit: used
 * for any amount and for every amount without its own product ID; `anyProduct` and
 * denom.N.product, typed IDs, are still read for older forms but no longer shown);
 * variant.N.{id,size,color,stock};
 * quickSizes / quickColors / quickStock to fill a size × color grid in one go.
 */
import type { Prize, PrizeCategory, PrizeType } from "@/lib/domain/types";
import { MAX_DENOMINATION_CENTS, type DenominationInput, type PrizeInput, type VariantInput } from "@/lib/data/store";
import { normalizeProductId, TREMENDOUS_ID } from "@/lib/fulfillment/tremendous/config";
import { parseQuestions } from "./amounts";
import { CUSTOM_CATEGORIES, categoryForType, PRIZE_TYPES } from "./catalogue";
import { parseProductTypeChoice, takesProductType } from "./product-types";

export const DENOMINATION_ROWS = 6;
/** Empty variant rows shown on a new apparel prize (quick fill covers bigger grids). */
export const VARIANT_ROWS = 6;
export const MAX_VARIANTS = 60;

/** Rows the form shows for a prize's variants: all of them plus a few blank ones. */
export function variantRowCount(existing: number): number {
  return Math.min(MAX_VARIANTS, Math.max(VARIANT_ROWS, existing + 3));
}
export const MAX_POINT_COST = 1_000_000;

export const ALLOWED_IMAGE_TYPES: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
/** Matches the Storage bucket's file_size_limit. */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** Per save, so one upload stays under the hosting request limit. */
export const MAX_IMAGES_PER_SAVE = 4;

export type FormReader = (name: string) => string;

/** Any amount, with no gift card chosen (in the form or saved). */
export const CHOOSE_GIFT_CARD_TEXT = "Choose a gift card first.";
/** The chosen gift card isn't in the (loaded) list anymore. */
export const GIFT_CARD_GONE_TEXT = "That gift card isn't in the list anymore. Choose another one.";
export type PrizeFormResult = { ok: true; input: PrizeInput } | { ok: false; message: string };

export function isPrizeType(value: string): value is PrizeType {
  return (PRIZE_TYPES as readonly string[]).includes(value);
}

function wholeNumber(text: string, min: number, max: number): number | null {
  if (!/^\d{1,9}$/.test(text)) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
}

/** "$25", "25", "12.50" → cents, up to the database's $1,000,000 cap (MAX_DENOMINATION_CENTS). */
export function parseDollars(text: string): number | null {
  const m = /^\$?\s*(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return cents > 0 && cents <= MAX_DENOMINATION_CENTS ? cents : null;
}

/** Whether a typed amount is a dollar value, just over the cap (for a clearer message). */
function overCap(text: string): boolean {
  const m = /^\$?\s*(\d+)(?:\.\d{1,2})?$/.exec(text.trim());
  return Boolean(m && Number(m[1]) * 100 > MAX_DENOMINATION_CENTS);
}

/** Points a dollar amount is worth at the budget rate (a suggestion shown next to the field). */
export function suggestedPoints(valueCents: number, dollarsPerPoint: number): number | null {
  if (dollarsPerPoint <= 0) return null;
  return Math.max(1, Math.round(valueCents / 100 / dollarsPerPoint));
}

const list = (text: string) =>
  text
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

export function parsePrizeForm(type: PrizeType, read: FormReader): PrizeFormResult {
  const name = read("name").trim();
  if (!name || name.length > 120) return { ok: false, message: "Give the prize a name (up to 120 characters)." };
  const description = read("description").trim();
  if (description.length > 2000) return { ok: false, message: "Keep the description under 2,000 characters." };

  const brand = read("brand").trim() || null;
  if (brand && brand.length > 120) return { ok: false, message: "Keep the brand or charity name under 120 characters." };
  if (type === "gift_card" && !brand) return { ok: false, message: "Add the gift card's brand (e.g. a coffee shop)." };
  if (type === "donation" && !brand) return { ok: false, message: "Add the charity the points go to." };

  const chosen = read("category");
  if (type === "custom" && !CUSTOM_CATEGORIES.includes(chosen as PrizeCategory)) return { ok: false, message: "Pick a shop category." };
  const category = categoryForType(type, chosen as PrizeCategory);

  // Things we ship. Left out of a form opened before this field: what's saved stays.
  let productType: PrizeInput["productType"];
  if (takesProductType(type) && read("productTypeShown") === "1") {
    const picked = parseProductTypeChoice(read("productType"));
    if (!picked.ok) return picked;
    productType = picked.productType;
  }

  let pointCost: number | null = null;
  if (type !== "gift_card") {
    pointCost = wholeNumber(read("pointCost").trim(), 1, MAX_POINT_COST);
    if (pointCost === null) return { ok: false, message: "Set a point cost (a whole number of points, at least 1)." };
  }

  let stock: number | null = null;
  // What the edit form showed ("unlimited" or a number); missing on new prizes.
  let stockWas: number | null | undefined;
  if (type === "custom") {
    const raw = read("stock").trim();
    if (raw) {
      stock = wholeNumber(raw, 0, 1_000_000);
      if (stock === null) return { ok: false, message: "Stock must be a whole number, or empty for unlimited." };
    }
    const was = read("stockWas").trim();
    stockWas = was === "unlimited" ? null : was ? (wholeNumber(was, 0, 1_000_000) ?? undefined) : undefined;
  }

  const denominations: DenominationInput[] = [];
  // Gift cards: fixed amounts (listed) or any amount in a range (new gift cards default to it).
  let amount: Pick<PrizeInput, "amountMode" | "amountMinCents" | "amountMaxCents" | "tremendousProductId"> = {};
  if (type === "gift_card") {
    const picked = normalizeProductId(read("catalogProduct"));
    if (picked && !TREMENDOUS_ID.test(picked)) return { ok: false, message: "Choose the gift card again (that one isn't valid)." };
    const mode = read("amountMode").trim() || "fixed";
    if (mode !== "fixed" && mode !== "any") return { ok: false, message: "Pick fixed amounts or any amount." };
    if (mode === "any") {
      const minText = read("amountMin").trim();
      const maxText = read("amountMax").trim();
      const min = minText ? parseDollars(minText) : null;
      const max = maxText ? parseDollars(maxText) : null;
      if ((minText && min === null) || (maxText && max === null)) return { ok: false, message: "The lowest and highest amounts are dollar values like 5 or 12.50 (up to $1,000,000)." };
      if (min !== null && max !== null && min > max) return { ok: false, message: "The lowest amount can't be more than the highest." };
      const typed = normalizeProductId(read("anyProduct"));
      if (typed && !TREMENDOUS_ID.test(typed)) return { ok: false, message: "A gift card ID is 4 to 20 letters and digits (e.g. ABCD1234), or leave it empty." };
      // Empty range ends are filled from the catalog when the prize is saved (savePrizeAction).
      amount = { amountMode: "any", amountMinCents: min, amountMaxCents: max, ...(typed || picked ? { tremendousProductId: typed ?? picked } : {}) };
    } else {
      // Fixed amounts carry their card on each amount; the prize-level product is for any amount
      // only, so it's cleared (one left over would go stale).
      amount = { amountMode: "fixed", tremendousProductId: null };
    }
    // Any amount: the amounts table is hidden, so its rows aren't read (savePrizeAction keeps the
    // saved amounts as they are; switching back to fixed shows them again).
    for (let i = 0; i < (mode === "any" ? 0 : DENOMINATION_ROWS); i++) {
      const amount = read(`denom.${i}.amount`).trim();
      const points = read(`denom.${i}.points`).trim();
      const product = normalizeProductId(read(`denom.${i}.product`));
      if (!amount && !points && !product) continue;
      // A saved amount whose amount and points were cleared is being retired: its product ID
      // (pre-filled under "Advanced", out of sight) doesn't keep it.
      if (!amount && !points && read(`denom.${i}.id`).trim()) continue;
      const valueCents = parseDollars(amount);
      if (valueCents === null && overCap(amount)) return { ok: false, message: `Amount ${i + 1}: gift card amounts go up to $1,000,000.` };
      if (valueCents === null) return { ok: false, message: `Amount ${i + 1}: enter a dollar value like 25 or 12.50.` };
      const pointCostN = wholeNumber(points, 1, MAX_POINT_COST);
      if (pointCostN === null) return { ok: false, message: `Amount ${i + 1}: set its point cost (a whole number).` };
      if (denominations.some((d) => d.valueCents === valueCents)) return { ok: false, message: "Each gift card amount can only be listed once." };
      if (product && !TREMENDOUS_ID.test(product)) {
        return { ok: false, message: `Amount ${i + 1}: a gift card ID is 4 to 20 letters and digits (e.g. ABCD1234), or leave it empty.` };
      }
      const id = read(`denom.${i}.id`).trim();
      denominations.push({ ...(id ? { id } : {}), valueCents, pointCost: pointCostN, isActive: true, tremendousProductId: product ?? picked });
    }
    if (denominations.length === 0 && amount.amountMode !== "any") return { ok: false, message: "Add at least one gift card amount with its point cost." };
  }

  let questions: PrizeInput["questions"];
  if (type === "custom" || type === "premium_gift") {
    const parsed = parseQuestions(read);
    if (!parsed.ok) return parsed;
    questions = parsed.questions;
  }

  const variants: VariantInput[] = [];
  if (type === "apparel") {
    const seen = new Set<string>();
    const add = (v: VariantInput): string | null => {
      const key = `${v.size.toLowerCase()}|${v.color.toLowerCase()}`;
      if (seen.has(key)) return `${v.size} · ${v.color} is listed twice.`;
      seen.add(key);
      variants.push(v);
      return null;
    };
    // Read every row the form could have rendered, so no saved variant is dropped by accident.
    for (let i = 0; i < MAX_VARIANTS; i++) {
      const size = read(`variant.${i}.size`).trim();
      const color = read(`variant.${i}.color`).trim();
      const stockRaw = read(`variant.${i}.stock`).trim();
      if (!size && !color && !stockRaw) continue;
      if (!size || !color || size.length > 40 || color.length > 40) {
        return { ok: false, message: `Variant ${i + 1}: give it a size and a color (up to 40 characters each).` };
      }
      const variantStock = wholeNumber(stockRaw || "0", 0, 1_000_000);
      if (variantStock === null) return { ok: false, message: `Variant ${i + 1}: stock must be a whole number.` };
      const id = read(`variant.${i}.id`).trim();
      const was = id ? wholeNumber(read(`variant.${i}.stockWas`).trim(), 0, 1_000_000) : null;
      const error = add({ ...(id ? { id } : {}), size, color, stock: variantStock, ...(was !== null ? { stockWas: was } : {}), isActive: true });
      if (error) return { ok: false, message: error };
    }
    const sizes = list(read("quickSizes"));
    const colors = list(read("quickColors"));
    if (sizes.length > 0 || colors.length > 0) {
      if (sizes.length === 0 || colors.length === 0) return { ok: false, message: "Quick fill needs both sizes and colors." };
      const each = wholeNumber(read("quickStock").trim() || "0", 0, 1_000_000);
      if (each === null) return { ok: false, message: "Quick fill stock must be a whole number." };
      for (const color of colors) {
        for (const size of sizes) {
          if (size.length > 40 || color.length > 40) return { ok: false, message: "Sizes and colors can be up to 40 characters." };
          if (!seen.has(`${size.toLowerCase()}|${color.toLowerCase()}`)) add({ size, color, stock: each, isActive: true });
        }
      }
    }
    if (variants.length === 0) return { ok: false, message: "Add at least one size and color (or use quick fill)." };
    if (variants.length > MAX_VARIANTS) return { ok: false, message: `Use at most ${MAX_VARIANTS} size and color combinations.` };
  }

  return {
    ok: true,
    input: {
      type,
      category,
      name,
      description,
      brand: type === "gift_card" || type === "donation" || type === "premium_gift" ? brand : null,
      pointCost,
      stock,
      ...(stockWas !== undefined ? { stockWas } : {}),
      isPublished: read("isPublished") === "on",
      // No order: a new prize goes to the end, an edit keeps its place (drag and drop on Admin >
      // Prizes sets it). An old form's "sortOrder" is ignored.
      denominations,
      variants,
      ...amount,
      ...(questions !== undefined ? { questions } : {}),
      ...(productType !== undefined ? { productType } : {}),
    },
  };
}

/**
 * The one gift card product every active amount uses, or null (no amounts, none linked, or a
 * legacy card with a different product on some amounts).
 */
export function sharedDenominationProduct(prize: Pick<Prize, "denominations">): string | null {
  const ids = new Set(prize.denominations.filter((d) => d.isActive).map((d) => d.tremendousProductId));
  if (ids.size !== 1) return null;
  return [...ids][0] ?? null;
}

/**
 * The gift card a saved prize uses (what the edit form starts with and Save falls back to). Any
 * amount: its product, else the one shared by all its active amounts. Fixed amounts: the one all
 * its active amounts share (null when they differ). A card saved with fixed
 * amounts keeps its product on the amounts only, so switching it to any amount finds it here.
 */
export function savedGiftCardProduct(prize: Pick<Prize, "tremendousProductId" | "denominations" | "amountMode"> | null | undefined): string | null {
  if (!prize) return null;
  if (prize.amountMode === "any") return prize.tremendousProductId ?? sharedDenominationProduct(prize);
  // Fixed amounts: the amounts say which card (a prize-level one may be left from "any amount").
  const hasAmounts = prize.denominations.some((d) => d.isActive);
  return hasAmounts ? sharedDenominationProduct(prize) : (prize.tremendousProductId ?? null);
}

/** The prize as it is now, as a save input (same rows by id, stock unchanged): change one thing and save. */
export function prizeInputOf(prize: Prize): PrizeInput {
  return {
    type: prize.type,
    category: prize.category,
    name: prize.name,
    description: prize.description,
    brand: prize.brand,
    pointCost: prize.pointCost,
    stock: prize.stock,
    ...(prize.type === "custom" ? { stockWas: prize.stock } : {}),
    isPublished: prize.isPublished,
    // Left out: keeps its place in the list.
    denominations: prize.denominations
      .filter((d) => d.isActive)
      .map((d) => ({ id: d.id, valueCents: d.valueCents, pointCost: d.pointCost, isActive: true, tremendousProductId: d.tremendousProductId })),
    variants: prize.variants
      .filter((v) => v.isActive)
      .map((v) => ({ id: v.id, size: v.size, color: v.color, stock: v.stock, stockWas: v.stock, isActive: true })),
    // Left out: kept as saved (amount mode, range, product, questions, product type).
  };
}

/** A copy to start from: unpublished, "(copy)" in the name, same options and stock. */
export function duplicatePrizeInput(prize: Prize): PrizeInput {
  const suffix = " (copy)";
  return {
    type: prize.type,
    category: prize.category,
    name: `${prize.name.slice(0, 120 - suffix.length)}${suffix}`,
    description: prize.description,
    brand: prize.brand,
    pointCost: prize.pointCost,
    stock: prize.stock,
    isPublished: false,
    // Left out: the copy goes to the end of the list.
    denominations: prize.denominations
      .filter((d) => d.isActive)
      .map((d) => ({ valueCents: d.valueCents, pointCost: d.pointCost, isActive: true, tremendousProductId: d.tremendousProductId })),
    variants: prize.variants.filter((v) => v.isActive).map((v) => ({ size: v.size, color: v.color, stock: v.stock, isActive: true })),
    amountMode: prize.amountMode ?? "fixed",
    amountMinCents: prize.amountMinCents ?? null,
    amountMaxCents: prize.amountMaxCents ?? null,
    tremendousProductId: prize.tremendousProductId ?? null,
    questions: prize.questions ?? [],
    productType: prize.productType ?? null,
  };
}

export function checkImageFile(file: { size: number; type: string }): string | null {
  if (!ALLOWED_IMAGE_TYPES[file.type]) return "Images must be PNG, JPEG, WebP or GIF.";
  if (file.size > MAX_IMAGE_BYTES) return "Each image must be 2 MB or smaller.";
  return null;
}

/** Storage object path for an uploaded prize image. */
export function imagePath(prizeId: string, contentType: string, random: string): string {
  return `prizes/${prizeId}/${random}.${ALLOWED_IMAGE_TYPES[contentType] ?? "img"}`;
}

/** Optional image URL: https only (or a site path like the seed placeholders). */
export function parseImageUrl(text: string): { ok: true; url: string | null } | { ok: false; message: string } {
  const value = text.trim();
  if (!value) return { ok: true, url: null };
  if (/^\/[^/\s]\S*$/.test(value) && value.length <= 1000) return { ok: true, url: value };
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || value.length > 1000 || /\s/.test(value)) throw new Error("bad");
    return { ok: true, url: url.toString() };
  } catch {
    return { ok: false, message: "Image links must start with https://" };
  }
}
