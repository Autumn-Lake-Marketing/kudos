import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Nothing imports Next's internals (the package's `dist` folder): they change without notice
 * between versions, and the built-in 404 view imported from there put its own <title> on every
 * 404 next to ours. Public entry points only (`next`, `next/navigation`, `next/link`, …).
 */

const ROOT = path.join(import.meta.dirname, "..");
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", ".vercel", "coverage", "out"]);
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : walk(path.join(dir, e.name));
    return CODE.test(e.name) ? [path.join(dir, e.name)] : [];
  });
}

// Spelled in pieces so this file doesn't match itself.
const INTERNALS = ["next", "dist"].join("/");
/** A module specifier (import, export … from, import(), require(), vi.mock()) that starts with it. */
const SPECIFIER = new RegExp(`["'\`]${INTERNALS}(?:/|["'\`])`);

const FILES = walk(ROOT);
const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");

describe("no Next internals", () => {
  it("finds the repo's code (so the check below can't pass on nothing)", () => {
    const files = FILES.map(rel);
    expect(files.length).toBeGreaterThan(300);
    for (const file of ["src/app/not-found.tsx", "src/app/layout.tsx", "test/tab-titles.test.ts", "next.config.ts", "eslint.config.mjs"]) expect(files).toContain(file);
    expect(files.some((f) => f.startsWith("node_modules/") || f.startsWith(".next/"))).toBe(false);
  });

  it(`no file imports from "${INTERNALS}/…"`, () => {
    const offenders = FILES.filter((file) => SPECIFIER.test(readFileSync(file, "utf8"))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("the check catches every way of importing it", () => {
    for (const line of [
      `import NotFound from "${INTERNALS}/client/components/builtin/not-found";`,
      `import { resolveTitle } from '${INTERNALS}/lib/metadata/resolvers/resolve-title';`,
      `export { x } from "${INTERNALS}/x";`,
      `const m = await import(\`${INTERNALS}/x\`);`,
      `const m = require("${INTERNALS}/x");`,
      `vi.mock("${INTERNALS}/x", () => ({}));`,
      `import "${INTERNALS}";`,
    ])
      expect(SPECIFIER.test(line), line).toBe(true);
    for (const line of [`import Link from "next/link";`, `import { notFound } from "next/navigation";`, `// Next's own 404 view`])
      expect(SPECIFIER.test(line), line).toBe(false);
  });
});
