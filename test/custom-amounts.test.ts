import { randomUUID } from "node:crypto";
import { renderHtml } from "./render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { amountProblem, checkAnswers, parseAmount, parseQuestions, pointsForAmount } from "@/lib/points/amounts";
import { isInStock, minCost, prizeOptions } from "@/lib/points/catalogue";
import { isOneStepRedemption } from "@/lib/points/redemptions";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  deferred: [] as (() => Promise<void>)[],
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { requestRedemptionAction } = await import("@/app/prizes/actions");
const actions = await import("@/app/admin/points-actions");
const { default: CheckoutPage } = await import("@/app/prizes/[id]/checkout/page");
const { default: PrizePage } = await import("@/app/rewards/[id]/page");
const { clearCatalogCache } = await import("@/lib/fulfillment/tremendous/catalog");
const { approvalPlan } = await import("@/lib/redemptions/approvals");

const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const MAYA_EMAIL = "maya.cohen@example.com";
const MAYA: SessionUser = { id: "u-maya", email: MAYA_EMAIL, emailVerified: true };

const maya = () => ctx.store.people.find((p) => p.email === MAYA_EMAIL)!;
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
const flush = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};

let fake: FakeTremendous;
let anyCard: Prize;

async function submit(fields: Record<string, string>): Promise<{ id: string | null; message: string | null }> {
  ctx.user = MAYA;
  try {
    const result = await requestRedemptionAction(null, form({ requestKey: randomUUID(), ...fields }));
    return { id: null, message: result?.message ?? null };
  } catch (error) {
    const m = /^REDIRECT:\/redemptions\/([^?]+)\?placed=1$/.exec((error as Error).message);
    if (!m) throw error;
    return { id: m[1]!, message: null };
  } finally {
    ctx.user = ADMIN;
  }
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  // These cards are in food_and_drink, blocked by default; this suite covers the other rules
  // (blocked groups: test/blocked-groups.test.ts).
  ctx.store.settings.blockedGiftCardGroups = [];
  ctx.store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.user = ADMIN;
  anyCard = await ctx.store.savePrize(null, {
    type: "gift_card",
    category: "gift_cards",
    name: "Any coffee card",
    description: "",
    brand: "Example Coffee",
    pointCost: null,
    stock: null,
    isPublished: true,
    sortOrder: 0,
    denominations: [],
    variants: [],
    amountMode: "any",
    amountMinCents: 500,
    amountMaxCents: 10000,
    tremendousProductId: "FAKECOFFEE1",
  });
  await ctx.store.adjustPoints({ personId: maya().id, amount: 5000, reason: "test credit", actor: ADMIN.email! });
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  clearCatalogCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearCatalogCache();
});

describe("points for an amount (pure)", () => {
  it("is ceil(amount / point value) in whole points, without float drift", () => {
    expect(pointsForAmount(2000, 0.1)).toBe(200);
    expect(pointsForAmount(2005, 0.1)).toBe(201);
    expect(pointsForAmount(1, 0.3)).toBe(1);
    expect(pointsForAmount(3000, 0.3)).toBe(100);
    expect(pointsForAmount(1000, 0.07)).toBe(143);
    expect(pointsForAmount(2000, 0)).toBeNull();
  });

  it("reads amounts with up to 2 decimals and nothing else", () => {
    expect(parseAmount("20")).toBe(2000);
    expect(parseAmount("$12.5")).toBe(1250);
    expect(parseAmount("12.50")).toBe(1250);
    for (const bad of ["12.345", "abc", "0", "-5", "1e3", "", "20 dollars"]) expect(parseAmount(bad), bad).toBeNull();
  });

  it("checks the prize's range", () => {
    expect(amountProblem(anyCard, 499, 0.1)).toBe("Enter an amount from $5.00 to $100.00");
    expect(amountProblem(anyCard, 10001, 0.1)).toBe("Enter an amount from $5.00 to $100.00");
    expect(amountProblem(anyCard, 2000, 0.1)).toBeNull();
    expect(amountProblem(anyCard, 2000, 0)).toMatch(/need a point value/);
  });

  it("an any-amount card is one option priced at its smallest amount, always in stock", () => {
    expect(prizeOptions(anyCard, 0.1)).toEqual([{ id: null, kind: "amount", label: "$5–$100", pointCost: 50, stock: null }]);
    expect(minCost(anyCard, 0.1)).toBe(50);
    expect(isInStock(anyCard)).toBe(true);
  });

  it("a redemption with a typed amount isn't mistaken for a one-step prize", () => {
    expect(isOneStepRedemption({ denominationId: null, variantId: null, valueCents: 2000 })).toBe(false);
    expect(isOneStepRedemption({ denominationId: null, variantId: null, valueCents: null })).toBe(true);
  });
});

