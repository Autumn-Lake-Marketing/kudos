import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { SessionUser } from "@/lib/auth/authorize";
import type { MemoryStore } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { spendReport, spendReportCsv, SPEND_COLUMNS } from "@/lib/premium/spend-report";
import type { FakeSlackClient } from "@/lib/slack/fake-client";
import { handleInteraction } from "@/lib/slack/handlers";
import { DIRECT_GIFT_ADDRESS_ACTION_ID, DIRECT_GIFT_ADDRESS_CALLBACK_ID } from "@/lib/slack/ids";
import { setup } from "../slack/fixtures";

// Round 1 step 6: direct gifts (no points; address entered by the admin or confirmed by the
// recipient in Slack), through the Order queue, and the spend report with old-platform savings.

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  deferred: [] as (() => Promise<void>)[],
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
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

const actions = await import("@/app/admin/rewards/actions");
const { default: OrderQueuePage } = await import("@/app/admin/rewards/orders/page");
const { default: DirectGiftsPage } = await import("@/app/admin/rewards/direct-gifts/page");
const { default: ReportsPage } = await import("@/app/admin/rewards/reports/page");
const { GET: exportSpend } = await import("@/app/admin/export/spend/route");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const ALICE_EMAIL = "alice.adams@example.com";
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const ADDRESS = { name: "Alice Adams", line1: "9 Example Lane", city: "Sampletown", postalCode: "00009", country: "Example Country", phone: "+1 555 0109" };
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const run = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};

let flush: () => Promise<void>;
let deps: ReturnType<typeof setup>["deps"];
let alice: string;
const SPEAKER: Prize = {
  id: "gift-speaker",
  type: "premium_gift",
  category: "premium_gifts",
  name: "Portable speaker",
  description: "Loud.",
  brand: "Example Co",
  pointCost: 1695,
  stock: null,
  isPublished: false,
  isArchived: false,
  isExample: false,
  sortOrder: 1,
  denominations: [],
  variants: [],
  images: [],
  createdAt: new Date(),
};

beforeEach(async () => {
  const s = setup();
  ctx.store = s.store;
  ctx.slack = s.slack;
  deps = s.deps;
  flush = s.flush;
  ctx.deferred = [];
  ctx.store.prizes.push(structuredClone(SPEAKER));
  await ctx.store.savePrizeSourcing({ prizeId: SPEAKER.id, buyUrl: "https://shop.example.com/speaker", supplier: "Example Shop", buyNote: null, tier: null, compareCoins: 2750, notes: null, actor: "t" });
  await ctx.store.setRegularCost({ prizeId: SPEAKER.id, cents: 15_824, actor: "t" });
  for (const id of ["U0ALICE", "U0BOB"]) await ctx.store.upsertPersonFromSlack({ slackUserId: id, email: id === "U0ALICE" ? ALICE_EMAIL : "bob.brown@example.com", displayName: id, realName: id === "U0ALICE" ? "Alice Adams" : "Bob Brown", avatarUrl: null, title: null, isActive: true, isBot: false });
  alice = ctx.store.people.find((p) => p.email === ALICE_EMAIL)!.id;
  ctx.user = OWNER;
});

const send = (fields: Record<string, string>) => actions.sendDirectGiftAction({ ok: false, message: "" }, form({ requestKey: crypto.randomUUID(), personId: alice, prizeId: SPEAKER.id, ...fields }));

