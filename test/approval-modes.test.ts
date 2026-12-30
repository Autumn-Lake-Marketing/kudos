import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize, RedemptionApprovalMode } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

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

const { saveRedemptionSettingsAction } = await import("@/app/admin/points-actions");
const { default: SettingsPage } = await import("@/app/admin/settings/page");
const { approvalPlan, handleNewRequest, AUTO_APPROVE_OFF_REASON } = await import("@/lib/redemptions/approvals");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const MAYA_EMAIL = "maya.cohen@example.com";
const DANIEL_EMAIL = "daniel.levi@example.com";
const NOA_EMAIL = "noa.shapiro@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};

let fake: FakeTremendous;
let coffee: Prize;
let lunch: Prize;

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  ctx.slack = new FakeSlackClient();
  ctx.user = OWNER;
  // Daniel is an admin, Noa a super admin (both get request DMs); Maya is the requester.
  await ctx.store.setRole(person(DANIEL_EMAIL).id, "admin");
  await ctx.store.setRole(person(NOA_EMAIL).id, "super_admin");
  coffee = ctx.store.prizes.find((p) => p.type === "gift_card")!;
  for (const d of coffee.denominations) d.tremendousProductId = "FAKECOFFEE1";
  lunch = ctx.store.prizes.find((p) => p.type === "custom" && p.isPublished && !p.isArchived && p.stock === null)!;
  await ctx.store.adjustPoints({ personId: person(MAYA_EMAIL).id, amount: 5000, reason: "test credit", actor: OWNER.email! });
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const tremendousOn = () => {
  for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
};

async function newRequest(prize: Prize) {
  const denom = prize.type === "gift_card" ? prize.denominations.find((d) => d.valueCents === 2500)!.id : null;
  ctx.store.now = () => new Date(Date.now() + ctx.store.redemptions.length * 61_000);
  const r = await ctx.store.requestRedemption({ personId: person(MAYA_EMAIL).id, prizeId: prize.id, denominationId: denom, variantId: null, shipping: null });
  const done = await handleNewRequest({ store: ctx.store, slack: ctx.slack }, r, prize);
  return { r, done };
}

const adminDms = () => [person(DANIEL_EMAIL).slackUserId!, person(NOA_EMAIL).slackUserId!].flatMap((id) => ctx.slack.postsTo(id));

describe("each mode", () => {
  it("manual: waits; every admin gets Approve / Decline", async () => {
    tremendousOn();
    const { done } = await newRequest(coffee);
    expect(done.status).toBe("requested");
    expect(fake.purchases).toBe(0);
    expect(adminDms()).toHaveLength(2);
    for (const dm of adminDms()) expect(JSON.stringify(dm.blocks)).toContain("kudos_redemption_approve");
  });

  it("auto_notify: approved and ordered at once; admins get a DM saying so, without buttons", async () => {
    tremendousOn();
    ctx.store.settings.redemptionApprovalMode = "auto_notify";
    const { done } = await newRequest(coffee);
    expect(done.status).toBe("delivered");
    expect(fake.purchases).toBe(1);
    expect(adminDms()).toHaveLength(2);
    for (const dm of adminDms()) {
      const blocks = JSON.stringify(dm.blocks);
      expect(blocks).not.toContain("kudos_redemption_approve");
      expect(blocks).toContain("*Approved* automatically");
    }
  });

  it("auto_silent: approved and ordered at once; no admin DM", async () => {
    tremendousOn();
    ctx.store.settings.redemptionApprovalMode = "auto_silent";
    const { done } = await newRequest(coffee);
    expect(done.status).toBe("delivered");
    expect(adminDms()).toHaveLength(0);
  });

  for (const mode of ["auto_notify", "auto_silent"] as RedemptionApprovalMode[]) {
    it(`${mode} with Tremendous off: a gift card waits for an admin, whose DM has the buttons and says why`, async () => {
      ctx.store.settings.redemptionApprovalMode = mode;
      expect(approvalPlan(ctx.store.settings, coffee)).toEqual({ auto: false, adminMessage: "buttons", note: AUTO_APPROVE_OFF_REASON });
      const { done } = await newRequest(coffee);
      expect(done.status).toBe("requested");
      expect(adminDms()).toHaveLength(2);
      for (const dm of adminDms()) {
        expect(JSON.stringify(dm.blocks)).toContain("kudos_redemption_approve");
        expect(JSON.stringify(dm.blocks)).toContain("Tremendous ordering is off");
      }
    });
  }

  it("auto modes approve a hand-over prize too: it waits for Mark redeemed (auto_notify's DM offers it)", async () => {
    ctx.store.settings.redemptionApprovalMode = "auto_notify";
    const { done } = await newRequest(lunch);
    expect(done.status).toBe("approved");
    expect(ctx.store.ledger.filter((e) => e.redemptionId === done.id).map((e) => e.kind)).toEqual(["hold"]);
    for (const dm of adminDms()) {
      const blocks = JSON.stringify(dm.blocks);
      expect(blocks).toContain("This needs to be done manually.");
      expect(blocks).toContain("kudos_redemption_mark_redeemed");
    }
    ctx.store.settings.redemptionApprovalMode = "auto_silent";
    const before = adminDms().length;
    expect((await newRequest(lunch)).done.status).toBe("approved");
    expect(adminDms()).toHaveLength(before);
  });
});

