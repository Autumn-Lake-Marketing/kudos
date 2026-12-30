import type { SupabaseClient } from "@supabase/supabase-js";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import type { Prize } from "@/lib/domain/types";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

const ctx = vi.hoisted(() => ({ user: null as unknown, store: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getAdminDeps: async () => ({ store: ctx.store, slack: null }),
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
import { applyCelebrationImport, planCelebrationImport } from "@/lib/celebrations/import";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { parseDollars, parsePrizeForm } from "@/lib/points/prize-form";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSupabase } from "./fake-supabase";

const reader = (fields: Record<string, string>) => (name: string) => fields[name] ?? "";

describe("F11: gift-card amounts stop at the database's $1,000,000 cap", () => {
  it("parseDollars accepts up to $1,000,000 and refuses more", () => {
    expect(parseDollars("1000000")).toBe(100_000_000);
    expect(parseDollars("$1000000.00")).toBe(100_000_000);
    expect(parseDollars("1000000.01")).toBeNull();
    expect(parseDollars("1000001")).toBeNull();
    expect(parseDollars("9999999.99")).toBeNull();
  });

  it("the form says so clearly", () => {
    const result = parsePrizeForm("gift_card", reader({ name: "Big card", brand: "Example", "denom.0.amount": "1000001", "denom.0.points": "100" }));
    expect(result).toEqual({ ok: false, message: "Amount 1: gift card amounts go up to $1,000,000." });
    expect(parsePrizeForm("gift_card", reader({ name: "Big card", brand: "Example", "denom.0.amount": "abc", "denom.0.points": "100" }))).toEqual({
      ok: false,
      message: "Amount 1: enter a dollar value like 25 or 12.50.",
    });
  });
});

describe("F11: SupabaseStore.savePrize is one database call", () => {
  it("sends the whole change to save_prize() and nothing else writes", async () => {
    const db = new FakeSupabase();
    db.rpcs.set("save_prize", (args) => {
      db.table("prizes").push({ id: args.p_prize_id, type: "custom", category: "experiences", name: "Lunch", description: "", brand: null, point_cost: 100, stock: null, is_published: true, is_archived: false, is_example: false, sort_order: 0, created_at: "2026-11-16T00:00:00Z" });
      return args.p_prize_id;
    });
    const store = new SupabaseStore(db as unknown as SupabaseClient);
    const saved = await store.savePrize(
      null,
      { type: "custom", category: "experiences", name: "Lunch", description: "", brand: null, pointCost: 100, stock: null, isPublished: true, sortOrder: 0, denominations: [], variants: [] },
      { newId: "11111111-2222-4333-8444-555555555555", images: [{ storagePath: null, url: "https://example.com/a.png", alt: "A" }] },
    );
    expect(saved.id).toBe("11111111-2222-4333-8444-555555555555");
    const writes = db.calls.filter((c) => c.action !== "select");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ table: "save_prize", action: "rpc", payload: { p_is_new: true, p_plan: { images: [{ url: "https://example.com/a.png" }] } } });
  });
});

describe("F11: the celebration import saves every good row at once, or none", () => {
  const csv = (rows: string[]) => ["email,birthday,start_date", ...rows].join("\n");

  it("a failure saves nothing (no half import)", async () => {
    const store = MemoryStore.fromFakeData(buildFakeData());
    const before = JSON.stringify(store.celebrations);
    const [a, b] = store.people.filter((p) => p.email);
    const plan = planCelebrationImport(csv([`${a!.email},03-14,`, `${b!.email},04-01,2020-01-05`]), store.people);
    expect(plan.updates.length).toBeGreaterThan(1);
    // The second row's person disappears before the save: the database refuses the whole batch.
    store.people = store.people.filter((p) => p.id !== b!.id);
    await expect(applyCelebrationImport(store, plan)).rejects.toThrow(/celebrations/);
    expect(JSON.stringify(store.celebrations)).toBe(before);
  });

  it("SupabaseStore saves the import in one upsert", async () => {
    const db = new FakeSupabase();
    const store = new SupabaseStore(db as unknown as SupabaseClient);
    await store.setCelebrations([
      { personId: "p1", kind: "birthday", month: 3, day: 14, year: null },
      { personId: "p2", kind: "work_anniversary", month: 4, day: 1, year: 2020 },
    ]);
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]).toMatchObject({ table: "celebrations", action: "upsert", options: { onConflict: "person_id,kind" } });
  });
});

