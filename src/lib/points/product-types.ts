/**
 * What kind of product a physical gift is (prizes.product_type), pure: the fixed list behind the
 * Rewards store's product type chips (?product_type=), the badge on a card and the admin's select.
 * Gift cards have their own subcategory (prizes.gift_card_group), never one of these. The database
 * allows exactly these values (prizes_product_type_check, 20261229000100_kudos_product_types.sql).
 */
import type { Prize, PrizeType, ProductType } from "@/lib/domain/types";

/** In the order the store shows them. */
export const PRODUCT_TYPES: readonly ProductType[] = ["tech_audio", "drinkware", "desk_office", "home_kitchen", "coffee_food", "travel_carry", "wellness", "apparel"];

export const PRODUCT_TYPE_LABELS: Readonly<Record<ProductType, string>> = {
  tech_audio: "Tech & Audio",
  drinkware: "Drinkware",
  desk_office: "Desk & Office",
  home_kitchen: "Home & Kitchen",
  coffee_food: "Coffee & Food",
  travel_carry: "Travel & Carry",
  wellness: "Wellness",
  apparel: "Apparel",
};

export function isProductType(value: unknown): value is ProductType {
  return (PRODUCT_TYPES as readonly unknown[]).includes(value);
}

/** The prizes that can have one: the things we ship (premium gifts and apparel). */
export function takesProductType(type: PrizeType): boolean {
  return type === "premium_gift" || type === "apparel";
}

/** A prize's product type: the one an admin set; sized clothing without one is Apparel; else none. */
export function productTypeOf(prize: Pick<Prize, "type" | "productType">): ProductType | null {
  if (!takesProductType(prize.type)) return null;
  return prize.productType ?? (prize.type === "apparel" ? "apparel" : null);
}

/** The store's Type filter (?product_type=): a product type, or every gift card at once. */
export const GIFT_CARDS_TYPE = "gift_cards";
export type StoreType = ProductType | typeof GIFT_CARDS_TYPE;
/** In the order the store shows them: gift cards, then the things we ship. */
export const STORE_TYPES: readonly StoreType[] = [GIFT_CARDS_TYPE, ...PRODUCT_TYPES];
export const STORE_TYPE_LABELS: Readonly<Record<StoreType, string>> = { [GIFT_CARDS_TYPE]: "Gift cards", ...PRODUCT_TYPE_LABELS };

export function isStoreType(value: unknown): value is StoreType {
  return value === GIFT_CARDS_TYPE || isProductType(value);
}

/** Which of the store's types a reward is: everything filed under Gift cards, else its product type (none: an experience, a donation). */
export function storeTypeOf(prize: Pick<Prize, "type" | "category" | "productType">): StoreType | null {
  return prize.category === "gift_cards" ? GIFT_CARDS_TYPE : productTypeOf(prize);
}

/** The admin select's value: "" = not set. Anything that isn't on the list is refused. */
export function parseProductTypeChoice(value: string): { ok: true; productType: ProductType | null } | { ok: false; message: string } {
  const text = value.trim();
  if (!text) return { ok: true, productType: null };
  return isProductType(text) ? { ok: true, productType: text } : { ok: false, message: "Pick a product type from the list." };
}
