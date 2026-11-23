import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { LedgerEntry, Person, PersonGiving, Settings } from "@/lib/domain/types";
import { countedGiving, effectiveGiving, isSuperAdmin, type GivingDefaults } from "./giving";
import { allowanceSummary, checkGive } from "./math";
import { givingAllowance, givingFor, pointsSnapshot } from "./service";

const TZ = "Asia/Hebron";
const at = (iso: string) => new Date(iso);
const DEFAULTS: GivingDefaults = { givingEnabledDefault: true, monthlyAllowance: 100, allowancePeriod: "monthly", allowanceResetAt: null };
const row = (fields: Partial<PersonGiving> = {}): PersonGiving => ({
  personId: "sam",
  canGive: null,
  allowance: null,
  resetPeriod: null,
  manualResetAt: null,
  ...fields,
});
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

describe("effective giving for a super admin", () => {
  it("is unlimited and always on, whatever their switch or the company default says", () => {
    for (const canGive of [true, false, null]) {
      for (const givingEnabledDefault of [true, false]) {
        const g = effectiveGiving({ ...DEFAULTS, givingEnabledDefault }, row({ role: "super_admin", canGive, allowance: 5 }));
        expect(g, `${canGive}/${givingEnabledDefault}`).toMatchObject({ canGive: true, unlimited: true });
      }
    }
  });

  it("keeps their own amount and period for when the flag is turned off", () => {
    expect(effectiveGiving(DEFAULTS, row({ role: "super_admin", allowance: 5, resetPeriod: "weekly" }))).toMatchObject({
      unlimited: true,
      allowance: 5,
      period: "weekly",
      own: { allowance: true, period: true },
    });
  });

  it("a flag that's off or missing changes nothing", () => {
    expect(effectiveGiving(DEFAULTS, row({ role: "member", canGive: false }))).toMatchObject({ canGive: false, unlimited: false });
    expect(effectiveGiving(DEFAULTS, row({ canGive: false }))).toMatchObject({ canGive: false, unlimited: false });
    expect(effectiveGiving(DEFAULTS, null)).toMatchObject({ canGive: true, unlimited: false });
  });
});

describe("isSuperAdmin(): the flag counts only for an active teammate", () => {
  it("on and active: yes; off, missing, inactive, a guest or a bot: no", () => {
    expect(isSuperAdmin(person("sam"), { role: "super_admin" })).toBe(true);
    expect(isSuperAdmin(person("sam"), { role: "member" })).toBe(false);
    expect(isSuperAdmin(person("sam"), {})).toBe(false);
    expect(isSuperAdmin(person("sam"), null)).toBe(false);
    expect(isSuperAdmin(null, { role: "super_admin" })).toBe(false);
    expect(isSuperAdmin(person("sam", { isActive: false }), { role: "super_admin" })).toBe(false);
    expect(isSuperAdmin(person("sam", { isGuest: true }), { role: "super_admin" })).toBe(false);
    expect(isSuperAdmin(person("sam", { isBot: true }), { role: "super_admin" })).toBe(false);
  });
});

describe("countedGiving(): the flag is read as off when it doesn't count (review F1)", () => {
  it("keeps the row as it is for an active teammate, and turns only the flag off for someone who left, a guest or a bot", () => {
    const own = row({ role: "super_admin", canGive: false, allowance: 40 });
    expect(countedGiving(person("sam"), own)).toBe(own);
    for (const change of [{ isActive: false }, { isGuest: true }, { isBot: true }]) {
      expect(countedGiving(person("sam", change), own), JSON.stringify(change)).toEqual({ ...own, role: "member" });
      expect(effectiveGiving(DEFAULTS, countedGiving(person("sam", change), own))).toMatchObject({ unlimited: false, canGive: false, allowance: 40 });
    }
    expect(countedGiving(person("sam"), null)).toBeNull();
    expect(countedGiving(null, row({ canGive: false }))).toMatchObject({ canGive: false });
  });

  it("givingFor() and the snapshot (home card, /kudos balance) don't say Unlimited for a flagged teammate who left", async () => {
    const s = new MemoryStore({ people: [person("sam"), person("gil", { isActive: false })] });
    s.settings = { ...s.settings, monthlyAllowance: 30 };
    s.now = () => at("2026-11-11T10:00:00Z");
    await s.setRole("gil", "super_admin");
    await s.setRole("sam", "super_admin");
    expect(await givingFor(s, "gil")).toMatchObject({ unlimited: false, allowance: 30 });
    expect((await pointsSnapshot(s, "gil", at("2026-11-11T10:00:00Z"), TZ)).allowance).toMatchObject({ allowance: 30, remaining: 30 });
    expect((await pointsSnapshot(s, "gil", at("2026-11-11T10:00:00Z"), TZ)).allowance?.unlimited).toBeFalsy();
    expect(await givingFor(s, "sam")).toMatchObject({ unlimited: true });
  });
});

