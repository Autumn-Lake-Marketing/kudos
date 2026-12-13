import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { leavesNoSuperAdmin } from "@/lib/points/giving";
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

const actions = await import("@/app/admin/actions");
const pointsActions = await import("@/app/admin/points-actions");
const { assertAdmin, assertSuperAdmin, isAdminUser, requireAdminPage } = await import("@/lib/auth/guards");
const { roleConfirm } = await import("@/components/admin/RoleControl");
const { givingModeConfirm } = await import("@/components/admin/GivingModeCard");
const { default: PeoplePage } = await import("@/app/admin/people/page");
const { default: PointsAdminPage } = await import("@/app/admin/points/page");
const { default: SettingsPage } = await import("@/app/admin/settings/page");
const { default: HomePage } = await import("@/app/page");

const OWNER: SessionUser = { id: "u-owner", email: ADMIN_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const MAYA_EMAIL = "maya.cohen@example.com";
const DANIEL_EMAIL = "daniel.levi@example.com";
const NOA_EMAIL = "noa.shapiro@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const roleOf = async (email: string) => (await ctx.store.getPersonGiving(person(email).id))?.role ?? "member";
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
const setRole = (email: string, role: string) => actions.setRoleAction(null, form({ personId: person(email).id, role }));
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
/** One person's row on Admin > People or Admin > Points (from their name to the next row). */
function rowFor(page: string, name: string): string {
  const start = page.indexOf(`<strong>${name}</strong>`);
  expect(start, name).toBeGreaterThan(-1);
  const end = page.indexOf('<li class="person-row', start);
  return page.slice(start, end === -1 ? undefined : end);
}
const snapshot = () => JSON.stringify({ settings: ctx.store.settings, giving: [...ctx.store.giving], ledger: ctx.store.ledger.length });
const pointsBase = { pointsEnabled: "on", pointOptions: "10, 25, 50", dollarsPerPoint: "0.10", leaderboardEnabled: "on" };

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.user = OWNER;
});

