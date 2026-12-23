/**
 * The Autumn Lake design system (docs/DESIGN.md) in src/app/globals.css: the guide is the approved v1,
 * colours live only in the token blocks, and every text / control colour is readable (WCAG AA) on the
 * surfaces it's used on, in light and dark.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const css = read("src/app/globals.css");

/** The approved v1 (Dec 20, 2026). A new version of the guide changes this on purpose. */
const DESIGN_SHA256 = "207931a3a9aaeaa75cd1ece6d650d34ce7852841671a3117fd9bbb2be316da58";

const LIGHT_START = css.indexOf(":root,\n.always-light {");
const DARK_START = css.indexOf("@media (prefers-color-scheme: dark) {\n  :root {");
const TOKENS_END = css.indexOf("* {\n  box-sizing: border-box;");

function tokens(block: string): Map<string, string> {
  return new Map([...block.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}
const light = tokens(css.slice(LIGHT_START, DARK_START));
const dark = new Map([...light, ...tokens(css.slice(DARK_START, TOKENS_END))]);

type Rgba = [number, number, number, number];

function colour(theme: Map<string, string>, name: string): Rgba {
  let value = theme.get(name);
  for (let alias; value && (alias = /^var\((--[\w-]+)\)$/.exec(value)); ) value = theme.get(alias[1]!);
  const hex = /^#([0-9a-f]{6})$/.exec(value ?? "");
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as Rgba;
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(value ?? "");
  if (rgba) return rgba.slice(1).map(Number) as Rgba;
  throw new Error(`${name}: not a colour (${value})`);
}

/** Paints `top` over `under` (a see-through wash on a surface). */
const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Rgba;
const luminance = (c: Rgba) => {
  const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: Rgba, b: Rgba) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("the guide and its pointers", () => {
  it("docs/DESIGN.md is the approved v1, byte for byte", () => {
    expect(createHash("sha256").update(readFileSync(path.join(root, "docs/DESIGN.md"))).digest("hex")).toBe(DESIGN_SHA256);
  });

  it.each(["CLAUDE.md", "AGENTS.md"])("%s points at it and records the accent as provisional", (file) => {
    expect(existsSync(path.join(root, file))).toBe(true);
    const text = read(file);
    expect(text).toContain("## Design system\nFollow the shared Autumn Lake design system: docs/DESIGN.md");
    expect(text).toContain("Accent exception: Kudos purple #5B45C9, kept provisionally pending Avi's visual review.");
  });
});

describe("tokens", () => {
  it("colours are written only in the token blocks at the top of globals.css", () => {
    expect(LIGHT_START).toBeGreaterThan(-1);
    expect(DARK_START).toBeGreaterThan(LIGHT_START);
    expect(TOKENS_END).toBeGreaterThan(DARK_START);
    const rules = css.slice(TOKENS_END).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rules.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/gi) ?? []).toEqual([]);
  });

  it("every token a rule uses exists", () => {
    // Set outside this file: the font (next/font), a QR code's own brand colours, NumberFlow's.
    const elsewhere = /^--(font-figtree|qr-|number-flow-)/;
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
    expect([...used].filter((name) => !light.has(name) && !elsewhere.test(name))).toEqual([]);
  });

  it("the accent is Kudos purple in light and dark; the canvas is Sand", () => {
    expect(light.get("--accent")).toBe("#5b45c9");
    expect(dark.get("--accent")).toBe("#9085e9");
    expect(light.get("--brand-sand")).toBe("#f0efe5");
    expect(light.get("--canvas")).toBe("var(--brand-sand)");
  });
});

describe.each([
  ["light", light],
  ["dark", dark],
] as const)("contrast, %s", (_name, theme) => {
  const at = (name: string) => colour(theme, name);
  const surfaces = ["--canvas", "--surface", "--surface-subtle"];
  const ratio = (text: string, under: string, wash?: string) => contrast(at(text), wash ? over(at(wash), at(under)) : at(under));

  it.each(surfaces)("text on %s is 4.5:1 or better", (surface) => {
    for (const text of ["--ink", "--ink-muted", "--accent-text", "--danger", "--success"]) expect(ratio(text, surface), text).toBeGreaterThanOrEqual(4.5);
    // The current page in the menu, selected rows, hover.
    for (const wash of ["--accent-soft", "--hover", "--track"]) for (const text of ["--ink", "--ink-muted"]) expect(ratio(text, surface, wash), `${text} on ${wash}`).toBeGreaterThanOrEqual(4.5);
    expect(ratio("--accent-text", surface, "--accent-soft"), "accent text on its wash").toBeGreaterThanOrEqual(4.5);
  });

  it("status pills, filled buttons and placeholders are 4.5:1 or better", () => {
    for (const s of ["success", "warning", "danger", "info"]) {
      expect(ratio(`--${s}`, `--${s}-soft`), s).toBeGreaterThanOrEqual(4.5);
      expect(ratio("--ink", `--${s}-soft`), `ink on ${s}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio("--ink-muted", `--${s}-soft`), `muted on ${s}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio("--ink-muted", "--neutral-soft")).toBeGreaterThanOrEqual(4.5);
    expect(ratio("--accent-on", "--accent")).toBeGreaterThanOrEqual(4.5);
    expect(ratio("--danger-on", "--danger")).toBeGreaterThanOrEqual(4.5);
    expect(ratio("--placeholder", "--surface")).toBeGreaterThanOrEqual(4.5);
  });

  it("control borders, focus rings and chart bars are 3:1 or better", () => {
    for (const surface of surfaces) for (const line of ["--input-border", "--accent-text"]) expect(ratio(line, surface), `${line} on ${surface}`).toBeGreaterThanOrEqual(3);
    expect(ratio("--chart-1", "--surface")).toBeGreaterThanOrEqual(3);
  });
});
