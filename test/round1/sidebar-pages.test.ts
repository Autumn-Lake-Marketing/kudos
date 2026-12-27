import { renderHtml } from "../render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { adminNav, memberNav, moreSettings } from "@/lib/nav/sidebar";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { storePageHtml } from "../store-pages";

// Round 1 step 10: the member pages behind the sidebar (Rewards with search and history,
// Feedback), the admin Approvals page and the old / grouping URLs.

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getPointsWriter: async () => ctx.store, getAdminDeps: async () => ({ store: ctx.store }), getNotificationSlack: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: RewardsPage } = await import("@/app/rewards/page");
const { default: RewardsHistoryPage } = await import("@/app/rewards/history/page");
const { default: PrizesPage } = await import("@/app/prizes/page");
const { default: RedemptionsPage } = await import("@/app/redemptions/page");
const { default: FeedbackPage } = await import("@/app/feedback/page");
const { default: ApprovalsPage } = await import("@/app/admin/approvals/page");
const { default: AdminRewards } = await import("@/app/admin/rewards/page");
const { default: AdminRecognition } = await import("@/app/admin/recognition/page");
const { default: PointGiving } = await import("@/app/admin/settings/giving/page");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const MAYA: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
const DANIEL: SessionUser = { id: "u-daniel", email: "daniel.levi@example.com", emailVerified: true };
const html = async (page: Promise<React.ReactNode>) => await renderHtml(page);

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  const shelf = premiumShelfRows({ published: ["jbl-charge-6", "yeti-rambler-20-oz-tumbler"] });
  ctx.store.prizes.push(...shelf.prizes);
  ctx.user = MAYA;
  const daniel = ctx.store.people.find((p) => p.email === DANIEL.email)!;
  ctx.store.giving.set(daniel.id, { personId: daniel.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
});

describe("member pages", () => {
  it("Rewards lists gift cards and premium gifts, with search", async () => {
    // The store home: a search over everything (it lands on All rewards) and a tile per category.
    const home = await html(RewardsPage({ searchParams: Promise.resolve({}) }));
    expect(home).toContain("<h1>Rewards</h1>");
    expect(home).toContain("JBL Charge 6");
    expect(home).toMatch(/<form class="store-search"[^>]* action="\/rewards\/all" method="get">/);
    expect(home).toContain('name="q"');
    const all = await storePageHtml();
    expect(all).toContain("JBL Charge 6");
    expect(all).toContain("Coffee gift card");
    expect(all).toContain('name="q"');
    // An old search link goes to All rewards with the same words.
    await expect(RewardsPage({ searchParams: Promise.resolve({ q: "tumbler yeti" }) })).rejects.toThrow("REDIRECT:/rewards/all?q=tumbler+yeti");
    const found = await storePageHtml({ q: "tumbler yeti" });
    expect(found).toContain("YETI Rambler");
    expect(found).not.toContain("JBL Charge 6");
    const none = await storePageHtml({ q: "submarine" });
    expect(none).toContain("Nothing matches “submarine”");
    // Links inside the page stay on /rewards.
    expect(home).toContain('href="/rewards/premium-gifts"');
  });

  it("My redemptions lives under Rewards; the old /prizes and /redemptions pages still work", async () => {
    expect(await html(RewardsHistoryPage())).toContain("My redemptions");
    const old = await html(PrizesPage({ searchParams: Promise.resolve({}) }));
    expect(old).toContain("JBL Charge 6");
    expect(old).toContain('href="/rewards/premium-gifts"');
    expect(await html(RedemptionsPage())).toContain("My redemptions");
  });

  it("Feedback shows what they received and gave, and (since the surveys build) a Surveys section instead of \"coming soon\"", async () => {
    const page = await html(FeedbackPage());
    expect(page).toContain("<h1>Feedback</h1>");
    expect(page).not.toContain("Surveys are coming soon");
    expect(page).toContain("<h2>Surveys</h2>");
    expect(page).toContain("<h2>Received</h2>");
    expect(page).toContain("<h2>Given</h2>");
  });

  it("members get only member items in the sidebar config; regular admins no super-only items", () => {
    // The awards and challenges build added Challenges, the celebrations build Celebrations (every member, with points on or off).
    expect(memberNav({ pointsEnabled: true }).map((i) => i.label)).toEqual(["Home", "Rewards", "Feedback", "Challenges", "Celebrations", "My settings"]);
    expect(memberNav({ pointsEnabled: false }).map((i) => i.label)).toEqual(["Home", "Feedback", "Challenges", "Celebrations"]);
    expect(adminNav(null)).toEqual([]);
    const regular = adminNav("admin").flatMap((g) => g.items.map((i) => i.label));
    const owner = adminNav("owner").flatMap((g) => g.items.map((i) => i.label));
    // Since the admin layout build, Point giving is in Settings → More settings (still owners and super admins only).
    expect(owner).toEqual(regular);
    expect(owner).not.toContain("Point giving");
    // The Kudos Coach connector build added Kudos Coach (bot tokens; every admin).
    expect(moreSettings("owner").map((i) => i.label)).toEqual(["Branding", "Test mode", "Point giving", "Kudos Coach"]);
    expect(moreSettings("super_admin").map((i) => i.label)).toEqual(["Branding", "Test mode", "Point giving", "Kudos Coach"]);
    expect(moreSettings("admin").map((i) => i.label)).toEqual(["Branding", "Test mode", "Kudos Coach"]);
    expect(moreSettings(null)).toEqual([]);
    expect(adminNav("owner").map((g) => g.label)).toEqual([null, "People", "Recognition", "Rewards & points", "Reports", "Settings"]);
  });
});

describe("admin pages", () => {
  it("Approvals lists requests waiting for an admin; members are sent away", async () => {
    ctx.user = OWNER;
    const waiting = ctx.store.redemptions.filter((r) => r.status === "requested");
    expect(waiting.length).toBeGreaterThan(0);
    const page = await html(ApprovalsPage());
    for (const r of waiting) expect(page).toContain(r.prizeName);
    expect(page).toContain(">Approve<");
    ctx.user = MAYA;
    await expect(ApprovalsPage()).rejects.toThrow(/REDIRECT:\/not-allowed/);
  });

  it("group URLs redirect to their first page; Point giving only for owners and super admins", async () => {
    ctx.user = OWNER;
    await expect(AdminRewards()).rejects.toThrow("REDIRECT:/admin/prizes");
    await expect(AdminRecognition()).rejects.toThrow("REDIRECT:/admin/recognition/kudos-types");
    await expect(PointGiving()).rejects.toThrow("REDIRECT:/admin/settings#point-giving");
    ctx.user = DANIEL;
    await expect(PointGiving()).rejects.toThrow(/^REDIRECT:\/admin\/settings$/);
    ctx.user = MAYA;
    await expect(AdminRewards()).rejects.toThrow(/REDIRECT:\/not-allowed/);
  });
});
