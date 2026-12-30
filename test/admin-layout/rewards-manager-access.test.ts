import { DELIVERY } from "../delivery";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authorizeAdmin, authorizeFulfilment, isAdminAccess, type SessionUser } from "@/lib/auth/authorize";
import { isFulfilmentPath } from "@/lib/auth/fulfilment-paths";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole, Person } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { renderHtml } from "../render";

// The Rewards manager role (step 8): Requests, Approvals, the Order queue, Overview, their actions
// and the requests CSV, and nothing else in Kudos admin.

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  path: "/admin/overview" as string | null,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  getQrStore: () => ctx.store,
  getCoachStore: () => ctx.store,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(ctx.path === null ? {} : { "x-kudos-path": ctx.path }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => ctx.path,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const NOT_ALLOWED = "REDIRECT:/not-allowed?reason=admin";
const NOW = new Date();
const APP = path.resolve(import.meta.dirname, "..", "..", "src", "app", "admin");

const { default: AdminLayout } = await import("@/app/admin/layout");
const { default: OverviewPage } = await import("@/app/admin/overview/page");
const { default: RedemptionsPage } = await import("@/app/admin/redemptions/page");
const { default: RedemptionPage } = await import("@/app/admin/redemptions/[id]/page");
const { default: ApprovalsPage } = await import("@/app/admin/approvals/page");
const { default: OrderQueuePage } = await import("@/app/admin/rewards/orders/page");
const exportRedemptions = await import("@/app/admin/export/redemptions/route");
const pointsActions = await import("@/app/admin/points-actions");
const rewardsActions = await import("@/app/admin/rewards/actions");
const adminActions = await import("@/app/admin/actions");
const overviewActions = await import("@/app/admin/overview/actions");
const { Header } = await import("@/components/Header");

const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true });
let manager: Person;
let member: Person;
let head: Person;
let boss: Person;

function setRole(p: Person, role: KudosRole) {
  ctx.store.giving.set(p.id, { personId: p.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role });
}
function form(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}
const html = (page: Promise<React.ReactNode>) => renderHtml(page);

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW);
  const shelf = premiumShelfRows({ published: ["jbl-charge-6"] });
  ctx.store.prizes.push(...shelf.prizes);
  for (const s of shelf.sourcing) ctx.store.sourcing.set(s.prizeId, s);
  ctx.slack = new FakeSlackClient();
  const people = ctx.store.people.filter((p) => p.email && p.isActive && !p.isGuest && !p.isBot && !PLACEHOLDER_OWNER_EMAILS.includes(p.email));
  [manager, member, head, boss] = [people[0]!, people[1]!, people[2]!, people[3]!];
  setRole(manager, "rewards_manager");
  setRole(head, "admin");
  setRole(boss, "super_admin");
  ctx.user = as(manager.email!);
  ctx.path = "/admin/overview";
});

