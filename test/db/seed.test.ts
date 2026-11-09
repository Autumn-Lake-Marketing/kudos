import { describe, expect, it } from "vitest";
import { DEFAULT_VALUES } from "@/lib/domain/default-values";
import { buildFakeData } from "@/lib/seed/fake-data";
import { renderSeedSql } from "@/lib/seed/seed-sql";
import { readMigrations, readSeed } from "./migrations";

describe("seed", () => {
  it("supabase/seed.sql is up to date with the generator (run `npm run seed:generate`)", () => {
    expect(readSeed()).toBe(renderSeedSql());
  });

  it("uses fake people only", () => {
    const { people } = buildFakeData();
    expect(people.length).toBeGreaterThanOrEqual(15);
    for (const p of people) expect(p.email).toMatch(/@example\.com$/);
  });

  it("includes a Feb 29 birthday so leap-day handling shows up on staging", () => {
    expect(buildFakeData().celebrations.some((c) => c.kind === "birthday" && c.month === 2 && c.day === 29)).toBe(true);
  });

  it("default values migration matches DEFAULT_VALUES", () => {
    const sql = readMigrations().find((m) => m.file.includes("default_values"))!.sql;
    expect(DEFAULT_VALUES.map((v) => v.name)).toEqual([
      "Teamwork",
      "Compassion",
      "Going the Extra Mile",
      "Integrity",
      "Growth",
    ]);
    for (const v of DEFAULT_VALUES) {
      expect(sql).toContain(`('${v.id}', '${v.name}', '${v.emoji}', '${v.description}', ${v.sortOrder})`);
    }
  });
});