describe("who can change it", () => {
  const save = (fields: Record<string, string>) => saveRedemptionSettingsAction(null, form(fields));

  it("an owner and a super admin can", async () => {
    expect(await save({ redemptionApprovalMode: "auto_notify", lowBalanceThreshold: "250" })).toEqual({
      ok: true,
      message: "Saved: Approve automatically and tell admins. Admins are told when the Tremendous balance drops below $250.00.",
    });
    expect(ctx.store.settings).toMatchObject({ redemptionApprovalMode: "auto_notify", lowBalanceThreshold: 250 });
    ctx.user = as(NOA_EMAIL);
    expect(await save({ redemptionApprovalMode: "auto_silent", lowBalanceThreshold: "" })).toMatchObject({ ok: true, message: expect.stringContaining("The low balance alert is off.") });
    expect(ctx.store.settings).toMatchObject({ redemptionApprovalMode: "auto_silent", lowBalanceThreshold: null });
  });

  it("an admin, a member or someone signed out can't (nothing changes)", async () => {
    const before = JSON.stringify(ctx.store.settings);
    ctx.user = as(DANIEL_EMAIL);
    await expect(save({ redemptionApprovalMode: "auto_notify" })).rejects.toThrow(/not_super_admin|not_allowlisted|forbidden/);
    ctx.user = as(MAYA_EMAIL);
    await expect(save({ redemptionApprovalMode: "auto_notify" })).rejects.toThrow();
    ctx.user = null;
    await expect(save({ redemptionApprovalMode: "auto_notify" })).rejects.toThrow(/signed_out/);
    expect(JSON.stringify(ctx.store.settings)).toBe(before);
  });

  it("a changed threshold re-arms the alert; the same one keeps it", async () => {
    ctx.store.settings.lowBalanceThreshold = 100;
    ctx.store.settings.lowBalanceAlertedAt = new Date();
    await save({ redemptionApprovalMode: "manual", lowBalanceThreshold: "100" });
    expect(ctx.store.settings.lowBalanceAlertedAt).not.toBeNull();
    await save({ redemptionApprovalMode: "manual", lowBalanceThreshold: "150" });
    expect(ctx.store.settings.lowBalanceAlertedAt).toBeNull();
  });

  it("Settings hides the approval mode card from regular admins entirely, and gives super admins the form", async () => {
    ctx.store.settings.redemptionApprovalMode = "auto_notify";
    ctx.user = as(DANIEL_EMAIL);
    const adminPage = renderToStaticMarkup(await SettingsPage());
    expect(adminPage).not.toContain("<h2>Prize requests</h2>");
    expect(adminPage).not.toContain("Approve automatically and tell admins");
    expect(adminPage).not.toContain("Only super admins");
    expect(adminPage).not.toContain("Low balance alert");
    expect(adminPage).not.toContain('name="redemptionApprovalMode"');
    ctx.user = as(NOA_EMAIL);
    expect(renderToStaticMarkup(await SettingsPage())).toContain('name="redemptionApprovalMode"');
  });
});
