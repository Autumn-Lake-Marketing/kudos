import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The Rewards store build is documented for staging: one migration, code before or with it, the
// branch never deploys on its own, screenshots in the repo.

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const MIGRATION = "20261215000100_kudos_rewards_featured.sql";
const SHOTS = [
  "home-desktop",
  "home-mobile",
  "home-dark-desktop",
  "gift-cards-desktop",
  "gift-cards-mobile",
  "gift-cards-grouped-desktop",
  "premium-gifts-desktop",
  "featured-desktop",
  "admin-prizes-feature-desktop",
  "admin-prize-page-feature-desktop",
];

describe("Rewards store docs", () => {
  it("the branch never deploys on its own", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-rewards-store"]).toBe(false);
  });

  it("README: what members and admins see, and the staging steps with the one migration", () => {
    const readme = read("README.md");
    const store = readme.slice(readme.indexOf("## The Rewards store"), readme.indexOf("## Turning on the Rewards store for staging (Avi)"));
    for (const words of ["/rewards/gift-cards", "/rewards/all", "/rewards/featured", "Feature", "Empty", "30 days", "1,250 points · $125.00", "Old links"]) expect(store, words).toContain(words);
    const runbook = readme.slice(readme.indexOf("## Turning on the Rewards store for staging (Avi)"));
    expect(runbook.length).toBeLessThan(readme.length);
    for (const words of [MIGRATION, "No new environment variables", "feat/kudos-rewards-store", "REWARDS-STORE-TODOS.md", "Safe to run twice", "Smoke test", "docs/screenshots/rewards-store/"]) {
      expect(runbook, words).toContain(words);
    }
    expect(existsSync(path.join(root, "supabase", "migrations", MIGRATION))).toBe(true);
    expect(read("supabase/README.md")).toContain(MIGRATION);
    expect(read("CLAUDE.md")).toContain("src/lib/shop/storefront.ts");
  });

  it("the screenshots are in the repo", () => {
    for (const shot of SHOTS) expect(existsSync(path.join(root, "docs", "screenshots", "rewards-store", `${shot}.png`)), shot).toBe(true);
  });
});
