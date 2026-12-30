import { describe, expect, it } from "vitest";
import { authorizeAdmin, canManageGiving, type SessionUser } from "@/lib/auth/authorize";
import { roleForEmail } from "@/lib/auth/super-admin";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Person, PersonGiving, Settings } from "@/lib/domain/types";
import {
  countedGiving,
  countedRole,
  effectiveGiving,
  GIVING_MODE_HELP,
  GIVING_MODE_LABELS,
  GIVING_MODES,
  hasAdminRole,
  isGivingMode,
  isKudosRole,
  ROLE_LABELS,
  type GivingDefaults,
} from "./giving";
import { givingFor, pointsSnapshot } from "./service";

const TZ = "Asia/Hebron";
const at = (iso: string) => new Date(iso);
const DEFAULTS: GivingDefaults = { givingEnabledDefault: true, monthlyAllowance: 100, allowancePeriod: "monthly", allowanceResetAt: null };
const ADMINS_ONLY: GivingDefaults = { ...DEFAULTS, givingMode: "admins_only" };
const row = (fields: Partial<PersonGiving> = {}): PersonGiving => ({ personId: "p", canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, ...fields });
const person = (id: string, fields: Partial<Person> = {}): Person => ({
  id,
  slackUserId: null,
  email: `${id}@example.com`,
  displayName: id,
  realName: null,
  avatarUrl: null,
  title: null,
  isActive: true,
  isBot: false,
  ...fields,
});

describe("labels (exact copy from the brief)", () => {
  it("the toggle's two options and their help text", () => {
    expect(GIVING_MODES.map((m) => GIVING_MODE_LABELS[m])).toEqual(["Admin-only point giving", "Everyone point giving"]);
    expect(GIVING_MODE_HELP.admins_only).toBe("Only admins and super admins can give points. Everyone can still send kudos without points.");
    expect(GIVING_MODE_HELP.everyone).toBe("Everyone can give points within their limit.");
    expect(Object.values(ROLE_LABELS)).toEqual(["Member", "Rewards manager", "Admin", "Super admin"]);
  });

  it("only known roles and modes are accepted", () => {
    for (const v of ["member", "admin", "super_admin"]) expect(isKudosRole(v), v).toBe(true);
    for (const v of ["owner", "Admin", "", null, undefined, 1]) expect(isKudosRole(v), String(v)).toBe(false);
    for (const v of ["everyone", "admins_only"]) expect(isGivingMode(v), v).toBe(true);
    for (const v of ["admins", "nobody", "", null]) expect(isGivingMode(v), String(v)).toBe(false);
  });
});

describe("effective giving by mode and role", () => {
  it("everyone point giving (and no mode at all) is exactly the old rule for every role", () => {
    for (const defaults of [DEFAULTS, { ...DEFAULTS, givingMode: "everyone" as const }]) {
      expect(effectiveGiving(defaults, null)).toMatchObject({ canGive: true, unlimited: false, role: "member", adminsOnly: false, allowance: 100 });
      expect(effectiveGiving(defaults, row({ canGive: false }))).toMatchObject({ canGive: false, adminsOnly: false });
      expect(effectiveGiving(defaults, row({ role: "admin", allowance: 40 }))).toMatchObject({ canGive: true, unlimited: false, role: "admin", allowance: 40 });
      expect(effectiveGiving(defaults, row({ role: "super_admin", canGive: false }))).toMatchObject({ canGive: true, unlimited: true });
    }
  });

  it("admin-only: a member can't give points, whatever their own switch says", () => {
    expect(effectiveGiving(ADMINS_ONLY, null)).toMatchObject({ canGive: false, unlimited: false, role: "member", adminsOnly: true });
    expect(effectiveGiving(ADMINS_ONLY, row({ canGive: true, allowance: 500 }))).toMatchObject({ canGive: false, adminsOnly: true, allowance: 500 });
    expect(effectiveGiving(ADMINS_ONLY, row({ role: "member" }))).toMatchObject({ canGive: false, adminsOnly: true });
  });

  it("admin-only: an admin keeps their own switch, amount and period (or the company default); a super admin stays unlimited", () => {
    expect(effectiveGiving(ADMINS_ONLY, row({ role: "admin" }))).toMatchObject({ canGive: true, adminsOnly: false, allowance: 100, period: "monthly" });
    expect(effectiveGiving(ADMINS_ONLY, row({ role: "admin", allowance: 40, resetPeriod: "weekly" }))).toMatchObject({ canGive: true, allowance: 40, period: "weekly" });
    expect(effectiveGiving(ADMINS_ONLY, row({ role: "admin", canGive: false }))).toMatchObject({ canGive: false, adminsOnly: false });
    expect(effectiveGiving({ ...ADMINS_ONLY, givingEnabledDefault: false }, row({ role: "admin" }))).toMatchObject({ canGive: false, adminsOnly: false });
    expect(effectiveGiving(ADMINS_ONLY, row({ role: "super_admin", canGive: false, allowance: 0 }))).toMatchObject({ canGive: true, unlimited: true, adminsOnly: false });
  });

  it("an unknown role reads as member", () => {
    expect(effectiveGiving(ADMINS_ONLY, row({ role: "owner" as never }))).toMatchObject({ canGive: false, role: "member", adminsOnly: true });
  });
});