describe("the access rule (pure)", () => {
  const user = as("rm@example.com");

  it("a counted rewards manager may handle requests; admins as before; nobody else", () => {
    expect(authorizeFulfilment(user, { role: "rewards_manager" })).toEqual({ ok: true, user: { ...user, access: "rewards_manager" } });
    for (const role of ["admin", "super_admin"] as const) expect(authorizeFulfilment(user, { role })).toEqual(authorizeAdmin(user, { role }));
    expect(authorizeFulfilment(as(PLACEHOLDER_OWNER_EMAILS[0]!), { owner: true })).toMatchObject({ ok: true, user: { access: "owner" } });
    expect(authorizeFulfilment(as(PLACEHOLDER_OWNER_EMAILS[0]!), { owner: true, role: "rewards_manager" })).toMatchObject({ ok: true, user: { access: "owner" } });
    expect(authorizeFulfilment(user, { role: "member" })).toEqual({ ok: false, reason: "not_allowlisted" });
    expect(authorizeFulfilment(user)).toEqual({ ok: false, reason: "not_allowlisted" });
    // The same sign-in checks first.
    expect(authorizeFulfilment(null, { role: "rewards_manager" })).toEqual({ ok: false, reason: "signed_out" });
    expect(authorizeFulfilment({ ...user, emailVerified: false }, { role: "rewards_manager" })).toEqual({ ok: false, reason: "unverified_email" });
    expect(authorizeFulfilment({ ...user, signInMethod: "other" }, { role: "rewards_manager" })).toEqual({ ok: false, reason: "not_slack" });
    // Never an admin.
    expect(authorizeAdmin(user, { role: "rewards_manager" })).toEqual({ ok: false, reason: "not_allowlisted" });
    expect(isAdminAccess("rewards_manager")).toBe(false);
    for (const a of ["owner", "super_admin", "admin"] as const) expect(isAdminAccess(a)).toBe(true);
  });

  it("the pages a rewards manager may open", () => {
    for (const p of ["/admin/overview", "/admin/redemptions", "/admin/redemptions/", "/admin/redemptions/8c2f0d4e-1b2a-4c3d-9e8f-0a1b2c3d4e5f", "/admin/redemptions/mem-r1", "/admin/approvals", "/admin/rewards/orders"]) {
      expect(isFulfilmentPath(p), p).toBe(true);
    }
    for (const p of [null, "", "/admin", "/admin/people", "/admin/prizes", "/admin/rewards", "/admin/rewards/orders/x", "/admin/rewards/direct-gifts", "/admin/redemptions/a/b", "/admin/redemptions/..%2Fpeople", "/admin/overviews", "/admin/settings", "/admin/export/redemptions"]) {
      expect(isFulfilmentPath(p), String(p)).toBe(false);
    }
  });
});

