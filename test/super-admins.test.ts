import { renderHtml } from "./render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { isSuperAdminEmail } from "@/lib/auth/super-admin";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  /** Make the guard's store lookup fail (it must fail closed). */
  storeDown: false,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => {
    if (ctx.storeDown) throw new Error("database unreachable");
    return ctx.store;
  },
  getPointsWriter: async () => ctx.store,
  getOwnerReader: () => ctx.store,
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
const { assertAdmin, isAdminUser, requireAdminPage } = await import("@/lib/auth/guards");
const { roleConfirm } = await import("@/components/admin/RoleControl");
const { default: PeoplePage } = await import("@/app/admin/people/page");
const { default: PointsAdminPage } = await import("@/app/admin/points/page");
const { default: HomePage } = await import("@/app/page");
const { default: LeaderboardPage } = await import("@/app/leaderboard/page");

const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const MAYA_EMAIL = "maya.cohen@example.com";
const MAYA: SessionUser = { id: "u-maya", email: MAYA_EMAIL, emailVerified: true, signInMethod: "slack" };
const DANIEL_EMAIL = "daniel.levi@example.com";
const html = async (page: Promise<React.ReactNode>) => await renderHtml(page);
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const flag = async (email: string) => (await ctx.store.getPersonGiving(person(email).id))?.role === "super_admin";
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
/** The role picker in Admin > People (it replaced "Make / Remove super admin"): on = Super admin, off = Member. */
const setFlag = (email: string, superAdmin: "on" | "off") =>
  actions.setRoleAction(null, form({ personId: person(email).id, role: superAdmin === "on" ? "super_admin" : "member" }));
/** One person's row on Admin > People or Admin > Points (from their name to the next row). */
function rowFor(page: string, name: string): string {
  const start = page.indexOf(`<strong>${name}</strong>`);
  expect(start, name).toBeGreaterThan(-1);
  const end = page.indexOf('<li class="person-row', start);
  return page.slice(start, end === -1 ? undefined : end);
}

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.user = ADMIN;
  ctx.storeDown = false;
});

describe("setRoleAction to and from Super admin (Admin > People)", () => {
  it("an admin turns it on and off; the rest of their giving row is kept", async () => {
    await ctx.store.savePersonGiving({ personId: person(MAYA_EMAIL).id, canGive: false, allowance: 40, resetPeriod: "weekly" });
    expect(await setFlag(MAYA_EMAIL, "on")).toEqual({ ok: true, message: "Maya Cohen is now a super admin: unlimited points to give, and admin access." });
    expect(await ctx.store.getPersonGiving(person(MAYA_EMAIL).id)).toMatchObject({ role: "super_admin", canGive: false, allowance: 40, resetPeriod: "weekly" });
    // The same form again changes nothing (it's the state to set, not a toggle).
    await setFlag(MAYA_EMAIL, "on");
    expect(await flag(MAYA_EMAIL)).toBe(true);
    expect(await setFlag(MAYA_EMAIL, "off")).toEqual({ ok: true, message: "Maya Cohen is no longer a super admin (now a member)." });
    expect(await ctx.store.getPersonGiving(person(MAYA_EMAIL).id)).toMatchObject({ role: "member", canGive: false, allowance: 40 });
  });

  it("members, signed-out visitors, unverified and non-Slack sign-ins are refused and nothing changes", async () => {
    const callers: [SessionUser | null, RegExp][] = [
      [MAYA, /not_allowlisted/],
      [null, /signed_out/],
      [{ ...ADMIN, emailVerified: false }, /unverified_email/],
      [{ ...ADMIN, signInMethod: "other" }, /not_slack/],
    ];
    for (const [user, reason] of callers) {
      ctx.user = user;
      await expect(setFlag(MAYA_EMAIL, "on"), String(reason)).rejects.toThrow(reason);
    }
    expect(await flag(MAYA_EMAIL)).toBe(false);
    expect(ctx.store.giving.size).toBe(0);
  });

  it("refuses a bad or missing value, an unknown person, and making a guest, bot or someone who left a super admin", async () => {
    expect(await actions.setRoleAction(null, form({ personId: person(MAYA_EMAIL).id }))).toMatchObject({ ok: false, message: "Choose a role: Member, Rewards manager, Admin or Super admin." });
    expect(await actions.setRoleAction(null, form({ personId: person(MAYA_EMAIL).id, role: "toggle" }))).toMatchObject({ ok: false });
    expect(await actions.setRoleAction(null, form({ role: "super_admin" }))).toMatchObject({ ok: false, message: "Missing person." });
    expect(await actions.setRoleAction(null, form({ personId: "nobody", role: "super_admin" }))).toMatchObject({ ok: false, message: "That person isn't in the directory anymore." });
    for (const change of [{ isActive: false }, { isGuest: true }, { isBot: true }]) {
      Object.assign(person(MAYA_EMAIL), { isActive: true, isGuest: false, isBot: false }, change);
      expect(await setFlag(MAYA_EMAIL, "on"), JSON.stringify(change)).toMatchObject({ ok: false, message: expect.stringContaining("can only be members") });
    }
    expect(ctx.store.giving.size).toBe(0);
    // A flag that's on can always be turned off, even for someone who left.
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    expect(await setFlag(MAYA_EMAIL, "off")).toMatchObject({ ok: true });
    expect(await flag(MAYA_EMAIL)).toBe(false);
  });
});