describe("setRoleAction (the role picker in Admin > People)", () => {
  it("an owner sets Member → Admin → Super admin → Member; the rest of the row is kept; the same role again changes nothing", async () => {
    await ctx.store.savePersonGiving({ personId: person(MAYA_EMAIL).id, canGive: true, allowance: 40, resetPeriod: "weekly" });
    expect(await setRole(MAYA_EMAIL, "admin")).toEqual({ ok: true, message: "Maya Cohen is now an admin: Kudos admin, and points within their limit." });
    expect(await ctx.store.getPersonGiving(person(MAYA_EMAIL).id)).toMatchObject({ role: "admin", canGive: true, allowance: 40, resetPeriod: "weekly" });
    expect(await setRole(MAYA_EMAIL, "admin")).toEqual({ ok: true, message: "Maya Cohen is already an admin." });
    expect(await setRole(MAYA_EMAIL, "super_admin")).toEqual({ ok: true, message: "Maya Cohen is now a super admin: unlimited points to give, and admin access." });
    expect(await setRole(MAYA_EMAIL, "member")).toEqual({ ok: true, message: "Maya Cohen is no longer a super admin (now a member)." });
    expect(await setRole(MAYA_EMAIL, "admin")).toMatchObject({ ok: true });
    expect(await setRole(MAYA_EMAIL, "member")).toEqual({ ok: true, message: "Maya Cohen is now a member." });
    expect(await ctx.store.getPersonGiving(person(MAYA_EMAIL).id)).toMatchObject({ role: "member", allowance: 40 });
  });

  it("someone with no email can be made an admin (points within their limit) but is told there's no admin access", async () => {
    const daniel = person(DANIEL_EMAIL);
    daniel.email = null;
    expect(await actions.setRoleAction(null, form({ personId: daniel.id, role: "admin" }))).toEqual({
      ok: true,
      message: "Daniel Levi is now an admin: points within their limit. They have no email in the directory, so no admin access.",
    });
  });

  it("a super admin (role) can change roles, including naming another super admin", async () => {
    await giveRole(MAYA_EMAIL, "super_admin");
    ctx.user = as(MAYA_EMAIL);
    expect(await setRole(DANIEL_EMAIL, "admin")).toMatchObject({ ok: true });
    expect(await setRole(NOA_EMAIL, "super_admin")).toMatchObject({ ok: true });
    expect(await roleOf(DANIEL_EMAIL)).toBe("admin");
    expect(await roleOf(NOA_EMAIL)).toBe("super_admin");
  });

  it("a regular admin is refused (not_super_admin) and nothing changes, even for themselves; members and signed-out callers too", async () => {
    await giveRole(DANIEL_EMAIL, "admin");
    const before = snapshot();
    ctx.user = as(DANIEL_EMAIL);
    await expect(setRole(MAYA_EMAIL, "admin")).rejects.toThrow(/not_super_admin/);
    await expect(setRole(DANIEL_EMAIL, "super_admin")).rejects.toThrow(/not_super_admin/);
    ctx.user = as(MAYA_EMAIL);
    await expect(setRole(MAYA_EMAIL, "super_admin")).rejects.toThrow(/not_allowlisted/);
    ctx.user = null;
    await expect(setRole(MAYA_EMAIL, "admin")).rejects.toThrow(/signed_out/);
    expect(snapshot()).toBe(before);
  });

  it("guests, bots and people who left can only be members; an unknown role is refused", async () => {
    for (const change of [{ isActive: false }, { isGuest: true }, { isBot: true }]) {
      Object.assign(person(MAYA_EMAIL), { isActive: true, isGuest: false, isBot: false }, change);
      for (const role of ["admin", "super_admin"]) {
        expect(await setRole(MAYA_EMAIL, role), `${role} ${JSON.stringify(change)}`).toMatchObject({ ok: false, message: expect.stringContaining("can only be members") });
      }
    }
    Object.assign(person(MAYA_EMAIL), { isActive: true, isGuest: false, isBot: false });
    expect(await setRole(MAYA_EMAIL, "owner")).toMatchObject({ ok: false, message: "Choose a role: Member, Admin or Super admin." });
    expect(ctx.store.giving.size).toBe(0);
  });

  it("the last-super-admin guard only refuses when there's no owner (owners always exist, so a confirm is enough)", () => {
    expect(leavesNoSuperAdmin({ ownerCount: 0, superAdminIds: ["a"], personId: "a", role: "admin" })).toBe(true);
    expect(leavesNoSuperAdmin({ ownerCount: 0, superAdminIds: ["a"], personId: "a", role: "member" })).toBe(true);
    expect(leavesNoSuperAdmin({ ownerCount: 0, superAdminIds: ["a", "b"], personId: "a", role: "member" })).toBe(false);
    expect(leavesNoSuperAdmin({ ownerCount: 0, superAdminIds: ["a"], personId: "a", role: "super_admin" })).toBe(false);
    expect(leavesNoSuperAdmin({ ownerCount: 0, superAdminIds: ["b"], personId: "a", role: "member" })).toBe(false);
    expect(leavesNoSuperAdmin({ ownerCount: 1, superAdminIds: ["a"], personId: "a", role: "member" })).toBe(false);
    expect(ADMIN_EMAILS.length).toBeGreaterThan(0);
  });

  it("asks before each change, with what the new role means", () => {
    expect(roleConfirm("Maya Cohen", "admin", "member", false)).toBe(
      "Make Maya Cohen an admin? They can use Kudos admin and give points within their limit, in both giving modes.",
    );
    expect(roleConfirm("Maya Cohen", "admin", "super_admin", false)).toBe(
      "Make Maya Cohen an admin? They can use Kudos admin and give points within their limit, in both giving modes. They lose unlimited giving and can no longer change point limits, roles or the giving mode.",
    );
    expect(roleConfirm("Maya Cohen", "admin", "super_admin", true)).toBe(
      "Make yourself an admin? You'll no longer be able to change point limits, roles or the giving mode unless your email is on the admin allowlist.",
    );
    expect(roleConfirm("Maya Cohen", "member", "admin", false)).toBe("Make Maya Cohen a member? They lose Kudos admin unless their email is on the admin allowlist.");
  });
});