describe("a rewards manager gets the request pages and the Order queue", () => {
  it("Overview: the Requests inbox, the Order queue and their notification settings only", async () => {
    const page = await html(OverviewPage());
    expect(page).toContain("<h1>Overview</h1>");
    expect(page).toContain('id="inbox-title">Requests</h2>');
    expect(page).toContain(">Order queue</h2>");
    expect(page).toContain(">Request notifications</h2>");
    for (const hidden of [">Challenge claims</h2>", ">QR inbox</h2>", ">Quick links</h2>", 'href="/admin/people"', 'href="/admin/settings"']) expect(page, hidden).not.toContain(hidden);
  });

  it("Requests, a request (no Edit the prize), Approvals and the Order queue (no Cancel, no direct gifts list)", async () => {
    expect(await html(RedemptionsPage({ searchParams: Promise.resolve({}) }))).toContain("<h1>Redemptions</h1>");
    const r = ctx.store.redemptions.find((x) => x.status === "requested")!;
    const detail = await html(RedemptionPage({ params: Promise.resolve({ id: r.id }) }));
    expect(detail).toContain(r.prizeName);
    expect(detail).not.toContain("Edit the prize");
    expect(await html(ApprovalsPage())).toContain("<h1>Approvals</h1>");
    const jbl = ctx.store.prizes.find((p) => p.name.includes("JBL"))!;
    const gift = await ctx.store.createDirectGift({ personId: member.id, prizeId: jbl.id, shipping: null, note: null, actor: "x@example.com", actorPersonId: null, requestKey: "k".repeat(20) });
    expect(gift.gift.status).toBe("awaiting_address");
    const queue = await html(OrderQueuePage({ searchParams: Promise.resolve({ stage: "awaiting_address" }) }));
    expect(queue).toContain("<h1>Order queue</h1>");
    expect(queue).toContain("Waiting for them to confirm their address in Slack.");
    expect(queue).not.toContain("Cancel this gift");
    expect(queue).not.toContain('href="/admin/rewards/direct-gifts"');
    // An admin still gets both.
    ctx.user = as(head.email!);
    const adminQueue = await html(OrderQueuePage({ searchParams: Promise.resolve({ stage: "awaiting_address" }) }));
    expect(adminQueue).toContain("Cancel this gift");
    expect(adminQueue).toContain('href="/admin/rewards/direct-gifts"');
    const adminDetail = await html(RedemptionPage({ params: Promise.resolve({ id: r.id }) }));
    expect(adminDetail).toContain("Edit the prize");
  });

  it("a request's page never points them at admin-only pages (the prize editor, points adjustments)", async () => {
    const { RedemptionActions } = await import("@/components/admin/RedemptionActions");
    const card = ctx.store.prizes.find((p) => p.type === "gift_card" && p.denominations.length > 0)!;
    const denom = card.denominations[0]!;
    denom.tremendousProductId = null;
    const base = ctx.store.redemptions[0]!;
    const approved = { ...base, prizeId: card.id, denominationId: denom.id, status: "approved" as const, provider: "tremendous" as const, providerStatus: null, providerRef: null, tremendousProductId: null };
    const props = { r: approved, prize: card, vendor: { name: "Tremendous" }, linkBlocker: null };
    const forAdmin = await html(Promise.resolve(RedemptionActions(props)));
    expect(forAdmin).toContain(`href="/admin/prizes/${card.id}"`);
    const forManager = await html(Promise.resolve(RedemptionActions({ ...props, admin: false })));
    expect(forManager).not.toContain("/admin/prizes/");
    expect(forManager).toContain("An admin has to pick its gift card from the catalog before ordering.");
    // A hand-delivered reward that's already ordered: no "use a points adjustment" (super admins only).
    const lunch = ctx.store.prizes.find((p) => p.type === "custom")!;
    const ordered = { ...base, prizeId: lunch.id, denominationId: null, status: "ordered" as const, provider: "manual" as const, providerStatus: null };
    const manager = await html(Promise.resolve(RedemptionActions({ r: ordered, prize: lunch, vendor: null, linkBlocker: null, admin: false })));
    expect(manager).not.toContain("Use a points adjustment");
    expect(manager).toContain("ask a super admin for a points adjustment");
  });

  it("the admin layout lets them through only on those pages, with no Admin section", async () => {
    for (const p of ["/admin/overview", "/admin/redemptions", "/admin/approvals", "/admin/rewards/orders", "/admin/redemptions/r1"]) {
      ctx.path = p;
      const layout = await html(AdminLayout({ children: null }));
      expect(layout, p).not.toContain('aria-label="Admin"');
      expect(layout, p).toContain('href="/admin/redemptions?status=needs-action"');
      expect(layout, p).toContain('href="/admin/rewards/orders"');
      expect(layout, p).toContain('href="/admin/overview"');
    }
    for (const p of ["/admin", "/admin/people", "/admin/prizes", "/admin/rewards/direct-gifts", "/admin/settings", "/admin/points", null]) {
      ctx.path = p;
      await expect(AdminLayout({ children: null }), String(p)).rejects.toThrow(NOT_ALLOWED);
    }
  });

  it("their actions work: approve a request, order a gift, mark redeemed", async () => {
    const waiting = ctx.store.redemptions.find((x) => x.status === "requested")!;
    const approved = await pointsActions.transitionRedemptionAction(null, form({ id: waiting.id, to: "approved" }));
    expect(approved).toMatchObject({ ok: true });
    expect((await ctx.store.getRedemption(waiting.id))!.status).toBe("approved");
    expect((await ctx.store.getRedemption(waiting.id))!.decidedBy).toBe(manager.email);
    // The Order queue: a premium gift they order and ship.
    const jbl = ctx.store.prizes.find((p) => p.type === "premium_gift" && p.isPublished && !p.isArchived)!;
    await ctx.store.adjustPoints({ personId: member.id, amount: (jbl.pointCost ?? 1000) * 2, reason: "test balance", actor: "test" });
    const gift = await ctx.store.requestRedemption({ personId: member.id, prizeId: jbl.id, denominationId: null, variantId: null, shipping: DELIVERY });
    await ctx.store.actOnRedemption({ redemptionId: gift.id, action: "approve", actor: "hd.head@example.com" });
    expect(await rewardsActions.claimOrderAction(null, form({ id: gift.id }))).toMatchObject({ ok: true });
    expect(await rewardsActions.recordOrderAction(null, form({ id: gift.id, retailer: "Example Shop", orderNumber: "ORD-77", actualPaid: "41.50" }))).toMatchObject({ ok: true });
    expect((await ctx.store.getRedemption(gift.id))!.status).toBe("ordered");
    expect(await rewardsActions.shipOrderAction(null, form({ id: gift.id, trackingNumber: "1Z999", trackingCarrier: "UPS" }))).toMatchObject({ ok: true });
    expect((await ctx.store.getRedemption(gift.id))!.status).toBe("shipped");
    // Sending or cancelling a direct gift stays with admins.
    await expect(rewardsActions.sendDirectGiftAction(null, form({ requestKey: "k".repeat(20), personId: member.id, prizeId: jbl.id }))).rejects.toThrow(/Admin access required/);
    await expect(rewardsActions.cancelDirectGiftAction(null, form({ id: "x" }))).rejects.toThrow(/Admin access required/);
  });

  it("the requests CSV: 200 for them, 403 for a member", async () => {
    const res = await exportRedemptions.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    ctx.user = as(member.email!);
    expect((await exportRedemptions.GET()).status).toBe(403);
  });
});

