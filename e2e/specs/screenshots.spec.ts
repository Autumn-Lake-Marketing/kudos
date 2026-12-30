/**
 * Screenshot comparisons (toHaveScreenshot) of the pages Avi looks at most: the rewards store (a
 * member's view, balance in points only) and the admin overview (an admin's and a rewards manager's).
 * Catches layout and style changes nobody meant to make. The data is the fixed seed, and every date
 * these pages show is fixed (e2e/seed.ts). Updating a baseline on purpose: see
 * .cursor/skills/verify-kudos/SKILL.md ("Screenshots").
 */
import type { Page } from "@playwright/test";
import { expect, signIn, test } from "../fixtures";

/** Waits until every picture that's to be seen has loaded (or failed), so none is caught half-drawn: a lazy one far down the page never loads. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => {
    await document.fonts.ready;
    const near = (img: HTMLImageElement) => img.loading !== "lazy" || img.getBoundingClientRect().top < window.innerHeight;
    const pending = [...document.images].filter((img) => !img.complete && near(img));
    await Promise.all(
      pending.map(
        (img) =>
          new Promise((resolve) => {
            img.addEventListener("load", resolve, { once: true });
            img.addEventListener("error", resolve, { once: true });
          }),
      ),
    );
  });
}

test("rewards store (member)", async ({ page }) => {
  await signIn(page, "member");
  // The top of the store and its first rows; the grid goes on for the whole catalog.
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.goto("/rewards");
  await expect(page.locator(".store-balance").first()).toBeVisible();
  // Points only, never dollars, in the member's balance.
  await expect(page.locator(".store-balance").first()).not.toContainText("$");
  await settle(page);
  await expect(page).toHaveScreenshot("rewards-store-member.png");
});

test("admin overview (admin)", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto("/admin/overview");
  await expect(page.locator("section.overview-inbox")).toBeVisible();
  await settle(page);
  // The five oldest requests all have fixed dates (e2e/seed.ts), so nothing needs masking.
  await expect(page).toHaveScreenshot("admin-overview-admin.png", { fullPage: true });
});

test("admin overview (rewards manager)", async ({ page }) => {
  await signIn(page, "rewards_manager");
  await page.goto("/admin/overview");
  await expect(page.locator("section.overview-inbox")).toBeVisible();
  await settle(page);
  await expect(page).toHaveScreenshot("admin-overview-rewards-manager.png", { fullPage: true });
});
