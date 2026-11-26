import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { PrizeInput } from "@/lib/data/store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { FakeSupabase } from "./fake-supabase";

// The catalog sync's writes: updateCatalogGiftCard() and setCatalogGiftCardsHidden() only ever
// touch gift cards that aren't archived, and never the publish switch, points or order.

const prizeRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: "gift_card",
  category: "gift_cards",
  name: "Old name",
  description: "Old blurb",
  brand: "Old",
  point_cost: null,
  stock: null,
  is_published: false,
  is_archived: false,
  is_example: false,
  sort_order: 7,
  created_at: "2026-11-01T00:00:00Z",
  amount_mode: "any",
  amount_min_cents: 500,
  amount_max_cents: 5000,
  tremendous_product_id: "FAKECOFFEE1",
  stock_hidden: false,
  ...extra,
});

function supabase() {
  const db = new FakeSupabase();
  db.table("prizes").push(
    prizeRow("card"),
    prizeRow("archived", { is_archived: true }),
    prizeRow("premium", { type: "premium_gift", category: "premium_gifts", amount_mode: "fixed", tremendous_product_id: null }),
    prizeRow("fixed", { amount_mode: "fixed", amount_min_cents: null, amount_max_cents: null }),
  );
  db.table("prize_images").push(
    { id: "img-url", prize_id: "card", storage_path: null, url: "https://images.example.com/old.png", alt: "Old", sort_order: 0 },
    { id: "img-upload", prize_id: "fixed", storage_path: "fixed/photo.png", url: null, alt: "Photo", sort_order: 0 },
  );
  return { db, store: new SupabaseStore(db as unknown as SupabaseClient) };
}
const row = (db: FakeSupabase, id: string) => db.table("prizes").find((r) => r.id === id)!;

describe("SupabaseStore: catalog sync writes", () => {
  it("updates only the catalogue columns of a gift card that isn't archived (never publish, points or order)", async () => {
    const { db, store } = supabase();
    expect(await store.updateCatalogGiftCard("card", { name: " New name ", brand: "New", description: "New blurb", giftCardGroup: "food_and_drink", amountMinCents: 100, amountMaxCents: 10000 })).toBe(true);
    expect(row(db, "card")).toMatchObject({ name: "New name", brand: "New", description: "New blurb", gift_card_group: "food_and_drink", amount_min_cents: 100, amount_max_cents: 10000, is_published: false, sort_order: 7 });
    const update = db.calls.find((c) => c.table === "prizes" && c.action === "update")!;
    expect(Object.keys(update.payload as object).sort()).toEqual(["amount_max_cents", "amount_min_cents", "brand", "description", "gift_card_group", "name"]);
    expect(update.filters).toEqual(
      expect.arrayContaining([
        { op: "eq", column: "id", value: "card" },
        { op: "eq", column: "type", value: "gift_card" },
        { op: "eq", column: "is_archived", value: false },
        { op: "eq", column: "amount_mode", value: "any" },
      ]),
    );
  });

  it("leaves archived prizes, other types and missing ids alone (false)", async () => {
    const { db, store } = supabase();
    expect(await store.updateCatalogGiftCard("archived", { name: "Nope" })).toBe(false);
    expect(await store.updateCatalogGiftCard("premium", { name: "Nope" })).toBe(false);
    expect(await store.updateCatalogGiftCard("missing", { name: "Nope" })).toBe(false);
    expect(await store.updateCatalogGiftCard("archived", { image: { replaceId: null, url: "https://images.example.com/x.png", alt: "x" } })).toBe(false);
    expect(row(db, "archived").name).toBe("Old name");
    expect(row(db, "premium").name).toBe("Old name");
    expect(db.table("prize_images")).toHaveLength(2);
  });

  it("a range change on a card switched to fixed amounts meanwhile changes nothing", async () => {
    const { db, store } = supabase();
    expect(await store.updateCatalogGiftCard("fixed", { amountMinCents: 100, amountMaxCents: 200 })).toBe(false);
    expect(row(db, "fixed")).toMatchObject({ amount_min_cents: null, amount_max_cents: null });
  });

  it("replaces the catalogue picture by URL in place, or adds one; never an uploaded photo", async () => {
    const { db, store } = supabase();
    await store.updateCatalogGiftCard("card", { image: { replaceId: "img-url", url: "https://images.example.com/new.png", alt: "New" } });
    expect(db.table("prize_images").find((i) => i.id === "img-url")).toMatchObject({ url: "https://images.example.com/new.png", alt: "New" });
    await store.updateCatalogGiftCard("fixed", { image: { replaceId: "img-upload", url: "https://images.example.com/new.png", alt: "New" } });
    expect(db.table("prize_images").find((i) => i.id === "img-upload")).toMatchObject({ storage_path: "fixed/photo.png", url: null });
    const update = db.calls.filter((c) => c.table === "prize_images" && c.action === "update").at(-1)!;
    expect(update.filters).toContainEqual({ op: "is", column: "storage_path", value: null });
    db.table("prize_images").splice(0);
    await store.updateCatalogGiftCard("card", { image: { replaceId: null, url: "https://images.example.com/new.png", alt: "New" } });
    expect(db.table("prize_images")).toEqual([expect.objectContaining({ prize_id: "card", url: "https://images.example.com/new.png", storage_path: null, sort_order: 0 })]);
  });

  it("hides and shows again only unarchived gift cards, counting real changes, in chunks of 100", async () => {
    const { db, store } = supabase();
    expect(await store.setCatalogGiftCardsHidden(["card", "archived", "premium", "fixed"], true)).toBe(2);
    expect([row(db, "card").stock_hidden, row(db, "archived").stock_hidden, row(db, "premium").stock_hidden, row(db, "fixed").stock_hidden]).toEqual([true, false, false, true]);
    expect(await store.setCatalogGiftCardsHidden(["card"], true)).toBe(0);
    expect(await store.setCatalogGiftCardsHidden(["card"], false)).toBe(1);
    expect(row(db, "card").stock_hidden).toBe(false);
    const before = db.calls.length;
    await store.setCatalogGiftCardsHidden(Array.from({ length: 250 }, (_, i) => `id-${i}`), true);
    expect(db.calls.length - before).toBe(3);
    expect(await store.setCatalogGiftCardsHidden([], true)).toBe(0);
  });

  it("reads the subcategory back on the prize", async () => {
    const { db, store } = supabase();
    row(db, "card").gift_card_group = "fashion";
    expect((await store.getPrize("card"))!.giftCardGroup).toBe("fashion");
    expect((await store.getPrize("fixed"))!.giftCardGroup).toBeNull();
  });
});

