import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Redemption } from "@/lib/domain/types";
import { isActivePath } from "@/lib/nav/active";
import { renderHtml } from "./render";

const nav = vi.hoisted(() => ({
  pathname: "/" as string | null,
  cookie: undefined as string | undefined,
  access: "owner" as string,
  redemptions: [] as Pick<Redemption, "status" | "provider" | "providerStatus" | "providerRef" | "trackingUrl">[] | null,
}));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname, redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "kudos_sidebar" && nav.cookie !== undefined ? { name, value: nav.cookie } : undefined) }),
  headers: async () => new Headers({ "x-kudos-path": nav.pathname ?? "" }),
}));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ({
    getPointsConfig: async () => ({ pointsEnabled: true, leaderboardEnabled: true, monthlyAllowance: 100, pointOptions: [] }),
    listRequestStates: async () => {
      if (!nav.redemptions) throw new Error("no table");
      return nav.redemptions;
    },
  }),
}));
vi.mock("@/lib/auth/guards", () => ({
  requireAdminPage: async () => ({ email: "avi@example.com", access: nav.access }),
  requireFulfilmentPage: async () => ({ email: "avi@example.com", access: nav.access }),
  fulfilmentAccess: async () => null,
  ADMINS_ONLY_PATH: "/not-allowed?reason=admin",
}));

const { Header } = await import("@/components/Header");
const { default: AdminLayout } = await import("@/app/admin/layout");
const { sidebarUserKey } = await import("@/lib/nav/sidebar-server");

const POINTS_ON = { pointsEnabled: true, leaderboardEnabled: true };
const waiting = (n: number) => Array.from({ length: n }, () => ({ status: "requested" as const, provider: "manual" as const, providerStatus: null, providerRef: null, trackingUrl: null }));

/** A link's text without its badge. */
const text = (inner: string) => inner.replace(/<span[^>]*>[^<]*<\/span>/g, "").trim();
/** The link(s) marked as the current page, by their text. */
function current(html: string): string[] {
  return [...html.matchAll(/<a [^>]*aria-current="page"[^>]*>(.*?)<\/a>/g)].map((m) => text(m[1]!));
}
/** The sidebar's links (not the header's brand link), by their text. */
const links = (html: string) => [...html.slice(Math.max(0, html.indexOf('id="app-sidebar"'))).matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => text(m[2]!));

async function header(pathname: string, isAdmin = true) {
  nav.pathname = pathname;
  return renderHtml(Header({ email: "avi@example.com", isAdmin, points: POINTS_ON }));
}

async function layout(pathname: string, access = "owner") {
  nav.pathname = pathname;
  nav.access = access;
  return renderHtml(AdminLayout({ children: null }));
}

beforeEach(() => {
  nav.cookie = undefined;
  nav.access = "owner";
  nav.redemptions = [];
});

describe("isActivePath", () => {
  it.each([
    ["/", "/", true, true],
    ["/prizes", "/", true, false],
    ["/prizes", "/prizes", false, true],
    ["/prizes/abc/checkout", "/prizes", false, true],
    ["/prizes-old", "/prizes", false, false],
    ["/redemptions/r1", "/redemptions", false, true],
    ["/admin/redemptions", "/redemptions", false, false],
    ["/admin/redemptions/r1", "/admin/redemptions", false, true],
    ["/admin/redemptions/r1", "/admin", true, false],
    ["/admin", "/admin", true, true],
    ["/admin/", "/admin", true, true],
    ["/admin/points?tab=bulk", "/admin/points", false, true],
  ])("%s with link %s (exact %s) → %s", (path, href, exact, want) => {
    expect(isActivePath(path, href, exact)).toBe(want);
  });

  it("nothing is active without a path", () => {
    expect(isActivePath(null, "/")).toBe(false);
  });
});