/** Every page.tsx under src/app/admin, as its route. */
function adminPages(dir = APP, route = "/admin"): { file: string; route: string }[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return adminPages(full, `${route}/${name}`);
    return name === "page.tsx" ? [{ file: full, route }] : [];
  });
}

const FULFILMENT_ROUTES = ["/admin/overview", "/admin/redemptions", "/admin/redemptions/[id]", "/admin/approvals", "/admin/rewards/orders"];
/** Old addresses that only redirect (no data, no guard needed): /admin/templates, /admin/values. */
const REDIRECT_ONLY = ["/admin/templates", "/admin/values"];

describe("…and is refused everywhere else in admin", () => {
  it("every other admin page sends them to Admins only", async () => {
    const pages = adminPages().filter((p) => !FULFILMENT_ROUTES.includes(p.route) && !REDIRECT_ONLY.includes(p.route));
    expect(pages.length).toBeGreaterThan(35);
    for (const p of pages) {
      const mod = (await import(p.file)) as { default: (props: unknown) => Promise<unknown> };
      const props = { params: Promise.resolve({ id: "8c2f0d4e-1b2a-4c3d-9e8f-0a1b2c3d4e5f", roundId: "x" }), searchParams: Promise.resolve({}) };
      await expect(mod.default(props), p.route).rejects.toThrow(NOT_ALLOWED);
    }
    // The fulfilment pages are the only ones they reach.
    expect(adminPages().filter((p) => FULFILMENT_ROUTES.includes(p.route)).map((p) => p.route).sort()).toEqual([...FULFILMENT_ROUTES].sort());
  });

  it("every other admin action throws before doing anything; theirs don't", async () => {
    const allowed = new Set([
      "transitionRedemptionAction",
      "checkVendorOrderAction",
      "sendGiftCardLinkAction",
      "redeemRedemptionAction",
      "claimOrderAction",
      "releaseOrderAction",
      "recordOrderAction",
      "shipOrderAction",
      "deliveredOrderAction",
      "retryOrderDmAction",
      "replaceStatusLinkAction",
      "saveRequestNotificationsAction",
    ]);
    const files = [
      "points-actions",
      "actions",
      "segments-actions",
      "overview/actions",
      "surveys/actions",
      "rewards/actions",
      "prizes/photo-actions",
      "recognition/gif-actions",
      "recognition/actions",
      "recognition/celebrations/actions",
      "settings/branding/actions",
      "people/groups/actions",
      "recognition/claims/actions",
      "recognition/awards/actions",
      "recognition/challenges/actions",
      "recognition/qr-codes/actions",
      "recognition/qr-inbox/actions",
      "rewards/gift-shelf/import/actions",
      "settings/coach/actions",
      "coach-drafts/actions",
      "special-dates/actions",
    ];
    let refused = 0;
    const before = JSON.stringify({ giving: [...ctx.store.giving.entries()], settings: ctx.store.settings, prizes: ctx.store.prizes.length, tokens: ctx.store.botTokens.length, dates: ctx.store.specialDates.length, drafts: ctx.store.coachDrafts.length });
    for (const file of files) {
      const mod = (await import(`@/app/admin/${file}`)) as Record<string, unknown>;
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        const call = () => (fn as (...a: unknown[]) => Promise<unknown>)(null, form({ id: "x", personId: member.id, role: "admin" }));
        if (allowed.has(name)) {
          await expect(call(), `${file}.${name}`).resolves.toBeDefined();
        } else {
          await expect(call(), `${file}.${name}`).rejects.toThrow(/Admin access required/);
          refused += 1;
        }
      }
    }
    expect(refused).toBeGreaterThan(40);
    expect(JSON.stringify({ giving: [...ctx.store.giving.entries()], settings: ctx.store.settings, prizes: ctx.store.prizes.length, tokens: ctx.store.botTokens.length, dates: ctx.store.specialDates.length, drafts: ctx.store.coachDrafts.length })).toBe(before);
  });

  it("every other admin download answers 403", async () => {
    const id = "8c2f0d4e-1b2a-4c3d-9e8f-0a1b2c3d4e5f";
    // [route file, arguments, how it refuses: 403, or 404 for the QR images (they never say a code exists)]
    const routes: [string, unknown[], number?][] = [
      ["export/route", [new Request("https://kudos.example.com/admin/export?dataset=kudos")]],
      ["export/report/route", [new Request("https://kudos.example.com/admin/export/report")]],
      ["export/spend/route", [new Request("https://kudos.example.com/admin/export/spend")]],
      ["export/ledger/route", [new Request("https://kudos.example.com/admin/export/ledger")]],
      ["surveys/[id]/export/route", [new Request(`https://kudos.example.com/admin/surveys/${id}/export`), { params: Promise.resolve({ id }) }]],
      ["recognition/qr-codes/[id]/qr.png/route", [new Request(`https://kudos.example.com/admin/recognition/qr-codes/${id}/qr.png`), { params: Promise.resolve({ id }) }], 404],
      ["recognition/qr-codes/[id]/qr.svg/route", [new Request(`https://kudos.example.com/admin/recognition/qr-codes/${id}/qr.svg`), { params: Promise.resolve({ id }) }], 404],
    ];
    for (const [file, args, refused = 403] of routes) {
      const mod = (await import(path.join(APP, `${file}.ts`))) as { GET: (...a: unknown[]) => Promise<Response> };
      expect((await mod.GET(...args)).status, file).toBe(refused);
    }
  });
});

