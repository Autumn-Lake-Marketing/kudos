import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const actions = await import("@/app/admin/points-actions");
const { default: HomePage } = await import("@/app/page");
const { default: PointsAdminPage } = await import("@/app/admin/points/page");
const { default: SettingsPage } = await import("@/app/admin/settings/page");

const ADMIN: SessionUser = { id: "u-admin", email: ADMIN_EMAILS[0]!, emailVerified: true };
const MAYA_EMAIL = "maya.cohen@example.com";
const MEMBER: SessionUser = { id: "u-maya", email: MAYA_EMAIL, emailVerified: true };
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const maya = () => ctx.store.people.find((p) => p.email === MAYA_EMAIL)!;
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
/** The admin's per-person row on Admin > Points (from its name to the next row). */
function rowFor(page: string, name: string): string {
  const start = page.indexOf(`<strong>${name}</strong>`);
  expect(start, name).toBeGreaterThan(-1);
  const end = page.indexOf('<li class="person-row giving-row">', start);
  return page.slice(start, end === -1 ? undefined : end);
}

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.user = ADMIN;
});

describe("giving actions are admin-only", () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["savePersonGivingAction", () => actions.savePersonGivingAction(null, form({ personId: maya().id, canGive: "on", allowance: "100000" }))],
    ["resetAllowancesAction (person)", () => actions.resetAllowancesAction(null, form({ personId: maya().id }))],
    ["resetAllowancesAction (everyone)", () => actions.resetAllowancesAction(null, form({}))],
  ];
  for (const [name, call] of calls) {
    it(`${name} refuses members and signed-out callers, changing nothing`, async () => {
      ctx.user = MEMBER;
      const before = JSON.stringify({ settings: ctx.store.settings, giving: [...ctx.store.giving] });
      await expect(call()).rejects.toThrow(/not_allowlisted/);
      ctx.user = null;
      await expect(call()).rejects.toThrow(/signed_out/);
      expect(JSON.stringify({ settings: ctx.store.settings, giving: [...ctx.store.giving] })).toBe(before);
    });
  }
});

describe("Admin > Settings: company defaults and gift-card approval", () => {
  const base = { pointsEnabled: "on", monthlyAllowance: "100", pointOptions: "10, 25, 50", dollarsPerPoint: "0.10", leaderboardEnabled: "on" };

  it("defaults are today's behavior", () => {
    expect(ctx.store.settings).toMatchObject({ givingEnabledDefault: true, monthlyAllowance: 100, allowancePeriod: "monthly", allowanceResetAt: null, giftCardApproval: "manual" });
  });

  it("saves the default on/off, amount, reset period and approval mode", async () => {
    const saved = await actions.savePointsSettingsAction(null, form({ ...base, givingEnabledDefault: "off", monthlyAllowance: "40", allowancePeriod: "weekly", giftCardApproval: "auto" }));
    expect(saved).toEqual({ ok: true, message: "Points settings saved." });
    expect(ctx.store.settings).toMatchObject({ givingEnabledDefault: false, monthlyAllowance: 40, allowancePeriod: "weekly", giftCardApproval: "auto" });
    // A form without those selects leaves them as they are.
    await actions.savePointsSettingsAction(null, form(base));
    expect(ctx.store.settings).toMatchObject({ givingEnabledDefault: false, allowancePeriod: "weekly", giftCardApproval: "auto", monthlyAllowance: 100 });
  });

  it("refuses unknown choices and saves nothing", async () => {
    const bads: Record<string, string>[] = [{ givingEnabledDefault: "maybe" }, { allowancePeriod: "daily" }, { giftCardApproval: "always" }];
    for (const bad of bads) {
      expect(await actions.savePointsSettingsAction(null, form({ ...base, ...bad })), JSON.stringify(bad)).toMatchObject({ ok: false });
    }
    expect(ctx.store.settings).toMatchObject({ givingEnabledDefault: true, allowancePeriod: "monthly", giftCardApproval: "manual" });
  });

  it("the page shows the new fields with the saved values, and says why auto-approve can't order while Tremendous is off", async () => {
    ctx.store.settings.giftCardApproval = "auto";
    ctx.store.settings.allowancePeriod = "quarterly";
    const page = await html(SettingsPage());
    expect(page).toMatch(/<select name="givingEnabledDefault">[\s\S]*?<option value="on" selected="">/);
    expect(page).toMatch(/<select name="allowancePeriod">[\s\S]*?<option value="quarterly" selected="">Quarterly \(Jan, Apr, Jul, Oct\)<\/option>/);
    expect(page).toMatch(/<select name="giftCardApproval">[\s\S]*?<option value="auto" selected="">Auto-approve gift cards/);
    expect(page).toContain("Tremendous ordering is off, so auto-approve can&#x27;t order anything");
    expect(page).toContain("Reset allowances now");
  });

  it("switching the default to Manual starts everyone fresh at that moment (once, not on every save)", async () => {
    await actions.savePointsSettingsAction(null, form({ ...base, allowancePeriod: "manual" }));
    const resetAt = ctx.store.settings.allowanceResetAt;
    expect(resetAt).toBeInstanceOf(Date);
    await actions.savePointsSettingsAction(null, form({ ...base, allowancePeriod: "manual" }));
    expect(ctx.store.settings.allowanceResetAt).toBe(resetAt);
    // Other periods don't touch it.
    ctx.store.settings.allowanceResetAt = null;
    await actions.savePointsSettingsAction(null, form({ ...base, allowancePeriod: "weekly" }));
    expect(ctx.store.settings.allowanceResetAt).toBeNull();
  });

  it("“Reset allowances now” starts everyone's window now", async () => {
    expect(await actions.resetAllowancesAction(null, form({}))).toEqual({ ok: true, message: "Reset. Everyone's allowance starts fresh from now." });
    expect(ctx.store.settings.allowanceResetAt).toBeInstanceOf(Date);
  });
});