describe("allowance summary and give check for a super admin", () => {
  const config = { pointsEnabled: true, pointOptions: [0, 10, 25, 50] };
  const recipients = (...amounts: number[]) => amounts.map((amount, i) => ({ personId: `r${i}`, amount }));
  const gives: LedgerEntry[] = [
    { id: "l1", kind: "give", personId: "ana", amount: 50, giverId: "sam", kudosId: "k1", redemptionId: null, reason: null, createdBy: null, createdAt: at("2026-11-10T10:00:00Z") },
  ];

  it("the summary says unlimited and counts nothing (no allowance, no window, no reset date)", () => {
    const g = effectiveGiving(DEFAULTS, row({ role: "super_admin", allowance: 10 }));
    expect(allowanceSummary(gives, "sam", g, at("2026-11-11T10:00:00Z"), TZ)).toEqual({
      unlimited: true,
      allowance: 0,
      used: 0,
      remaining: 0,
      period: "monthly",
      resetsOn: null,
    });
    // Everyone else is counted as before.
    expect(allowanceSummary(gives, "sam", effectiveGiving(DEFAULTS, row({ allowance: 60 })), at("2026-11-11T10:00:00Z"), TZ)).toMatchObject({
      allowance: 60,
      used: 50,
      remaining: 10,
    });
  });

  it("checkGive skips only the allowance (and switch) for them; every other rule stays", () => {
    expect(checkGive({ giverId: "sam", recipients: recipients(50, 50, 50), config, remaining: 0, unlimited: true })).toEqual({ ok: true, total: 150 });
    expect(checkGive({ giverId: "sam", recipients: recipients(50), config, remaining: 0, canGive: false, unlimited: true })).toEqual({ ok: true, total: 50 });
    expect(checkGive({ giverId: "sam", recipients: [{ personId: "sam", amount: 10 }], config, remaining: 0, unlimited: true })).toMatchObject({ ok: false, problem: "self" });
    // Super give: any whole number up to the per-person limit, not only the presets.
    expect(checkGive({ giverId: "sam", recipients: recipients(30), config, remaining: 0, unlimited: true })).toEqual({ ok: true, total: 30 });
    expect(checkGive({ giverId: "sam", recipients: recipients(100_000), config, remaining: 0, unlimited: true })).toEqual({ ok: true, total: 100_000 });
    expect(checkGive({ giverId: "sam", recipients: recipients(100_001), config, remaining: 0, unlimited: true })).toMatchObject({ ok: false, problem: "not_an_option" });
    expect(checkGive({ giverId: "sam", recipients: recipients(10), config: { ...config, pointsEnabled: false }, remaining: 0, unlimited: true })).toMatchObject({
      ok: false,
      problem: "points_off",
    });
    // Not a super admin: held to what's left.
    expect(checkGive({ giverId: "sam", recipients: recipients(50), config, remaining: 0 })).toMatchObject({ ok: false, problem: "over_allowance" });
  });
});