describe("MemoryStore mirrors it", () => {
  const card: PrizeInput = {
    type: "gift_card",
    category: "gift_cards",
    name: "Old name",
    description: "Old blurb",
    brand: "Old",
    pointCost: null,
    stock: null,
    isPublished: false,
    denominations: [],
    variants: [],
    amountMode: "any",
    amountMinCents: 500,
    amountMaxCents: 5000,
    tremendousProductId: "FAKECOFFEE1",
  };

  it("same rules: archived and other types untouched, publish kept, check constraints, duplicate ids refused", async () => {
    const store = new MemoryStore();
    const a = await store.savePrize(null, card, { newId: "card", images: [{ storagePath: null, url: "https://images.example.com/old.png", alt: "Old" }] });
    const b = await store.savePrize(null, card, { newId: "archived" });
    await store.setPrizeFlags(b.id, { isArchived: true });
    await expect(store.savePrize(null, card, { newId: "card" })).rejects.toThrow(/prizes_pkey/);

    expect(await store.updateCatalogGiftCard(a.id, { name: "New name", giftCardGroup: "food_and_drink", image: { replaceId: a.images[0]!.id, url: "https://images.example.com/new.png", alt: "New" } })).toBe(true);
    expect(await store.updateCatalogGiftCard(b.id, { name: "Nope" })).toBe(false);
    await expect(store.updateCatalogGiftCard(a.id, { giftCardGroup: "Food & Drink" })).rejects.toThrow(/prizes_gift_card_group_check/);
    const saved = (await store.getPrize(a.id))!;
    expect(saved).toMatchObject({ name: "New name", giftCardGroup: "food_and_drink", isPublished: false });
    expect(saved.images).toEqual([expect.objectContaining({ url: "https://images.example.com/new.png", alt: "New" })]);

    expect(await store.setCatalogGiftCardsHidden([a.id, b.id], true)).toBe(1);
    expect((await store.getPrize(b.id))!.stockHidden).toBeFalsy();
    expect((await store.listPrizes()).map((p) => p.id)).not.toContain(a.id);
    expect(await store.setCatalogGiftCardsHidden([a.id], false)).toBe(1);
  });
});