describe("only super admins and owners give the role", () => {
  it("a super admin makes someone a rewards manager; an admin, a rewards manager and a member can't", async () => {
    for (const who of [head, manager, member]) {
      ctx.user = as(who.email!);
      await expect(adminActions.setRoleAction(null, form({ personId: member.id, role: "rewards_manager" })), who.displayName).rejects.toThrow(/Admin access required/);
    }
    expect((await ctx.store.getPersonGiving(member.id))?.role ?? "member").toBe("member");
    ctx.user = as(boss.email!);
    const done = await adminActions.setRoleAction(null, form({ personId: member.id, role: "rewards_manager" }));
    expect(done).toMatchObject({ ok: true });
    expect(done!.message).toContain("is now a rewards manager: Requests and the Order queue");
    expect((await ctx.store.getPersonGiving(member.id))?.role).toBe("rewards_manager");
    expect(await adminActions.setRoleAction(null, form({ personId: member.id, role: "rewards_manager" }))).toMatchObject({ ok: true, message: expect.stringContaining("is already a rewards manager") });
    ctx.user = as(PLACEHOLDER_OWNER_EMAILS[0]!);
    expect(await adminActions.setRoleAction(null, form({ personId: member.id, role: "member" }))).toMatchObject({ ok: true });
  });

  it("a guest or someone who left can't be made one", async () => {
    ctx.user = as(boss.email!);
    for (const change of [{ isActive: false }, { isGuest: true }]) {
      Object.assign(member, change);
      expect(await adminActions.setRoleAction(null, form({ personId: member.id, role: "rewards_manager" })), JSON.stringify(change)).toMatchObject({
        ok: false,
        message: expect.stringContaining("isn't an active teammate"),
      });
      Object.assign(member, { isActive: true, isGuest: false });
    }
  });
});

