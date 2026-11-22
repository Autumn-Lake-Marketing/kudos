import { describe, expect, it } from "vitest";
import type { Prize } from "@/lib/domain/types";
import { examplePrizes } from "@/lib/seed/fake-points";
import {
  checkImageFile,
  duplicatePrizeInput,
  imagePath,
  parseDollars,
  parseImageUrl,
  parsePrizeForm,
  savedGiftCardProduct,
  sharedDenominationProduct,
  suggestedPoints,
  variantRowCount,
} from "./prize-form";

const reader = (fields: Record<string, string>) => (name: string) => fields[name] ?? "";

describe("parsePrizeForm", () => {
  it("custom: name, category, cost and optional stock", () => {
    expect(parsePrizeForm("custom", reader({ name: " Extra PTO ", category: "experiences", pointCost: "500", isPublished: "on" }))).toEqual({
      ok: true,
      input: {
        type: "custom",
        category: "experiences",
        name: "Extra PTO",
        description: "",
        brand: null,
        pointCost: 500,
        stock: null,
        isPublished: true,
        sortOrder: 0,
        denominations: [],
        variants: [],
        // No questions asked at redeem time.
        questions: [],
      },
    });
    const limited = parsePrizeForm("custom", reader({ name: "Lunch", category: "experiences", pointCost: "300", stock: "4" }));
    expect(limited.ok && limited.input).toMatchObject({ stock: 4, isPublished: false });
    expect(parsePrizeForm("custom", reader({ name: "Lunch", category: "nope", pointCost: "300" }))).toMatchObject({ ok: false });
    expect(parsePrizeForm("custom", reader({ name: "Lunch", category: "experiences", pointCost: "0" }))).toMatchObject({ ok: false });
    expect(parsePrizeForm("custom", reader({ name: "Lunch", category: "experiences", pointCost: "10", stock: "-1" }))).toMatchObject({ ok: false });
    expect(parsePrizeForm("custom", reader({ name: "", category: "experiences", pointCost: "10" }))).toMatchObject({ ok: false });
  });

  it("gift card: brand plus one or more amounts, each with its own point cost", () => {
    const result = parsePrizeForm(
      "gift_card",
      reader({
        name: "Coffee gift card",
        brand: "Example Coffee Co.",
        "denom.0.amount": "10",
        "denom.0.points": "100",
        "denom.1.id": "existing-25",
        "denom.1.amount": "$25",
        "denom.1.points": "250",
        "denom.3.amount": "12.50",
        "denom.3.points": "125",
        // Ignored: a gift card has no single cost or category choice.
        pointCost: "999",
        category: "experiences",
      }),
    );
    expect(result.ok && result.input).toMatchObject({
      category: "gift_cards",
      brand: "Example Coffee Co.",
      pointCost: null,
      denominations: [
        { valueCents: 1000, pointCost: 100, isActive: true },
        { id: "existing-25", valueCents: 2500, pointCost: 250, isActive: true },
        { valueCents: 1250, pointCost: 125, isActive: true },
      ],
    });
    expect(parsePrizeForm("gift_card", reader({ name: "Card", brand: "B" }))).toMatchObject({ ok: false, message: expect.stringMatching(/at least one/) });
    expect(parsePrizeForm("gift_card", reader({ name: "Card", "denom.0.amount": "10", "denom.0.points": "100" }))).toMatchObject({
      ok: false,
      message: expect.stringMatching(/brand/),
    });
    expect(
      parsePrizeForm("gift_card", reader({ name: "Card", brand: "B", "denom.0.amount": "10", "denom.0.points": "100", "denom.1.amount": "10.00", "denom.1.points": "90" })),
    ).toMatchObject({ ok: false, message: expect.stringMatching(/only be listed once/) });
    expect(parsePrizeForm("gift_card", reader({ name: "Card", brand: "B", "denom.0.amount": "10", "denom.0.points": "" }))).toMatchObject({ ok: false });
  });

  it("gift card: an optional Tremendous product id per amount (upper-cased, validated)", () => {
    const base = { name: "Coffee gift card", brand: "Example Coffee Co." };
    const result = parsePrizeForm(
      "gift_card",
      reader({ ...base, "denom.0.amount": "10", "denom.0.points": "100", "denom.0.product": " testprod01 ", "denom.1.amount": "25", "denom.1.points": "250" }),
    );
    expect(result.ok && result.input.denominations).toEqual([
      { valueCents: 1000, pointCost: 100, isActive: true, tremendousProductId: "TESTPROD01" },
      { valueCents: 2500, pointCost: 250, isActive: true, tremendousProductId: null },
    ]);
    for (const bad of ["abc", "TOO-LONG-AND-DASHED", "has space", "X".repeat(21)]) {
      expect(parsePrizeForm("gift_card", reader({ ...base, "denom.0.amount": "10", "denom.0.points": "100", "denom.0.product": bad })), bad).toMatchObject({
        ok: false,
        message: expect.stringMatching(/gift card ID is 4 to 20 letters and digits/),
      });
    }
    // A product id on its own row still needs the amount and points.
    expect(parsePrizeForm("gift_card", reader({ ...base, "denom.0.product": "TESTPROD01" }))).toMatchObject({ ok: false, message: expect.stringMatching(/Amount 1/) });
  });

  it("gift card: clearing a saved amount retires it, even with its product ID still filled in under Advanced", () => {
    const base = { name: "Coffee gift card", brand: "Example Coffee Co." };
    const result = parsePrizeForm(
      "gift_card",
      reader({
        ...base,
        "denom.0.id": "d10",
        "denom.0.amount": "10",
        "denom.0.points": "100",
        "denom.0.product": "TESTPROD01",
        "denom.1.id": "d25",
        "denom.1.amount": "",
        "denom.1.points": "",
        "denom.1.product": "TESTPROD01",
      }),
    );
    expect(result.ok && result.input.denominations).toEqual([{ id: "d10", valueCents: 1000, pointCost: 100, isActive: true, tremendousProductId: "TESTPROD01" }]);
  });

  it("apparel: size × color rows with per-variant stock, plus quick fill", () => {
    const result = parsePrizeForm(
      "apparel",
      reader({
        name: "Hoodie",
        pointCost: "400",
        "variant.0.size": "M",
        "variant.0.color": "Navy",
        "variant.0.stock": "2",
        quickSizes: "S, M, L",
        quickColors: "Navy, Forest",
        quickStock: "5",
      }),
    );
    expect(result.ok).toBe(true);
    const variants = result.ok ? result.input.variants : [];
    expect(variants).toHaveLength(6);
    // The explicit M · Navy row wins over quick fill.
    expect(variants.find((v) => v.size === "M" && v.color === "Navy")!.stock).toBe(2);
    expect(variants.find((v) => v.size === "L" && v.color === "Forest")!.stock).toBe(5);
    expect(result.ok && result.input.category).toBe("apparel");
  });

  it("apparel: keeps every variant row on save, even past the blank rows shown for a new prize", () => {
    const fields: Record<string, string> = { name: "Hoodie", pointCost: "400" };
    for (let i = 0; i < 40; i++) Object.assign(fields, { [`variant.${i}.size`]: `S${i}`, [`variant.${i}.color`]: "Navy", [`variant.${i}.stock`]: "1" });
    const result = parsePrizeForm("apparel", reader(fields));
    expect(result.ok && result.input.variants).toHaveLength(40);
    expect(variantRowCount(40)).toBe(43);
    expect(variantRowCount(0)).toBe(6);
    expect(variantRowCount(59)).toBe(60);
  });

  it("apparel: refuses duplicates, half-filled rows, and no variants", () => {
    const base = { name: "Tee", pointCost: "200" };
    expect(
      parsePrizeForm("apparel", reader({ ...base, "variant.0.size": "M", "variant.0.color": "Navy", "variant.1.size": "m", "variant.1.color": "navy" })),
    ).toMatchObject({ ok: false, message: expect.stringMatching(/twice/) });
    expect(parsePrizeForm("apparel", reader({ ...base, "variant.0.size": "M" }))).toMatchObject({ ok: false });
    expect(parsePrizeForm("apparel", reader(base))).toMatchObject({ ok: false, message: expect.stringMatching(/at least one size/) });
    expect(parsePrizeForm("apparel", reader({ ...base, quickSizes: "S" }))).toMatchObject({ ok: false, message: expect.stringMatching(/both/) });
  });

  it("donation: a charity and a point cost, always in Give back", () => {
    const result = parsePrizeForm("donation", reader({ name: "Food bank", brand: "Example Food Bank", pointCost: "100" }));
    expect(result.ok && result.input).toMatchObject({ category: "give_back", brand: "Example Food Bank", pointCost: 100 });
    expect(parsePrizeForm("donation", reader({ name: "Food bank", pointCost: "100" }))).toMatchObject({ ok: false, message: expect.stringMatching(/charity/) });
  });
});