describe("web checkout with a typed amount", () => {
  it("places it at the server's price (a tampered points field is ignored), with the amount and USD", async () => {
    const placed = await submit({ prizeId: anyCard.id, amount: "20", points: "1", pointCost: "1" });
    expect(placed.message).toBeNull();
    const r = ctx.store.redemptions.find((x) => x.id === placed.id)!;
    expect(r).toMatchObject({ points: 200, valueCents: 2000, currency: "USD", optionLabel: "$20", tremendousProductId: "FAKECOFFEE1", denominationId: null });
    expect(ctx.store.ledger.filter((e) => e.redemptionId === r.id)).toMatchObject([{ kind: "hold", amount: 200 }]);
  });

  it("refuses below the minimum, above the maximum, three decimals and non-numbers; nothing is saved", async () => {
    const count = ctx.store.redemptions.length;
    expect((await submit({ prizeId: anyCard.id, amount: "4.99" })).message).toBe("Enter an amount from $5.00 to $100.00.");
    expect((await submit({ prizeId: anyCard.id, amount: "100.01" })).message).toBe("Enter an amount from $5.00 to $100.00.");
    expect((await submit({ prizeId: anyCard.id, amount: "12.345" })).message).toBe("Enter an amount in dollars and cents, like 25 or 12.50.");
    expect((await submit({ prizeId: anyCard.id, amount: "twenty" })).message).toBe("Enter an amount in dollars and cents, like 25 or 12.50.");
    expect((await submit({ prizeId: anyCard.id })).message).toBe("Enter an amount in dollars and cents, like 25 or 12.50.");
    expect(ctx.store.redemptions.length).toBe(count);
  });

  it("the store refuses what the action would (three decimals, out of range, a listed amount) even when called directly", async () => {
    const base = { personId: maya().id, prizeId: anyCard.id, denominationId: null, variantId: null, shipping: null };
    await expect(ctx.store.requestRedemption({ ...base, amount: 12.345 })).rejects.toThrow(/dollars and cents/);
    await expect(ctx.store.requestRedemption({ ...base, amount: 200 })).rejects.toThrow(/Enter an amount from/);
    await expect(ctx.store.requestRedemption({ ...base })).rejects.toThrow(/Enter an amount/);
  });

  it("not enough points says so before anything is saved", async () => {
    await ctx.store.adjustPoints({ personId: maya().id, amount: -4900, reason: "test", actor: ADMIN.email! });
    const left = ctx.store.ledger.length;
    // Over what 195 points cover: the server names the max (it never trusts the page).
    expect((await submit({ prizeId: anyCard.id, amount: "100" })).message).toBe("You can claim up to $19.50.");
    expect((await submit({ prizeId: anyCard.id, amount: "19.51" })).message).toBe("You can claim up to $19.50.");
    expect(ctx.store.ledger.length).toBe(left);
    // Below the card's minimum: how many more points.
    await ctx.store.adjustPoints({ personId: maya().id, amount: -160, reason: "test", actor: ADMIN.email! });
    expect((await submit({ prizeId: anyCard.id, amount: "5" })).message).toBe("You need 15 more points for this card.");
    expect(ctx.store.ledger.length).toBe(left + 1);
  });

  it("the max itself goes through, at exactly the balance (95 seed + 5,000 − 4,820 = 275 points)", async () => {
    await ctx.store.adjustPoints({ personId: maya().id, amount: -4820, reason: "test", actor: ADMIN.email! });
    const placed = await submit({ prizeId: anyCard.id, amount: "27.50" });
    expect(placed.message).toBeNull();
    expect(ctx.store.redemptions.find((x) => x.id === placed.id)).toMatchObject({ points: 275, valueCents: 2750 });
  });

  it("the same checkout sent twice makes one request", async () => {
    const key = randomUUID();
    const first = await submit({ prizeId: anyCard.id, amount: "25", requestKey: key });
    const again = await submit({ prizeId: anyCard.id, amount: "25", requestKey: key });
    expect(again.id).toBe(first.id);
    expect(ctx.store.redemptions.filter((r) => r.prizeId === anyCard.id)).toHaveLength(1);
  });

  it("Tremendous buys the typed amount once it's approved", async () => {
    for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
    ctx.store.settings.redemptionApprovalMode = "auto_silent";
    expect(approvalPlan(ctx.store.settings, anyCard).auto).toBe(true);
    const placed = await submit({ prizeId: anyCard.id, amount: "37.50" });
    await flush();
    const r = ctx.store.redemptions.find((x) => x.id === placed.id)!;
    expect(r.status).toBe("delivered");
    const order = fake.calls.find((c) => c.method === "POST" && c.path === "/orders")!;
    expect(order.body).toMatchObject({ external_id: r.id, reward: { products: ["FAKECOFFEE1"], value: { denomination: 37.5, currency_code: "USD" } } });
    expect(r.points).toBe(375);
    // auto_silent: no admin DM.
    expect(ctx.slack.posted.filter((p) => JSON.stringify(p.blocks).includes("New prize request"))).toHaveLength(0);
  });
});