describe("admin access by role", () => {
  it("an admin (department head) uses Kudos admin but isn't a super admin", async () => {
    ctx.user = as(DANIEL_EMAIL);
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    await giveRole(DANIEL_EMAIL, "admin");
    expect(await assertAdmin()).toMatchObject({ email: DANIEL_EMAIL, access: "admin" });
    expect(await requireAdminPage("/admin/prizes")).toMatchObject({ access: "admin" });
    expect(await isAdminUser(ctx.user)).toBe(true);
    await expect(assertSuperAdmin()).rejects.toThrow(/not_super_admin/);
    expect(await html(HomePage())).toContain('href="/admin"');
    // An admin who left gets nothing.
    person(DANIEL_EMAIL).isActive = false;
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
  });

  it("owners and super admins pass assertSuperAdmin()", async () => {
    expect(await assertSuperAdmin()).toMatchObject({ access: "owner" });
    await giveRole(MAYA_EMAIL, "super_admin");
    ctx.user = as(MAYA_EMAIL);
    expect(await assertSuperAdmin()).toMatchObject({ access: "super_admin" });
  });
});

describe("only super admins and owners change limits, resets and the giving mode (server actions)", () => {
  const writes: [string, () => Promise<unknown>][] = [
    ["savePersonGivingAction", () => pointsActions.savePersonGivingAction(null, form({ personId: person(MAYA_EMAIL).id, canGive: "on", allowance: "100000" }))],
    ["resetAllowancesAction (person)", () => pointsActions.resetAllowancesAction(null, form({ personId: person(MAYA_EMAIL).id }))],
    ["resetAllowancesAction (everyone)", () => pointsActions.resetAllowancesAction(null, form({}))],
    ["setGivingModeAction", () => pointsActions.setGivingModeAction(null, form({ givingMode: "admins_only" }))],
    ["setRoleAction", () => setRole(MAYA_EMAIL, "super_admin")],
    // Points by hand would get around the limits (review round 1, F2).
    ["adjustPointsAction", () => pointsActions.adjustPointsAction(null, form({ personId: person(DANIEL_EMAIL).id, amount: "5000", reason: "for me", requestKey: crypto.randomUUID() }))],
    ["bulkAdjustPointsAction", () => pointsActions.bulkAdjustPointsAction(null, form({ personId: person(MAYA_EMAIL).id, amount: "5000", reason: "for us", requestKey: crypto.randomUUID() }))],
  ];
  for (const [name, call] of writes) {
    it(`${name} refuses a regular admin (not_super_admin) and changes nothing`, async () => {
      await giveRole(DANIEL_EMAIL, "admin");
      const before = snapshot();
      ctx.user = as(DANIEL_EMAIL);
      await expect(call()).rejects.toThrow(/not_super_admin/);
      ctx.user = as(NOA_EMAIL);
      await expect(call()).rejects.toThrow(/not_allowlisted/);
      expect(snapshot()).toBe(before);
    });
  }

  it("a super admin (role) can do each of them", async () => {
    await giveRole(MAYA_EMAIL, "super_admin");
    ctx.user = as(MAYA_EMAIL);
    expect(await pointsActions.savePersonGivingAction(null, form({ personId: person(DANIEL_EMAIL).id, canGive: "on", allowance: "40" }))).toMatchObject({ ok: true });
    expect(await pointsActions.resetAllowancesAction(null, form({ personId: person(DANIEL_EMAIL).id }))).toMatchObject({ ok: true });
    expect(await pointsActions.resetAllowancesAction(null, form({}))).toMatchObject({ ok: true });
    expect(await pointsActions.setGivingModeAction(null, form({ givingMode: "admins_only" }))).toMatchObject({ ok: true });
    expect(ctx.store.settings.givingMode).toBe("admins_only");
    expect(await ctx.store.getPersonGiving(person(DANIEL_EMAIL).id)).toMatchObject({ allowance: 40 });
  });

  it("the points settings form: a regular admin saves the other settings, but a changed limit is refused and nothing is saved", async () => {
    await giveRole(DANIEL_EMAIL, "admin");
    ctx.user = as(DANIEL_EMAIL);
    // The limits aren't in their form at all: the rest saves, the limits stay.
    expect(await pointsActions.savePointsSettingsAction(null, form({ ...pointsBase, pointOptions: "5, 15" }))).toEqual({ ok: true, message: "Points settings saved." });
    expect(ctx.store.settings).toMatchObject({ pointOptions: [0, 5, 15], monthlyAllowance: 100, givingEnabledDefault: true, allowancePeriod: "monthly" });
    // The same values as saved (e.g. an old page) are fine.
    expect(await pointsActions.savePointsSettingsAction(null, form({ ...pointsBase, monthlyAllowance: "100", givingEnabledDefault: "on", allowancePeriod: "monthly" }))).toMatchObject({ ok: true });
    for (const change of [{ monthlyAllowance: "5000" }, { givingEnabledDefault: "off" }, { allowancePeriod: "weekly" }] as Record<string, string>[]) {
      expect(await pointsActions.savePointsSettingsAction(null, form({ ...pointsBase, pointOptions: "20", ...change })), JSON.stringify(change)).toEqual({
        ok: false,
        message: "Only super admins can change point limits.",
      });
    }
    expect(ctx.store.settings).toMatchObject({ pointOptions: [0, 10, 25, 50], monthlyAllowance: 100, givingEnabledDefault: true, allowancePeriod: "monthly" });
  });

  it("an owner still saves the limits from the same form", async () => {
    expect(await pointsActions.savePointsSettingsAction(null, form({ ...pointsBase, monthlyAllowance: "70", givingEnabledDefault: "off", allowancePeriod: "weekly" }))).toMatchObject({ ok: true });
    expect(ctx.store.settings).toMatchObject({ monthlyAllowance: 70, givingEnabledDefault: false, allowancePeriod: "weekly" });
  });
});

