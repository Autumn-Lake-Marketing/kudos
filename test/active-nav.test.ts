import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { isActivePath } from "@/lib/nav/active";

const nav = vi.hoisted(() => ({ pathname: "/" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

const { Header } = await import("@/components/Header");

const POINTS_ON = { pointsEnabled: true, leaderboardEnabled: true };

/** The link(s) marked as the current page, by their text. */
function current(html: string): string[] {
  return [...html.matchAll(/<a [^>]*aria-current="page"[^>]*>([^<]*)<\/a>/g)].map((m) => m[1]!.trim());
}

function header(pathname: string) {
  nav.pathname = pathname;
  return renderToStaticMarkup(Header({ email: "avi@example.com", isAdmin: true, points: POINTS_ON }));
}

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

describe("main nav highlights the current page", () => {
  it.each([
    ["/", ["Home"]],
    ["/prizes", ["Prizes"]],
    ["/prizes/p1/checkout", ["Prizes"]],
    ["/redemptions/r1", ["My redemptions"]],
    ["/leaderboard", ["Leaderboard"]],
    ["/admin", ["Admin"]],
    ["/admin/redemptions/r1", ["Admin"]],
  ])("%s → %j", (path, want) => {
    const html = header(path);
    expect(current(html)).toEqual(want);
    expect(html).toMatch(/class="active" aria-current="page"/);
  });
});

describe("admin tabs highlight the current section, also on nested pages", () => {
  async function tabs(pathname: string) {
    nav.pathname = pathname;
    vi.resetModules();
    vi.doMock("@/lib/auth/guards", () => ({ requireAdminPage: async () => ({ email: "avi@example.com" }) }));
    vi.doMock("@/lib/data", () => ({ getUserStore: async () => ({ getPointsConfig: async () => ({ ...POINTS_ON, monthlyAllowance: 100, pointOptions: [] }) }) }));
    vi.doMock("next/navigation", () => ({ usePathname: () => nav.pathname }));
    const { default: AdminLayout } = await import("@/app/admin/layout");
    const html = renderToStaticMarkup(await AdminLayout({ children: null }));
    const adminNav = html.slice(html.indexOf('aria-label="Admin"'));
    return current(adminNav);
  }

  it.each([
    ["/admin", ["Analytics"]],
    ["/admin/templates", ["Message templates"]],
    ["/admin/redemptions", ["Redemptions"]],
    ["/admin/redemptions/r1", ["Redemptions"]],
    ["/admin/prizes/new", ["Prizes"]],
    ["/admin/points", ["Points"]],
    ["/admin/settings", ["Settings"]],
  ])("%s → %j", async (path, want) => {
    expect(await tabs(path)).toEqual(want);
  });
});
