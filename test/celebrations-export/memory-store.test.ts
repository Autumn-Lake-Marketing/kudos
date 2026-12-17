/**
 * MemoryStore mirrors the migration: birth years refused, the signed-in teammate's own birthday
 * and switches, the service role's switches for a known teammate, celebration rewards once per
 * person, kind and year (none while points are off), segments and the export log.
 */
import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { PointsRuleError } from "@/lib/data/store";
import type { Person } from "@/lib/domain/types";
import { balanceOf } from "@/lib/points/math";

const person = (id: string, extra: Partial<Person> = {}): Person => ({
  id,
  slackUserId: `U_${id}`,
  email: `${id}@example.com`,
  displayName: id,
  realName: null,
  avatarUrl: null,
  title: null,
  isActive: true,
  isBot: false,
  ...extra,
});

function store() {
  const s = new MemoryStore({ people: [person("ann"), person("bo"), person("guest", { isGuest: true }), person("gone", { isActive: false })] });
  s.now = () => new Date("2026-12-01T10:00:00Z");
  return s;
}

describe("birthday privacy and self-service", () => {
  it("refuses a birthday with a year, keeps anniversaries' years", async () => {
    const s = store();
    await expect(s.setCelebration({ personId: "ann", kind: "birthday", month: 3, day: 14, year: 1990 })).rejects.toThrow(/kudos_celebrations_birthday_no_year_check/);
    await expect(s.setCelebrations([{ personId: "ann", kind: "birthday", month: 3, day: 14, year: 1990 }])).rejects.toThrow(/no_year/);
    await s.setCelebration({ personId: "ann", kind: "work_anniversary", month: 6, day: 1, year: 2019 });
    expect(await s.listCelebrations({ personId: "ann" })).toEqual([{ personId: "ann", kind: "work_anniversary", month: 6, day: 1, year: 2019 }]);
  });

  it("the signed-in teammate sets, reads and clears only their own birthday", async () => {
    const s = store();
    await s.setCelebration({ personId: "bo", kind: "birthday", month: 7, day: 2, year: null });
    s.sessionPersonId = "ann";
    expect(await s.getMyCelebrations()).toEqual({ birthday: null, hasStartDate: false, birthdayPost: true, anniversaryPost: true });
    await s.setMyBirthday(2, 29);
    expect(await s.getMyCelebrations()).toMatchObject({ birthday: { month: 2, day: 29 } });
    await expect(s.setMyBirthday(2, 30)).rejects.toBeInstanceOf(PointsRuleError);
    await expect(s.setMyBirthday(13, 1)).rejects.toThrow("Pick a month");
    await s.clearMyBirthday();
    expect(await s.listCelebrations()).toEqual([{ personId: "bo", kind: "birthday", month: 7, day: 2, year: null }]);
    for (const who of ["guest", "gone", null]) {
      s.sessionPersonId = who;
      expect(await s.getMyCelebrations()).toBeNull();
      await expect(s.setMyBirthday(1, 1)).rejects.toThrow(/Only active teammates/);
    }
  });

  it("switches: their own through the session, a known teammate's through the service role", async () => {
    const s = store();
    s.sessionPersonId = "ann";
    expect(await s.setMyCelebrationPrefs({ birthdayPost: false })).toEqual({ personId: "ann", birthdayPost: false, anniversaryPost: true });
    expect(await s.setCelebrationPrefsFor("bo", { anniversaryPost: false })).toEqual({ personId: "bo", birthdayPost: true, anniversaryPost: false });
    expect(await s.getCelebrationPrefs("ann")).toEqual({ personId: "ann", birthdayPost: false, anniversaryPost: true });
    expect(await s.getCelebrationPrefs("cy")).toEqual({ personId: "cy", birthdayPost: true, anniversaryPost: true });
    await expect(s.setCelebrationPrefsFor("guest", { birthdayPost: false })).rejects.toThrow(/Only active teammates/);
    expect((await s.listCelebrationPrefs()).map((p) => p.personId).sort()).toEqual(["ann", "bo"]);
  });
});

