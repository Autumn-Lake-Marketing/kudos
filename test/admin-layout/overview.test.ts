import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Redemption } from "@/lib/domain/types";
import { needsAction } from "@/lib/redemptions/queue";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { renderHtml } from "../render";

// Admin → Overview (step 4): the Requests inbox, the other queues and quick links; admins only.

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getPointsWriter: async () => ctx.store, getAdminDeps: async () => ({ store: ctx.store }), getNotificationSlack: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/overview",
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const overview = await import("@/app/admin/overview/page");
const OverviewPage = overview.default;

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const MAYA: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
const NOW = new Date();

function request(over: Partial<Redemption>): Redemption {
  const base = ctx.store.redemptions[0]!;
  return { ...base, id: `mem-ov-${Math.random().toString(36).slice(2, 10)}`, status: "requested", provider: "manual", providerStatus: null, providerRef: null, trackingUrl: null, ...over };
}

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW);
  const shelf = premiumShelfRows({ published: ["jbl-charge-6"] });
  ctx.store.prizes.push(...shelf.prizes);
  ctx.user = OWNER;
});

describe("Admin → Overview", () => {
  it("is titled Overview (the tab reads Kudos – Admin · Overview)", () => {
    expect(overview.metadata).toEqual({ title: "Overview" });
  });

  it("the Requests inbox: how many need action, the 5 oldest (person, reward, points, requested, next step), See all, waiting for approval", async () => {
    // Four more, waiting longer than anything in the fake data.
    for (const days of [9, 7, 30, 12]) ctx.store.redemptions.push(request({ requestedAt: new Date(NOW.getTime() - days * 86_400_000) }));
    const waiting = needsAction(ctx.store.redemptions).sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
    expect(waiting.length).toBeGreaterThan(5);
    const html = await renderHtml(OverviewPage());
    expect(html).toContain("<h1>Overview</h1>");
    expect(html).toContain(`<strong class="overview-count">${waiting.length}</strong> requests need action; the 5 oldest:`);
    const rows = [...html.matchAll(/<a href="\/admin\/redemptions\/([^"]+)">([^<]*)<\/a>/g)];
    expect(rows.map((m) => m[1])).toEqual(waiting.slice(0, 5).map((r) => r.id));
    for (const r of waiting.slice(0, 5)) {
      const person = await ctx.store.getPerson(r.personId);
      expect(html).toContain(`<strong>${person!.realName ?? person!.displayName}</strong>`);
      expect(html).toContain(`${r.points.toLocaleString("en-US")} pts`);
    }
    // The next step in words (the first is approve: the oldest wait for an admin).
    expect(rows.every((m) => m[2]!.endsWith(" →"))).toBe(true);
    expect(html).toContain('href="/admin/redemptions?status=needs-action">See all requests</a>');
    const approval = ctx.store.redemptions.filter((r) => r.status === "requested").length;
    expect(html).toContain(`<a href="/admin/approvals">${approval} waiting for approval →</a>`);
  });

  it("the queues: Order queue (to order), Challenge claims (submitted), QR inbox (pending), with All caught up at 0; quick links", async () => {
    const html = await renderHtml(OverviewPage());
    for (const [title, href] of [
      ["Order queue", "/admin/rewards/orders"],
      ["Challenge claims", "/admin/recognition/claims"],
      ["QR inbox", "/admin/recognition/qr-inbox"],
    ]) {
      expect(html, title).toContain(`>${title}</h2>`);
      expect(html, title).toContain(`href="${href}"`);
    }
    for (const [label, href] of [
      ["People", "/admin/people"],
      ["Rewards catalogue", "/admin/prizes"],
      ["Analytics", "/admin"],
      ["Settings", "/admin/settings"],
    ]) {
      expect(html, label).toContain(`<a href="${href}">${label}</a>`);
    }
    // Nothing waiting in the fake data's claims and QR notes: all caught up.
    expect([...html.matchAll(/All caught up/g)].length).toBeGreaterThanOrEqual(1);
  });

  it("counts what's waiting in each queue", async () => {
    const jbl = ctx.store.prizes.find((p) => p.name.includes("JBL"))!;
    ctx.store.redemptions.push(request({ prizeId: jbl.id, prizeName: jbl.name, status: "approved", approvedAt: NOW }), request({ prizeId: jbl.id, prizeName: jbl.name, status: "approved", approvedAt: NOW }));
    const html = await renderHtml(OverviewPage());
    const orders = html.slice(html.indexOf(">Order queue</h2>"));
    expect(orders).toMatch(/^>Order queue<\/h2><p><strong class="overview-count">2<\/strong> gifts to order<\/p>/);
  });

  it("nothing waiting: All caught up, no rows, no approvals line", async () => {
    ctx.store.redemptions = ctx.store.redemptions.filter((r) => r.status === "delivered" || r.status === "declined" || r.status === "cancelled");
    const html = await renderHtml(OverviewPage());
    expect(html).toContain("No requests need action. All caught up 🎉");
    expect(html).not.toContain("waiting for approval");
    expect(html).not.toContain("<table");
  });

  it("a count that can't be read shows 0 (the rest of the page still renders)", async () => {
    vi.spyOn(ctx.store, "listChallengeClaims").mockRejectedValue(new Error("relation does not exist"));
    vi.spyOn(ctx.store, "listQrRecognitions").mockRejectedValue(new Error("relation does not exist"));
    vi.spyOn(ctx.store, "listDirectGifts").mockRejectedValue(new Error("relation does not exist"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const html = await renderHtml(OverviewPage());
    expect(html).toContain("requests need action");
    for (const title of ["Order queue", "Challenge claims", "QR inbox"]) expect(html.slice(html.indexOf(`>${title}</h2>`)).slice(0, 200), title).toContain("All caught up");
    // Only the error's name is logged.
    expect(quiet.mock.calls.flat().join(" ")).not.toContain("relation does not exist");
    quiet.mockRestore();
  });

  it("members are sent away (admins only)", async () => {
    ctx.user = MAYA;
    await expect(OverviewPage()).rejects.toThrow("REDIRECT:/not-allowed?reason=admin");
    ctx.user = null;
    await expect(OverviewPage()).rejects.toThrow("REDIRECT:/login?next=%2Fadmin%2Foverview");
  });
});