describe("the sidebar for a rewards manager", () => {
  it("member items + Requests (with the badge) + Overview; no Admin section; on member pages too", async () => {
    ctx.path = "/feedback";
    const sidebar = await html(Header({ email: manager.email, isAdmin: false, points: { pointsEnabled: true, leaderboardEnabled: true } }));
    const links = [...sidebar.slice(sidebar.indexOf('id="app-sidebar"')).matchAll(/<a [^>]*>(.*?)<\/a>/g)].map((m) => m[1]!.replace(/<span[^>]*>[^<]*<\/span>/g, "").trim());
    expect(links).toEqual(["Home", "Rewards", "Feedback", "Challenges", "Celebrations", "My settings", "Requests", "Order queue", "Overview"]);
    expect(sidebar).not.toContain('aria-label="Admin"');
    expect(sidebar).toMatch(/<span class="nav-badge" aria-hidden="true">\d+<\/span>/);
    // On a request page, their Requests is lit (they have no Admin section).
    ctx.path = "/admin/redemptions/r1";
    const lit = await html(Header({ email: manager.email, isAdmin: false, points: null }));
    expect([...lit.matchAll(/aria-current="page"[^>]*>([^<]*)/g)].map((m) => m[1]!.trim())).toEqual(["Requests"]);
    for (const [p, want] of [
      ["/admin/approvals", "Requests"],
      ["/admin/rewards/orders", "Order queue"],
      ["/admin/overview", "Overview"],
    ] as const) {
      ctx.path = p;
      const page = await html(Header({ email: manager.email, isAdmin: false, points: null }));
      expect([...page.matchAll(/aria-current="page"[^>]*>([^<]*)/g)].map((m) => m[1]!.trim()), p).toEqual([want]);
    }
  });

  it("a member's sidebar is unchanged (no Requests, no count)", async () => {
    ctx.user = as(member.email!);
    ctx.path = "/";
    const sidebar = await html(Header({ email: member.email, isAdmin: false, points: null }));
    expect(sidebar).not.toContain("/admin");
    expect(sidebar).not.toContain("nav-badge");
  });
});

describe("Request notifications (their own settings)", () => {
  it("saves only the caller's own row, whatever the form says", async () => {
    const result = await overviewActions.saveRequestNotificationsAction(null, form({ personId: head.id, requestSlack: "on" }));
    expect(result).toMatchObject({ ok: true, message: "Saved. New requests reach you by Slack." });
    expect(await ctx.store.getNotificationPrefs(manager.id)).toMatchObject({ requestSlack: true, requestEmail: false });
    expect(ctx.store.notificationPrefs.has(head.id)).toBe(false);
    expect(await overviewActions.saveRequestNotificationsAction(null, form({}))).toMatchObject({ ok: true, message: expect.stringContaining("won't get request notifications") });
    expect(await ctx.store.getNotificationPrefs(manager.id)).toMatchObject({ requestSlack: false, requestEmail: false });
    // The Overview card shows what's saved.
    const page = await html(OverviewPage());
    expect(page).toMatch(/<input type="checkbox" name="requestSlack"\/>/);
    expect(page).toMatch(/<input type="checkbox" name="requestEmail"\/>/);
    expect(page).toContain("Email isn&#x27;t turned on for Kudos yet");
  });

  it("members can't save it", async () => {
    ctx.user = as(member.email!);
    await expect(overviewActions.saveRequestNotificationsAction(null, form({ requestSlack: "on" }))).rejects.toThrow(/Admin access required/);
    expect(ctx.store.notificationPrefs.size).toBe(0);
  });
});
