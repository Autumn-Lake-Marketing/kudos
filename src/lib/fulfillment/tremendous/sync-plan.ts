/**
 * The Tremendous catalog sync, worked out without any I/O: given the catalogue and the prizes we
 * have, what to add, update, hide and show again. syncTremendousCatalog() (sync.ts) loads both
 * and applies the plan; running the plan's result through here again gives an empty plan.
 *
 * Rules (the brief, and CLAUDE.md "Money"):
 * - Every US-dollar gift card Tremendous sells in the US (categories `merchant_card` and
 *   `visa_card`; no cash-outs or charities) becomes a published `gift_card` prize at face value
 *   ("10 points = $1": a set amount costs ceil(value ÷ dollars_per_point) points, no markup).
 *   A card that sells a range is "any amount" over its widest band; one that only sells set values
 *   gets those as fixed amounts (within the database's caps). No point value set: none is added.
 * - A card the sync added (id = catalogPrizeId()) follows the catalogue's name, brand, blurb and
 *   picture. A card an admin added by hand keeps their words and picture (it only gets a picture
 *   when it has none). Every card gets its subcategory, and an any-amount range Tremendous no
 *   longer sells is reset to its widest band (a range it still sells is the admin's and is kept).
 *   The publish switch, points, fixed amounts and place in the list are never changed.
 * - A card whose product is gone from Tremendous (or an any-amount card it now sells only in set
 *   amounts) is hidden (stock_hidden), never deleted (redemptions point at prizes), and shown again
 *   when it can be sold again.
 * - Archived prizes are never touched, and their product is never added again.
 * - A blocked group (settings.blocked_gift_card_groups; food_and_drink by default, not kosher) is
 *   never offered: none of its products are added, and a card of ours in it that isn't archived
 *   (restored or added by hand) is hidden and stays hidden until an admin unblocks the group.
 */
import { createHash } from "node:crypto";
import type { CatalogGiftCardPatch, DenominationInput, PrizeImageInput, PrizeInput } from "@/lib/data/store";
import { MAX_DENOMINATION_CENTS } from "@/lib/data/store";
import type { Prize } from "@/lib/domain/types";
import { pointsForAmount } from "@/lib/points/amounts";
import { isBlockedGroup } from "@/lib/points/blocked-groups";
import { DENOMINATION_ROWS, MAX_POINT_COST, savedGiftCardProduct } from "@/lib/points/prize-form";
import { denominationProblem, fillRange, isGiftCardProduct, prizeDefaults, rangeProblem, type CatalogProduct } from "./catalog-items";
import { TREMENDOUS_ID } from "./config";

/** Gift cards for people in the US: sent there (or no country limit listed). */
export const SYNC_COUNTRY = "US";

/** Why a catalogue product didn't become a gift card. */
export type SkipReason = "not_gift_card" | "not_us" | "no_amounts" | "needs_rate" | "invalid" | "blocked_group";

export interface PlannedAdd {
  productId: string;
  /** Picked from the product id, so two syncs at once can't add the same card twice. */
  prizeId: string;
  input: PrizeInput;
  images: PrizeImageInput[];
  giftCardGroup: string;
}

export interface PlannedUpdate {
  prizeId: string;
  productId: string;
  name: string;
  patch: CatalogGiftCardPatch;
}

export interface CatalogSyncPlan {
  add: PlannedAdd[];
  update: PlannedUpdate[];
  /** Cards to hide: product gone from Tremendous, or an any-amount range it can't sell any more. */
  hide: PlannedUpdate[];
  /** Hidden cards that can be sold again and have nothing else to change. */
  unhide: PlannedUpdate[];
  /** Gift cards already up to date. */
  unchanged: number;
  /** Gift cards we have (not archived) that match a Tremendous product: the base for the mass-hide guard. */
  matched: number;
  /** Of those, how many have a product Tremendous doesn't list now and aren't hidden yet (would be hidden by this run). */
  newlyMissing: number;
  /** Of those, how many are already hidden with their product still missing (left out of the guard's base). */
  stillMissing: number;
  skipped: { productId: string; name: string; reason: SkipReason }[];
}

