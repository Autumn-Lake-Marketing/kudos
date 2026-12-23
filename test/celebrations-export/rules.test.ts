/**
 * Pure rules: opt-outs, the upcoming list (Feb 29, opt-outs flagged, counted people only),
 * celebration points (none while points are off), the weekly reminder's schedule (the weekday in
 * KUDOS_TIMEZONE, the week boundary, DST, a weekday changed mid-week), segments (any of the
 * groups, people who left left out by default, giver-or-recipient) and the report's parameters.
 */
import { describe, expect, it } from "vitest";
import { birthdayLabel, defaultPrefs, isPosted, isValidBirthday, prefsOf } from "@/lib/celebrations/prefs";
import { celebrationPoints, parseCelebrationPoints } from "@/lib/celebrations/rewards";
import { upcomingCelebrations } from "@/lib/celebrations/upcoming";
import { kudosForSegment, kudosInSegment, membersOf, parseSegmentRequest, resolveSegment, segmentQuery, segmentSplit } from "@/lib/analytics/segments";
import { parseReportRequest, reportFilename } from "@/lib/analytics/report/params";
import { isReminderDay, nextReminderDate, parseWeekday, reminderWeek } from "@/lib/reminders/schedule";
import type { AnalyticsSegment, CelebrationDate, KudosGroup, Person } from "@/lib/domain/types";

const TZ = "Asia/Hebron";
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
const bday = (personId: string, month: number, day: number): CelebrationDate => ({ personId, kind: "birthday", month, day, year: null });
const anniv = (personId: string, year: number, month: number, day: number): CelebrationDate => ({ personId, kind: "work_anniversary", month, day, year });
const group = (id: string, memberIds: string[]): KudosGroup => ({ id, name: id.toUpperCase(), memberIds, createdBy: null, createdAt: new Date(0), updatedAt: new Date(0) });

describe("opt-outs", () => {
  it("no row means both posts on; a row turns one off", () => {
    expect(defaultPrefs("ann")).toEqual({ personId: "ann", birthdayPost: true, anniversaryPost: true });
    const prefs = [{ personId: "ann", birthdayPost: false, anniversaryPost: true }];
    expect(isPosted(prefsOf(prefs, "ann"), "birthday")).toBe(false);
    expect(isPosted(prefsOf(prefs, "ann"), "work_anniversary")).toBe(true);
    expect(isPosted(prefsOf(prefs, "bo"), "birthday")).toBe(true);
  });

  it("birthdays are a month and a day that exist (Feb 29 too), shown without a year", () => {
    expect(isValidBirthday(2, 29)).toBe(true);
    expect(isValidBirthday(2, 30)).toBe(false);
    expect(isValidBirthday(4, 31)).toBe(false);
    expect(isValidBirthday(13, 1)).toBe(false);
    expect(isValidBirthday(1.5, 1)).toBe(false);
    expect(birthdayLabel({ month: 3, day: 14 })).toBe("March 14");
  });
});

describe("upcoming celebrations", () => {
  const people = [person("ann"), person("bo"), person("cy"), person("gone", { isActive: false }), person("guest", { isGuest: true }), person("bot", { isBot: true })];

  it("lists the next N days for counted teammates, soonest first, opt-outs flagged not posted", () => {
    const list = upcomingCelebrations({
      today: { year: 2026, month: 12, day: 1 },
      days: 7,
      dates: [bday("ann", 12, 3), anniv("bo", 2020, 12, 1), bday("cy", 12, 1), bday("gone", 12, 2), bday("guest", 12, 2), bday("bot", 12, 2), bday("ann2", 12, 9), anniv("cy", 2026, 12, 4)],
      people,
      prefs: [{ personId: "cy", birthdayPost: false, anniversaryPost: true }],
    });
    expect(list).toEqual([
      { date: { year: 2026, month: 12, day: 1 }, personId: "cy", kind: "birthday", years: null, posted: false },
      { date: { year: 2026, month: 12, day: 1 }, personId: "bo", kind: "work_anniversary", years: 6, posted: true },
      { date: { year: 2026, month: 12, day: 3 }, personId: "ann", kind: "birthday", years: null, posted: true },
    ]);
  });

  it("Feb 29 birthdays come up on Feb 28 in other years, and on Feb 29 in leap years", () => {
    const dates = [bday("ann", 2, 29)];
    expect(upcomingCelebrations({ today: { year: 2027, month: 2, day: 25 }, days: 7, dates, people, prefs: [] }).map((u) => u.date)).toEqual([{ year: 2027, month: 2, day: 28 }]);
    expect(upcomingCelebrations({ today: { year: 2028, month: 2, day: 25 }, days: 7, dates, people, prefs: [] }).map((u) => u.date)).toEqual([{ year: 2028, month: 2, day: 29 }]);
  });

  it("birthdays never carry an age", () => {
    const list = upcomingCelebrations({ today: { year: 2026, month: 3, day: 14 }, days: 1, dates: [bday("ann", 3, 14)], people, prefs: [] });
    expect(list[0]!.years).toBeNull();
  });
});