describe("admin access through the flag (TypeScript guard, same rule as is_admin())", () => {
  it("a super admin passes assertAdmin and the admin pages; turning the flag off takes it away", async () => {
    ctx.user = MAYA;
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    await expect(requireAdminPage("/admin/people")).rejects.toThrow("REDIRECT:/not-allowed");
    expect(await isAdminUser(MAYA)).toBe(false);

    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    expect(await assertAdmin()).toMatchObject({ email: MAYA_EMAIL });
    expect(await isAdminUser(MAYA)).toBe(true);
    expect(await html(PeoplePage())).toContain("<h1>People</h1>");
    // …and can use admin actions, e.g. making someone else a super admin.
    expect(await setFlag(DANIEL_EMAIL, "on")).toMatchObject({ ok: true });
    expect(await flag(DANIEL_EMAIL)).toBe(true);

    // Turning yourself off is allowed; then you're refused like any member.
    expect(await setFlag(MAYA_EMAIL, "off")).toEqual({ ok: true, message: "Maya Cohen is no longer a super admin (now a member)." });
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    await expect(setFlag(DANIEL_EMAIL, "off")).rejects.toThrow(/not_allowlisted/);
    expect(await flag(DANIEL_EMAIL)).toBe(true);
  });

  it("the flag gives nothing to someone who left, a guest, an unverified email or a non-Slack sign-in", async () => {
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    ctx.user = MAYA;
    for (const change of [{ isActive: false }, { isGuest: true }]) {
      Object.assign(person(MAYA_EMAIL), { isActive: true, isGuest: false }, change);
      await expect(assertAdmin(), JSON.stringify(change)).rejects.toThrow(/not_allowlisted/);
    }
    Object.assign(person(MAYA_EMAIL), { isActive: true, isGuest: false });
    ctx.user = { ...MAYA, emailVerified: false };
    await expect(assertAdmin()).rejects.toThrow(/unverified_email/);
    ctx.user = { ...MAYA, signInMethod: "other" };
    await expect(assertAdmin()).rejects.toThrow(/not_slack/);
    // Another teammate's flag doesn't help.
    ctx.user = { ...MAYA, email: DANIEL_EMAIL };
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
  });

  it("fails closed when the flag can't be read; allowlisted admins never need the lookup", async () => {
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    ctx.storeDown = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      ctx.user = MAYA;
      await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("Couldn't check their Kudos role"), "database unreachable");
      ctx.user = ADMIN;
      expect(await assertAdmin()).toMatchObject({ email: ADMIN.email });
    } finally {
      error.mockRestore();
    }
  });

  it("isSuperAdminEmail reads the person by email and their own giving row", async () => {
    expect(await isSuperAdminEmail(ctx.store, MAYA_EMAIL)).toBe(false);
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    expect(await isSuperAdminEmail(ctx.store, MAYA_EMAIL)).toBe(true);
    expect(await isSuperAdminEmail(ctx.store, " Maya.Cohen@example.com ")).toBe(true);
    expect(await isSuperAdminEmail(ctx.store, "stranger@example.com")).toBe(false);
    expect(await isSuperAdminEmail(ctx.store, "")).toBe(false);
    expect(await isSuperAdminEmail(ctx.store, null)).toBe(false);
  });

  it("the site shows them the Admin link (home and the shop pages), not to members", async () => {
    ctx.user = MAYA;
    expect(await html(HomePage())).not.toContain('href="/admin"');
    expect(await html(LeaderboardPage({ searchParams: Promise.resolve({}) }))).not.toContain('href="/admin"');
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    expect(await html(HomePage())).toContain('href="/admin"');
    expect(await html(LeaderboardPage({ searchParams: Promise.resolve({}) }))).toContain('href="/admin"');
  });
});

