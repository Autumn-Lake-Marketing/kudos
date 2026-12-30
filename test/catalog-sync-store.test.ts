import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { PrizeInput } from "@/lib/data/store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { FakeSupabase } from "./fake-supabase";

// The catalog sync's writes: updateCatalogGiftCard() (details, hide, show again) only ever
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
  it("updates a card through kudos_sync_gift_card() (one locked transaction; its rules are tested on PGlite)", async () => {
    const { db, store } = supabase();
    db.rpcs.set("kudos_sync_gift_card", (args) => args.p_prize_id === "card");
    expect(
      await store.updateCatalogGiftCard("card", {
        name: "New name",
        brand: "New",
        description: "New blurb",
        giftCardGroup: "food_and_drink",
        amountMinCents: 100,
        amountMaxCents: 10000,
        image: { replaceId: "img-url", url: "https://images.example.com/new.png", alt: "New" },
      }),
    ).toBe(true);
    const call = db.calls.find((c) => c.action === "rpc" && c.table === "kudos_sync_gift_card")!;
    expect(call.payload).toEqual({
      p_prize_id: "card",
      p_patch: {
        name: "New name",
        brand: "New",
        description: "New blurb",
        gift_card_group: "food_and_drink",
        amount_min_cents: 100,
        amount_max_cents: 10000,
        image: { replace_id: "img-url", url: "https://images.example.com/new.png", alt: "New" },
      },
    });
    // Left out = unchanged: only the keys given are sent; the function says false when it left the card alone.
    expect(await store.updateCatalogGiftCard("archived", { giftCardGroup: "fashion" })).toBe(false);
    expect(db.calls.filter((c) => c.table === "kudos_sync_gift_card").at(-1)!.payload).toEqual({ p_prize_id: "archived", p_patch: { gift_card_group: "fashion" } });
    // Never a direct write to the tables.
    expect(db.calls.some((c) => (c.table === "prizes" || c.table === "prize_images") && c.action !== "select")).toBe(false);
  });

  it("a database error is reported, not swallowed", async () => {
    const { db, store } = supabase();
    db.rpcs.set("kudos_sync_gift_card", () => {
      throw { message: "boom" };
    });
    await expect(store.updateCatalogGiftCard("card", { name: "x" })).rejects.toThrow(/update gift card: boom/);
  });

  it("hides and shows again through the same locked function, with the planned product", async () => {
    const { db, store } = supabase();
    db.rpcs.set("kudos_sync_gift_card", () => true);
    expect(await store.updateCatalogGiftCard("card", { hide: true, expect: { productId: "FAKECOFFEE1", amountMode: "any" } })).toBe(true);
    expect(await store.updateCatalogGiftCard("card", { showAgain: true, expect: { productId: "FAKECOFFEE1", amountMode: "any" } })).toBe(true);
    expect(db.calls.filter((c) => c.table === "kudos_sync_gift_card").map((c) => c.payload)).toEqual([
      { p_prize_id: "card", p_patch: { hide: true, expect_product: "FAKECOFFEE1", expect_mode: "any" } },
      { p_prize_id: "card", p_patch: { show_again: true, expect_product: "FAKECOFFEE1", expect_mode: "any" } },
    ]);
    // No direct write to prizes at all.
    expect(db.calls.some((c) => c.table === "prizes" && c.action === "update")).toBe(false);
  });

  it("reads the subcategory back on the prize", async () => {
    const { db, store } = supabase();
    // getPrize() looks up prize ids, which are UUIDs (since the Rewards store, anything else is no
    // prize, without a query: /rewards/<unknown word> is a 404, not a database error).
    const CARD = "93000000-0000-4000-8000-000000000001";
    const FIXED = "93000000-0000-4000-8000-000000000002";
    db.table("prizes").push(prizeRow(CARD, { gift_card_group: "fashion" }), prizeRow(FIXED, { amount_mode: "fixed", amount_min_cents: null, amount_max_cents: null }));
    expect((await store.getPrize(CARD))!.giftCardGroup).toBe("fashion");
    expect((await store.getPrize(FIXED))!.giftCardGroup).toBeNull();
    expect(row(db, "card")).toBeDefined();
    expect(await store.getPrize("card")).toBeNull();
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
    // A picture is only added while the card has none (two syncs at once can't add two).
    expect(await store.updateCatalogGiftCard(a.id, { image: { replaceId: null, url: "https://images.example.com/other.png", alt: "Other" } })).toBe(true);
    expect(await store.updateCatalogGiftCard(b.id, { name: "Nope" })).toBe(false);
    await expect(store.updateCatalogGiftCard(a.id, { giftCardGroup: "Food & Drink" })).rejects.toThrow(/prizes_gift_card_group_check/);
    const saved = (await store.getPrize(a.id))!;
    expect(saved).toMatchObject({ name: "New name", giftCardGroup: "food_and_drink", isPublished: false });
    expect(saved.images).toEqual([expect.objectContaining({ url: "https://images.example.com/new.png", alt: "New" })]);

    // Hide / show again: unarchived gift cards only, and only while the planned product still holds.
    expect(await store.updateCatalogGiftCard(a.id, { hide: true, expect: { productId: "FAKECOFFEE1", amountMode: "any" } })).toBe(true);
    expect(await store.updateCatalogGiftCard(b.id, { hide: true })).toBe(false);
    expect((await store.getPrize(b.id))!.stockHidden).toBeFalsy();
    expect((await store.listPrizes()).map((p) => p.id)).not.toContain(a.id);
    expect(await store.updateCatalogGiftCard(a.id, { showAgain: true, expect: { productId: "FAKEOTHER01", amountMode: "any" } })).toBe(false);
    expect((await store.getPrize(a.id))!.stockHidden).toBe(true);
    expect(await store.updateCatalogGiftCard(a.id, { showAgain: true, expect: { productId: "FAKECOFFEE1", amountMode: "any" } })).toBe(true);
    expect((await store.getPrize(a.id))!.stockHidden).toBe(false);
  });
});
