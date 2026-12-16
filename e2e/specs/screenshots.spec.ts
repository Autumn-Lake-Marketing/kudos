/**
 * Screenshot comparisons (toHaveScreenshot) of the pages Avi looks at most: the rewards store (a
 * member's view, balance in points only) and the admin overview (an admin's and a rewards manager's).
 * Catches layout and style changes nobody meant to make. The data is the fixed seed; dates that
 * move with the calendar are masked. Updating a baseline on purpose: see
 * .cursor/skills/verify-kudos/SKILL.md ("Screenshots").
 */
import type { Page } from "@playwright/test";
import { expect, signIn, test } from "../fixtures";

/** Waits until every picture on the page has loaded (or failed), so none is caught half-drawn. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => {
    await document.fonts.ready;
    const pending = [...document.images].filter((img) => !img.complete);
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
  await page.goto("/rewards");
  await expect(page.locator(".store-balance").first()).toBeVisible();
  // Points only, never dollars, in the member's balance.
  await expect(page.locator(".store-balance").first()).not.toContainText("$");
  await settle(page);
  await expect(page).toHaveScreenshot("rewards-store-member.png", { fullPage: true });
});

test("admin overview (admin)", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto("/admin/overview");
  await expect(page.locator("section.overview-inbox")).toBeVisible();
  await settle(page);
  // The "Requested" column: the fake seed's requests are dated relative to today.
  await expect(page).toHaveScreenshot("admin-overview-admin.png", { fullPage: true, mask: [page.locator("section.overview-inbox tbody td:nth-child(4)")] });
});

test("admin overview (rewards manager)", async ({ page }) => {
  await signIn(page, "rewards_manager");
  await page.goto("/admin/overview");
  await expect(page.locator("section.overview-inbox")).toBeVisible();
  await settle(page);
  await expect(page).toHaveScreenshot("admin-overview-rewards-manager.png", { fullPage: true, mask: [page.locator("section.overview-inbox tbody td:nth-child(4)")] });
});