describe("the sidebar highlights the current page (one item)", () => {
  it.each([
    ["/", ["Home"]],
    ["/rewards", ["Rewards"]],
    ["/rewards/history", ["Rewards"]],
    ["/prizes", ["Rewards"]],
    ["/prizes/p1/checkout", ["Rewards"]],
    ["/redemptions/r1", ["Rewards"]],
    ["/feedback", ["Feedback"]],
    ["/leaderboard", ["Feedback"]],
    ["/admin", ["Analytics"]],
    // The main list's Requests is a shortcut: an admin on a request sees Admin → Requests lit, never both.
    ["/admin/redemptions/r1", ["Requests"]],
    ["/admin/approvals", ["Requests"]],
  ])("%s → %j", async (path, want) => {
    const html = await header(path);
    expect(current(html)).toEqual(want);
    expect(html).toMatch(/class="active" aria-current="page"/);
  });

  it("on a request page the lit Requests is the Admin section's, not the shortcut", async () => {
    const html = await header("/admin/redemptions");
    const main = html.slice(html.indexOf('aria-label="Main"'), html.indexOf('aria-label="Admin"'));
    expect(current(main)).toEqual([]);
    expect(current(html.slice(html.indexOf('aria-label="Admin"')))).toEqual(["Requests"]);
  });

  it("members get only Home, Rewards, Feedback, Challenges and Celebrations; no Rewards with points off; no Requests or count", async () => {
    nav.pathname = "/";
    nav.redemptions = waiting(3);
    const member = await renderHtml(Header({ email: "maya@example.com", isAdmin: false, points: POINTS_ON }));
    expect(links(member)).toEqual(["Home", "Rewards", "Feedback", "Challenges", "Celebrations", "My settings"]);
    expect(member).not.toContain('aria-label="Admin"');
    expect(member).not.toContain("/admin");
    expect(member).not.toContain("nav-badge");
    expect(member).not.toContain("need action");
    const off = await renderHtml(Header({ email: "maya@example.com", isAdmin: false, points: { pointsEnabled: false, leaderboardEnabled: false } }));
    expect(off).not.toContain(">Rewards</a>");
  });
});

describe("Requests in the main sidebar (admins)", () => {
  it("links to the requests that need action, after the member items", async () => {
    const html = await header("/");
    const main = html.slice(html.indexOf('aria-label="Main"'), html.indexOf('aria-label="Admin"'));
    expect(links(main)).toEqual(["Home", "Rewards", "Feedback", "Challenges", "Celebrations", "My settings", "Requests"]);
    expect(main).toContain('href="/admin/redemptions?status=needs-action"');
  });

  it("shows the count of requests that need action, with words for screen readers", async () => {
    nav.redemptions = [...waiting(2), { status: "approved", provider: "manual" as const, providerStatus: null, providerRef: null, trackingUrl: null }, { status: "ordered", provider: "manual" as const, providerStatus: null, providerRef: null, trackingUrl: null }];
    const html = await header("/");
    // Requested and approved need action; a hand-delivered ordered one is in progress.
    expect(html).toContain('<span class="nav-badge" aria-hidden="true">3</span><span class="visually-hidden"> (3 requests need action)</span>');
    // The same badge on Admin → Rewards & points → Requests.
    expect([...html.matchAll(/class="nav-badge"/g)]).toHaveLength(2);
    nav.redemptions = waiting(1);
    expect(await header("/")).toContain("(1 request needs action)");
  });

  it("no badge at 0, '99+' above 99, and no badge (not a broken page) when the count can't be read", async () => {
    nav.redemptions = [];
    const none = await header("/");
    expect(none).not.toContain("nav-badge");
    expect(links(none)).toContain("Requests");
    nav.redemptions = waiting(150);
    const many = await header("/");
    expect(many).toContain('<span class="nav-badge" aria-hidden="true">99+</span><span class="visually-hidden"> (150 requests need action)</span>');
    nav.redemptions = null;
    const failed = await header("/");
    expect(failed).not.toContain("nav-badge");
    expect(links(failed)).toContain("Requests");
  });
});