describe("Admin > Points: per-person giving", () => {
  it("turns giving off for one person, keeping their saved amount and period", async () => {
    await actions.savePersonGivingAction(null, form({ personId: maya().id, canGive: "on", allowance: "30", resetPeriod: "weekly" }));
    expect(await ctx.store.getPersonGiving(maya().id)).toMatchObject({ canGive: true, allowance: 30, resetPeriod: "weekly" });
    const off = await actions.savePersonGivingAction(null, form({ personId: maya().id, allowance: "", resetPeriod: "" }));
    expect(off).toEqual({ ok: true, message: "Saved. Giving points is off for Maya Cohen; they can still send kudos." });
    expect(await ctx.store.getPersonGiving(maya().id)).toMatchObject({ canGive: false, allowance: 30, resetPeriod: "weekly" });
  });

  it("blank fields mean the company default", async () => {
    await actions.savePersonGivingAction(null, form({ personId: maya().id, canGive: "on", allowance: "", resetPeriod: "" }));
    expect(await ctx.store.getPersonGiving(maya().id)).toMatchObject({ canGive: true, allowance: null, resetPeriod: null });
  });

  it("validates the amount and period", async () => {
    const bads: Record<string, string>[] = [{ allowance: "-5" }, { allowance: "100001" }, { allowance: "ten" }, { resetPeriod: "yearly" }];
    for (const bad of bads) {
      expect(await actions.savePersonGivingAction(null, form({ personId: maya().id, canGive: "on", ...bad })), JSON.stringify(bad)).toMatchObject({ ok: false });
    }
    expect(await actions.savePersonGivingAction(null, form({ personId: "nobody", canGive: "on" }))).toMatchObject({ ok: false });
    expect(await ctx.store.getPersonGiving(maya().id)).toBeNull();
  });

  it("switching one person to Manual starts them fresh (unless they were already manual)", async () => {
    await actions.savePersonGivingAction(null, form({ personId: maya().id, canGive: "on", allowance: "", resetPeriod: "manual" }));
    const first = (await ctx.store.getPersonGiving(maya().id))?.manualResetAt;
    expect(first).toBeInstanceOf(Date);
    await actions.savePersonGivingAction(null, form({ personId: maya().id, canGive: "on", allowance: "40", resetPeriod: "manual" }));
    expect((await ctx.store.getPersonGiving(maya().id))?.manualResetAt).toBe(first);
    // Already manual by the company default: picking Manual explicitly changes nothing.
    ctx.store.settings.allowancePeriod = "manual";
    const omer = ctx.store.people.find((p) => p.isActive && !p.isBot && p.id !== maya().id)!;
    await actions.savePersonGivingAction(null, form({ personId: omer.id, canGive: "on", allowance: "", resetPeriod: "manual" }));
    expect((await ctx.store.getPersonGiving(omer.id))?.manualResetAt).toBeNull();
  });

  it("resets one person's allowance", async () => {
    expect(await actions.resetAllowancesAction(null, form({ personId: maya().id }))).toEqual({ ok: true, message: "Reset. Their allowance starts fresh from now." });
    expect((await ctx.store.getPersonGiving(maya().id))?.manualResetAt).toBeInstanceOf(Date);
    expect(await actions.resetAllowancesAction(null, form({ personId: "nobody" }))).toMatchObject({ ok: false });
  });

  it("shows “used / allowance” only for people who are on, with their own period", async () => {
    await ctx.store.savePersonGiving({ personId: maya().id, canGive: false, allowance: null, resetPeriod: null });
    const omer = ctx.store.people.find((p) => p.isActive && !p.isBot && p.id !== maya().id)!;
    await ctx.store.savePersonGiving({ personId: omer.id, canGive: true, allowance: 40, resetPeriod: "weekly" });
    const page = await html(PointsAdminPage());

    const mayaRow = rowFor(page, "Maya Cohen");
    expect(mayaRow).toContain("Giving off");
    expect(mayaRow).not.toMatch(/\d+ \/ \d+/);
    expect(mayaRow).not.toContain("Reset now");
    expect(mayaRow).toMatch(/<input type="checkbox" name="canGive"\/>/);

    const omerRow = rowFor(page, omer.realName ?? omer.displayName);
    expect(omerRow).toMatch(/Giving on · \d+ \/ 40 this week · resets [A-Z][a-z]{2} \d{1,2}/);
    expect(omerRow).toMatch(/<input type="checkbox" name="canGive" checked=""\/>/);
    expect(omerRow).toContain('value="40"');
    expect(omerRow).toContain('placeholder="100 (default)"');
    expect(omerRow).toMatch(/<option value="weekly" selected="">Weekly<\/option>/);
    expect(omerRow).toContain("Reset now");

    // Someone on the company default.
    const third = ctx.store.people.find((p) => p.isActive && !p.isBot && p.id !== maya().id && p.id !== omer.id)!;
    const thirdRow = rowFor(page, third.realName ?? third.displayName);
    expect(thirdRow).toMatch(/Giving on · \d+ \/ 100 this month · resets [A-Z][a-z]{2} 1 \(company default\)/);
    expect(thirdRow).toContain('<option value="" selected="">Default (Monthly)</option>');

    // The balances table: "Giving off" instead of a used / allowance line.
    expect(page).toContain("Given (this period)");
    expect(page).toContain('<span class="muted">Giving off</span>');
  });
});

