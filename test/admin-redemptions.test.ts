import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { REDEMPTION_STATUSES, statusLabel } from "@/lib/points/redemptions";
import { inFilter, needsAttention, parseQueueFilter, primaryAction, queueStage } from "@/lib/redemptions/queue";
import { alreadyHandledText, deciderText } from "@/lib/redemptions/notify";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: new FakeSlackClient() }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => new FakeSlackClient(),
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

const { default: ListPage } = await import("@/app/admin/redemptions/page");
const { default: DetailPage } = await import("@/app/admin/redemptions/[id]/page");

const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const MEMBER: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };

const list = async (status?: string) => renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve(status ? { status } : {}) }));
const detail = async (id: string) => renderToStaticMarkup(await DetailPage({ params: Promise.resolve({ id }) }));
const rows = (html: string) => (html.match(/<tbody role="rowgroup">([\s\S]*)<\/tbody>/)?.[1] ?? "").split('<tr role="row">').slice(1);
const byStatus = (status: RedemptionStatus) => ctx.store.redemptions.find((r) => r.status === status)!;

/** A bare redemption for the pure functions. */
const R = (over: Partial<Redemption>): Redemption =>
  ({ id: "r", status: "requested", provider: "manual", providerStatus: null, providerRef: null, denominationId: null, ...over }) as Redemption;
const CUSTOM = { type: "custom", denominations: [] } as unknown as Prize;
const CARD = { type: "gift_card", denominations: [{ id: "d1", tremendousProductId: "FAKE1" }, { id: "d2", tremendousProductId: null }] } as unknown as Prize;
const manual = { vendor: null, prize: CUSTOM, denominationId: null };
const tremendous = (denominationId = "d1") => ({ vendor: "Tremendous", prize: CARD, denominationId });

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.user = ADMIN;
});