describe("setGivingModeAction (Admin > Settings → Point giving)", () => {
  it("switches between the two modes with their exact names, and refuses anything else", async () => {
    expect(ctx.store.settings.givingMode).toBe("everyone");
    expect(await pointsActions.setGivingModeAction(null, form({ givingMode: "admins_only" }))).toEqual({
      ok: true,
      message: "Saved: Admin-only point giving. Only admins and super admins can give points. Everyone can still send kudos without points.",
    });
    expect(ctx.store.settings.givingMode).toBe("admins_only");
    expect(await pointsActions.setGivingModeAction(null, form({ givingMode: "everyone" }))).toEqual({
      ok: true,
      message: "Saved: Everyone point giving. Everyone can give points within their limit.",
    });
    for (const bad of ["", "admins", "nobody"]) {
      expect(await pointsActions.setGivingModeAction(null, form({ givingMode: bad })), bad).toEqual({
        ok: false,
        message: "Pick “Admin-only point giving” or “Everyone point giving”.",
      });
    }
    expect(ctx.store.settings.givingMode).toBe("everyone");
  });

  it("asks before switching", () => {
    expect(givingModeConfirm("admins_only")).toBe(
      "Switch to admin-only point giving? Only admins and super admins will be able to give points. Everyone can still send kudos without points.",
    );
    expect(givingModeConfirm("everyone")).toBe("Switch to everyone point giving? Everyone will be able to give points within their limit.");
  });
});

