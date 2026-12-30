import { describe, expect, it } from "vitest";
import { centsForPoints, moneyText } from "@/lib/points/amounts";
import { capLabel, MAX_POINTS_CHOICES, pointsChoices, pointsOptionLabel, pointsTotalText, typedAmount, type PointsChoicesInput } from "@/lib/points/entry";
import { MAX_POINTS_PER_PERSON } from "@/lib/points/math";

/**
 * The one points field's choices (src/lib/points/entry.ts): what it lists for what was typed and
 * how each amount reads. Super admins type any amount and see dollars; everyone else picks presets
 * and never sees "$".
 */

const PRESETS = [0, 10, 25, 50];
const member = (over: Partial<PointsChoicesInput> = {}): PointsChoicesInput => ({ query: "", presets: PRESETS, remaining: 100, unlimited: false, recipients: 1, dollarsPerPoint: 0.1, showDollars: false, ...over });
const boss = (over: Partial<PointsChoicesInput> = {}): PointsChoicesInput => member({ unlimited: true, showDollars: true, remaining: 0, ...over });
const labels = (input: PointsChoicesInput) => pointsChoices(input).map((c) => c.label);
const values = (input: PointsChoicesInput) => pointsChoices(input).map((c) => c.value);

describe("typedAmount()", () => {
  it("digits, with commas, spaces or a leading + ignored; anything else is no amount", () => {
    expect(typedAmount("5000")).toBe(5000);
    expect(typedAmount(" +5,000 ")).toBe(5000);
    expect(typedAmount("1 500")).toBe(1500);
    expect(typedAmount("0")).toBe(0);
    for (const bad of ["", "abc", "1.5", "-5", "5k", "$50", "1e3", "9".repeat(13)]) expect(typedAmount(bad), bad).toBeNull();
  });
});

describe("pointsOptionLabel()", () => {
  it("No points; a preset '+50 points'; a super admin's own amount '5,000 points ($500.00)'; dollars only when asked for and a point value is set", () => {
    const opts = { presets: PRESETS, dollarsPerPoint: 0.1 };
    expect(pointsOptionLabel(0, { ...opts, showDollars: true })).toBe("No points");
    expect(pointsOptionLabel(50, { ...opts, showDollars: false })).toBe("+50 points");
    expect(pointsOptionLabel(50, { ...opts, showDollars: true })).toBe("+50 points ($5.00)");
    expect(pointsOptionLabel(5000, { ...opts, showDollars: true })).toBe("5,000 points ($500.00)");
    expect(pointsOptionLabel(1, { ...opts, showDollars: true })).toBe("1 point ($0.10)");
    expect(pointsOptionLabel(5000, { ...opts, showDollars: true, dollarsPerPoint: 0 })).toBe("5,000 points");
    // Rounding is centsForPoints()'s (whole cents, rounded down), as everywhere else.
    expect(pointsOptionLabel(37, { presets: PRESETS, dollarsPerPoint: 0.025, showDollars: true })).toBe(`37 points (${moneyText(centsForPoints(37, 0.025)!)})`);
    expect(pointsOptionLabel(MAX_POINTS_PER_PERSON, { ...opts, showDollars: true }).length).toBeLessThanOrEqual(75);
    expect(capLabel({ dollarsPerPoint: 0.1, showDollars: true })).toBe("100,000 points ($10,000.00): the most for each person");
    expect(capLabel({ dollarsPerPoint: 0.1, showDollars: false })).toBe("100,000 points: the most for each person");
  });
});

describe("pointsChoices(): members and regular admins (presets only, points only)", () => {
  it("opened with nothing typed: No points and the presets they can afford", () => {
    expect(labels(member())).toEqual(["No points", "+10 points", "+25 points", "+50 points"]);
    expect(values(member({ remaining: 30 }))).toEqual(["0", "10", "25"]);
    expect(values(member({ remaining: 0 }))).toEqual(["0"]);
  });

  it("presets above their allowance ÷ the people picked are left out", () => {
    expect(values(member({ remaining: 100, recipients: 3 }))).toEqual(["0", "10", "25"]);
    expect(values(member({ remaining: 100, recipients: 10 }))).toEqual(["0", "10"]);
    expect(values(member({ remaining: 100, recipients: 0 }))).toEqual(["0", "10", "25", "50"]);
  });

  it("digits typed: the matching presets only (all of them when none match), never the typed amount", () => {
    expect(labels(member({ query: "5" }))).toEqual(["+50 points"]);
    expect(labels(member({ query: "2" }))).toEqual(["+25 points"]);
    expect(labels(member({ query: "1" }))).toEqual(["+10 points"]);
    expect(labels(member({ query: "37" }))).toEqual(["No points", "+10 points", "+25 points", "+50 points"]);
    expect(labels(member({ query: "5000" }))).toEqual(["No points", "+10 points", "+25 points", "+50 points"]);
    expect(values(member({ query: "50", remaining: 30 }))).toEqual(["0", "10", "25"]);
    expect(labels(member({ query: "abc" }))).toEqual(["No points", "+10 points", "+25 points", "+50 points"]);
  });

  it("never a '$' in any option, whatever is typed, even with showDollars passed by mistake", () => {
    for (const query of ["", "5", "37", "5000", "100001", "abc", "+1,000"]) {
      for (const input of [member({ query }), member({ query, showDollars: true })]) {
        for (const c of pointsChoices(input)) {
          expect(c.label, query).not.toContain("$");
          expect(["0", "10", "25", "50"], query).toContain(c.value);
        }
      }
    }
  });
});