describe("celebration points", () => {
  const settings = { pointsEnabled: true, birthdayPoints: 25, anniversaryPoints: 100 };
  it("pays the amount per kind, nothing while points are off", () => {
    expect(celebrationPoints(settings, "birthday")).toBe(25);
    expect(celebrationPoints(settings, "work_anniversary")).toBe(100);
    expect(celebrationPoints({ ...settings, pointsEnabled: false }, "birthday")).toBe(0);
    expect(celebrationPoints({ ...settings, birthdayPoints: 0 }, "birthday")).toBe(0);
  });
  it("reads a form field: 0 to 10,000 whole points", () => {
    expect(parseCelebrationPoints("", "Birthday points")).toEqual({ ok: true, value: 0 });
    expect(parseCelebrationPoints(" 50 ", "Birthday points")).toEqual({ ok: true, value: 50 });
    expect(parseCelebrationPoints("10001", "Birthday points")).toMatchObject({ ok: false });
    expect(parseCelebrationPoints("-5", "Birthday points")).toMatchObject({ ok: false });
    expect(parseCelebrationPoints("2.5", "Birthday points")).toMatchObject({ ok: false });
  });
});

describe("the weekly reminder's schedule", () => {
  it("reads a weekday 0-6", () => {
    expect(parseWeekday("4")).toBe(4);
    expect(parseWeekday("0")).toBe(0);
    for (const bad of ["7", "-1", "thu", "", null]) expect(parseWeekday(bad)).toBeNull();
  });

  it("is due on the weekday in KUDOS_TIMEZONE, not UTC (the week boundary)", () => {
    // Saturday 23:30 UTC on Nov 28 2026 is already Sunday 01:30 in Hebron.
    const late = new Date("2026-11-28T23:30:00Z");
    expect(isReminderDay(late, TZ, 0)).toBe(true);
    expect(isReminderDay(late, TZ, 6)).toBe(false);
    expect(isReminderDay(late, "UTC", 6)).toBe(true);
    expect(reminderWeek(late, TZ).key).toBe("2026-11-29");
    expect(reminderWeek(late, "UTC").key).toBe("2026-11-22");
  });

  it("DST changes don't move the day or the week (Hebron, Mar 28 and Oct 24 2026)", () => {
    // Clocks jump forward early on Saturday Mar 28; the cron runs at 09:00 UTC.
    expect(isReminderDay(new Date("2026-03-28T09:00:00Z"), TZ, 6)).toBe(true);
    expect(reminderWeek(new Date("2026-03-28T09:00:00Z"), TZ).key).toBe("2026-03-22");
    expect(reminderWeek(new Date("2026-03-28T21:30:00Z"), TZ).key).toBe("2026-03-29");
    // Clocks go back early on Saturday Oct 24.
    expect(isReminderDay(new Date("2026-10-22T09:00:00Z"), TZ, 4)).toBe(true);
    expect(isReminderDay(new Date("2026-10-24T09:00:00Z"), TZ, 6)).toBe(true);
    expect(reminderWeek(new Date("2026-10-24T21:59:00Z"), TZ).key).toBe("2026-10-18");
    expect(reminderWeek(new Date("2026-10-24T22:00:00Z"), TZ).key).toBe("2026-10-25");
  });

  it("previews the next send: today if not sent yet, else the next week; nothing while off", () => {
    const tue = new Date("2026-12-01T10:00:00Z"); // Tuesday Dec 1 in Hebron (week of Nov 29)
    const base = { kudosReminderEnabled: true, kudosReminderWeekday: 4, lastKudosReminderWeekStart: null };
    expect(nextReminderDate(tue, TZ, base)).toEqual({ year: 2026, month: 12, day: 3 });
    expect(nextReminderDate(tue, TZ, { ...base, kudosReminderWeekday: 2 })).toEqual({ year: 2026, month: 12, day: 1 });
    // Already sent this week (say on Monday, before the weekday was changed to Thursday): next week.
    expect(nextReminderDate(tue, TZ, { ...base, lastKudosReminderWeekStart: "2026-11-29" })).toEqual({ year: 2026, month: 12, day: 10 });
    expect(nextReminderDate(tue, TZ, { ...base, kudosReminderWeekday: 1 })).toEqual({ year: 2026, month: 12, day: 7 });
    expect(nextReminderDate(tue, TZ, { ...base, kudosReminderEnabled: false })).toBeNull();
  });
});

