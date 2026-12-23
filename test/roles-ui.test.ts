/**
 * Regular admins don't see what only super admins (and owners) can do: no role controls, per-person
 * giving, limits, resets, points by hand, giving mode or approval mode, and no "only super
 * admins" notes. Super admins and owners see all of it. The server guards are unchanged (their own
 * tests in super-admins / roles-and-mode / approval-modes and test/db stay as they are).
 */
import { renderHtml } from "./render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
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

const { default: PeoplePage } = await import("@/app/admin/people/page");
const { default: PointsAdminPage } = await import("@/app/admin/points/page");
const { default: SettingsPage } = await import("@/app/admin/settings/page");
const { default: AdminLayout } = await import("@/app/admin/layout");
const pointsActions = await import("@/app/admin/points-actions");
const actions = await import("@/app/admin/actions");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const DANIEL_EMAIL = "daniel.levi@example.com";
const MAYA_EMAIL = "maya.cohen@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
const html = async (page: Promise<React.ReactNode>) => renderHtml(page);
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};

/** What only super admins and owners may see, page by page (controls, sections and notes). */
const SUPER_ONLY: Record<"people" | "points" | "settings", string[]> = {
  people: ['name="role"', "Save role", "role-legend"],
  points: ['id="give"', 'id="who"', "Many people at once", "Record adjustment", 'name="amount"', 'name="canGive"', 'name="allowance"', 'name="resetPeriod"', "Reset now", "Who can give", "Give points"],
  settings: [
    "<h2>Point giving</h2>",
    'name="givingMode"',
    'name="givingEnabledDefault"',
    'name="monthlyAllowance"',
    'name="allowancePeriod"',
    "<h2>Prize requests</h2>",
    'name="redemptionApprovalMode"',
    'name="lowBalanceThreshold"',
    "<h2>Reset allowances</h2>",
    "Reset allowances now",
  ],
};
/** Notes that used to sit where a regular admin saw things read-only. */
const NOTES = [/only super admins/i, /read-only-limits/, /Their limit:/, /Their giving switch is off/];

async function pages() {
  return {
    people: await html(PeoplePage()),
    // Every tab asked for by name: a regular admin still gets only the balances.
    points: [
      await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "balances" }) })),
      await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "give" }) })),
      await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "who" }) })),
    ].join("\n"),
    settings: await html(SettingsPage()),
  };
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  await giveRole(DANIEL_EMAIL, "admin");
  await giveRole(MAYA_EMAIL, "super_admin");
  ctx.user = as(DANIEL_EMAIL);
});

describe("a regular admin", () => {
  it("sees none of the super-only controls or notes on People, Points or Settings", async () => {
    const shown = await pages();
    for (const [page, markers] of Object.entries(SUPER_ONLY)) {
      for (const marker of markers) expect(shown[page as keyof typeof shown], `${page}: ${marker}`).not.toContain(marker);
      for (const note of NOTES) expect(shown[page as keyof typeof shown], `${page}: ${note}`).not.toMatch(note);
    }
  });

  it("keeps what admins do: people with birthdays and start dates, balances and history, the other settings", async () => {
    const shown = await pages();
    for (const field of ['name="birthday"', 'name="workStartDate"', "Sync Slack users now", "Import CSV"]) expect(shown.people, field).toContain(field);
    // Role badges are information, not a control.
    expect(shown.people).toContain('<span class="pill super-admin">Super admin</span>');
    for (const part of ["<h2>Balances</h2>", "<h2>Recent ledger entries</h2>", "Export ledger CSV"]) expect(shown.points, part).toContain(part);
    for (const field of ['name="kudosChannelId"', 'name="pointsEnabled"', 'name="pointOptions"', 'name="dollarsPerPoint"', 'name="leaderboardEnabled"', 'name="fulfillmentChannelId"', "Fulfillment providers"]) {
      expect(shown.settings, field).toContain(field);
    }
  });

  it("still has every admin nav item (none of the pages ends up empty), but not the super-only ones", async () => {
    // Round 1: the left sidebar's items; the admin layout build regrouped them (Prizes is Rewards & points →
    // Rewards catalogue, Redemptions is Requests, Reports is Spend report) and folded Approvals into Requests,
    // Test mode and Branding into Settings → More settings.
    const nav = await html(AdminLayout({ children: null }));
    const links = [...nav.matchAll(/<a [^>]*>(.*?)<\/a>/g)].map((m) => m[1]!.replace(/<[^>]+>[^<]*<\/[^>]+>/g, "").trim());
    for (const label of ["Overview", "People", "Kudos types", "Surveys", "Requests", "Order queue", "Rewards catalogue", "Gift shelf", "Direct gifts", "Points", "Analytics", "Spend report", "Settings"]) {
      expect(links, label).toContain(label);
    }
    expect(nav).not.toContain(">Point giving</a>");
    const shown = await pages();
    for (const label of ["Branding", "Test mode"]) expect(shown.settings, label).toContain(`>${label}</a>`);
    expect(shown.settings).not.toContain(">Point giving</a>");
  });

  it("the server still refuses the super-only actions (hiding is UI only)", async () => {
    const maya = person(MAYA_EMAIL).id;
    await expect(actions.setRoleAction(null, form({ personId: maya, role: "member" }))).rejects.toThrow();
    await expect(pointsActions.setGivingModeAction(null, form({ givingMode: "admins_only" }))).rejects.toThrow();
    await expect(pointsActions.saveRedemptionSettingsAction(null, form({ redemptionApprovalMode: "auto_silent", lowBalanceThreshold: "" }))).rejects.toThrow();
    await expect(pointsActions.resetAllowancesAction(null, form({}))).rejects.toThrow();
    await expect(pointsActions.adjustPointsAction(null, form({ personId: maya, amount: "5", reason: "test", requestKey: "k".repeat(20) }))).rejects.toThrow();
    expect(ctx.store.settings.givingMode).toBe("everyone");
    expect((await ctx.store.getPersonGiving(maya))?.role).toBe("super_admin");
  });
});

describe("a super admin and an owner", () => {
  for (const [who, user] of [
    ["super admin", () => as(MAYA_EMAIL)],
    ["owner", () => OWNER],
  ] as const) {
    it(`a ${who} still sees every super-only control`, async () => {
      ctx.user = user();
      const shown = await pages();
      for (const [page, markers] of Object.entries(SUPER_ONLY)) {
        for (const marker of markers) expect(shown[page as keyof typeof shown], `${page}: ${marker}`).toContain(marker);
      }
      // No read-only leftovers for them either (the role legend's own wording is theirs to see).
      for (const page of Object.values(shown)) for (const note of NOTES.slice(1)) expect(page).not.toMatch(note);
    });
  }
});