describe("Admin > People", () => {
  it("shows the Super admin badge, the help line and the role picker (on Super admin / Member) for each active teammate", async () => {
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    const page = await html(PeoplePage());
    expect(page).toContain(
      "<strong>Super admin:</strong> Everything an admin can do. Can give any number of points. No allowance or reset period applies. Only super admins change point limits, roles and the giving mode.",
    );
    const maya = rowFor(page, "Maya Cohen");
    expect(maya).toContain('<span class="pill super-admin">Super admin</span>');
    expect(maya).toContain("Can give any number of points. No allowance or reset period applies.");
    expect(maya).toMatch(/<select name="role">[\s\S]*?<option value="super_admin" selected="">Super admin<\/option>/);
    expect(maya).toContain("Save role");
    const daniel = rowFor(page, "Daniel Levi");
    expect(daniel).not.toContain("pill super-admin");
    expect(daniel).toMatch(/<select name="role"><option value="member" selected="">Member<\/option><option value="rewards_manager">Rewards manager<\/option><option value="admin">Admin<\/option><option value="super_admin">Super admin<\/option><\/select>/);
  });

  it("offers no role picker for someone who left; one who still has a role can be made a member and it says it has no effect", async () => {
    person(DANIEL_EMAIL).isActive = false;
    let daniel = rowFor(await html(PeoplePage()), "Daniel Levi");
    expect(daniel).not.toContain('name="role"');
    await ctx.store.setRole(person(DANIEL_EMAIL).id, "super_admin");
    daniel = rowFor(await html(PeoplePage()), "Daniel Levi");
    expect(daniel).toMatch(/<select name="role"><option value="member">Member<\/option><option value="super_admin" selected="">Super admin<\/option><\/select>/);
    expect(daniel).toContain("Has no effect while they&#x27;re inactive or a guest.");
  });

  it("asks before changing it (a simple confirm), and warns when you remove yourself", () => {
    expect(roleConfirm("Maya Cohen", "super_admin", "member", false)).toBe(
      "Make Maya Cohen a super admin? They can give any number of points (no allowance or reset period), use Kudos admin, and change point limits, roles and the giving mode.",
    );
    expect(roleConfirm("Maya Cohen", "member", "super_admin", false)).toMatch(/^Make Maya Cohen a member\? Their normal giving allowance applies again/);
    expect(roleConfirm("Maya Cohen", "member", "super_admin", true)).toBe("Make yourself a member? You'll lose admin access unless your email is on the admin allowlist.");
    expect(roleConfirm("Maya Cohen", "super_admin", "member", false, false)).toBe(
      "Make Maya Cohen a super admin? They can give any number of points (no allowance or reset period). They have no email in the directory, so they won't get Kudos admin.",
    );
  });

  it("someone with no email can be made one (unlimited giving) but is told there's no admin access (review F2)", async () => {
    const daniel = person(DANIEL_EMAIL);
    daniel.email = null;
    expect(await actions.setRoleAction(null, form({ personId: daniel.id, role: "super_admin" }))).toEqual({
      ok: true,
      message: "Daniel Levi is now a super admin: unlimited points to give. They have no email in the directory, so no admin access.",
    });
    expect((await ctx.store.getPersonGiving(daniel.id))?.role).toBe("super_admin");
  });
});

