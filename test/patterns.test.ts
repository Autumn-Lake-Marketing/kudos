import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** Every `pattern="…"` in the app's pages and components. */
const patterns = filesUnder(path.join(root, "src"))
  .filter((f) => f.endsWith(".tsx"))
  .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/\bpattern="([^"]*)"/g)].map((m) => ({ file: path.relative(root, f), pattern: m[1]! })));

/** Browsers compile a `pattern` attribute as ^(?:…)$ with the `v` flag; an invalid one is ignored. */
const asBrowser = (pattern: string) => new RegExp(`^(?:${pattern})$`, "v");

describe("input patterns", () => {
  it("are all valid with the `v` regex flag (so browsers actually check them)", () => {
    expect(patterns.length).toBeGreaterThan(3);
    for (const { file, pattern } of patterns) expect(() => asBrowser(pattern), `${file}: ${pattern}`).not.toThrow();
  });

  it("the points adjustment field takes 50, +50 and -20, but not 5- or 0x10", () => {
    const amount = patterns.find((p) => p.file.endsWith(path.join("admin", "points", "page.tsx")) && p.pattern.includes("0-9]+"))!;
    expect(amount.pattern).toBe("[\\+\\-]?[0-9]+");
    const re = asBrowser(amount.pattern);
    for (const ok of ["50", "+50", "-20"]) expect(re.test(ok), ok).toBe(true);
    for (const bad of ["5-", "0x10", "--5", ""]) expect(re.test(bad), bad).toBe(false);
  });
});