// ---------------------------------------------------------------------------
// Gift card edit → Save changes (giftfix). Staging's "1800Flowers US gift card" was saved with
// fixed amounts, its product only on the three amounts and none on the prize: switching it to
// any amount and saving always failed. Fake names and ids here; the shape is the same.
// ---------------------------------------------------------------------------

const { savePrizeAction } = await import("@/app/admin/points-actions");
const { default: EditPrizePage } = await import("@/app/admin/prizes/[id]/page");
const { clearCatalogCache } = await import("@/lib/fulfillment/tremendous/catalog");

const FLOWERS = "R9A68O19ERNZ";
const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };

describe("editing a gift card and pressing Save changes", () => {
  let store: MemoryStore;
  let fake: FakeTremendous;

  beforeEach(() => {
    store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
    ctx.store = store;
    // The fake coffee card is in food_and_drink, blocked by default; blocked groups have their own
    // suite (test/blocked-groups.test.ts).
    store.settings.blockedGiftCardGroups = [];
    ctx.user = ADMIN;
    fake = new FakeTremendous();
    fake.products.push({ ...fake.products[0]!, id: FLOWERS, name: "Example Flowers US", subcategory: "flowers", skus: [{ min: 10, max: 100, currency_code: "USD" }] });
    vi.stubGlobal("fetch", fake.fetch);
    for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
    clearCatalogCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    clearCatalogCache();
  });

  const fd = (fields: Record<string, string>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    return form;
  };
  const prize = (id: string) => store.prizes.find((p) => p.id === id)!;
  const editHtml = async (id: string) => renderToStaticMarkup(await EditPrizePage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));

  /** What the edit form sends for a prize as it is, the way the browser would (hidden fields included). */
  async function formOf(id: string): Promise<Record<string, string>> {
    const html = await editHtml(id);
    const form = html.slice(html.indexOf('<form class="prize-form"'), html.indexOf("</form>", html.indexOf('<form class="prize-form"')));
    const fields: Record<string, string> = {};
    const decode = (v: string) => v.replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    for (const m of form.matchAll(/<input([^>]*)\/>/g)) {
      const attrs = m[1]!;
      const name = /name="([^"]*)"/.exec(attrs)?.[1];
      if (!name || /type="file"/.test(attrs)) continue;
      const value = decode(/value="([^"]*)"/.exec(attrs)?.[1] ?? "");
      if (/type="(radio|checkbox)"/.test(attrs)) {
        if (/checked=""/.test(attrs)) fields[name] = /type="checkbox"/.test(attrs) && !/value=/.test(attrs) ? "on" : value;
      } else fields[name] = value;
    }
    for (const m of form.matchAll(/<textarea[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/textarea>/g)) fields[m[1]!] = decode(m[2]!);
    return fields;
  }

  async function flowersCard(): Promise<Prize> {
    return store.savePrize(null, {
      type: "gift_card",
      category: "gift_cards",
      name: "Example Flowers US gift card",
      description: "",
      brand: "Example Flowers",
      pointCost: null,
      stock: null,
      isPublished: true,
      sortOrder: 3,
      amountMode: "fixed",
      tremendousProductId: null,
      denominations: [1000, 5000, 10000].map((valueCents) => ({ valueCents, pointCost: valueCents / 10, isActive: true, tremendousProductId: FLOWERS })),
      variants: [],
    });
  }

  async function anyCard(): Promise<Prize> {
    return store.savePrize(null, {
      type: "gift_card",
      category: "gift_cards",
      name: "Any coffee card",
      description: "",
      brand: "Example Coffee",
      pointCost: null,
      stock: null,
      isPublished: true,
      sortOrder: 0,
      amountMode: "any",
      amountMinCents: 500,
      amountMaxCents: 5000,
      tremendousProductId: "FAKECOFFEE1",
      denominations: [],
      variants: [],
    });
  }

  it("the edit form sends the saved card, pre-filled (any amount, and the 1800Flowers shape)", async () => {
    const any = await anyCard();
    expect((await formOf(any.id)).catalogProduct).toBe("FAKECOFFEE1");
    const flowers = await flowersCard();
    expect(flowers.tremendousProductId ?? null).toBeNull();
    const fields = await formOf(flowers.id);
    expect(fields).toMatchObject({ catalogProduct: FLOWERS, amountMode: "fixed", "denom.0.amount": "10", "denom.2.amount": "100" });
    expect(fields).not.toHaveProperty("anyProduct");
    expect(fields).not.toHaveProperty("denom.0.product");
  });

  it("(a) an any-amount card saved untouched: ok, nothing changes", async () => {
    const card = await anyCard();
    const before = JSON.stringify(prize(card.id));
    expect(await savePrizeAction(null, fd(await formOf(card.id)))).toMatchObject({ ok: true });
    const after = prize(card.id);
    expect(after).toMatchObject({ amountMode: "any", amountMinCents: 500, amountMaxCents: 5000, tremendousProductId: "FAKECOFFEE1" });
    expect(JSON.stringify(after)).toBe(before);
  });

  it("(b) the 1800Flowers shape: switch to any amount, empty range, Save → any amount with its card and the card's own range; reopening shows it", async () => {
    const card = await flowersCard();
    const fields = { ...(await formOf(card.id)), amountMode: "any", amountMin: "", amountMax: "" };
    expect(await savePrizeAction(null, fd(fields))).toMatchObject({ ok: true });
    expect(prize(card.id)).toMatchObject({ amountMode: "any", tremendousProductId: FLOWERS, amountMinCents: 1000, amountMaxCents: 10000 });

    const html = await editHtml(card.id);
    expect(html).toMatch(/Gift card: <strong>Example Flowers US<\/strong> \(\$10–\$100\)<\/span> <span class="gift-card-action">· <button[^>]*>Change<\/button><\/span>/);
    expect(html).toMatch(/<input type="radio" name="amountMode" checked="" value="any"\/>/);
    expect(html).toMatch(/<table class="rows-table" hidden="">/);
    expect(html).toMatch(/<div class="form-grid amount-range">/);
  });

  it("(b) even without the hidden field (a form opened before this fix), Save falls back to the amounts' shared card", async () => {
    const card = await flowersCard();
    const { catalogProduct: _dropped, ...fields } = await formOf(card.id);
    expect(await savePrizeAction(null, fd({ ...fields, amountMode: "any" }))).toMatchObject({ ok: true });
    expect(prize(card.id)).toMatchObject({ amountMode: "any", tremendousProductId: FLOWERS, amountMinCents: 1000, amountMaxCents: 10000 });
  });

  it("(c) another card chosen in the edit form is what Save saves", async () => {
    const any = await anyCard();
    expect(await savePrizeAction(null, fd({ ...(await formOf(any.id)), catalogProduct: "FAKEBOOKS01", amountMin: "", amountMax: "" }))).toMatchObject({ ok: true });
    expect(prize(any.id)).toMatchObject({ tremendousProductId: "FAKEBOOKS01", amountMinCents: 1000, amountMaxCents: 5000 });

    const flowers = await flowersCard();
    expect(await savePrizeAction(null, fd({ ...(await formOf(flowers.id)), catalogProduct: "FAKEVISA001" }))).toMatchObject({ ok: true });
    expect(prize(flowers.id).denominations.filter((d) => d.isActive).map((d) => d.tremendousProductId)).toEqual(["FAKEVISA001", "FAKEVISA001", "FAKEVISA001"]);
  });

  it("(d) any → fixed with amounts: ok, and the amounts get the card", async () => {
    const any = await anyCard();
    const fields = { ...(await formOf(any.id)), amountMode: "fixed", "denom.0.amount": "10", "denom.0.points": "100", "denom.1.amount": "25", "denom.1.points": "250" };
    expect(await savePrizeAction(null, fd(fields))).toMatchObject({ ok: true });
    const saved = prize(any.id);
    expect(saved.amountMode).toBe("fixed");
    expect(saved.denominations.filter((d) => d.isActive).map((d) => [d.valueCents, d.tremendousProductId])).toEqual([
      [1000, "FAKECOFFEE1"],
      [2500, "FAKECOFFEE1"],
    ]);
  });

  it("any → fixed with another card, then reopened and saved untouched, keeps that card (review r1)", async () => {
    const any = await anyCard();
    const fields = { ...(await formOf(any.id)), amountMode: "fixed", catalogProduct: "FAKEBOOKS01", "denom.0.amount": "10", "denom.0.points": "100", "denom.1.amount": "25", "denom.1.points": "250" };
    expect(await savePrizeAction(null, fd(fields))).toMatchObject({ ok: true });
    // No stale any-amount card left at the prize level (fixed amounts carry it on each amount).
    expect(prize(any.id).tremendousProductId).toBeNull();
    const reopened = await formOf(any.id);
    expect(reopened.catalogProduct).toBe("FAKEBOOKS01");
    expect(await savePrizeAction(null, fd(reopened))).toMatchObject({ ok: true });
    expect(prize(any.id).denominations.filter((d) => d.isActive).map((d) => d.tremendousProductId)).toEqual(["FAKEBOOKS01", "FAKEBOOKS01"]);
  });

  it("any amount leaves the hidden fixed amounts alone: a narrower card and a half-filled row don't block Save (review r1)", async () => {
    const card = await flowersCard();
    expect(await savePrizeAction(null, fd({ ...(await formOf(card.id)), amountMode: "any" }))).toMatchObject({ ok: true });
    const before = prize(card.id).denominations.map((d) => ({ ...d }));
    // FAKEBOOKS01 sells $10–$50: the hidden $100 amount isn't checked against it, or moved to it.
    const fields = { ...(await formOf(card.id)), catalogProduct: "FAKEBOOKS01", amountMin: "", amountMax: "", "denom.4.amount": "abc" };
    expect(await savePrizeAction(null, fd(fields))).toMatchObject({ ok: true });
    expect(prize(card.id)).toMatchObject({ amountMode: "any", tremendousProductId: "FAKEBOOKS01", amountMinCents: 1000, amountMaxCents: 5000 });
    expect(prize(card.id).denominations).toEqual(before);
  });

  it("a legacy card with a different card per amount keeps each one when saved untouched", async () => {
    const card = await flowersCard();
    await store.savePrize(card.id, {
      ...card,
      denominations: card.denominations.map((d, i) => ({ ...d, tremendousProductId: i === 0 ? "FAKEVISA001" : FLOWERS })),
      variants: [],
    });
    const fields = await formOf(card.id);
    expect(fields).not.toHaveProperty("catalogProduct");
    expect(await savePrizeAction(null, fd(fields))).toMatchObject({ ok: true });
    expect(prize(card.id).denominations.filter((d) => d.isActive).map((d) => d.tremendousProductId)).toEqual(["FAKEVISA001", FLOWERS, FLOWERS]);
  });

  it("any amount with no card anywhere says so in plain words", async () => {
    const card = await flowersCard();
    await store.savePrize(card.id, { ...card, denominations: card.denominations.map((d) => ({ ...d, tremendousProductId: null })), variants: [] });
    expect(await savePrizeAction(null, fd({ ...(await formOf(card.id)), amountMode: "any" }))).toEqual({ ok: false, message: "Choose a gift card first." });
  });

  it("every saved gift card in the demo data saves untouched without an error", async () => {
    await anyCard();
    await flowersCard();
    for (const p of store.prizes.filter((x) => x.type === "gift_card" && !x.isArchived)) {
      expect(await savePrizeAction(null, fd(await formOf(p.id))), p.name).toMatchObject({ ok: true });
    }
  });
});