describe("segments", () => {
  const people = [person("ann"), person("bo"), person("cy"), person("gone", { isActive: false }), person("bot", { isBot: true })];
  const groups = [group("eng", ["ann", "gone", "bot"]), group("ops", ["bo"])];
  const segment = (extra: Partial<AnalyticsSegment> = {}): AnalyticsSegment => ({ id: "seg1", name: "Builders", groupIds: ["eng", "ops"], includeInactive: false, createdBy: null, createdAt: new Date(0), updatedAt: new Date(0), ...extra });

  it("parses ?segment= first, then ?groups=; anything malformed is everyone", () => {
    expect(parseSegmentRequest({ segment: "seg1", groups: "eng" })).toEqual({ kind: "segment", segmentId: "seg1" });
    expect(parseSegmentRequest({ groups: "eng, ops,eng" })).toEqual({ kind: "groups", groupIds: ["eng", "ops"] });
    expect(parseSegmentRequest({ groups: "eng;drop table" })).toEqual({ kind: "everyone" });
    expect(parseSegmentRequest({ segment: "../x" })).toEqual({ kind: "everyone" });
    expect(parseSegmentRequest({})).toEqual({ kind: "everyone" });
    expect(segmentQuery({ kind: "groups", groupIds: ["eng", "ops"] })).toBe("groups=eng,ops");
  });

  it("members: anyone in any of the groups; people who left only when asked; never bots", () => {
    expect([...membersOf(["eng", "ops"], groups, people)].sort()).toEqual(["ann", "bo"]);
    expect([...membersOf(["eng"], groups, people, true)].sort()).toEqual(["ann", "gone"]);
    expect(resolveSegment({ kind: "segment", segmentId: "seg1" }, { segments: [segment({ includeInactive: true })], groups, people }).members).toEqual(new Set(["ann", "gone", "bo"]));
  });

  it("resolves unknown segments and groups to everyone, saying so", () => {
    expect(resolveSegment({ kind: "segment", segmentId: "nope" }, { segments: [], groups, people })).toMatchObject({ members: null, missing: true, label: "Everyone" });
    expect(resolveSegment({ kind: "groups", groupIds: ["nope"] }, { segments: [], groups, people })).toMatchObject({ members: null, missing: true });
    expect(resolveSegment({ kind: "groups", groupIds: ["eng", "nope"] }, { segments: [], groups, people })).toMatchObject({ label: "ENG", missing: true, groupIds: ["eng"] });
  });

  it("a kudos counts when its giver OR any recipient is in the segment, with given / received splits", () => {
    const members = new Set(["ann", "bo"]);
    const kudos = [
      { giverId: "ann", recipientIds: ["cy"] },
      { giverId: "cy", recipientIds: ["bo", "gone"] },
      { giverId: "cy", recipientIds: ["gone"] },
      { giverId: "ann", recipientIds: ["bo"] },
    ];
    expect(kudosInSegment(kudos[2]!, members)).toBe(false);
    expect(kudosForSegment(kudos, members)).toHaveLength(3);
    expect(segmentSplit(kudos, members)).toEqual({ total: 3, givenBy: 2, receivedBy: 2 });
    expect(segmentSplit(kudos, null)).toEqual({ total: 4, givenBy: 4, receivedBy: 4 });
  });
});

