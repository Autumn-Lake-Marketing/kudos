import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { amountHint, rateRuleText } from "@/lib/points/amounts";
import { giftCardValueText } from "@/lib/slack/views";

const root = path.resolve(import.meta.dirname, "..", "..");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

describe('"10 points = $1": one helper from settings.dollarsPerPoint', () => {
  it("says how many points make a dollar", () => {
    expect(rateRuleText(0.1)).toBe("10 points = $1");
    expect(rateRuleText(0.05)).toBe("20 points = $1");
    expect(rateRuleText(0.025)).toBe("40 points = $1");
    expect(rateRuleText(0.01)).toBe("100 points = $1");
    expect(rateRuleText(0.0001)).toBe("10,000 points = $1");
    expect(rateRuleText(1)).toBe("1 point = $1");
    expect(rateRuleText(0.5)).toBe("2 points = $1");
  });

  it("keeps the per-point form when the points per dollar aren't whole", () => {
    expect(rateRuleText(0.0333)).toBe("1 point = $0.0333");
    expect(rateRuleText(0.03)).toBe("1 point = $0.03");
    expect(rateRuleText(2)).toBe("1 point = $2.00");
    expect(rateRuleText(0.15)).toBe("1 point = $0.15");
  });

  it("is null without a point value", () => {
    expect(rateRuleText(0)).toBeNull();
    expect(rateRuleText(-1)).toBeNull();
    expect(rateRuleText(Number.NaN)).toBeNull();
  });

  it("the super-give line and the gift card hint use it", () => {
    expect(giftCardValueText(50, 3, 0.1)).toBe("3 people × 50 points = 150 points = $15.00 in gift cards (10 points = $1).");
    expect(giftCardValueText(null, 0, 0.05)).toBe("20 points = $1 in gift cards.");
    expect(amountHint({ minCents: 500, maxCents: 10_000 }, 0.1)).toBe("Between $5 and $100. 10 points = $1.");
    expect(amountHint({ minCents: 500, maxCents: 10_000 }, 0)).toBe("Between $5 and $100.");
  });

  it('no "each point is" / "1 point = 10 cents" wording is left in the app, Slack copy, README or tests', () => {
    const OLD = /each point is|point is worth|1 point = 10 cents|1 point = \$0\.10|10 cents a point/i;
    const files = [
      ...filesUnder(path.join(root, "src")),
      ...filesUnder(path.join(root, "test")).filter((f) => !f.endsWith("rate-wording.test.ts")),
      path.join(root, "README.md"),
      path.join(root, "supabase", "README.md"),
      path.join(root, "slack", "manifest.yml"),
    ].filter((f) => /\.(ts|tsx|md|yml)$/.test(f));
    for (const file of files) {
      expect(readFileSync(file, "utf8"), path.relative(root, file)).not.toMatch(OLD);
    }
  });
});
