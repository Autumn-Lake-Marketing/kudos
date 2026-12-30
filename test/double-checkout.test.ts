import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { AUTO_APPROVER, autoApproveGiftCard } from "@/lib/redemptions/auto-approve";
import { balanceOf } from "@/lib/points/math";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

/**
 * A double click, a resubmit before the page was interactive, or two tabs used to make two
 * redemptions, and with "Auto-approve gift cards" both were bought. One checkout page now makes
 * one redemption, and the admins' notice and auto-approve run once.
 */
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
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { requestRedemptionAction } = await import("@/app/prizes/actions");

const ADMIN_EMAIL = PLACEHOLDER_OWNER_EMAILS[0]!;
const MAYA_EMAIL = "maya.cohen@example.com";
const MAYA: SessionUser = { id: "u-maya", email: MAYA_EMAIL, emailVerified: true };

let fake: FakeTremendous;
let coffee: Prize;
const maya = () => ctx.store.people.find((p) => p.email === MAYA_EMAIL)!;
/** Maya's coffee-card requests made in this test (the seed has some already). */
let seeded = new Set<string>();
const mine = () => ctx.store.redemptions.filter((r) => r.personId === maya().id && r.prizeId === coffee.id && !seeded.has(r.id));
const holds = () => ctx.store.ledger.filter((e) => e.personId === maya().id && e.kind === "hold").length;
const flush = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};
const twentyFive = () => coffee.denominations.find((d) => d.valueCents === 2500)!.id;