describe("pointsChoices(): super admins (any amount, dollars)", () => {
  it("opened: No points and every preset, with dollars", () => {
    expect(labels(boss())).toEqual(["No points", "+10 points ($1.00)", "+25 points ($2.50)", "+50 points ($5.00)"]);
  });

  it("digits typed: that amount first, then the presets starting with those digits", () => {
    expect(pointsChoices(boss({ query: "5000" }))).toEqual([{ label: "5,000 points ($500.00)", value: "5000" }]);
    expect(labels(boss({ query: "5" }))).toEqual(["5 points ($0.50)", "+50 points ($5.00)"]);
    expect(labels(boss({ query: "+1,5" }))).toEqual(["15 points ($1.50)"]);
    // Typing a preset: the preset once, with its preset label.
    expect(labels(boss({ query: "25" }))).toEqual(["+25 points ($2.50)"]);
    expect(labels(boss({ query: "0" }))).toEqual(["No points", "+10 points ($1.00)", "+25 points ($2.50)", "+50 points ($5.00)"]);
    // Their allowance doesn't apply.
    expect(values(boss({ query: "", remaining: 0, recipients: 10 }))).toEqual(["0", "10", "25", "50"]);
  });

  it("past the limit: the limit, with the cap text", () => {
    expect(pointsChoices(boss({ query: "250000" }))).toEqual([{ label: "100,000 points ($10,000.00): the most for each person", value: String(MAX_POINTS_PER_PERSON) }]);
    expect(pointsChoices(boss({ query: "100000" }))).toEqual([{ label: "100,000 points ($10,000.00)", value: "100000" }]);
  });

  it("no point value set: no dollars", () => {
    for (const c of pointsChoices(boss({ query: "5000", dollarsPerPoint: 0 }))) expect(c.label).not.toContain("$");
    expect(labels(boss({ query: "5000", showDollars: false }))).toEqual(["5,000 points"]);
  });

  it("at most 100 options (Slack's limit)", () => {
    const many = Array.from({ length: 150 }, (_, i) => i + 1);
    expect(pointsChoices(boss({ presets: many }))).toHaveLength(MAX_POINTS_CHOICES);
    expect(pointsChoices(boss({ presets: many, query: "1" })).length).toBeLessThanOrEqual(MAX_POINTS_CHOICES);
    expect(pointsChoices(member({ presets: many, remaining: 10_000 }))).toHaveLength(MAX_POINTS_CHOICES);
  });
});

describe("pointsTotalText()", () => {
  it("two or more people and an amount; a super admin with dollars, everyone else points and what's left", () => {
    expect(pointsTotalText({ perPerson: 500, people: 3, unlimited: true, remaining: 0, dollarsPerPoint: 0.1 })).toBe("3 people × 500 points = 1,500 points = $150.00 in gift cards (10 points = $1).");
    expect(pointsTotalText({ perPerson: 500, people: 3, unlimited: true, remaining: 0, dollarsPerPoint: 0 })).toBe("3 people × 500 points = 1,500 points.");
    expect(pointsTotalText({ perPerson: 50, people: 3, unlimited: false, remaining: 400, dollarsPerPoint: 0.1 })).toBe("3 people × 50 points = 150 points. You'll have 250 left.");
    expect(pointsTotalText({ perPerson: 50, people: 3, unlimited: false, remaining: 100, dollarsPerPoint: 0.1 })).toBe("3 people × 50 points = 150 points, more than the 100 points you have left.");
    expect(pointsTotalText({ perPerson: 50, people: 1, unlimited: true, remaining: 0, dollarsPerPoint: 0.1 })).toBeNull();
    expect(pointsTotalText({ perPerson: 0, people: 3, unlimited: true, remaining: 0, dollarsPerPoint: 0.1 })).toBeNull();
    expect(pointsTotalText({ perPerson: 50, people: 3, unlimited: false, remaining: 400, dollarsPerPoint: 0.1 })).not.toContain("$");
  });
});
