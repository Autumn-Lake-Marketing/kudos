import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** The kudos types and GIFs build is documented for staging: one migration, the Options Load URL, no env vars needed, the smoke test. */

const root = path.resolve(import.meta.dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const MIGRATION = "20261216000100_kudos_types_messages_gifs.sql";

describe("kudos types and GIFs docs", () => {
  it("the branch never deploys on its own (its migration is applied by hand first)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-types-gifs"]).toBe(false);
  });

  it("the README: one Kudos types section (no Message templates or Kudos types and cards), the staging steps", () => {
    const readme = read("README.md");
    expect(readme).toContain("### Kudos types\n");
    expect(readme).not.toContain("### Message templates");
    expect(readme).not.toContain("### Kudos types and cards");
    const section = readme.slice(readme.indexOf("## Turning on kudos types and GIFs for staging (Avi)"));
    expect(section.length).toBeGreaterThan(100);
    for (const words of [MIGRATION, "Options Load URL", "/api/slack/options", "No new environment variables are needed", "KUDOS_GIF_PROVIDER", "Smoke test", "TYPESGIFS-TODOS.md", "feat/kudos-types-gifs", "Safe to run twice"]) {
      expect(section, words).toContain(words);
    }
    expect(read("supabase/README.md")).toContain(MIGRATION);
  });

  it("CLAUDE.md describes the one model", () => {
    const claude = read("CLAUDE.md");
    for (const words of ["kudos_type_messages", "kudos_set_gif()", "pointsChoices()", "/api/slack/options", "isAllowedGifUrl()", "KUDOS_GIF_PROVIDER"]) expect(claude, words).toContain(words);
  });
});