describe("pages", () => {
  it("the prize page says any amount and the cost of the smallest", async () => {
    ctx.user = MAYA;
    const page = await renderHtml(PrizePage({ params: Promise.resolve({ id: anyCard.id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("Any amount from <strong>$5–$100</strong>");
    expect(page).toContain("from 50 points");
    expect(page).toContain("Between $5 and $100. 10 points = $1.");
  });

  it("the checkout page asks for the amount, shows the balance, and reviews before placing", async () => {
    ctx.user = MAYA;
    const page = await renderHtml(CheckoutPage({ params: Promise.resolve({ id: anyCard.id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("Gift card amount (USD)");
    expect(page).toMatch(/You have [\d,]+ points to spend\./);
    expect(page).toContain(">Review</button>");
    // No submit until the amount is reviewed.
    const checkout = page.slice(page.indexOf('<form class="checkout-form"'), page.indexOf("</form>", page.indexOf('<form class="checkout-form"')));
    expect(checkout).not.toContain('type="submit"');
    // Enter in the amount box can't place it either: the box isn't sent (only the review step sends it).
    expect(checkout).not.toContain('name="amount"');
  });

  it("the checkout says the most you can claim, sets the box's max, and can't be reviewed below the minimum", async () => {
    ctx.user = MAYA;
    await ctx.store.adjustPoints({ personId: maya().id, amount: -4820, reason: "test", actor: ADMIN.email! });
    const render = async () => await renderHtml(CheckoutPage({ params: Promise.resolve({ id: anyCard.id }), searchParams: Promise.resolve({}) }));
    let page = await render();
    expect(page).toContain("You can claim up to $27.50 (card range $5–$100).");
    expect(page).toMatch(/max="27\.50"/);
    expect(page).toMatch(/min="5"/);
    const detail = await renderHtml(PrizePage({ params: Promise.resolve({ id: anyCard.id }), searchParams: Promise.resolve({}) }));
    expect(detail).toContain("You can claim up to $27.50 (card range $5–$100).");
    await ctx.store.adjustPoints({ personId: maya().id, amount: -240, reason: "test", actor: ADMIN.email! });
    page = await render();
    expect(page).toContain("You need 15 more points for this card.");
    expect(page).not.toContain("You can claim up to");
    expect(page).toMatch(/<button type="button" class="button primary wide" disabled="">Review<\/button>/);
  });

  it("a sign-in that isn't a teammate gets no claim line (it can't redeem at all; review r1)", async () => {
    ctx.user = { id: "u-stranger", email: "stranger@example.com", emailVerified: true };
    const page = await renderHtml(CheckoutPage({ params: Promise.resolve({ id: anyCard.id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("Gift card amount (USD)");
    expect(page).not.toContain("more points for this card");
    expect(page).not.toContain("You can claim up to");
  });
});

describe("admin: any-amount gift cards", () => {
  const base = { type: "gift_card", name: "Any books card", brand: "Example Books", description: "", sortOrder: "0", isPublished: "on" };

  it("new gift cards default to any amount, and an empty range takes the product's own min and max from the catalog", async () => {
    for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
    let id: string | null = null;
    try {
      await actions.savePrizeAction(null, form({ ...base, amountMode: "any", catalogProduct: "FAKEBOOKS01" }));
    } catch (error) {
      id = /^REDIRECT:\/admin\/prizes\/([^?]+)\?saved=1$/.exec((error as Error).message)?.[1] ?? null;
    }
    expect(id).not.toBeNull();
    expect(ctx.store.prizes.find((p) => p.id === id)).toMatchObject({ amountMode: "any", amountMinCents: 1000, amountMaxCents: 5000, tremendousProductId: "FAKEBOOKS01" });
  });

  it("a narrower range is kept; one outside what the product sells is refused", async () => {
    for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
    const narrow = await actions.savePrizeAction(null, form({ ...base, id: anyCard.id, amountMode: "any", amountMin: "10", amountMax: "50" }));
    expect(narrow).toMatchObject({ ok: true });
    expect(ctx.store.prizes.find((p) => p.id === anyCard.id)).toMatchObject({ amountMinCents: 1000, amountMaxCents: 5000 });
    const wide = await actions.savePrizeAction(null, form({ ...base, id: anyCard.id, amountMode: "any", amountMin: "1", amountMax: "50" }));
    expect(wide).toMatchObject({ ok: false, message: expect.stringMatching(/sells \$5–\$100; not every amount from \$1 to \$50/) });
  });

  it("a gift card sold only at set values can't be any amount: every amount in the range must be sold, not just its ends (review r1)", async () => {
    for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
    fake.products.push({ ...fake.products[0]!, id: "FAKESETS01", name: "Set values card", skus: [10, 25, 50].map((v) => ({ min: v, max: v, currency_code: "USD" })) } as never);
    const sets = await actions.savePrizeAction(null, form({ ...base, amountMode: "any", catalogProduct: "FAKESETS01", amountMin: "10", amountMax: "50" }));
    expect(sets).toMatchObject({ ok: false, message: expect.stringMatching(/only comes in set amounts .* Use fixed amounts/) });
    // Not even one set value as a "range" (review r2).
    const single = await actions.savePrizeAction(null, form({ ...base, amountMode: "any", catalogProduct: "FAKESETS01", amountMin: "25", amountMax: "25" }));
    expect(single).toMatchObject({ ok: false, message: expect.stringMatching(/set amounts/) });
    const empty = await actions.savePrizeAction(null, form({ ...base, amountMode: "any", catalogProduct: "FAKESETS01" }));
    expect(empty).toMatchObject({ ok: false, message: expect.stringMatching(/set amounts/) });
    // Two separate ranges: a range across the gap is refused, one inside a range is fine.
    clearCatalogCache();
    fake.products.push({ ...fake.products[0]!, id: "FAKEGAPS01", name: "Gappy card", skus: [{ min: 5, max: 20, currency_code: "USD" }, { min: 50, max: 100, currency_code: "USD" }] } as never);
    const gap = await actions.savePrizeAction(null, form({ ...base, id: anyCard.id, amountMode: "any", anyProduct: "FAKEGAPS01", amountMin: "10", amountMax: "60" }));
    expect(gap).toMatchObject({ ok: false, message: expect.stringMatching(/not every amount from \$10 to \$60/) });
    expect(await actions.savePrizeAction(null, form({ ...base, id: anyCard.id, amountMode: "any", anyProduct: "FAKEGAPS01", amountMin: "60" }))).toMatchObject({ ok: true });
    expect(ctx.store.prizes.find((p) => p.id === anyCard.id)).toMatchObject({ amountMinCents: 6000, amountMaxCents: 10000, tremendousProductId: "FAKEGAPS01" });
  });

  it("any amount needs a gift card product", async () => {
    const result = await actions.savePrizeAction(null, form({ ...base, amountMode: "any", amountMin: "5", amountMax: "50" }));
    expect(result).toEqual({ ok: false, message: "Choose a gift card first." });
  });

  it("fixed amounts still need at least one listed amount", async () => {
    const result = await actions.savePrizeAction(null, form({ ...base, amountMode: "fixed" }));
    expect(result).toMatchObject({ ok: false, message: "Add at least one gift card amount with its point cost." });
  });
});

describe("redeem-time questions (pure)", () => {
  const questions = [
    { label: "Size", choices: ["S", "M", "L"], required: true },
    { label: "Note", choices: [], required: false },
  ];

  it("checks required answers and choices, trims, keeps the prize's order and drops empty optional ones", () => {
    expect(checkAnswers(questions, [])).toMatchObject({ ok: false, message: "Answer “Size”" });
    expect(checkAnswers(questions, [{ label: "Size", value: "XL" }])).toMatchObject({ ok: false, message: "Pick one of the choices for “Size”" });
    expect(checkAnswers(questions, [{ label: "Shoe", value: "9" }])).toMatchObject({ ok: false });
    expect(checkAnswers(questions, [{ label: "Note", value: " hi " }, { label: "Size", value: "M" }])).toEqual({
      ok: true,
      answers: [
        { label: "Size", value: "M" },
        { label: "Note", value: "hi" },
      ],
    });
    expect(checkAnswers([], null)).toEqual({ ok: true, answers: null });
  });

  it("the admin form reads up to three questions with comma-separated choices", () => {
    const fields: Record<string, string> = { "question.0.label": "Size", "question.0.choices": "S, M,  L, M", "question.0.required": "on", "question.2.label": "Colour" };
    expect(parseQuestions((n) => fields[n] ?? "")).toEqual({
      ok: true,
      questions: [
        { label: "Size", choices: ["S", "M", "L"], required: true },
        { label: "Colour", choices: [], required: false },
      ],
    });
    expect(parseQuestions((n) => ({ "question.0.label": "Size", "question.1.label": "size" })[n] ?? "")).toMatchObject({ ok: false });
  });
});