describe("a role counts only for an active teammate (countedRole / countedGiving)", () => {
  it("someone who left, a guest or a bot is a member, whatever their row says", () => {
    for (const role of ["admin", "super_admin"] as const) {
      expect(countedRole(person("a"), { role })).toBe(role);
      for (const change of [{ isActive: false }, { isGuest: true }, { isBot: true }]) {
        expect(countedRole(person("a", change), { role }), JSON.stringify(change)).toBe("member");
        expect(countedGiving(person("a", change), row({ role, allowance: 40 })), JSON.stringify(change)).toEqual(row({ role: "member", allowance: 40 }));
      }
      expect(countedRole(null, { role })).toBe("member");
    }
    expect(countedRole(person("a"), null)).toBe("member");
    expect(countedRole(person("a"), {})).toBe("member");
    // A row that already counts comes back as it is.
    const own = row({ role: "admin" });
    expect(countedGiving(person("a"), own)).toBe(own);
    expect(countedGiving(person("a"), null)).toBe(null);
  });

  it("admin and super admin have the admin role", () => {
    expect(hasAdminRole("member")).toBe(false);
    expect(hasAdminRole("admin")).toBe(true);
    expect(hasAdminRole("super_admin")).toBe(true);
  });
});

describe("the snapshot (home card, /kudos balance) and givingFor() in admin-only mode", () => {
  function store(settings: Partial<Settings> = {}) {
    const s = new MemoryStore({ people: [person("mo"), person("hd"), person("bo"), person("gi", { isActive: false })] });
    s.settings = { ...s.settings, givingMode: "admins_only", monthlyAllowance: 30, ...settings };
    s.now = () => at("2026-11-11T10:00:00Z");
    return s;
  }

  it("a member has no allowance (no 'left to give'); an admin has theirs; a super admin is unlimited", async () => {
    const s = store();
    await s.setRole("hd", "admin");
    await s.setRole("bo", "super_admin");
    const now = at("2026-11-11T10:00:00Z");
    expect(await givingFor(s, "mo")).toMatchObject({ canGive: false, adminsOnly: true });
    expect((await pointsSnapshot(s, "mo", now, TZ)).allowance).toBeNull();
    expect((await pointsSnapshot(s, "hd", now, TZ)).allowance).toMatchObject({ allowance: 30, remaining: 30 });
    expect((await pointsSnapshot(s, "bo", now, TZ)).allowance).toMatchObject({ unlimited: true });
    // Back to everyone: the member's allowance is back.
    s.settings.givingMode = "everyone";
    expect((await pointsSnapshot(s, "mo", now, TZ)).allowance).toMatchObject({ allowance: 30, remaining: 30 });
  });

  it("an admin who left is a member here (their person row is read for the role)", async () => {
    const s = store();
    await s.setRole("gi", "admin");
    expect(await givingFor(s, "gi")).toMatchObject({ canGive: false, role: "member", adminsOnly: true });
  });

  it("getPointsConfig() carries the mode (members read it to hide what they can't use)", async () => {
    expect((await store().getPointsConfig()).givingMode).toBe("admins_only");
    expect((await new MemoryStore({ people: [] }).getPointsConfig()).givingMode).toBe("everyone");
  });
});