describe("queue stages and the one next step (pure)", () => {
  it("sorts every status into Needs action, In progress or Done", () => {
    expect(queueStage(R({ status: "requested" }))).toBe("needs-action");
    expect(queueStage(R({ status: "approved" }))).toBe("needs-action");
    expect(queueStage(R({ status: "approved", provider: "tremendous", providerStatus: "failed" }))).toBe("needs-action");
    expect(queueStage(R({ status: "approved", provider: "tremendous", providerStatus: "pending" }))).toBe("in-progress");
    expect(queueStage(R({ status: "ordered" }))).toBe("in-progress");
    expect(queueStage(R({ status: "shipped" }))).toBe("in-progress");
    // A gift card link that didn't reach them needs an admin.
    expect(queueStage(R({ status: "shipped", provider: "tremendous", providerStatus: "placed" }))).toBe("needs-action");
    expect(queueStage(R({ status: "delivered" }))).toBe("done");
    expect(queueStage(R({ status: "declined" }))).toBe("done");
  });

  it("offers one button per row, or says why not", () => {
    expect(primaryAction(R({ status: "requested" }), manual)).toEqual({ kind: "transition", to: "approved", label: "Approve" });
    // A custom prize or donation: one "Mark redeemed" step, with the manual note.
    expect(primaryAction(R({ status: "approved" }), manual)).toEqual({ kind: "redeem", label: "Mark redeemed", note: "This needs to be done manually." });
    expect(primaryAction(R({ status: "approved", denominationId: "d1" }), tremendous())).toMatchObject({ to: "ordered", label: "Order with Tremendous" });
    expect(primaryAction(R({ status: "approved", provider: "tremendous", providerStatus: "failed" }), tremendous())).toMatchObject({ label: "Retry with Tremendous" });
    expect(primaryAction(R({ status: "approved", provider: "tremendous", providerStatus: "pending" }), tremendous())).toEqual({ kind: "check-vendor", label: "Check Tremendous" });
    // Older custom requests already marked ordered (or shipped) finish with the same step.
    expect(primaryAction(R({ status: "ordered" }), manual)).toMatchObject({ kind: "redeem", label: "Mark redeemed" });
    expect(primaryAction(R({ status: "shipped" }), manual)).toMatchObject({ kind: "redeem", label: "Mark redeemed" });
    expect(primaryAction(R({ status: "ordered" }), { vendor: null, prize: undefined, denominationId: null })).toMatchObject({ to: "shipped", label: "Mark shipped" });
    expect(primaryAction(R({ status: "shipped", provider: "tremendous", providerStatus: "placed" }), tremendous())).toEqual({ kind: "send-link", label: "Send the link" });
    for (const status of ["delivered", "declined"] as const) expect(primaryAction(R({ status }), manual)).toBeNull();

    // Needs a decision or more input: no button, a reason, and the page has the rest.
    const cardManual = { vendor: null, prize: CARD, denominationId: "d1" };
    expect(primaryAction(R({ status: "ordered" }), cardManual)).toBeNull();
    expect(needsAttention(R({ status: "ordered" }), cardManual)).toBe("Add the gift card code");
    const failed = R({ status: "approved", provider: "tremendous", providerStatus: "failed", providerRef: "ORDER-1" });
    expect(primaryAction(failed, tremendous())).toBeNull();
    expect(needsAttention(failed, tremendous())).toBe("Tremendous order didn't go through");
    const SHIRT = { type: "apparel", denominations: [] } as unknown as Prize;
    const shirt = { vendor: null, prize: SHIRT, denominationId: null };
    expect(primaryAction(R({ status: "ordered" }), shirt)).toBeNull();
    expect(needsAttention(R({ status: "ordered" }), shirt)).toBe("Add the tracking link");
    const premium = { ...shirt, prize: { ...shirt.prize, type: "premium_gift" as const } };
    expect(needsAttention(R({ status: "approved" }), premium)).toBe("Order gift");
    expect(needsAttention(R({ status: "ordered" }), premium)).toBe("Add tracking");
    // Apparel is unchanged: Mark ordered (no manual note), then shipped with tracking, then delivered.
    expect(primaryAction(R({ status: "approved" }), shirt)).toEqual({ kind: "transition", to: "ordered", label: "Mark ordered" });
    expect(primaryAction(R({ status: "shipped" }), shirt)).toEqual({ kind: "transition", to: "delivered", label: "Mark delivered" });
    // A gift card bought by hand (Tremendous off) keeps Mark ordered, with the manual note.
    expect(primaryAction(R({ status: "approved", denominationId: "d1" }), cardManual)).toEqual({
      kind: "transition",
      to: "ordered",
      label: "Mark ordered",
      note: "This needs to be done manually.",
    });
    expect(primaryAction(R({ status: "approved", denominationId: "d2" }), tremendous("d2"))).toBeNull();
    expect(needsAttention(R({ status: "approved", denominationId: "d2" }), tremendous("d2"))).toBe("Needs its gift card picked before ordering");
  });

  it("reads the tab from the link (older ?status=open and single statuses still work)", () => {
    expect(parseQueueFilter(undefined)).toBe("needs-action");
    expect(parseQueueFilter("open")).toBe("needs-action");
    expect(parseQueueFilter("done")).toBe("done");
    expect(parseQueueFilter("shipped")).toBe("shipped");
    expect(parseQueueFilter("nonsense")).toBe("needs-action");
    expect(inFilter(R({ status: "shipped" }), "shipped")).toBe(true);
    expect(inFilter(R({ status: "shipped" }), "all")).toBe(true);
  });
});