describe("Admin > Points and the home page", () => {
  it("a super admin's giving row has no switch, amount or period, says Unlimited with the help line, and points to People", async () => {
    await ctx.store.savePersonGiving({ personId: person(MAYA_EMAIL).id, canGive: true, allowance: 40, resetPeriod: "weekly" });
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    const page = await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "who" }) }));
    const maya = rowFor(page.slice(page.indexOf('id="who"')), "Maya Cohen");
    expect(maya).toContain("Unlimited points to give. Can give any number of points. No allowance or reset period applies.");
    expect(maya).toContain('<span class="pill super-admin">Super admin</span>');
    expect(maya).toContain('href="/admin/people"');
    for (const input of ['name="canGive"', 'name="allowance"', 'name="resetPeriod"', "Reset now"]) expect(maya).not.toContain(input);
    // Everyone else keeps their inputs.
    const daniel = rowFor(page.slice(page.indexOf('id="who"')), "Daniel Levi");
    for (const input of ['name="canGive"', 'name="allowance"', 'name="resetPeriod"']) expect(daniel).toContain(input);
  });

  it("a flagged teammate who became a guest keeps their normal giving row (the flag doesn't count, as in the database)", async () => {
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    person(MAYA_EMAIL).isGuest = true;
    const page = await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "who" }) }));
    const maya = rowFor(page.slice(page.indexOf('id="who"')), "Maya Cohen");
    expect(maya).not.toContain("Unlimited");
    for (const input of ['name="canGive"', 'name="allowance"', 'name="resetPeriod"']) expect(maya).toContain(input);
  });

  it("the balances table says Unlimited for them (others keep used / allowance)", async () => {
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    const page = await html(PointsAdminPage({ searchParams: Promise.resolve({ tab: "balances" }) }));
    const table = page.slice(page.indexOf("<h2>Balances</h2>"), page.indexOf("<h2>Recent ledger entries</h2>"));
    expect(table).toMatch(/<td>Maya Cohen<\/td>(?:<td class="num">.*?<\/td>){4}<td class="num">Unlimited<\/td>/);
    expect(table).toMatch(/<td>Daniel Levi<\/td>(?:<td class="num">.*?<\/td>){4}<td class="num">\d+ \/ 100<\/td>/);
  });

  it("saving the giving form for a super admin (an old open page) keeps the flag", async () => {
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    expect(await pointsActions.savePersonGivingAction(null, form({ personId: person(MAYA_EMAIL).id, canGive: "on", allowance: "5" }))).toMatchObject({ ok: true });
    expect(await ctx.store.getPersonGiving(person(MAYA_EMAIL).id)).toMatchObject({ role: "super_admin", allowance: 5 });
  });

  it("their home card says Left to give: Unlimited (no meter, no reset date); a teammate's is unchanged", async () => {
    ctx.user = MAYA;
    const before = await html(HomePage());
    expect(before).toMatch(/Left to give this month/);
    expect(before).toContain('role="meter"');
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    const after = await html(HomePage());
    expect(after).toContain('<p id="allowance-title" class="points-card-label">Left to give</p><p class="points-card-value">Unlimited</p>');
    expect(after).toContain("You&#x27;re a super admin. Can give any number of points. No allowance or reset period applies.");
    expect(after).not.toContain('role="meter"');
    expect(after).not.toMatch(/Resets on/);
    ctx.user = { ...MAYA, id: "u-daniel", email: DANIEL_EMAIL };
    expect(await html(HomePage())).toContain('role="meter"');
  });

  it("with points off there's no giving card at all, super admin or not (Phase 1 home)", async () => {
    ctx.user = MAYA;
    await ctx.store.setRole(person(MAYA_EMAIL).id, "super_admin");
    ctx.store.settings.pointsEnabled = false;
    const page = await html(HomePage());
    expect(page).not.toContain("Left to give");
    expect(page).not.toContain("Unlimited");
  });
});