describe("member home", () => {
  beforeEach(() => {
    ctx.user = MEMBER;
  });

  it("shows the allowance card with the real period and reset date", async () => {
    await ctx.store.savePersonGiving({ personId: maya().id, canGive: true, allowance: 30, resetPeriod: "weekly" });
    const page = await html(HomePage());
    expect(page).toContain("Left to give this week");
    expect(page).toMatch(/of 30<\/span>/);
    expect(page).toMatch(/Resets on [A-Z][a-z]{2} \d{1,2}; unused points don/);
  });

  it("a manual allowance says an admin resets it", async () => {
    ctx.store.settings.allowancePeriod = "manual";
    const page = await html(HomePage());
    expect(page).toContain(">Left to give<");
    expect(page).toContain("Resets when an admin resets it");
  });

  it("giving off: no allowance card or “0 of 0” line at all, but the balance still shows", async () => {
    await ctx.store.savePersonGiving({ personId: maya().id, canGive: false, allowance: null, resetPeriod: null });
    const page = await html(HomePage());
    expect(page).toContain("Your balance");
    expect(page).not.toContain("Left to give");
    expect(page).not.toContain("allowance");
    expect(page).not.toMatch(/\b0 <span>of 0/);
    expect(page).not.toContain("+25 thanks");
  });

  it("the company default switch hides it for people without their own setting", async () => {
    ctx.store.settings.givingEnabledDefault = false;
    expect(await html(HomePage())).not.toContain("Left to give");
    await ctx.store.savePersonGiving({ personId: maya().id, canGive: true, allowance: null, resetPeriod: null });
    expect(await html(HomePage())).toContain("Left to give this month");
  });
});