describe("Admin > Redemptions list", () => {
  it("loads just open requests and a closed count on both working tabs without fetching the directory or catalogue", async () => {
    const read = vi.spyOn(ctx.store, "listRequestRows");
    const count = vi.spyOn(ctx.store, "countRedemptions");
    const people = vi.spyOn(ctx.store, "listPeople");
    const prizes = vi.spyOn(ctx.store, "listPrizes");
    const all = vi.spyOn(ctx.store, "listRedemptions");
    const closed = ctx.store.redemptions.filter((r) => queueStage(r) === "done").length;
    for (const tab of ["needs-action", "in-progress"]) {
      const html = await list(tab);
      expect(read).toHaveBeenLastCalledWith(["requested", "approved", "ordered", "shipped"]);
      expect(count).toHaveBeenLastCalledWith(["delivered", "declined", "cancelled"]);
      expect(html).toContain(`Done <span>${closed}</span>`);
      expect(html).toContain(`All <span>${ctx.store.redemptions.length}</span>`);
    }
    expect(people).not.toHaveBeenCalled();
    expect(prizes).not.toHaveBeenCalled();
    expect(all).not.toHaveBeenCalled();
  });

  it("keeps the Done and legacy status tabs scoped and the totals accurate, without private request details", async () => {
    const read = vi.spyOn(ctx.store, "listRequestRows");
    const done = await list("done");
    expect(read).toHaveBeenLastCalledWith(["delivered", "declined", "cancelled"]);
    const requested = await list("requested");
    expect(read).toHaveBeenLastCalledWith(["requested"]);
    for (const html of [done, requested]) {
      expect(html).toContain(`All <span>${ctx.store.redemptions.length}</span>`);
      expect(html).toContain(`Needs action <span>${ctx.store.redemptions.filter((r) => queueStage(r) === "needs-action").length}</span>`);
    }
    for (const { redemption } of await ctx.store.listRequestRows()) {
      for (const key of ["shipping", "adminNote", "requestKey", "trackingUrl"]) expect(redemption).not.toHaveProperty(key);
    }
  });

  it("opens on Needs action, with a count on every tab", async () => {
    const html = await list();
    expect(html).toMatch(/class="chip selected" aria-current="page"[^>]*>Needs action <span>\d+<\/span>/);
    for (const label of ["In progress", "Done", "All"]) expect(html).toMatch(new RegExp(`>${label} <span>\\d+</span>`));
    const expected = ctx.store.redemptions.filter((r) => queueStage(r) === "needs-action").length;
    expect(rows(html)).toHaveLength(expected);
  });

  it("shows one simple row per request: person, prize, points, status, date and its next step", async () => {
    const r = byStatus("requested");
    const person = ctx.store.people.find((p) => p.id === r.personId)!;
    const row = rows(await list()).find((x) => x.includes(`/admin/redemptions/${r.id}`))!;
    expect(row).toContain(person.realName ?? person.displayName);
    expect(row).toContain(r.prizeName);
    expect(row).toContain(`${r.points.toLocaleString("en-US")} pts`);
    expect(row).toContain("status-requested");
    expect(row).toContain(">Approve</button>");
    // Exactly one button: decline and the rest are on the request's page.
    expect(row.match(/<button/g)).toHaveLength(1);
    expect(row).not.toContain("Decline");
  });

  it("Done lists delivered and declined requests, with nothing to press", async () => {
    const done = rows(await list("done"));
    expect(done.length).toBe(ctx.store.redemptions.filter((r) => r.status === "delivered" || r.status === "declined").length);
    for (const row of done) expect(row).not.toContain("<button");
  });

  it("In progress and All filter as labeled", async () => {
    expect(rows(await list("in-progress")).length).toBe(ctx.store.redemptions.filter((r) => queueStage(r) === "in-progress").length);
    expect(rows(await list("all")).length).toBe(ctx.store.redemptions.length);
  });

  it("is admins only", async () => {
    ctx.user = MEMBER;
    await expect(list()).rejects.toThrow();
  });
});

