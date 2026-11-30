import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { CelebrationDate, Person } from "@/lib/domain/types";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { savePersonDates } from "./admin";
import { celebrationsCard } from "./card";
import { parseBirthday, parseStartDate } from "./dates";
import { celebrationsOn, observedDay } from "./match";
import { runDailyCelebrations } from "./run";

const bday = (personId: string, month: number, day: number): CelebrationDate => ({ personId, kind: "birthday", month, day, year: null });
const anniv = (personId: string, year: number, month: number, day: number): CelebrationDate => ({
  personId,
  kind: "work_anniversary",
  month,
  day,
  year,
});
const on = (year: number, month: number, day: number) => ({ year, month, day });

function person(id: string, extra: Partial<Person> = {}): Person {
  return { id, slackUserId: `U_${id}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false, ...extra };
}

describe("Feb 29", () => {
  const leapling = [bday("pri", 2, 29), anniv("ana", 2024, 2, 29)];

  it("is celebrated on Feb 28 in non-leap years", () => {
    expect(observedDay(2, 29, 2027)).toEqual({ month: 2, day: 28 });
    expect(celebrationsOn(on(2027, 2, 28), leapling)).toEqual([
      { personId: "pri", kind: "birthday", years: null },
      { personId: "ana", kind: "work_anniversary", years: 3 },
    ]);
  });

  it("is not celebrated on Mar 1 in non-leap years", () => {
    expect(celebrationsOn(on(2027, 3, 1), leapling)).toEqual([]);
  });

  it("is celebrated on Feb 29 (not Feb 28) in leap years", () => {
    expect(celebrationsOn(on(2028, 2, 28), leapling)).toEqual([]);
    expect(celebrationsOn(on(2028, 2, 29), leapling).map((m) => m.personId)).toEqual(["pri", "ana"]);
  });

  it("century rule: 2100 is not a leap year", () => {
    expect(observedDay(2, 29, 2100)).toEqual({ month: 2, day: 28 });
    expect(observedDay(2, 29, 2000)).toEqual({ month: 2, day: 29 });
  });

  it("Feb 28 birthdays are unaffected", () => {
    expect(celebrationsOn(on(2027, 2, 28), [bday("bo", 2, 28)])).toHaveLength(1);
    expect(celebrationsOn(on(2028, 2, 28), [bday("bo", 2, 28)])).toHaveLength(1);
  });
});

describe("work anniversaries", () => {
  it("counts completed years", () => {
    expect(celebrationsOn(on(2026, 11, 9), [anniv("tam", 2015, 11, 9), anniv("liam", 2025, 11, 9)])).toEqual([
      { personId: "tam", kind: "work_anniversary", years: 11 },
      { personId: "liam", kind: "work_anniversary", years: 1 },
    ]);
  });

  it("doesn't celebrate the start day itself or a future start date", () => {
    expect(celebrationsOn(on(2026, 11, 9), [anniv("new", 2026, 11, 9), anniv("future", 2027, 11, 9)])).toEqual([]);
  });

  it("only matches the exact month and day", () => {
    expect(celebrationsOn(on(2026, 11, 10), [anniv("tam", 2015, 11, 9)])).toEqual([]);
  });

  it("card shows the year count with correct plurals", () => {
    const people = new Map([person("tam"), person("liam")].map((p) => [p.id, p]));
    const card = celebrationsCard(
      [
        { personId: "liam", kind: "work_anniversary", years: 1 },
        { personId: "tam", kind: "work_anniversary", years: 11 },
      ],
      people,
    )!;
    const text = JSON.stringify(card.blocks);
    expect(text).toContain("<@U_tam>: *11 years* with the team");
    expect(text).toContain("<@U_liam>: *1 year* with the team");
    expect(text.indexOf("U_tam")).toBeLessThan(text.indexOf("U_liam"));
  });
});

describe("daily celebrations job", () => {
  function setup(dates: CelebrationDate[], people: Person[], settings = {}) {
    const store = new MemoryStore({ people, celebrations: dates });
    store.settings = { ...store.settings, kudosChannelId: "C0KUDOS", ...settings };
    return { store, slack: new FakeSlackClient() };
  }
  const TZ = "Asia/Hebron";

  it("empty day posts nothing", async () => {
    const deps = setup([bday("ann", 1, 5)], [person("ann")]);
    const result = await runDailyCelebrations(deps, { now: new Date("2026-11-09T08:00:00Z"), timeZone: TZ });
    expect(result).toEqual({ status: "skipped", detail: "Nothing to celebrate on 2026-11-09." });
    expect(deps.slack.posted).toHaveLength(0);
  });

  it("posts birthdays and anniversaries together, once per day", async () => {
    const deps = setup([bday("ann", 11, 9), anniv("ben", 2020, 11, 9)], [person("ann"), person("ben")]);
    const result = await runDailyCelebrations(deps, { now: new Date("2026-11-09T05:00:00Z"), timeZone: TZ });
    expect(result.status).toBe("posted");
    expect(deps.slack.posted).toHaveLength(1);
    expect(deps.slack.posted[0]!.channel).toBe("C0KUDOS");
    expect(deps.slack.posted[0]!.text).toBe("Happy birthday to <@U_ann>! Happy work anniversary to <@U_ben>!");
    expect(JSON.stringify(deps.slack.posted[0]!.blocks)).toContain("*6 years*");

    await runDailyCelebrations(deps, { now: new Date("2026-11-09T09:00:00Z"), timeZone: TZ });
    expect(deps.slack.posted).toHaveLength(1);
  });

  it("uses 'today' in the configured timezone", async () => {
    const deps = setup([bday("ann", 11, 9)], [person("ann")]);
    // 22:30 UTC on Nov 8 is already Nov 9 in Hebron.
    expect((await runDailyCelebrations(deps, { now: new Date("2026-11-08T22:30:00Z"), timeZone: TZ })).status).toBe("posted");
    const utc = setup([bday("ann", 11, 9)], [person("ann")]);
    expect((await runDailyCelebrations(utc, { now: new Date("2026-11-08T22:30:00Z"), timeZone: "UTC" })).status).toBe("skipped");
  });

  it("prefers the celebrations channel, and skips people who left", async () => {
    const deps = setup([bday("ann", 11, 9), bday("gone", 11, 9)], [person("ann"), person("gone", { isActive: false })], {
      celebrationsChannelId: "C0PARTY",
    });
    await runDailyCelebrations(deps, { now: new Date("2026-11-09T08:00:00Z"), timeZone: TZ });
    expect(deps.slack.posted[0]!.channel).toBe("C0PARTY");
    expect(deps.slack.posted[0]!.text).not.toContain("gone");
  });

  it("skips when turned off unless forced from test mode", async () => {
    const deps = setup([bday("ann", 11, 9)], [person("ann")], { celebrationsEnabled: false });
    expect((await runDailyCelebrations(deps, { now: new Date("2026-11-09T08:00:00Z"), timeZone: TZ })).status).toBe("skipped");
    expect((await runDailyCelebrations(deps, { now: new Date("2026-11-09T08:00:00Z"), timeZone: TZ, force: true })).status).toBe("posted");
  });
});

describe("admin date entry", () => {
  it("parses and validates dates", () => {
    expect(parseBirthday("02-29")).toEqual({ ok: true, value: { month: 2, day: 29 } });
    // A birth year is refused (month and day only, never an age).
    expect(parseBirthday("1990-03-14")).toEqual({ ok: false, error: expect.stringContaining("Kudos never keeps a birth year") });
    expect(parseBirthday("03-14-1990").ok).toBe(false);
    expect(parseBirthday("02-30").ok).toBe(false);
    expect(parseBirthday("13-01").ok).toBe(false);
    expect(parseBirthday("March 3").ok).toBe(false);
    expect(parseStartDate("2021-06-01")).toEqual({ ok: true, value: { year: 2021, month: 6, day: 1 } });
    expect(parseStartDate("2023-02-29").ok).toBe(false);
    expect(parseStartDate("06/01/2021").ok).toBe(false);
  });

  it("sets, updates and clears a person's dates", async () => {
    const store = new MemoryStore({ people: [person("ann")] });
    expect(await savePersonDates(store, "ann", { birthday: "02-29", workStartDate: "2020-01-15" })).toEqual({ ok: true });
    expect(await store.listCelebrations()).toEqual([bday("ann", 2, 29), anniv("ann", 2020, 1, 15)]);
    await savePersonDates(store, "ann", { birthday: "", workStartDate: "2021-01-15" });
    expect(await store.listCelebrations()).toEqual([anniv("ann", 2021, 1, 15)]);
  });

  it("refuses a birthday with a year and saves nothing", async () => {
    const store = new MemoryStore({ people: [person("ann")], celebrations: [bday("ann", 1, 1)] });
    expect(await savePersonDates(store, "ann", { birthday: "1990-03-14", workStartDate: "2020-01-15" })).toEqual({ ok: false, error: expect.stringContaining("never keeps a birth year") });
    expect(await store.listCelebrations()).toEqual([bday("ann", 1, 1)]);
  });

  it("saves nothing if a field is invalid", async () => {
    const store = new MemoryStore({ people: [person("ann")], celebrations: [bday("ann", 1, 1)] });
    expect(await savePersonDates(store, "ann", { birthday: "02-31", workStartDate: "2020-01-15" })).toMatchObject({ ok: false });
    expect(await store.listCelebrations()).toEqual([bday("ann", 1, 1)]);
  });
});