describe("the admin sidebar highlights the current section, also on nested and folded pages", () => {
  async function tabs(pathname: string, access = "owner") {
    const html = await layout(pathname, access);
    return { lit: current(html), html: html.slice(html.indexOf('aria-label="Admin"')) };
  }

  it.each([
    ["/admin", ["Analytics"]],
    ["/admin/overview", ["Overview"]],
    ["/admin/people", ["People"]],
    ["/admin/people/groups", ["People"]],
    ["/admin/recognition/kudos-types/abc", ["Kudos types"]],
    ["/admin/recognition/kudos-types/new", ["Kudos types"]],
    ["/admin/recognition/awards/new", ["Spot awards"]],
    ["/admin/recognition/challenges", ["Challenges"]],
    ["/admin/recognition/claims", ["Challenges"]],
    ["/admin/recognition/claims/c1", ["Challenges"]],
    ["/admin/recognition/celebrations", ["Celebrations"]],
    ["/admin/recognition/qr-codes/abc/poster", ["QR codes"]],
    ["/admin/recognition/qr-inbox", ["QR codes"]],
    ["/admin/surveys", ["Surveys"]],
    ["/admin/surveys/abc/results", ["Surveys"]],
    ["/admin/redemptions", ["Requests"]],
    ["/admin/redemptions/r1", ["Requests"]],
    ["/admin/approvals", ["Requests"]],
    ["/admin/rewards/orders", ["Order queue"]],
    ["/admin/prizes", ["Rewards catalogue"]],
    ["/admin/prizes/new", ["Rewards catalogue"]],
    ["/admin/rewards/gift-shelf/abc", ["Gift shelf"]],
    ["/admin/rewards/direct-gifts", ["Direct gifts"]],
    ["/admin/points", ["Points"]],
    ["/admin/rewards/reports", ["Spend report"]],
    ["/admin/settings", ["Settings"]],
    ["/admin/settings/giving", ["Settings"]],
    ["/admin/settings/branding", ["Settings"]],
    ["/admin/settings/coach", ["Settings"]],
    ["/admin/test-mode", ["Settings"]],
    ["/admin/coach-drafts", ["Coach drafts"]],
    ["/admin/coach-drafts/d1", ["Coach drafts"]],
    ["/admin/special-dates", ["Special dates"]],
  ])("%s → %j (exactly one item in the whole sidebar)", async (path, want) => {
    expect((await tabs(path)).lit).toEqual(want);
  });

  it("five plain headings under Overview, each a collapsible group with a stable id; same for every kind of admin", async () => {
    for (const access of ["owner", "super_admin", "admin"]) {
      const { html } = await tabs("/admin", access);
      expect([...html.matchAll(/<summary>([^<]*)<\/summary>/g)].map((m) => m[1])).toEqual(["People", "Recognition", "Rewards &amp; points", "Reports", "Settings"]);
      expect([...html.matchAll(/data-group="([^"]+)"/g)].map((m) => m[1])).toEqual(["people", "recognition", "rewards", "reports", "settings"]);
      expect(links(html)).toEqual([
        "Overview",
        "People",
        "Kudos types",
        "Spot awards",
        "Challenges",
        "Surveys",
        "Celebrations",
        "Special dates",
        "QR codes",
        "Coach drafts",
        "Requests",
        "Order queue",
        "Rewards catalogue",
        "Gift shelf",
        "Direct gifts",
        "Points",
        "Analytics",
        "Spend report",
        "Settings",
      ]);
      // Point giving (super only), Branding, Test mode, Approvals, Challenge claims and QR inbox are folded away.
      for (const folded of ["Point giving", "Branding", "Test mode", "Kudos Coach", "Approvals", "Challenge claims", "QR inbox", "Templates"]) expect(links(html)).not.toContain(folded);
    }
  });
});

describe("collapsed groups are remembered (the kudos_sidebar cookie, read on the server)", () => {
  const openGroups = (html: string) => [...html.matchAll(/<details([^>]*)data-group="([^"]+)"/g)].filter((m) => /\sopen=""/.test(m[1]!)).map((m) => m[2]);
  const key = () => sidebarUserKey("avi@example.com")!;

  it("no cookie: every group open", async () => {
    expect(openGroups(await layout("/admin/overview"))).toEqual(["people", "recognition", "rewards", "reports", "settings"]);
  });

  it("the server HTML has the collapsed groups closed (no flash), the rest open", async () => {
    nav.cookie = `${key()}:recognition,settings`;
    expect(openGroups(await layout("/admin/overview"))).toEqual(["people", "rewards", "reports"]);
    // The same on a member page (Header reads it for every admin).
    nav.pathname = "/feedback";
    expect(openGroups(await renderHtml(Header({ email: "avi@example.com", isAdmin: true, points: POINTS_ON })))).toEqual(["people", "rewards", "reports"]);
  });

  it("the group holding the current page is shown open, without changing what's saved", async () => {
    nav.cookie = `${key()}:recognition,rewards,settings`;
    expect(openGroups(await layout("/admin/rewards/orders"))).toEqual(["people", "rewards", "reports"]);
    // A folded page opens its parent's group.
    expect(openGroups(await layout("/admin/recognition/qr-inbox"))).toEqual(["people", "recognition", "reports"]);
    expect(openGroups(await layout("/admin/test-mode"))).toEqual(["people", "reports", "settings"]);
    expect(nav.cookie).toBe(`${key()}:recognition,rewards,settings`);
  });

  it("someone else's cookie, a malformed one or unknown ids are ignored", async () => {
    for (const cookie of [`${"0".repeat(12)}:recognition`, "recognition,settings", `${key()}:Recognition`, `${key()};recognition`, `${key()}:recognition,`, `avi@example.com:recognition`]) {
      nav.cookie = cookie;
      expect(openGroups(await layout("/admin/overview")), cookie).toEqual(["people", "recognition", "rewards", "reports", "settings"]);
    }
    nav.cookie = `${key()}:templates,recognition,feedback`;
    expect(openGroups(await layout("/admin/overview"))).toEqual(["people", "rewards", "reports", "settings"]);
  });

  it("the key is a short hash of the email, never the email", () => {
    expect(key()).toMatch(/^[0-9a-f]{12}$/);
    expect(sidebarUserKey(" AVI@Example.com ")).toBe(key());
    expect(sidebarUserKey("maya@example.com")).not.toBe(key());
    expect(sidebarUserKey(null)).toBeNull();
    expect(sidebarUserKey("  ")).toBeNull();
  });
});