describe("MemoryStore mirrors the super admin rules of create_kudos_with_points()", () => {
  function store(settings: Partial<Settings> = {}) {
    const s = new MemoryStore({ people: [person("sam"), person("ana"), person("bo"), person("gil", { isActive: false }), person("gus", { isGuest: true })] });
    s.settings = { ...s.settings, ...settings };
    s.now = () => at("2026-11-11T10:00:00Z");
    return s;
  }
  const kudos = (s: MemoryStore, giverId: string, points: number[], recipientIds = ["ana", "bo"].slice(0, points.length)) =>
    s.insertKudosWithPoints({ giverId, recipientIds, points, templateId: null, message: "thanks", source: "slash_command", contextPermalink: null, timeZone: TZ });
  const givenBy = (s: MemoryStore, giverId: string) => s.ledger.filter((e) => e.kind === "give" && e.giverId === giverId).reduce((n, e) => n + e.amount, 0);

  it("a super admin gives past any allowance, with giving off for them or everyone; it's all in the ledger", async () => {
    const s = store({ monthlyAllowance: 10, givingEnabledDefault: false });
    await s.savePersonGiving({ personId: "sam", canGive: false, allowance: 0, resetPeriod: null });
    await s.setRole("sam", "super_admin");
    for (let i = 0; i < 5; i += 1) await kudos(s, "sam", [50, 50]);
    expect(givenBy(s, "sam")).toBe(500);
    expect(s.ledger.filter((e) => e.personId === "ana").reduce((n, e) => n + e.amount, 0)).toBe(250);
  });

  it("every other check still applies to them", async () => {
    const s = store();
    await s.setRole("sam", "super_admin");
    await expect(kudos(s, "sam", [10], ["sam"])).rejects.toThrow(/to yourself/);
    // Super give: any amount up to the limit; over it is refused.
    await expect(kudos(s, "sam", [100_001])).rejects.toThrow(/up to 100,000 points per person/);
    await expect(kudos(s, "sam", [30])).resolves.toMatchObject({ created: true });
    s.settings.pointsEnabled = false;
    await expect(kudos(s, "sam", [10])).rejects.toThrow(/Points are turned off/);
  });

  it("others are still held to their allowance; a flagged guest or someone who left gets the normal rules", async () => {
    const s = store({ monthlyAllowance: 50 });
    await kudos(s, "ana", [50], ["bo"]);
    await expect(kudos(s, "ana", [10], ["bo"])).rejects.toThrow(/Not enough points left this month: 50 of 50 used/);
    await s.setRole("gus", "super_admin");
    await s.savePersonGiving({ personId: "gus", canGive: true, allowance: 10, resetPeriod: null });
    await expect(kudos(s, "gus", [25])).rejects.toThrow(/Not enough points left this month: 0 of 10 used/);
    await s.setRole("gil", "super_admin");
    await s.savePersonGiving({ personId: "gil", canGive: false, allowance: null, resetPeriod: null });
    await expect(kudos(s, "gil", [10])).rejects.toThrow(/Giving points is turned off for you/);
  });

  it("the flag and the giving settings are saved separately: neither overwrites the other", async () => {
    const s = store();
    s.now = () => at("2026-11-11T11:00:00Z");
    await s.resetAllowances("sam");
    await s.savePersonGiving({ personId: "sam", canGive: false, allowance: 40, resetPeriod: "weekly" });
    expect(await s.setRole("sam", "super_admin")).toEqual({
      personId: "sam",
      canGive: false,
      allowance: 40,
      resetPeriod: "weekly",
      manualResetAt: at("2026-11-11T11:00:00Z"),
      role: "super_admin",
    });
    await s.savePersonGiving({ personId: "sam", canGive: true, allowance: 60, resetPeriod: null });
    expect(await s.getPersonGiving("sam")).toMatchObject({ canGive: true, allowance: 60, role: "super_admin" });
    await s.setRole("sam", "member");
    expect(await s.getPersonGiving("sam")).toMatchObject({ canGive: true, allowance: 60, role: "member" });
    // Someone without a row gets one with only the flag.
    expect(await s.setRole("bo", "super_admin")).toEqual({ personId: "bo", canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "super_admin" });
    await expect(s.setRole("nobody", "super_admin")).rejects.toThrow(/not found/);
  });

  it("the snapshot and allowance helpers say unlimited (without reading the ledger for it)", async () => {
    const s = store({ monthlyAllowance: 10 });
    await s.setRole("sam", "super_admin");
    const giving = await givingFor(s, "sam");
    expect(giving).toMatchObject({ canGive: true, unlimited: true });
    let reads = 0;
    const listLedger = s.listLedger.bind(s);
    s.listLedger = (q) => {
      reads += 1;
      return listLedger(q);
    };
    expect(await givingAllowance(s, "sam", giving, at("2026-11-11T10:00:00Z"), TZ)).toMatchObject({ unlimited: true, resetsOn: null });
    expect(reads).toBe(0);
    expect((await pointsSnapshot(s, "sam", at("2026-11-11T10:00:00Z"), TZ)).allowance).toMatchObject({ unlimited: true });
    // Turned off: their normal allowance is back.
    await s.setRole("sam", "member");
    expect((await pointsSnapshot(s, "sam", at("2026-11-11T10:00:00Z"), TZ)).allowance).toMatchObject({ allowance: 10, remaining: 10 });
  });
});