/** The prize id a catalogue product is added under (a UUID made from the product id). */
export function catalogPrizeId(productId: string): string {
  const h = createHash("sha256").update(`kudos:tremendous-catalog:${productId}`).digest("hex");
  // Shaped like a version 4 UUID (Postgres only checks the format).
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Whether a product is one the sync offers: a US-dollar gift card for the US, with amounts listed. */
export function syncSkipReason(p: CatalogProduct, dollarsPerPoint: number): SkipReason | null {
  if (!isGiftCardProduct(p)) return "not_gift_card";
  if (p.countries.length > 0 && !p.countries.includes(SYNC_COUNTRY)) return "not_us";
  if (!TREMENDOUS_ID.test(p.id) || !p.name.trim()) return "invalid";
  const amount = catalogAmount(p, dollarsPerPoint);
  return "skip" in amount ? amount.skip : null;
}

type CatalogAmount =
  | { mode: "any"; minCents: number; maxCents: number }
  | { mode: "fixed"; denominations: DenominationInput[] }
  | { skip: SkipReason };

/** The product's widest continuous band, in cents, within the database's caps (null: none). */
function widestRange(p: CatalogProduct): { minCents: number; maxCents: number } | null {
  const range = fillRange(p, null, null);
  if (!range) return null;
  const minCents = Math.max(1, range.minCents);
  const maxCents = Math.min(MAX_DENOMINATION_CENTS, range.maxCents);
  return minCents < maxCents && !rangeProblem(p, minCents, maxCents) ? { minCents, maxCents } : null;
}

/** A range over its widest band, or (set values only) those values at face value. */
function catalogAmount(p: CatalogProduct, dollarsPerPoint: number): CatalogAmount {
  // No point value: nothing could be priced (an any-amount card would show as 0 points).
  if (pointsForAmount(100, dollarsPerPoint) === null) return { skip: "needs_rate" };
  const range = widestRange(p);
  if (range) return { mode: "any", ...range };
  // No usable range: the set values it sells, if any.
  const values = [...new Set(p.bands.filter((b) => b.min === b.max).map((b) => Math.round(b.min * 100)))]
    .filter((c) => Number.isInteger(c) && c >= 1 && c <= MAX_DENOMINATION_CENTS)
    .sort((a, b) => a - b);
  if (values.length === 0) return { skip: "no_amounts" };
  const denominations: DenominationInput[] = [];
  for (const valueCents of values) {
    // Face value, no markup: ceil(value ÷ dollars_per_point) points.
    const pointCost = pointsForAmount(valueCents, dollarsPerPoint);
    if (pointCost === null) return { skip: "needs_rate" };
    // The database's cap on an amount's points (prize_denominations.point_cost): leave bigger ones out.
    if (pointCost <= MAX_POINT_COST) denominations.push({ valueCents, pointCost, isActive: true, tremendousProductId: p.id });
  }
  if (denominations.length === 0) return { skip: "no_amounts" };
  // The prize editor has DENOMINATION_ROWS amount rows; more would be dropped by the admin's next
  // save. The smallest ones are kept.
  denominations.splice(DENOMINATION_ROWS);
  // The same check the prize form's save runs.
  if (denominationProblem(denominations, [p])) return { skip: "no_amounts" };
  return { mode: "fixed", denominations };
}

/** A subcategory as stored (prizes.gift_card_group: a-z, 0-9 and _, up to 60). */
export function storedGroup(group: string): string {
  const g = group.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return g || "other";
}

/** The catalogue's details for a card (names as the admin picker fills them in). */
function catalogDetails(p: CatalogProduct) {
  const d = prizeDefaults(p);
  return { name: d.name, brand: d.brand, description: d.description, imageUrl: d.imageUrl || null, imageAlt: d.imageAlt, group: storedGroup(p.group) };
}

/**
 * The Tremendous products a prize really sells: an any-amount card its one product (the amounts it
 * kept from fixed mode aren't sold); a fixed card each active amount's (the prize-level one only
 * when it has no amounts).
 */
function productsOf(prize: Prize): string[] {
  if (prize.amountMode === "any") {
    const id = savedGiftCardProduct(prize);
    return id ? [id] : [];
  }
  const ids = new Set(prize.denominations.filter((d) => d.isActive && d.tremendousProductId).map((d) => d.tremendousProductId!));
  if (ids.size === 0 && prize.tremendousProductId) ids.add(prize.tremendousProductId);
  return [...ids];
}

/** An any-amount card whose range Tremendous no longer sells, with no range left to reset it to. */
function unsellableRange(prize: Prize, product: CatalogProduct): boolean {
  if (prize.amountMode !== "any" || product.bands.length === 0) return false;
  const min = prize.amountMinCents ?? null;
  const max = prize.amountMaxCents ?? null;
  const sold = min !== null && max !== null && !rangeProblem(product, min, max);
  return !sold && widestRange(product) === null;
}

/**
 * The plan. `catalog` is every US-dollar product Tremendous listed (all categories: a card whose
 * product is still listed is never hidden), `prizes` every prize, archived ones included,
 * `blockedGroups` the groups the shop never offers (settings.blockedGiftCardGroups).
 */
export function planCatalogSync(catalog: readonly CatalogProduct[], prizes: readonly Prize[], dollarsPerPoint: number, blockedGroups: readonly string[] = []): CatalogSyncPlan {
  const plan: CatalogSyncPlan = { add: [], update: [], hide: [], unhide: [], unchanged: 0, matched: 0, newlyMissing: 0, stillMissing: 0, skipped: [] };
  const listed = new Map(catalog.map((p) => [p.id, p]));
  const prizeIds = new Set(prizes.map((p) => p.id));
  // Products we already have a card for (archived ones too: never added again).
  const claimed = new Set(prizes.filter((p) => p.type === "gift_card").flatMap(productsOf));

  for (const prize of prizes) {
    if (prize.type !== "gift_card" || prize.isArchived) continue;
    const productId = savedGiftCardProduct(prize);
    // No product, or a different one per amount: not a catalogue card, left as it is.
    if (!productId) continue;
    plan.matched += 1;
    const product = listed.get(productId);
    if (!product && prize.stockHidden) plan.stillMissing += 1;
    else if (!product) plan.newlyMissing += 1;
    // Gone from Tremendous, or an any-amount card Tremendous now sells only in set amounts: hidden
    // (members could otherwise spend points on an amount the order would refuse).
    // Every write carries the product and mode it was planned for: an admin's change meanwhile wins.
    const expect = { productId, amountMode: prize.amountMode ?? "fixed" } as const;
    // A blocked group's card (its group in the catalogue now, else the one saved on it) is hidden the
    // same way: only archiving keeps it out for good, but it's never shown while the group is blocked.
    const blocked = isBlockedGroup(product ? storedGroup(product.group) : prize.giftCardGroup, blockedGroups);
    if (!product || blocked || unsellableRange(prize, product)) {
      // Its group is saved with it, so Admin > Prizes can say why it's hidden.
      const group = blocked && product && prize.giftCardGroup !== storedGroup(product.group) ? { giftCardGroup: storedGroup(product.group) } : {};
      if (prize.stockHidden && !("giftCardGroup" in group)) plan.unchanged += 1;
      else plan.hide.push({ prizeId: prize.id, productId, name: prize.name, patch: { hide: true, ...group, expect } });
      continue;
    }
    // Still listed but no longer a gift card (rare): shown, its details left as they are.
    const patch = isGiftCardProduct(product) ? detailsPatch(prize, product, prize.id === catalogPrizeId(productId)) : {};
    const changes = Object.keys(patch).length > 0;
    // Coming back with changes (e.g. a new range): shown again in the same step as them, never before.
    if (prize.stockHidden && changes) patch.showAgain = true;
    else if (prize.stockHidden) plan.unhide.push({ prizeId: prize.id, productId, name: prize.name, patch: { showAgain: true, expect } });
    if (changes) plan.update.push({ prizeId: prize.id, productId, name: prize.name, patch: { ...patch, expect } });
    else if (!prize.stockHidden) plan.unchanged += 1;
  }

  // New cards go to the end of the list, A to Z, each with its own place (so they can be saved
  // at the same time without two getting the same one).
  let nextSort = prizes.reduce((end, p) => Math.max(end, p.sortOrder + 1), 0);
  for (const product of [...catalog].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))) {
    const reason = syncSkipReason(product, dollarsPerPoint);
    if (reason === "not_gift_card") continue;
    if (claimed.has(product.id)) continue;
    if (isBlockedGroup(storedGroup(product.group), blockedGroups)) {
      plan.skipped.push({ productId: product.id, name: product.name, reason: "blocked_group" });
      continue;
    }
    if (reason) {
      plan.skipped.push({ productId: product.id, name: product.name, reason });
      continue;
    }
    const prizeId = catalogPrizeId(product.id);
    // Its id is taken (an admin moved that card to another product): leave it to them.
    if (prizeIds.has(prizeId)) continue;
    const amount = catalogAmount(product, dollarsPerPoint);
    if ("skip" in amount) continue;
    const details = catalogDetails(product);
    plan.add.push({
      productId: product.id,
      prizeId,
      giftCardGroup: details.group,
      images: details.imageUrl ? [{ storagePath: null, url: details.imageUrl, alt: details.imageAlt }] : [],
      input: {
        type: "gift_card",
        category: "gift_cards",
        name: details.name,
        description: details.description,
        brand: details.brand,
        pointCost: null,
        stock: null,
        isPublished: true,
        sortOrder: nextSort++,
        denominations: amount.mode === "fixed" ? amount.denominations : [],
        variants: [],
        amountMode: amount.mode,
        amountMinCents: amount.mode === "any" ? amount.minCents : null,
        amountMaxCents: amount.mode === "any" ? amount.maxCents : null,
        // Fixed amounts carry their product on each amount (as the prize form saves them).
        tremendousProductId: amount.mode === "any" ? product.id : null,
        questions: [],
      },
    });
  }
  return plan;
}