/** Posts the checkout form (as the browser would); returns the redirect or the refusal. */
async function submit(fields: Record<string, string>): Promise<{ redirect: string | null; message: string | null }> {
  ctx.user = MAYA;
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  try {
    const result = await requestRedemptionAction(null, fd);
    return { redirect: null, message: result?.message ?? null };
  } catch (error) {
    const m = /^REDIRECT:(.*)$/.exec((error as Error).message);
    if (!m) throw error;
    return { redirect: m[1]!, message: null };
  }
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS", fulfillmentChannelId: "C0ADMINS" });
  ctx.store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  const card = ctx.store.prizes.find((p) => p.type === "gift_card")!;
  await ctx.store.savePrize(card.id, {
    ...card,
    denominations: card.denominations.map((d) => ({ id: d.id, valueCents: d.valueCents, pointCost: d.pointCost, isActive: d.isActive, tremendousProductId: "FAKECOFFEE1" })),
    variants: [],
  });
  coffee = ctx.store.prizes.find((p) => p.id === card.id)!;
  seeded = new Set(ctx.store.redemptions.map((r) => r.id));
  await ctx.store.adjustPoints({ personId: maya().id, amount: 5000, reason: "test credit", actor: ADMIN_EMAIL });
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
  ctx.store.settings.redemptionApprovalMode = "auto_notify";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("one checkout, one redemption", () => {
  it("the same checkout sent twice (double click / resubmit) makes one redemption, one hold, one notice and one order", async () => {
    const fields = { requestKey: randomUUID(), prizeId: coffee.id, optionId: twentyFive() };
    const holdsBefore = holds();
    const first = await submit(fields);
    const second = await submit(fields);
    expect(first.redirect).toMatch(/^\/redemptions\/[^?]+\?placed=1$/);
    expect(second.redirect).toBe(first.redirect);
    expect(mine()).toHaveLength(1);
    expect(holds()).toBe(holdsBefore + 1);

    // Only the first one queued the admins' notice and auto-approve.
    expect(ctx.deferred).toHaveLength(1);
    await flush();
    expect(fake.orders).toHaveLength(1);
    expect(ctx.slack.postsTo("C0ADMINS")).toHaveLength(1);
    const [r] = mine();
    expect(r!.status).toBe("delivered");
    expect(ctx.store.ledger.filter((e) => e.redemptionId === r!.id && e.kind === "spend")).toHaveLength(1);

    // Sent again after it went through: still the same request, nothing new.
    expect((await submit(fields)).redirect).toBe(first.redirect);
    expect(ctx.deferred).toHaveLength(0);
    expect(mine()).toHaveLength(1);
  });

  it("a repeat that loses the race to its own first submit shows that request, not a refusal", async () => {
    const fields = { requestKey: randomUUID(), prizeId: coffee.id, optionId: twentyFive() };
    // Leave Maya just enough for one card, so the repeat's own pre-check would say "not enough points".
    const cost = coffee.denominations.find((d) => d.id === twentyFive())!.pointCost;
    const spare = balanceOf(ctx.store.ledger, maya().id).available - cost;
    await ctx.store.adjustPoints({ personId: maya().id, amount: -spare, reason: "test: exactly one card", actor: ADMIN_EMAIL });
    const first = await submit(fields);
    // The repeat started before the first one saved: its first look for the key finds nothing.
    const real = ctx.store.listRedemptions.bind(ctx.store);
    let calls = 0;
    ctx.store.listRedemptions = async (q) => (calls++ === 0 ? [] : real(q));
    expect(await submit(fields)).toEqual({ redirect: first.redirect, message: null });
    expect(mine()).toHaveLength(1);
  });

  it("two double-clicks at the same moment still make one", async () => {
    const fields = { requestKey: randomUUID(), prizeId: coffee.id, optionId: twentyFive() };
    const [a, b] = await Promise.all([submit(fields), submit(fields)]);
    expect(a.redirect).toBe(b.redirect);
    expect(mine()).toHaveLength(1);
    await flush();
    expect(fake.orders).toHaveLength(1);
  });

  it("a second tab (its own checkout page) within a minute is refused with a friendly message, and nothing is bought twice", async () => {
    await submit({ requestKey: randomUUID(), prizeId: coffee.id, optionId: twentyFive() });
    const other = await submit({ requestKey: randomUUID(), prizeId: coffee.id, optionId: twentyFive() });
    expect(other).toEqual({ redirect: null, message: "You asked for this same prize less than a minute ago, so we didn't place it twice. Check My redemptions." });
    expect(mine()).toHaveLength(1);
    await flush();
    expect(fake.orders).toHaveLength(1);
  });

  it("the same prize a minute later, or another amount right away, is a new request", async () => {
    await submit({ requestKey: randomUUID(), prizeId: coffee.id, optionId: twentyFive() });
    const ten = coffee.denominations.find((d) => d.valueCents === 1000)!.id;
    expect((await submit({ requestKey: randomUUID(), prizeId: coffee.id, optionId: ten })).redirect).toBeTruthy();
    const realNow = ctx.store.now;
    ctx.store.now = () => new Date(realNow().getTime() + 61_000);
    expect((await submit({ requestKey: randomUUID(), prizeId: coffee.id, optionId: twentyFive() })).redirect).toBeTruthy();
    expect(mine()).toHaveLength(3);
  });

  it("a form without the page's key (an out-of-date page) is refused before anything is saved", async () => {
    const count = ctx.store.redemptions.length;
    expect(await submit({ prizeId: coffee.id, optionId: twentyFive() })).toEqual({
      redirect: null,
      message: "This checkout page is out of date. Reload it and try again.",
    });
    expect(await submit({ requestKey: "bad key!", prizeId: coffee.id, optionId: twentyFive() })).toMatchObject({ redirect: null });
    expect(ctx.store.redemptions.length).toBe(count);
  });

  it("auto-approve runs once per redemption, however often it's called", async () => {
    const r = await ctx.store.requestRedemption({ personId: maya().id, prizeId: coffee.id, denominationId: twentyFive(), variantId: null, shipping: null });
    const deps = { store: ctx.store, slack: ctx.slack };
    await Promise.all([autoApproveGiftCard(deps, r), autoApproveGiftCard(deps, r)]);
    await autoApproveGiftCard(deps, r);
    expect(fake.orders).toHaveLength(1);
    const entries = ctx.store.ledger.filter((e) => e.redemptionId === r.id).map((e) => e.kind);
    expect(entries.filter((k) => k === "spend")).toHaveLength(1);
    expect(entries.filter((k) => k === "hold")).toHaveLength(1);
    expect(ctx.store.ledger.filter((e) => e.redemptionId === r.id && e.createdBy === AUTO_APPROVER).length).toBeLessThanOrEqual(1);
  });

  it("auto-approve leaves a request an admin already handled alone", async () => {
    const r = await ctx.store.requestRedemption({ personId: maya().id, prizeId: coffee.id, denominationId: twentyFive(), variantId: null, shipping: null });
    await ctx.store.transitionRedemption({ redemptionId: r.id, to: "declined", actor: ADMIN_EMAIL });
    expect((await autoApproveGiftCard({ store: ctx.store, slack: ctx.slack }, r)).status).toBe("declined");
    expect(fake.orders).toHaveLength(0);
  });
});