describe("report parameters", () => {
  const now = new Date("2026-12-01T10:00:00Z");
  const opts = { now, timeZone: TZ, pointsEnabled: true };

  it("defaults: last 3 months, every dataset, Excel", () => {
    const r = parseReportRequest(new URLSearchParams(""), opts);
    expect(r.ok && r.request).toMatchObject({ range: "3m", format: "xlsx", datasets: ["people", "kudos", "ledger", "redemptions", "awards", "challenges", "qr", "surveys"], to: { year: 2026, month: 12, day: 1 } });
    expect(r.ok && r.request.window!.start.toISOString()).toBe("2026-08-29T21:00:00.000Z");
  });

  it("custom dates are local days, inclusive; both are needed and in order", () => {
    const r = parseReportRequest(new URLSearchParams("from=2026-11-01&to=2026-11-30&format=csv&datasets=people,kudos"), opts);
    expect(r.ok && r.request).toMatchObject({ range: "custom", format: "csv", datasets: ["people", "kudos"] });
    expect(r.ok && [r.request.window!.start.toISOString(), r.request.window!.end.toISOString()]).toEqual(["2026-10-31T22:00:00.000Z", "2026-11-30T22:00:00.000Z"]);
    expect(parseReportRequest(new URLSearchParams("from=2026-11-01"), opts)).toMatchObject({ ok: false });
    expect(parseReportRequest(new URLSearchParams("from=2026-11-30&to=2026-11-01"), opts)).toMatchObject({ ok: false, error: "The start date is after the end date." });
    expect(parseReportRequest(new URLSearchParams("from=2026-02-30&to=2026-03-01"), opts)).toMatchObject({ ok: false });
  });

  it("repeated datasets, all time, the segment; unknown datasets, formats and ranges refused", () => {
    const r = parseReportRequest(new URLSearchParams("range=all&datasets=surveys&datasets=people&segment=seg1"), opts);
    expect(r.ok && r.request).toMatchObject({ range: "all", window: null, from: null, datasets: ["people", "surveys"], segment: { kind: "segment", segmentId: "seg1" } });
    expect(parseReportRequest(new URLSearchParams("datasets=people,secrets"), opts)).toMatchObject({ ok: false });
    expect(parseReportRequest(new URLSearchParams("format=pdf"), opts)).toMatchObject({ ok: false });
    expect(parseReportRequest(new URLSearchParams("range=forever"), opts)).toMatchObject({ ok: false });
  });

  it("points off: the ledger and redemptions aren't offered and are refused when asked for", () => {
    const off = { ...opts, pointsEnabled: false };
    const r = parseReportRequest(new URLSearchParams(""), off);
    expect(r.ok && r.request.datasets).toEqual(["people", "kudos", "awards", "challenges", "qr", "surveys"]);
    expect(parseReportRequest(new URLSearchParams("datasets=ledger"), off)).toMatchObject({ ok: false, error: expect.stringContaining("Points are turned off") });
  });

  it("names the file kudos-report-<range>-<date>.<ext>", () => {
    const today = { year: 2026, month: 12, day: 1 };
    expect(reportFilename({ range: "3m", format: "xlsx", datasets: ["people", "kudos"] }, today)).toBe("kudos-report-last-3-months-2026-12-01.xlsx");
    expect(reportFilename({ range: "all", format: "csv", datasets: ["people"] }, today)).toBe("kudos-report-all-time-2026-12-01.csv");
    expect(reportFilename({ range: "custom", format: "csv", datasets: ["people", "kudos"] }, today)).toBe("kudos-report-custom-2026-12-01.zip");
  });
});