describe("Admin > Settings", () => {
  it("a super admin or owner gets the two-option toggle with its exact labels and help, the limit fields and Reset allowances now", async () => {
    ctx.store.settings.givingMode = "admins_only";
    const page = await html(SettingsPage());
    expect(page).toContain("<h2>Point giving</h2>");
    expect(page).toMatch(
      /<input type="radio" name="givingMode" checked="" value="admins_only"\/><span><strong>Admin-only point giving<\/strong><span class="muted small">Only admins and super admins can give points\. Everyone can still send kudos without points\.<\/span>/,
    );
    expect(page).toMatch(/<input type="radio" name="givingMode" value="everyone"\/><span><strong>Everyone point giving<\/strong><span class="muted small">Everyone can give points within their limit\.<\/span>/);
    for (const field of ['name="monthlyAllowance"', '<select name="givingEnabledDefault">', '<select name="allowancePeriod">', "Reset allowances now"]) expect(page).toContain(field);
    expect(page).toContain("With admin-only point giving, these apply to admins only.");
    expect(page).not.toContain("Only super admins can change");
  });

  it("a regular admin doesn't see the giving mode, the limits or the reset at all (no read-only copy, no note), and can still edit the other settings", async () => {
    await giveRole(DANIEL_EMAIL, "admin");
    ctx.user = as(DANIEL_EMAIL);
    const page = await html(SettingsPage());
    expect(page).not.toContain("<h2>Point giving</h2>");
    expect(page).not.toContain("<h2>Reset allowances</h2>");
    expect(page).not.toContain("Only super admins");
    expect(page).not.toContain("read-only-limits");
    expect(page).not.toContain("Default giving allowance");
    for (const field of ['name="givingMode"', 'name="monthlyAllowance"', 'name="givingEnabledDefault"', 'name="allowancePeriod"', "Reset allowances now"]) {
      expect(page, field).not.toContain(field);
    }
    for (const field of ['name="pointOptions"', 'name="dollarsPerPoint"', 'name="kudosChannelId"']) expect(page, field).toContain(field);
  });
});

describe("Admin > People for a regular admin", () => {
  it("shows everyone's role (Admin and Super admin badges) but no picker, legend or note about who changes roles", async () => {
    await giveRole(DANIEL_EMAIL, "admin");
    await giveRole(MAYA_EMAIL, "super_admin");
    ctx.user = as(DANIEL_EMAIL);
    const page = await html(PeoplePage());
    expect(page).not.toContain("Only super admins");
    expect(page).not.toContain("role-legend");
    expect(page).not.toContain('name="role"');
    expect(page).not.toContain("Save role");
    expect(rowFor(page, "Daniel Levi")).toContain('<span class="pill admin">Admin</span>');
    expect(rowFor(page, "Maya Cohen")).toContain('<span class="pill super-admin">Super admin</span>');
    // The dates form is still theirs.
    expect(page).toContain('name="birthday"');
  });

  it("an owner sees the picker on every active teammate, with the admin's saved role selected", async () => {
    await giveRole(DANIEL_EMAIL, "admin");
    const page = await html(PeoplePage());
    expect(page).not.toContain("Only super admins can change roles.");
    expect(rowFor(page, "Daniel Levi")).toMatch(/<option value="admin" selected="">Admin<\/option>/);
    expect(rowFor(page, "Daniel Levi")).toContain("Uses Kudos admin and gives points within the limit a super admin sets, in both giving modes.");
  });
});

