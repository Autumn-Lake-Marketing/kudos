import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Person } from "@/lib/domain/types";
import { parseCsv } from "./csv";
import { applyCelebrationImport, CSV_TEMPLATE, planCelebrationImport } from "./import";

function person(id: string, email: string, slackUserId: string | null = null): Person {
  return { id, slackUserId, email, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false };
}
const people = [
  person("maya", "maya.cohen@example.com"),
  person("dan", "daniel.levi@example.com", "U0DAN"),
  person("noa", "noa.shapiro@example.com"),
  person("omar", "omar.haddad@example.com"),
];

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, commas, CRLF and a BOM, with line numbers", () => {
    const records = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n"multi\nline",z');
    expect(records.map((r) => [r.line, r.cells])).toEqual([
      [1, ["a", "b"]],
      [2, ["x, y", 'say "hi"']],
      [3, [""]],
      [4, ["multi\nline", "z"]],
    ]);
  });
});

describe("CSV import of birthdays and anniversaries", () => {
  const csv = [
    "Email,Birthday,Work Start Date",
    "maya.cohen@example.com,03-14,2017-04-02", // ok
    "MAYA.COHEN@example.com,03-15,", // duplicate person
    "nobody@example.com,01-01,2020-01-01", // unknown person
    "noa.shapiro@example.com,02-30,2021-01-10", // bad birthday
    "omar.haddad@example.com,01-05,2018/06/04", // bad start date format
    ",01-01,2020-01-01", // missing email
    "daniel.levi@example.com,07-02", // wrong column count
    "omar.haddad@example.com,,", // no dates
    "", // blank line: ignored
    "noa.shapiro@example.com,02-29,", // ok (leap day, start date untouched)
  ].join("\n");

  it("imports the good rows and reports every bad row with its line and reason", () => {
    const plan = planCelebrationImport(csv, people);
    expect(plan.rowsRead).toBe(9);
    expect(plan.rowsOk).toBe(2);
    expect(plan.errors).toHaveLength(7);
    expect(plan.rowsOk + plan.errors.length).toBe(plan.rowsRead);
    expect(plan.errors.map((e) => e.line)).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(plan.errors.map((e) => e.message)).toEqual([
      expect.stringContaining("already appears on line 2"),
      expect.stringContaining("No person found for nobody@example.com"),
      expect.stringContaining('Birthday "02-30" isn\'t a real date'),
      expect.stringContaining('Start date "2018/06/04"'),
      "Missing email.",
      "Expected 3 columns but found 2.",
      "No birthday or work start date on this row.",
    ]);
    expect(plan.errors[1]!.raw).toBe("nobody@example.com,01-01,2020-01-01");
    expect(plan.updates).toEqual([
      { personId: "maya", kind: "birthday", month: 3, day: 14, year: null },
      { personId: "maya", kind: "work_anniversary", month: 4, day: 2, year: 2017 },
      { personId: "noa", kind: "birthday", month: 2, day: 29, year: null },
    ]);
  });

  it("applies the planned updates", async () => {
    const store = new MemoryStore({ people });
    const plan = planCelebrationImport(csv, people);
    expect(await applyCelebrationImport(store, plan)).toBe(3);
    expect(await store.listCelebrations()).toHaveLength(3);
  });

  it("refuses a YYYY-MM-DD birthday with a clear row error (no birth years)", () => {
    const plan = planCelebrationImport("email,birthday,work_start_date\nmaya.cohen@example.com,1990-03-14,2017-04-02\nnoa.shapiro@example.com,02-29,", people);
    expect(plan.rowsOk).toBe(1);
    expect(plan.errors).toEqual([{ line: 2, message: expect.stringContaining('Birthday "1990-03-14" has a year'), raw: "maya.cohen@example.com,1990-03-14,2017-04-02" }]);
    expect(plan.errors[0]!.message).toContain("Row not imported.");
    expect(plan.updates).toEqual([{ personId: "noa", kind: "birthday", month: 2, day: 29, year: null }]);
  });

  it("matches by slack_user_id too", () => {
    const plan = planCelebrationImport("slack_user_id,birthday\nU0DAN,07-02", people);
    expect(plan.errors).toEqual([]);
    expect(plan.updates).toEqual([{ personId: "dan", kind: "birthday", month: 7, day: 2, year: null }]);
  });

  it("rejects a file without the right columns, saying why", () => {
    expect(planCelebrationImport("name,birthday\nMaya,03-14", people).errors[0]!.message).toMatch(/email/);
    expect(planCelebrationImport("email,team\nmaya.cohen@example.com,x", people).errors[0]!.message).toMatch(/birthday/);
    expect(planCelebrationImport("", people).errors[0]!.message).toMatch(/empty/);
  });

  it("the downloadable template imports cleanly", () => {
    const plan = planCelebrationImport(CSV_TEMPLATE, people);
    expect(plan.errors).toEqual([]);
    expect(plan.rowsOk).toBe(1);
  });
});