describe("helpers", () => {
  it("parses dollars and suggests points from the budget rate", () => {
    expect(parseDollars("25")).toBe(2500);
    expect(parseDollars("$12.5")).toBe(1250);
    expect(parseDollars("0")).toBeNull();
    expect(parseDollars("ten")).toBeNull();
    expect(suggestedPoints(2500, 0.1)).toBe(250);
    expect(suggestedPoints(2500, 0.05)).toBe(500);
    expect(suggestedPoints(2500, 0)).toBeNull();
  });

  it("duplicates a prize as an unpublished copy with its active options", () => {
    const shirt: Prize = { ...examplePrizes()[3]!, createdAt: new Date() };
    shirt.variants[0]!.isActive = false;
    const copy = duplicatePrizeInput(shirt);
    expect(copy).toMatchObject({ name: "Team T-shirt (copy)", isPublished: false, type: "apparel", pointCost: 200 });
    expect(copy.variants).toHaveLength(7);
    expect(copy.variants.every((v) => !("id" in v))).toBe(true);
    expect(duplicatePrizeInput({ ...shirt, name: "x".repeat(120) }).name).toHaveLength(120);
    const card: Prize = { ...examplePrizes().find((p) => p.type === "gift_card")!, createdAt: new Date() };
    card.denominations[0]!.tremendousProductId = "TESTPROD01";
    expect(duplicatePrizeInput(card).denominations[0]).toEqual({ valueCents: 1000, pointCost: 100, isActive: true, tremendousProductId: "TESTPROD01" });
  });

  it("only accepts small images of the allowed types, stored under the prize", () => {
    expect(checkImageFile({ size: 1000, type: "image/png" })).toBeNull();
    expect(checkImageFile({ size: 1000, type: "image/svg+xml" })).toMatch(/PNG, JPEG/);
    expect(checkImageFile({ size: 3 * 1024 * 1024, type: "image/jpeg" })).toMatch(/2 MB/);
    expect(imagePath("p1", "image/webp", "abc")).toBe("prizes/p1/abc.webp");
  });

  it("only accepts https image links or site paths", () => {
    expect(parseImageUrl("")).toEqual({ ok: true, url: null });
    expect(parseImageUrl("https://images.example.com/a.png")).toEqual({ ok: true, url: "https://images.example.com/a.png" });
    expect(parseImageUrl("/prize-placeholders/pto.svg")).toEqual({ ok: true, url: "/prize-placeholders/pto.svg" });
    expect(parseImageUrl("http://images.example.com/a.png")).toMatchObject({ ok: false });
    expect(parseImageUrl("//evil.example.com/a.png")).toMatchObject({ ok: false });
    expect(parseImageUrl("javascript:alert(1)")).toMatchObject({ ok: false });
  });
});