describe("celebration rewards", () => {
  it("once per person, kind and year, even under retries at once; counted in the balance", async () => {
    const s = store();
    await s.setCelebration({ personId: "ann", kind: "birthday", month: 12, day: 1, year: null });
    await s.setCelebration({ personId: "ann", kind: "work_anniversary", month: 12, day: 1, year: 2020 });
    const results = await Promise.all(Array.from({ length: 5 }, () => s.grantCelebrationReward({ personId: "ann", kind: "birthday", year: 2026, points: 25 })));
    expect(results.filter((r) => r.granted)).toHaveLength(1);
    expect(results.filter((r) => r.reason === "already")).toHaveLength(4);
    expect((await s.grantCelebrationReward({ personId: "ann", kind: "work_anniversary", year: 2026, points: 100 })).granted).toBe(true);
    expect((await s.grantCelebrationReward({ personId: "ann", kind: "birthday", year: 2027, points: 25 })).granted).toBe(true);
    const rewards = s.ledger.filter((e) => e.source === "celebration");
    expect(rewards.map((e) => e.amount)).toEqual([25, 100, 25]);
    expect(balanceOf(s.ledger, "ann").available).toBe(150);
    expect((await s.listCelebrationRewards({ personId: "ann" })).map((r) => [r.kind, r.year])).toEqual(expect.arrayContaining([["birthday", 2026], ["work_anniversary", 2026], ["birthday", 2027]]));
  });

  it("nothing while points are off, for 0 points, without the date or for people who aren't counted", async () => {
    const s = store();
    await s.setCelebration({ personId: "guest", kind: "birthday", month: 12, day: 1, year: null });
    s.settings.pointsEnabled = false;
    expect(await s.grantCelebrationReward({ personId: "ann", kind: "birthday", year: 2026, points: 25 })).toEqual({ granted: false, reason: "points_off" });
    s.settings.pointsEnabled = true;
    expect(await s.grantCelebrationReward({ personId: "ann", kind: "birthday", year: 2026, points: 0 })).toEqual({ granted: false, reason: "no_points" });
    expect(await s.grantCelebrationReward({ personId: "ann", kind: "birthday", year: 2026, points: 25 })).toEqual({ granted: false, reason: "no_date" });
    expect(await s.grantCelebrationReward({ personId: "guest", kind: "birthday", year: 2026, points: 25 })).toEqual({ granted: false, reason: "not_counted" });
    await expect(s.grantCelebrationReward({ personId: "ann", kind: "birthday", year: 2020, points: 25 })).rejects.toThrow(/isn't this year/);
    expect(s.ledger).toEqual([]);
  });
});

describe("segments and the export log", () => {
  it("saves segments like kudos_save_segment()", async () => {
    const s = store();
    const eng = await s.saveGroup(null, { name: "Engineering", memberIds: ["ann"] });
    const id = await s.saveSegment(null, { name: "Builders", groupIds: [eng, eng], includeInactive: false, actor: "head@example.com" });
    expect(await s.listSegments()).toMatchObject([{ id, name: "Builders", groupIds: [eng], includeInactive: false, createdBy: "head@example.com" }]);
    await expect(s.saveSegment(null, { name: "builders", groupIds: [eng], includeInactive: false })).rejects.toThrow(/already a segment/);
    await expect(s.saveSegment(null, { name: "None", groupIds: [], includeInactive: false })).rejects.toThrow(/at least one group/);
    await expect(s.saveSegment(null, { name: "Ghost", groupIds: ["nope"], includeInactive: false })).rejects.toThrow(/doesn't exist/);
    await s.deleteSegment(id);
    expect(await s.listSegments()).toEqual([]);
  });

  it("logs exports with filters only, newest first", async () => {
    const s = store();
    await s.logExport({ adminId: "ann", adminEmail: " Ann@Example.com ", datasets: ["people"], format: "csv", range: "3m", from: "2026-09-01", to: "2026-12-01", segmentId: null, groupIds: [], rowCount: 4 });
    s.now = () => new Date("2026-12-01T11:00:00Z");
    await s.logExport({ adminId: "ann", adminEmail: "ann@example.com", datasets: ["kudos", "surveys"], format: "xlsx", range: "all", from: null, to: null, segmentId: "seg", groupIds: ["g1"], rowCount: 9 });
    const log = await s.listExportLog({ limit: 20 });
    expect(log.map((e) => [e.format, e.filters])).toEqual([
      ["xlsx", { range: "all", segment: "seg", groups: ["g1"] }],
      ["csv", { range: "3m", from: "2026-09-01", to: "2026-12-01" }],
    ]);
    expect(log[1]!.adminEmail).toBe("ann@example.com");
    await expect(s.logExport({ adminId: null, adminEmail: "a@example.com", datasets: [], format: "csv", range: null, from: null, to: null, segmentId: null, groupIds: [], rowCount: 0 })).rejects.toThrow(/check constraint/);
  });
});