/**
 * What differs from the catalogue on a card we have (empty = up to date). `synced`: the sync added
 * it (its id is catalogPrizeId()), so its name, brand, blurb and picture follow Tremendous. A card
 * an admin added by hand keeps their words and picture; it only gets a picture when it has none.
 * Every card gets its subcategory, and an any-amount range Tremendous no longer sells is reset.
 */
function detailsPatch(prize: Prize, product: CatalogProduct, synced: boolean): CatalogGiftCardPatch {
  const want = catalogDetails(product);
  const patch: CatalogGiftCardPatch = {};
  if (synced) {
    if (prize.name !== want.name) patch.name = want.name;
    if ((prize.brand ?? "") !== want.brand) patch.brand = want.brand;
    if (prize.description !== want.description) patch.description = want.description;
  }
  if ((prize.giftCardGroup ?? null) !== want.group) patch.giftCardGroup = want.group;
  if (want.imageUrl) {
    // Only the card's own catalogue picture: none yet, or (cards the sync added) a single picture
    // by URL. Uploaded photos (or several pictures) are the admin's and stay.
    const images = prize.images;
    if (images.length === 0) patch.image = { replaceId: null, url: want.imageUrl, alt: want.imageAlt };
    else if (synced && images.length === 1 && !images[0]!.storagePath && (images[0]!.url !== want.imageUrl || images[0]!.alt !== want.imageAlt)) {
      patch.image = { replaceId: images[0]!.id, url: want.imageUrl, alt: want.imageAlt };
    }
  }
  if (prize.amountMode === "any" && product.bands.length > 0) {
    const min = prize.amountMinCents ?? null;
    const max = prize.amountMaxCents ?? null;
    if (min === null || max === null || rangeProblem(product, min, max)) {
      const range = widestRange(product);
      if (range && (range.minCents !== min || range.maxCents !== max)) Object.assign(patch, { amountMinCents: range.minCents, amountMaxCents: range.maxCents });
    }
  }
  return patch;
}