describe("MemoryStore mirrors the giving mode of create_kudos_with_points()", () => {
  function store(settings: Partial<Settings> = {}) {
    const s = new MemoryStore({ people: [person("mo"), person("hd"), person("bo"), person("ana"), person("ben"), person("gu", { isGuest: true })] });
    s.settings = { ...s.settings, givingMode: "admins_only", monthlyAllowance: 50, ...settings };
    s.now = () => at("2026-11-11T10:00:00Z");
    return s;
  }
  const kudos = (s: MemoryStore, giverId: string, points: number[], recipientIds = ["ana", "ben"].slice(0, points.length)) =>
    s.insertKudosWithPoints({ giverId, recipientIds, points, message: "thanks", source: "slash_command", contextPermalink: null, timeZone: TZ });
  const givenBy = (s: MemoryStore, giverId: string) => s.ledger.filter((e) => e.kind === "give" && e.giverId === giverId).reduce((n, e) => n + e.amount, 0);

  it("a member's points are refused with the database's message and nothing is saved; their plain kudos go through", async () => {
    const s = store();
    await s.savePersonGiving({ personId: "mo", canGive: true, allowance: 500, resetPeriod: null });
    await expect(kudos(s, "mo", [10])).rejects.toThrow("Only admins can give points right now, so kudos cannot carry points. Send it without points");
    expect(s.kudos.filter((k) => k.giverId === "mo")).toHaveLength(0);
    await kudos(s, "mo", [0, 0]);
    expect(s.kudos.filter((k) => k.giverId === "mo")).toHaveLength(1);
    expect(givenBy(s, "mo")).toBe(0);
  });

  it("an admin is held to their allowance and switch; a super admin isn't; a guest admin is a member", async () => {
    const s = store();
    await s.setRole("hd", "admin");
    await kudos(s, "hd", [50]);
    await expect(kudos(s, "hd", [10])).rejects.toThrow(/Not enough points left this month: 50 of 50 used/);
    await s.savePersonGiving({ personId: "hd", canGive: false, allowance: null, resetPeriod: null });
    await expect(kudos(s, "hd", [10])).rejects.toThrow(/Giving points is turned off for you/);
    await s.setRole("bo", "super_admin");
    for (let i = 0; i < 3; i += 1) await kudos(s, "bo", [50, 50]);
    expect(givenBy(s, "bo")).toBe(300);
    await s.setRole("gu", "admin");
    await expect(kudos(s, "gu", [10])).rejects.toThrow(/Only admins can give points right now/);
  });

  it("everyone point giving is unchanged", async () => {
    const s = store({ givingMode: "everyone" });
    await kudos(s, "mo", [50]);
    expect(givenBy(s, "mo")).toBe(50);
  });

  it("setRole() takes only the three roles and keeps the rest of the row", async () => {
    const s = store();
    await s.savePersonGiving({ personId: "hd", canGive: false, allowance: 40, resetPeriod: "weekly" });
    expect(await s.setRole("hd", "admin")).toMatchObject({ canGive: false, allowance: 40, resetPeriod: "weekly", role: "admin" });
    await expect(s.setRole("hd", "owner" as never)).rejects.toThrow(/Unknown role/);
    expect((await s.getPersonGiving("hd"))?.role).toBe("admin");
    // savePersonGiving keeps the role.
    await s.savePersonGiving({ personId: "hd", canGive: true, allowance: null, resetPeriod: null });
    expect((await s.getPersonGiving("hd"))?.role).toBe("admin");
  });
});

describe("admin access by role (TypeScript, same rule as is_admin() / is_super_admin_user())", () => {
  const user = (email: string): SessionUser => ({ id: "u", email, emailVerified: true, signInMethod: "slack" });

  it("owners are owners; role admin and super admin are admins; members aren't", () => {
    // An owner: an email in admin_allowlist (the guards look it up and pass `owner`).
    expect(authorizeAdmin(user(PLACEHOLDER_OWNER_EMAILS[0]!), { owner: true })).toMatchObject({ ok: true, user: { access: "owner" } });
    // An owner stays an owner whatever their role says.
    expect(authorizeAdmin(user(PLACEHOLDER_OWNER_EMAILS[0]!), { owner: true, role: "admin" })).toMatchObject({ ok: true, user: { access: "owner" } });
    expect(authorizeAdmin(user("hd@example.com"), { role: "admin" })).toMatchObject({ ok: true, user: { access: "admin" } });
    expect(authorizeAdmin(user("bo@example.com"), { role: "super_admin" })).toMatchObject({ ok: true, user: { access: "super_admin" } });
    expect(authorizeAdmin(user("mo@example.com"), { role: "member" })).toEqual({ ok: false, reason: "not_allowlisted" });
    expect(authorizeAdmin(user("mo@example.com"))).toEqual({ ok: false, reason: "not_allowlisted" });
    // The other checks come first, role or not.
    expect(authorizeAdmin({ ...user("bo@example.com"), emailVerified: false }, { role: "super_admin" })).toEqual({ ok: false, reason: "unverified_email" });
    expect(authorizeAdmin({ ...user("bo@example.com"), signInMethod: "other" }, { role: "super_admin" })).toEqual({ ok: false, reason: "not_slack" });
  });

  it("only owners and super admins manage giving", () => {
    expect(canManageGiving({ access: "owner" })).toBe(true);
    expect(canManageGiving({ access: "super_admin" })).toBe(true);
    expect(canManageGiving({ access: "admin" })).toBe(false);
  });

  it("roleForEmail() reads the person by email and their own row; someone who left or a guest is a member", async () => {
    const s = new MemoryStore({ people: [person("hd"), person("bo"), person("gi", { isActive: false }), person("gu", { isGuest: true })] });
    await s.setRole("hd", "admin");
    await s.setRole("bo", "super_admin");
    await s.setRole("gi", "super_admin");
    await s.setRole("gu", "admin");
    expect(await roleForEmail(s, "hd@example.com")).toBe("admin");
    expect(await roleForEmail(s, " BO@example.com ")).toBe("super_admin");
    expect(await roleForEmail(s, "gi@example.com")).toBe("member");
    expect(await roleForEmail(s, "gu@example.com")).toBe("member");
    expect(await roleForEmail(s, "stranger@example.com")).toBe("member");
    expect(await roleForEmail(s, "")).toBe("member");
    expect(await roleForEmail(s, null)).toBe("member");
  });
});