describe("edit then save a gift card: the chosen card is always sent (giftfix)", () => {
  const flowers = "R9A68O19ERNZ";
  const base = { name: "Flowers US gift card", brand: "Example Flowers", "denom.0.id": "d10", "denom.0.amount": "10", "denom.0.points": "100", "denom.1.id": "d50", "denom.1.amount": "50", "denom.1.points": "500" };
  const card = (over: Partial<Prize>): Pick<Prize, "tremendousProductId" | "denominations" | "amountMode"> => ({
    tremendousProductId: null,
    denominations: [
      { id: "d10", prizeId: "p", valueCents: 1000, pointCost: 100, isActive: true, sortOrder: 0, tremendousProductId: flowers },
      { id: "d50", prizeId: "p", valueCents: 5000, pointCost: 500, isActive: true, sortOrder: 1, tremendousProductId: flowers },
    ],
    ...over,
  });

  it("the saved card: the any-amount product, else the one every active amount shares", () => {
    expect(savedGiftCardProduct(card({ amountMode: "any", tremendousProductId: "FAKECOFFEE1" }))).toBe("FAKECOFFEE1");
    expect(savedGiftCardProduct(card({ amountMode: "any", denominations: [] }))).toBeNull();
    // Fixed amounts: the amounts say which card, even with an old prize-level one left over (review r1).
    expect(savedGiftCardProduct(card({ amountMode: "fixed", tremendousProductId: "FAKECOFFEE1" }))).toBe(flowers);
    // The 1800Flowers shape: fixed, product only on its amounts.
    expect(savedGiftCardProduct(card({}))).toBe(flowers);
    const mixed = card({});
    mixed.denominations[1] = { ...mixed.denominations[1]!, tremendousProductId: "FAKEBOOKS01" };
    expect(savedGiftCardProduct(mixed)).toBeNull();
    expect(sharedDenominationProduct({ denominations: [] })).toBeNull();
    expect(savedGiftCardProduct(null)).toBeNull();
  });

  it("(a) an any-amount card saved untouched keeps its card and range", () => {
    const result = parsePrizeForm("gift_card", reader({ ...base, amountMode: "any", amountMin: "5", amountMax: "100", catalogProduct: "FAKECOFFEE1" }));
    expect(result).toMatchObject({ ok: true, input: { amountMode: "any", amountMinCents: 500, amountMaxCents: 10000, tremendousProductId: "FAKECOFFEE1" } });
  });

  it("(b) the 1800Flowers shape switched to any amount with an empty range sends its card (the range is filled on save)", () => {
    const result = parsePrizeForm("gift_card", reader({ ...base, amountMode: "any", catalogProduct: flowers }));
    expect(result).toMatchObject({ ok: true, input: { amountMode: "any", amountMinCents: null, amountMaxCents: null, tremendousProductId: flowers } });
  });

  it("(c) another card chosen in the edit form is what's saved, for any amount and every amount", () => {
    const result = parsePrizeForm("gift_card", reader({ ...base, amountMode: "fixed", catalogProduct: "FAKEBOOKS01" }));
    expect(result.ok && result.input.denominations.map((d) => d.tremendousProductId)).toEqual(["FAKEBOOKS01", "FAKEBOOKS01"]);
    const any = parsePrizeForm("gift_card", reader({ ...base, amountMode: "any", catalogProduct: "FAKEBOOKS01" }));
    expect(any).toMatchObject({ ok: true, input: { tremendousProductId: "FAKEBOOKS01" } });
  });

  it("any amount doesn't read the hidden amounts table (a half-filled row can't block it); fixed amounts clear the prize-level card, picked or not", () => {
    const any = parsePrizeForm("gift_card", reader({ ...base, amountMode: "any", catalogProduct: flowers, "denom.3.amount": "abc" }));
    expect(any).toMatchObject({ ok: true, input: { amountMode: "any", denominations: [] } });
    expect(parsePrizeForm("gift_card", reader({ ...base, amountMode: "fixed" }))).toMatchObject({ ok: true, input: { amountMode: "fixed", tremendousProductId: null } });
    expect(parsePrizeForm("gift_card", reader({ ...base, amountMode: "fixed", catalogProduct: flowers }))).toMatchObject({ ok: true, input: { amountMode: "fixed", tremendousProductId: null } });
  });

  it("(d) any → fixed with amounts: the amounts get the chosen card", () => {
    const result = parsePrizeForm("gift_card", reader({ ...base, amountMode: "fixed", catalogProduct: "FAKECOFFEE1", amountMin: "5", amountMax: "100" }));
    expect(result).toMatchObject({ ok: true, input: { amountMode: "fixed" } });
    expect(result.ok && result.input.denominations.map((d) => [d.valueCents, d.tremendousProductId])).toEqual([
      [1000, "FAKECOFFEE1"],
      [5000, "FAKECOFFEE1"],
    ]);
  });
});