describe("Admin > Points → Who can give", () => {
  const whoTab = async () => {
    const page = await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "who" }) }));
    return page.slice(page.indexOf('id="who"'));
  };

  it("a regular admin gets no Who can give tab at all (asking for it shows the balances; no limits, switches or note)", async () => {
    await giveRole(DANIEL_EMAIL, "admin");
    await ctx.store.savePersonGiving({ personId: person(MAYA_EMAIL).id, canGive: true, allowance: 40, resetPeriod: "weekly" });
    ctx.user = as(DANIEL_EMAIL);
    const page = await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "who" }) }));
    expect(page).not.toContain('id="who"');
    expect(page).not.toContain("Who can give");
    expect(page).not.toContain("Only super admins");
    expect(page).not.toContain("Their limit:");
    for (const input of ['name="canGive"', 'name="allowance"', 'name="resetPeriod"', "Reset now"]) expect(page, input).not.toContain(input);
    expect(page).toContain("<h2>Balances</h2>");
  });

  it("a regular admin can't add or take away points by hand (no Give points tab); an owner can (review round 1, F2)", async () => {
    await giveRole(DANIEL_EMAIL, "admin");
    ctx.user = as(DANIEL_EMAIL);
    let page = await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "give" }) }));
    expect(page).not.toContain('id="give"');
    expect(page).not.toContain("Only super admins");
    expect(page).not.toContain("Record adjustment");
    expect(page).not.toContain('name="amount"');
    ctx.user = OWNER;
    page = await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "give" }) }));
    const give = page.slice(page.indexOf('id="give"'), page.indexOf('id="who"'));
    expect(give).toContain("Record adjustment");
    expect(give).not.toContain("Only super admins");
  });

  it("a super admin or owner keeps the controls", async () => {
    const tab = await whoTab();
    expect(tab).not.toContain("Only super admins can change point limits.");
    for (const input of ['name="canGive"', 'name="allowance"', 'name="resetPeriod"', "Reset now"]) expect(rowFor(tab, "Maya Cohen"), input).toContain(input);
  });

  it("admin-only mode: a member's row says why they can't give, and their form keeps their own switch (saving it doesn't turn it off)", async () => {
    ctx.store.settings.givingMode = "admins_only";
    await giveRole(DANIEL_EMAIL, "admin");
    const tab = await whoTab();
    expect(tab).toContain("<strong>Admin-only point giving</strong>: only admins and super admins give points right now.");
    const maya = rowFor(tab, "Maya Cohen");
    expect(maya).toContain("Giving off: admin-only point giving is on (members still send kudos without points)");
    expect(maya).toContain("Their settings here apply with everyone point giving.");
    expect(maya).toContain('<input type="checkbox" name="canGive" checked=""/>');
    // Their own switch is on, so their allowance can still be reset for when everyone gives again.
    expect(maya).toContain("Reset now");
    // The admin can give: their row is the normal one.
    expect(rowFor(tab, "Daniel Levi")).toMatch(/Giving on · \d+ \/ 100 this month/);
    // Saving Maya's form as shown keeps giving on for when everyone can give again.
    expect(await pointsActions.savePersonGivingAction(null, form({ personId: person(MAYA_EMAIL).id, canGive: "on", allowance: "" }))).toMatchObject({ ok: true });
    ctx.store.settings.givingMode = "everyone";
    expect(rowFor(await whoTab(), "Maya Cohen")).toMatch(/Giving on · \d+ \/ 100 this month/);
  });
});

describe("the home page in admin-only mode", () => {
  it("a member has no “Left to give” card (balance only); an admin has theirs; a super admin says Unlimited", async () => {
    ctx.store.settings.givingMode = "admins_only";
    ctx.user = as(MAYA_EMAIL);
    const member = await html(HomePage());
    expect(member).toContain("Your balance");
    expect(member).not.toContain("Left to give");
    await giveRole(MAYA_EMAIL, "admin");
    expect(await html(HomePage())).toMatch(/Left to give this month/);
    await giveRole(MAYA_EMAIL, "super_admin");
    expect(await html(HomePage())).toContain('<p class="points-card-value">Unlimited</p>');
    // Everyone point giving: a member's card is back.
    await giveRole(MAYA_EMAIL, "member");
    ctx.store.settings.givingMode = "everyone";
    expect(await html(HomePage())).toMatch(/Left to give this month/);
  });
});