describe("direct gifts", () => {
  it("asked in Slack: the DM has the button; only the recipient can confirm; then it's in the queue to order", async () => {
    const sent = await send({ addressMode: "slack", note: "Thanks for the launch!" });
    expect(sent).toMatchObject({ ok: true });
    expect(sent!.message).toMatch(/confirm their shipping address/);
    await run();
    const dm = ctx.slack.posted.find((m) => m.channel === "U0ALICE")!;
    expect(dm.text).toMatch(/is sending you Portable speaker/);
    const button = JSON.stringify(dm.blocks);
    expect(button).toContain(DIRECT_GIFT_ADDRESS_ACTION_ID);
    expect(button).toContain("Thanks for the launch!");
    const gift = ctx.store.directGifts[0]!;
    expect(gift.status).toBe("awaiting_address");
    expect(await html(OrderQueuePage({ searchParams: Promise.resolve({ stage: "awaiting_address" }) }))).toContain("Waiting for them to confirm");

    // Bob clicks Alice's button (forwarded DM): refused.
    await handleInteraction(deps, { type: "block_actions", user: { id: "U0BOB" }, trigger_id: "t-bob", actions: [{ action_id: DIRECT_GIFT_ADDRESS_ACTION_ID, value: gift.id }] } as never);
    expect(JSON.stringify(ctx.slack.openedViews.at(-1)!.view)).toContain("for someone else");
    // Bob submits a forged modal for Alice's gift: refused, nothing changes.
    const values = Object.fromEntries(Object.entries({ name: "Bob", line1: "Elsewhere 1", city: "X", postalCode: "1", country: "Y", phone: "+1 555 0000" }).map(([k, v]) => [`address_${k}`, { value: { value: v } }]));
    const forged = await handleInteraction(deps, { type: "view_submission", user: { id: "U0BOB" }, view: { callback_id: DIRECT_GIFT_ADDRESS_CALLBACK_ID, private_metadata: JSON.stringify({ giftId: gift.id }), state: { values } } } as never);
    expect(JSON.stringify(await forged.json())).toMatch(/Only the person it's for can confirm the address/);
    expect(ctx.store.directGifts[0]!.status).toBe("awaiting_address");

    // Alice opens it and submits.
    await handleInteraction(deps, { type: "block_actions", user: { id: "U0ALICE" }, trigger_id: "t-alice", actions: [{ action_id: DIRECT_GIFT_ADDRESS_ACTION_ID, value: gift.id }] } as never);
    const modal = ctx.slack.openedViews.at(-1)!.view as { callback_id: string };
    expect(modal.callback_id).toBe(DIRECT_GIFT_ADDRESS_CALLBACK_ID);
    const missing = await handleInteraction(deps, { type: "view_submission", user: { id: "U0ALICE" }, view: { callback_id: DIRECT_GIFT_ADDRESS_CALLBACK_ID, private_metadata: JSON.stringify({ giftId: gift.id }), state: { values: {} } } } as never);
    expect(await missing.json()).toMatchObject({ response_action: "errors" });
    const ok = await handleInteraction(deps, { type: "view_submission", user: { id: "U0ALICE" }, view: { callback_id: DIRECT_GIFT_ADDRESS_CALLBACK_ID, private_metadata: JSON.stringify({ giftId: gift.id }), state: { values } } } as never);
    expect(JSON.stringify(await ok.json())).toContain("Thanks! We'll order it");
    await flush();
    expect(ctx.store.directGifts[0]).toMatchObject({ status: "to_order", shipping: { line1: "Elsewhere 1" } });
    const queue = await html(OrderQueuePage({ searchParams: Promise.resolve({}) }));
    expect(queue).toContain("Direct gift");
    expect(queue).toContain("Thanks for the launch!");
    expect(queue).toContain("https://shop.example.com/speaker");
  });

  it("address entered by the admin: ready to order at once; order → ship (DM with tracking) → delivered; no points or ledger entries", async () => {
    const ledger = ctx.store.ledger.length;
    expect(await send({ addressMode: "enter", name: "Alice" })).toMatchObject({ ok: false });
    expect(await send({ addressMode: "enter", ...ADDRESS })).toMatchObject({ ok: true });
    const gift = ctx.store.directGifts[0]!;
    expect(gift.status).toBe("to_order");
    expect(await actions.recordOrderAction({ ok: false, message: "" }, form({ id: gift.id, kind: "direct", orderNumber: "A-77", actualPaid: "129.00" }))).toMatchObject({ ok: true });
    expect(await actions.shipOrderAction({ ok: false, message: "" }, form({ id: gift.id, kind: "direct", trackingNumber: "9400 1000", trackingCarrier: "USPS" }))).toMatchObject({ ok: true });
    await run();
    const dms = ctx.slack.posted.filter((m) => m.channel === "U0ALICE");
    expect(dms.map((m) => m.text)).toEqual([
      "The team is sending you Portable speaker",
      ":package: Your gift *Portable speaker* has been ordered.",
      ":truck: Your gift *Portable speaker* is on its way!",
    ]);
    const dm = dms.at(-1)!;
    expect(JSON.stringify(dm.blocks)).toContain("USPS 9400 1000");
    expect(JSON.stringify(dm)).not.toContain("129");
    expect(await actions.deliveredOrderAction({ ok: false, message: "" }, form({ id: gift.id, kind: "direct" }))).toMatchObject({ ok: true });
    expect(ctx.store.directGifts[0]!.status).toBe("delivered");
    expect(ctx.store.ledger.length).toBe(ledger);
    expect(ctx.store.redemptions).toHaveLength(0);
    expect(await html(DirectGiftsPage())).toContain("Delivered");
  });

  it("Ask them in Slack is refused when they can't get a DM (enter the address instead)", async () => {
    const bob = ctx.store.people.find((p) => p.slackUserId === "U0BOB")!;
    bob.slackUserId = null;
    const refused = await actions.sendDirectGiftAction({ ok: false, message: "" }, form({ requestKey: crypto.randomUUID(), personId: bob.id, prizeId: SPEAKER.id, addressMode: "slack" }));
    expect(refused).toMatchObject({ ok: false });
    expect(refused!.message).toMatch(/Enter their address instead/);
    expect(ctx.store.directGifts).toHaveLength(0);
  });

  it("a phone in the wrong format is an error on the phone box", async () => {
    await send({ addressMode: "slack" });
    const gift = ctx.store.directGifts[0]!;
    const values = Object.fromEntries(Object.entries({ ...ADDRESS, phone: "call me maybe" }).map(([k, v]) => [`address_${k}`, { value: { value: v } }]));
    const res = await handleInteraction(deps, { type: "view_submission", user: { id: "U0ALICE" }, view: { callback_id: DIRECT_GIFT_ADDRESS_CALLBACK_ID, private_metadata: JSON.stringify({ giftId: gift.id }), state: { values } } } as never);
    expect(Object.keys(((await res.json()) as { errors: Record<string, string> }).errors)).toEqual(["address_phone"]);
  });

  it("a double submit makes one gift; members can't send", async () => {
    const key = crypto.randomUUID();
    const f = () => form({ requestKey: key, personId: alice, prizeId: SPEAKER.id, addressMode: "slack" });
    await actions.sendDirectGiftAction({ ok: false, message: "" }, f());
    expect((await actions.sendDirectGiftAction({ ok: false, message: "" }, f()))!.message).toMatch(/Already sent/);
    expect(ctx.store.directGifts).toHaveLength(1);
    ctx.user = { id: "u-alice", email: ALICE_EMAIL, emailVerified: true };
    await expect(actions.sendDirectGiftAction({ ok: false, message: "" }, f())).rejects.toThrow(/Admin access required/);
  });
});

describe("the spend report", () => {
  const T0 = new Date("2026-11-20T10:00:00Z");
  const T1 = new Date("2026-12-03T10:00:00Z");

  it("points value, actual paid, difference and old-platform savings per order and by month", () => {
    const report = spendReport({
      orders: [
        { id: "o1", redemptionId: "r1", directGiftId: null, orderNumber: "A1", actualPaidCents: 13_995, orderedBy: "a", orderedAt: T0 },
        { id: "o2", redemptionId: null, directGiftId: "g1", orderNumber: "A2", actualPaidCents: 3_500, orderedBy: "a", orderedAt: T1 },
        { id: "o3", redemptionId: "r-missing", directGiftId: null, orderNumber: "A3", actualPaidCents: 1, orderedBy: "a", orderedAt: T1 },
      ],
      redemptions: [{ id: "r1", personId: "p1", prizeId: "jbl", prizeName: "JBL Charge 6", points: 1500 } as never],
      directGifts: [{ id: "g1", personId: "p2", prizeId: "yeti", prizeName: "YETI Rambler", sentBy: "head@example.com", status: "ordered" } as never],
      people: [{ id: "p1", displayName: "Pat", realName: "Pat Example" } as never, { id: "p2", displayName: "Sam", realName: null } as never],
      sourcing: [{ prizeId: "jbl", compareCoins: 2750 } as never, { prizeId: "yeti", compareCoins: null } as never],
      dollarsPerPoint: 0.1,
      timeZone: "Asia/Hebron",
    });
    expect(report.rows).toHaveLength(2);
    const jbl = report.rows.find((r) => r.orderId === "o1")!;
    // 1,500 points at 10 points = $1 is $150.00; paid $139.95: $10.05 under; old platform 2,750 coins = $275.00, saved $135.05.
    expect(jbl).toMatchObject({ kind: "request", month: "2026-11", points: 1500, pointsValueCents: 15_000, actualPaidCents: 13_995, differenceCents: 1_005, compareCents: 27_500, savingsCents: 13_505 });
    const yeti = report.rows.find((r) => r.orderId === "o2")!;
    expect(yeti).toMatchObject({ kind: "direct", month: "2026-12", points: 0, pointsValueCents: 0, differenceCents: -3_500, compareCents: null, savingsCents: null, sentBy: "head@example.com", personName: "Sam" });
    expect(report.months.map((m) => m.month)).toEqual(["2026-12", "2026-11"]);
    expect(report.totals).toMatchObject({ orders: 2, points: 1500, pointsValueCents: 15_000, actualPaidCents: 17_495, differenceCents: -2_495, comparedOrders: 1, compareCents: 27_500, savingsCents: 13_505 });

    const csv = spendReportCsv(report, "Asia/Hebron");
    const [head, ...lines] = csv.trim().split("\n");
    expect(head).toBe(SPEND_COLUMNS.join(","));
    expect(lines).toHaveLength(2);
    expect(csv).toContain("JBL Charge 6,Pat Example,,A1,1500,150,139.95,10.05,275,135.05");
    expect(csv).toContain("Direct gift,YETI Rambler,Sam,head@example.com,A2,0,0,35,-35,,");
  });

  it("the page and the CSV come from the store, with no addresses; members get 403", async () => {
    await send({ addressMode: "enter", ...ADDRESS });
    const gift = ctx.store.directGifts[0]!;
    await actions.recordOrderAction({ ok: false, message: "" }, form({ id: gift.id, kind: "direct", orderNumber: "A-77", actualPaid: "129.00" }));
    const page = await html(ReportsPage());
    expect(page).toContain("Spend report");
    expect(page).toContain("Portable speaker");
    expect(page).toContain("$275.00");
    expect(page).toContain("$146.00");
    const res = await exportSpend();
    const csv = await res.text();
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(csv).toContain("Portable speaker");
    for (const secret of ["9 Example Lane", "00009", "555 0109"]) expect(csv).not.toContain(secret);
    ctx.user = { id: "u-alice", email: ALICE_EMAIL, emailVerified: true };
    expect((await exportSpend()).status).toBe(403);
  });
});
