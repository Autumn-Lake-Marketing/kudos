import { renderHtml } from "./render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize, Redemption } from "@/lib/domain/types";
import {
  isOneStepRedemption,
  MANUAL_NOTE,
  progressSteps,
  redeemsInOneStep,
  STATUS_LABELS,
  statusLabel,
} from "@/lib/points/redemptions";
import { statusDm } from "@/lib/redemptions/notify";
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
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { redeemRedemptionAction, transitionRedemptionAction } = await import("@/app/admin/points-actions");
const { default: AdminList } = await import("@/app/admin/redemptions/page");
const { default: AdminDetail } = await import("@/app/admin/redemptions/[id]/page");
const { default: MyRedemptions } = await import("@/app/redemptions/page");
const { default: MyRedemption } = await import("@/app/redemptions/[id]/page");

const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const html = async (page: Promise<React.ReactNode>) => await renderHtml(page);
const prize = (type: Prize["type"]) => ctx.store.prizes.find((p) => p.type === type && p.isPublished)!;
const spends = (id: string) => ctx.store.ledger.filter((e) => e.redemptionId === id && e.kind === "spend").length;
const get = (id: string) => ctx.store.redemptions.find((r) => r.id === id)!;
const flush = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};
let requester: string;

/** An approved request for a prize of `type`. */
async function approvedRequest(type: Prize["type"]): Promise<Redemption> {
  const p = prize(type);
  const r = await ctx.store.requestRedemption({
    personId: requester,
    prizeId: p.id,
    denominationId: p.denominations[0]?.id ?? null,
    variantId: p.variants.find((v) => v.stock > 0)?.id ?? null,
    shipping:
      type === "apparel" ? { name: "Test Person", line1: "1 Example St", line2: null, city: "Sampletown", region: null, postalCode: "00001", country: "Example", phone: "+1 555 0100" } : null,
  });
  return ctx.store.transitionRedemption({ redemptionId: r.id, to: "approved", actor: ADMIN.email! });
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.user = ADMIN;
  requester = ctx.store.people.find((p) => p.isActive && !p.isBot)!.id;
  await ctx.store.adjustPoints({ personId: requester, amount: 10_000, reason: "test credit", actor: ADMIN.email! });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("which prizes are redeemed in one step (pure)", () => {
  it("custom prizes and donations; not gift cards or apparel", () => {
    expect(redeemsInOneStep("custom")).toBe(true);
    expect(redeemsInOneStep("donation")).toBe(true);
    expect(redeemsInOneStep("gift_card")).toBe(false);
    expect(redeemsInOneStep("apparel")).toBe(false);
    expect(redeemsInOneStep(undefined)).toBe(false);
  });

  it("from the redemption alone: no gift card amount and no size/color", () => {
    expect(isOneStepRedemption({ denominationId: null, variantId: null })).toBe(true);
    expect(isOneStepRedemption({ denominationId: "d1", variantId: null })).toBe(false);
    expect(isOneStepRedemption({ denominationId: null, variantId: "v1" })).toBe(false);
  });

  it("labels: 'Redeemed' for a finished custom prize or donation, the usual words otherwise", () => {
    const custom = { denominationId: null, variantId: null };
    const card = { denominationId: "d1", variantId: null };
    const shirt = { denominationId: null, variantId: "v1" };
    expect(statusLabel(custom, "delivered")).toBe("Redeemed");
    expect(statusLabel(custom, "approved")).toBe("Approved");
    expect(statusLabel(card, "delivered")).toBe("Delivered");
    expect(statusLabel(shirt, "delivered")).toBe("Delivered");
    expect(statusLabel(shirt, "shipped")).toBe(STATUS_LABELS.shipped);
    expect(progressSteps(custom)).toEqual(["requested", "approved", "delivered"]);
    expect(progressSteps(shirt)).toEqual(["requested", "approved", "ordered", "shipped", "delivered"]);
    expect(MANUAL_NOTE).toBe("This needs to be done manually.");
  });
});

describe("MemoryStore.redeemRedemption (mirrors redeem_redemption())", () => {
  it("approved → delivered with exactly one spend; a repeat spends nothing", async () => {
    const r = await approvedRequest("custom");
    const done = await ctx.store.redeemRedemption({ redemptionId: r.id, actor: ADMIN.email!, providerRef: "RECEIPT-1" });
    expect(done.redeemed).toBe(true);
    expect(done.redemption).toMatchObject({ status: "delivered", providerRef: "RECEIPT-1" });
    expect(done.redemption.orderedAt).not.toBeNull();
    expect(spends(r.id)).toBe(1);
    expect(await ctx.store.redeemRedemption({ redemptionId: r.id, actor: ADMIN.email! })).toMatchObject({ redeemed: false, redemption: { status: "delivered" } });
    expect(spends(r.id)).toBe(1);
  });

  it("refuses gift cards, apparel and requests that aren't approved", async () => {
    for (const type of ["gift_card", "apparel"] as const) {
      const r = await approvedRequest(type);
      await expect(ctx.store.redeemRedemption({ redemptionId: r.id, actor: ADMIN.email! })).rejects.toThrow(/Only custom prizes and donations/);
      expect(get(r.id).status).toBe("approved");
    }
    const requested = await ctx.store.requestRedemption({ personId: requester, prizeId: prize("donation").id, denominationId: null, variantId: null, shipping: null });
    await expect(ctx.store.redeemRedemption({ redemptionId: requested.id, actor: ADMIN.email! })).rejects.toThrow(/this one is requested/);
    expect(spends(requested.id)).toBe(0);
  });
});

describe("Mark redeemed (admin action)", () => {
  it("one click: spends the points once, ends Redeemed, and DMs them", async () => {
    const r = await approvedRequest("custom");
    expect(await redeemRedemptionAction(null, form({ id: r.id, providerRef: "Lunch receipt 7" }))).toEqual({
      ok: true,
      message: `Marked redeemed. ${r.points} points are now spent. They'll get a Slack DM.`,
    });
    expect(get(r.id)).toMatchObject({ status: "delivered", providerRef: "Lunch receipt 7" });
    expect(spends(r.id)).toBe(1);
    await flush();
    const dms = ctx.slack.posted.filter((m) => m.channel.startsWith("U0SEED"));
    expect(dms).toHaveLength(1);
    expect(dms[0]!.text).toBe(`:tada: *${r.prizeName}* is redeemed. ${r.points} points spent. Enjoy!`);
  });

  it("a repeat submit (double click, second tab) doesn't spend again or DM again", async () => {
    const r = await approvedRequest("donation");
    await redeemRedemptionAction(null, form({ id: r.id }));
    expect(await redeemRedemptionAction(null, form({ id: r.id }))).toEqual({ ok: true, message: "Already redeemed. Nothing changed." });
    expect(spends(r.id)).toBe(1);
    await flush();
    expect(ctx.slack.posted.filter((m) => m.channel.startsWith("U0SEED"))).toHaveLength(1);
  });

  it("two clicks at once still spend once, and only one of them reports it and DMs", async () => {
    const r = await approvedRequest("custom");
    const results = await Promise.all([redeemRedemptionAction(null, form({ id: r.id })), redeemRedemptionAction(null, form({ id: r.id }))]);
    expect(results.map((x) => x?.message).sort()).toEqual(["Already redeemed. Nothing changed.", `Marked redeemed. ${r.points} points are now spent. They'll get a Slack DM.`]);
    expect(get(r.id).status).toBe("delivered");
    expect(spends(r.id)).toBe(1);
    await flush();
    expect(ctx.slack.posted.filter((m) => m.channel.startsWith("U0SEED"))).toHaveLength(1);
  });

  it("refuses gift cards and apparel with a clear message; is admins only", async () => {
    const card = await approvedRequest("gift_card");
    expect(await redeemRedemptionAction(null, form({ id: card.id }))).toEqual({ ok: false, message: "Only custom prizes and donations are marked redeemed in one step." });
    expect(spends(card.id)).toBe(0);
    ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
    const custom = await approvedRequest("custom");
    await expect(redeemRedemptionAction(null, form({ id: custom.id }))).rejects.toThrow();
    expect(get(custom.id).status).toBe("approved");
  });

  it("approving a custom prize says the points wait until it's redeemed", async () => {
    const r = await ctx.store.requestRedemption({ personId: requester, prizeId: prize("custom").id, denominationId: null, variantId: null, shipping: null });
    expect(await transitionRedemptionAction(null, form({ id: r.id, to: "approved" }))).toMatchObject({
      ok: true,
      message: expect.stringMatching(/^Approved\. Their points are set aside until it's redeemed\./),
    });
    await flush();
    expect(ctx.slack.posted.at(-1)!.text).toContain("stay on hold until it's redeemed");
  });
});

describe("the same words everywhere", () => {
  const rowOf = (page: string, id: string) => page.split('<tr role="row">').find((row) => row.includes(`/admin/redemptions/${id}`))!;

  it("admin list: Mark redeemed with the manual note; no Mark ordered for custom prizes", async () => {
    const r = await approvedRequest("custom");
    const row = rowOf(await html(AdminList({ searchParams: Promise.resolve({ status: "all" }) })), r.id);
    expect(row).toContain(">Mark redeemed</button>");
    expect(row).toContain(`<span class="manual-note">${MANUAL_NOTE}</span>`);
    expect(row).not.toContain("Mark ordered");
  });

  it("admin list and detail after redeeming: 'Redeemed', with history to match", async () => {
    const r = await approvedRequest("custom");
    await redeemRedemptionAction(null, form({ id: r.id }));
    const row = rowOf(await html(AdminList({ searchParams: Promise.resolve({ status: "done" }) })), r.id);
    expect(row).toContain('<span class="status-badge status-delivered">Redeemed</span>');
    const detail = await html(AdminDetail({ params: Promise.resolve({ id: r.id }) }));
    expect(detail).toContain('<span class="status-badge status-delivered">Redeemed</span>');
    expect(detail).toMatch(/<span class="tracker-label">Redeemed<\/span>/);
    expect(detail).not.toMatch(/tracker-label">(Ordered|Shipped|Delivered)</);
    expect(detail).toMatch(/<\/span> Redeemed<\/li>/);
    expect(detail).not.toMatch(/<\/span> (Ordered|Delivered)<\/li>/);
    expect(detail).toContain("Points spent:");
  });

  it("My redemptions and the request page say Redeemed too", async () => {
    const r = await approvedRequest("custom");
    await redeemRedemptionAction(null, form({ id: r.id }));
    const me = ctx.store.people.find((p) => p.id === requester)!;
    ctx.user = { id: "u-me", email: me.email!, emailVerified: true };
    expect(await html(MyRedemptions())).toContain('<span class="status-badge status-delivered">Redeemed</span>');
    const page = await html(MyRedemption({ params: Promise.resolve({ id: r.id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain('<span class="status-badge status-delivered">Redeemed</span>');
    expect(page).toMatch(/tracker-label">Redeemed</);
  });

  it("gift cards and apparel keep their words: Delivered, Mark ordered, Send the code, tracking", async () => {
    const delivered = ctx.store.redemptions.filter((r) => r.status === "delivered");
    const page = await html(AdminList({ searchParams: Promise.resolve({ status: "done" }) }));
    for (const r of delivered) {
      expect(rowOf(page, r.id)).toContain(isOneStepRedemption(r) ? ">Redeemed</span>" : ">Delivered</span>");
    }
    const shirt = await approvedRequest("apparel");
    const shirtRow = rowOf(await html(AdminList({ searchParams: Promise.resolve({ status: "all" }) })), shirt.id);
    expect(shirtRow).toContain(">Mark ordered</button>");
    expect(shirtRow).not.toContain("manual-note");
    const shirtPage = await html(AdminDetail({ params: Promise.resolve({ id: shirt.id }) }));
    expect(shirtPage).toContain(`Mark ordered (spends ${shirt.points} pts)`);
    expect(shirtPage).not.toContain(MANUAL_NOTE);
  });

  it("a gift card bought by hand (Tremendous off) keeps Mark ordered, with the manual note", async () => {
    const card = await approvedRequest("gift_card");
    const row = rowOf(await html(AdminList({ searchParams: Promise.resolve({ status: "all" }) })), card.id);
    expect(row).toContain(">Mark ordered</button>");
    expect(row).toContain(MANUAL_NOTE);
  });

  it("with Tremendous on, gift cards stay automatic: Order with Tremendous, no manual note", async () => {
    vi.stubEnv("KUDOS_TREMENDOUS_ENABLED", TREMENDOUS_ON.KUDOS_TREMENDOUS_ENABLED);
    vi.stubEnv("KUDOS_TREMENDOUS_API_KEY", TREMENDOUS_ON.KUDOS_TREMENDOUS_API_KEY);
    vi.stubEnv("KUDOS_TREMENDOUS_FUNDING_SOURCE_ID", TREMENDOUS_ON.KUDOS_TREMENDOUS_FUNDING_SOURCE_ID);
    vi.stubGlobal("fetch", new FakeTremendous().fetch);
    const card = prize("gift_card");
    await ctx.store.savePrize(card.id, { ...card, denominations: card.denominations.map((d) => ({ ...d, tremendousProductId: "FAKECOFFEE1" })), variants: [] });
    const r = await approvedRequest("gift_card");
    const row = rowOf(await html(AdminList({ searchParams: Promise.resolve({ status: "all" }) })), r.id);
    expect(row).toContain(">Order with Tremendous</button>");
    expect(row).not.toContain(MANUAL_NOTE);
    expect(row).not.toContain("Mark redeemed");
  });

  it("Slack DMs: one-step prizes say redeemed; others are unchanged", () => {
    const base = { id: "r1", prizeName: "Team lunch", optionLabel: null, points: 300, trackingUrl: null, adminNote: null, shippedAt: null } as Redemption;
    expect(statusDm({ ...base, status: "delivered", denominationId: null, variantId: null }, null).text).toBe(":tada: *Team lunch* is redeemed. 300 points spent. Enjoy!");
    expect(statusDm({ ...base, status: "delivered", denominationId: null, variantId: "v1" }, null).text).toBe(":tada: *Team lunch* was delivered. Enjoy!");
    expect(statusDm({ ...base, status: "approved", denominationId: "d1", variantId: null }, null).text).toContain("until it's ordered");
  });
});
