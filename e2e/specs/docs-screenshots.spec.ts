/**
 * The admin screenshots in docs/screenshots, retaken through test sign-in as the seeded super admin
 * (e2e-super-admin@example.com, who sees what an owner sees) on the throwaway database, so the
 * header shows a fake address. Not a check: it runs only with E2E_DOCS_SCREENSHOTS=1 (CI: Actions →
 * CI → Run workflow with "docs_screenshots"; locally: E2E_DOCS_SCREENSHOTS=1 npx playwright test
 * e2e/specs/docs-screenshots.spec.ts) and writes the PNGs to test-results/docs-screenshots/ (in
 * the playwright-report artifact). Look at every one before copying it over the doc's picture.
 * Same width and height as the pictures they replace (1280 wide; taller pages full length).
 */
import path from "node:path";
import type { Page } from "@playwright/test";
import { SEED_PRIZES } from "../constants";
import { expect, signIn, test } from "../fixtures";

test.skip(process.env.E2E_DOCS_SCREENSHOTS !== "1", "docs screenshots only on request (E2E_DOCS_SCREENSHOTS=1)");

const OUT = path.join("test-results", "docs-screenshots");

async function open(page: Page, url: string, height: number) {
  await page.setViewportSize({ width: 1280, height });
  await signIn(page, "super_admin");
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function shot(page: Page, file: string, fullPage: boolean) {
  await page.screenshot({ path: path.join(OUT, file), fullPage, animations: "disabled", caret: "hide" });
}

const PAGES: { file: string; url: string; height: number; fullPage: boolean }[] = [
  { file: "analytics.png", url: "/admin", height: 900, fullPage: true },
  { file: "people.png", url: "/admin/people", height: 900, fullPage: false },
  { file: "settings.png", url: "/admin/settings", height: 900, fullPage: false },
  { file: "phase2/admin-add-prize-type.png", url: "/admin/prizes/new", height: 860, fullPage: false },
  { file: "phase2/admin-add-prize-apparel.png", url: "/admin/prizes/new?type=apparel", height: 860, fullPage: true },
  { file: "phase2/admin-analytics.png", url: "/admin", height: 860, fullPage: false },
  { file: "phase2/admin-edit-prize-saved.png", url: `/admin/prizes/${SEED_PRIZES.teeShirt.id}?saved=1`, height: 860, fullPage: false },
  { file: "phase2/admin-points.png", url: "/admin/points", height: 860, fullPage: false },
  { file: "phase2/admin-prizes.png", url: "/admin/prizes", height: 860, fullPage: false },
  { file: "phase2/admin-redemptions.png", url: "/admin/redemptions", height: 860, fullPage: true },
];

for (const { file, url, height, fullPage } of PAGES) {
  test(`docs screenshot ${file}`, async ({ page }) => {
    await open(page, url, height);
    await shot(page, file, fullPage);
  });
}

test("docs screenshot phase2/admin-settings-points.png (Settings, the points section)", async ({ page }) => {
  await open(page, "/admin/settings", 1532);
  const heading = page.getByRole("heading", { name: "Points & prizes" });
  await heading.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, -24));
  await shot(page, "phase2/admin-settings-points.png", false);
});

test("docs screenshot test-mode.png (after running the recap and a birthday's celebrations)", async ({ page }) => {
  await open(page, "/admin/test-mode", 1115);
  const card = (name: RegExp) => page.locator("section.card").filter({ has: page.getByRole("heading", { level: 2, name }) });
  const recap = card(/Weekly recap/);
  await recap.getByRole("button", { name: "Run weekly recap now" }).click();
  await expect(recap.getByRole("status")).toBeVisible();
  // A seeded birthday (supabase/seed.sql: March 14), next year so it's never in the past.
  const celebrations = card(/Celebrations/);
  await celebrations.locator('input[name="asOf"]').fill(`${new Date().getUTCFullYear() + 1}-03-14`);
  await celebrations.getByRole("button", { name: "Run celebrations now" }).click();
  await expect(celebrations.getByRole("status")).toBeVisible();
  await shot(page, "test-mode.png", true);
});