describe("one redemption's page", () => {
  it("has every action for its state, with the details and history", async () => {
    const requested = await detail(byStatus("requested").id);
    expect(requested).toContain(">Approve</button>");
    expect(requested).toContain(">Decline (return points)</button>");
    expect(requested).toContain('name="note"');
    expect(requested).toContain("Points held:");
    expect(requested).toContain('href="/admin/redemptions"');

    // The seed's approved request is a team lunch (a custom prize): Mark redeemed, done by hand.
    const approved = await detail(byStatus("approved").id);
    expect(approved).toMatch(/>Mark redeemed \(spends \d+ pts\)<\/button><\/div><\/form><p class="manual-note">This needs to be done manually\.<\/p>/);
    expect(approved).not.toContain("Mark ordered");
    expect(approved).toContain(">Decline (return points)</button>");

    const shipped = await detail(byStatus("shipped").id);
    expect(shipped).toContain(">Mark delivered</button>");
    expect(shipped).toContain("can&#x27;t be declined");

    const declined = byStatus("declined");
    const page = await detail(declined.id);
    expect(page).toContain("Nothing left to do: it was declined and the points went back.");
    expect(page).toContain("Points returned:");
  });

  it("asks for a code when a hand-bought gift card is ordered", async () => {
    const card = ctx.store.prizes.find((p) => p.type === "gift_card")!;
    await ctx.store.adjustPoints({ personId: ctx.store.people[0]!.id, amount: 1000, reason: "test credit", actor: ADMIN.email! });
    const r = await ctx.store.requestRedemption({ personId: ctx.store.people[0]!.id, prizeId: card.id, denominationId: card.denominations[0]!.id, variantId: null, shipping: null });
    await ctx.store.transitionRedemption({ redemptionId: r.id, to: "approved", actor: ADMIN.email! });
    await ctx.store.transitionRedemption({ redemptionId: r.id, to: "ordered", actor: ADMIN.email! });
    const html = await detail(r.id);
    expect(html).toContain('name="giftCardCode"');
    expect(html).toContain(">Send the code</button>");
    const row = rows(await list("all")).find((x) => x.includes(r.id))!;
    expect(row).toContain("Add the gift card code");
    expect(row).not.toContain("<button");
  });

  it("every status has a page; an unknown id is not found; members can't open it", async () => {
    for (const status of REDEMPTION_STATUSES) {
      const r = ctx.store.redemptions.find((x) => x.status === status);
      if (r) expect(await detail(r.id)).toContain(`status-${status}`);
    }
    await expect(detail("missing")).rejects.toThrow("NOT_FOUND");
    await expect(detail("00000000-0000-4000-8000-000000000000")).rejects.toThrow("NOT_FOUND");
    ctx.user = MEMBER;
    await expect(detail(byStatus("requested").id)).rejects.toThrow();
  });
});

describe("Requests and approval provenance", () => {
  it("attributes similar-looking human and system actors consistently in Slack and stale actions", () => {
    const approved = byStatus("approved");
    const person = { ...approved, decidedBy: "auto-approve-team@example.com" };
    expect(deciderText(person, null)).toBe("by auto-approve-team@example.com");
    expect(alreadyHandledText(person, { displayName: "Test Admin", realName: null })).toBe("Already approved by Test Admin.");
    const system = { ...approved, decidedBy: "auto-approve" };
    expect(deciderText(system, null)).toBe("automatically");
    expect(alreadyHandledText(system, null)).toBe("Already approved automatically.");
  });

  it("explains who orders gift cards and how the recipient gets the link", async () => {
    vi.stubEnv("KUDOS_TREMENDOUS_ENABLED", "1");
    try {
      ctx.store.settings.redemptionApprovalMode = "auto_notify";
      expect(await list()).toContain("Kudos orders gift cards through Tremendous and sends the links by Slack DM.");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("separates today's mode from actual approvals without changing a request on read", async () => {
    const approved = byStatus("approved");
    const waiting = byStatus("requested");
    approved.decidedBy = "auto-approve";
    ctx.store.settings.redemptionApprovalMode = "manual";
    const before = structuredClone(ctx.store.redemptions);
    const page = await list();
    expect(page).toContain("Manual approval");
    const row = rows(page).find((r) => r.includes(approved.id))!;
    expect(row).toContain(">Auto-approved</span>");
    expect(statusLabel(approved, "approved")).toBe("Approved");
    expect(statusLabel(approved, "approved", true)).toBe("Auto-approved");
    expect(row).toContain('class="visually-hidden"> for ');
    expect(row.match(/class="row-link"/g)).toHaveLength(1);
    expect(row).not.toContain("Details →");
    expect(await detail(approved.id)).toContain("Auto-approved when requested");
    await detail(waiting.id);
    expect(ctx.store.redemptions).toEqual(before);

    expect(statusLabel({ ...approved, decidedBy: "auto-approve-team@example.com" }, "approved", true)).toBe("Approved");
    approved.decidedBy = "e2e-admin@example.com";
    for (const mode of ["auto_notify", "auto_silent"] as const) {
      ctx.store.settings.redemptionApprovalMode = mode;
      const auto = await list();
      expect(auto).toContain("Auto-approval is on");
      expect(auto).toContain("mark custom prizes and donations redeemed when fulfilled");
      expect(rows(auto).find((r) => r.includes(approved.id))).toContain(">Approved</span>");
      expect(await detail(waiting.id)).toContain(">Requested</span>");
      expect(waiting.status).toBe("requested");
    }
  });
});
