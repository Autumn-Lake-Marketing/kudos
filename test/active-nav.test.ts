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
    ["/admin/redemptions/r1", ["Requests"]],
  ])("%s → %j", (path, want) => {
    const html = header(path);
    expect(current(html)).toEqual(want);
    expect(html).toMatch(/class="active" aria-current="page"/);
  });

  it("members get only Home, Rewards, Feedback, Challenges and Celebrations; no Rewards with points off", () => {
    nav.pathname = "/";
    const member = renderToStaticMarkup(Header({ email: "maya@example.com", isAdmin: false, points: POINTS_ON }));
    expect([...member.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g)].map((m) => m[2])).toEqual(["Home", "Rewards", "Feedback", "Challenges", "Celebrations"]);
    expect(member).not.toContain('aria-label="Admin"');
    expect(member).not.toContain("/admin");
    const off = renderToStaticMarkup(Header({ email: "maya@example.com", isAdmin: false, points: { pointsEnabled: false, leaderboardEnabled: false } }));
    expect(off).not.toContain(">Rewards</a>");
  });
});

describe("the admin sidebar highlights the current section, also on nested pages", () => {
  async function tabs(pathname: string, access = "owner") {
    nav.pathname = pathname;
    vi.resetModules();
    vi.doMock("@/lib/auth/guards", () => ({ requireAdminPage: async () => ({ email: "avi@example.com", access }) }));
    vi.doMock("@/lib/data", () => ({ getUserStore: async () => ({ getPointsConfig: async () => ({ ...POINTS_ON, monthlyAllowance: 100, pointOptions: [] }) }) }));
    vi.doMock("next/navigation", () => ({ usePathname: () => nav.pathname }));
    const { default: AdminLayout } = await import("@/app/admin/layout");
    const html = renderToStaticMarkup(await AdminLayout({ children: null }));
    const adminNav = html.slice(html.indexOf('aria-label="Admin"'));
    return { lit: current(adminNav), html: adminNav };
  }

  it.each([
    ["/admin", ["Analytics"]],
    ["/admin/recognition/kudos-types/abc", ["Kudos types"]],
    ["/admin/redemptions", ["Requests"]],
    ["/admin/redemptions/r1", ["Requests"]],
    ["/admin/prizes/new", ["Overview"]],
    ["/admin/rewards/gift-shelf/abc", ["Gift shelf"]],
    ["/admin/rewards/orders", ["Order queue"]],
    ["/admin/rewards/direct-gifts", ["Direct gifts"]],
    ["/admin/rewards/reports", ["Reports"]],
    ["/admin/recognition/kudos-types/new", ["Kudos types"]],
    ["/admin/surveys", ["Surveys"]],
    ["/admin/surveys/abc/results", ["Surveys"]],
    ["/admin/approvals", ["Approvals"]],
    ["/admin/points", ["Points"]],
    ["/admin/settings", ["Settings"]],
    ["/admin/settings/giving", ["Point giving"]],
    ["/admin/settings/branding", ["Branding"]],
    ["/admin/recognition/qr-codes/abc/poster", ["QR codes"]],
    ["/admin/recognition/qr-inbox", ["QR inbox"]],
    ["/admin/test-mode", ["Test mode"]],
  ])("%s → %j", async (path, want) => {
    expect((await tabs(path)).lit).toEqual(want);
  });

  it("groups: Recognition, Rewards and Settings collapse; super-only items only for owners and super admins", async () => {
    const owner = (await tabs("/admin")).html;
    for (const group of ["Recognition", "Rewards", "Settings"]) expect(owner).toContain(`<summary>${group}</summary>`);
    expect(owner).toContain(">Point giving</a>");
    expect((await tabs("/admin", "super_admin")).html).toContain(">Point giving</a>");
    expect((await tabs("/admin", "admin")).html).not.toContain(">Point giving</a>");
  });
});
