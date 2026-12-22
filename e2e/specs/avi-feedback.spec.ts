import type { Page } from "@playwright/test";
import { PERSON_IDS } from "../constants";
import { query } from "../db";
import { expect, signIn, test } from "../fixtures";
import { LAUNCH, seedStagingSize } from "../launch-data";

async function proof(page: Page, name: string) {
  const body = await page.screenshot({ path: `test-results/avi-proof/${name}.png`, animations: "disabled", caret: "hide" });
  await test.info().attach(name, { body, contentType: "image/png" });
}

test("a member gets immediate feedback while navigation waits, including Show more", async ({ page }) => {
  await query(`with sent as (
    insert into public.kudos (giver_id, message, source)
    select $1, 'Thanks for helping with project ' || n, 'modal' from generate_series(1, 5) n returning id
  ) insert into public.kudos_recipients (kudos_id, person_id) select id, $2 from sent`, [PERSON_IDS.member, PERSON_IDS.receiver]);
  await signIn(page, "member");
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.locator("#given-4")).toHaveCount(0);
  for (const [name, destination] of [
    ["Show more kudos you gave", "#given-4"],
    ["Feedback", "h1:text-is('Feedback')"],
    ["Challenges", "h1:text-is('Challenges')"],
    ["Celebrations", "h1:text-is('Celebrations')"],
    ["Rewards", ".store-hero"],
  ] as const) {
    // Hold the server reply to prove pending feedback precedes it, independent of runner speed.
    const gate = Promise.withResolvers<void>();
    await page.route("**/*", async (route) => {
      if (route.request().headers().rsc) await gate.promise;
      await route.continue();
    });
    const link = page.getByRole("link", { name, exact: true });
    try {
      await link.click({ noWaitAfter: true });
      await expect(link.locator(".link-progress")).toBeAttached();
      if (name === "Feedback") await proof(page, "member-pending");
    } finally {
      gate.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    await expect(page.locator(destination)).toBeVisible();
    await expect(page.locator(".link-progress")).toHaveCount(0);
    if (name.startsWith("Show")) await proof(page, "member-expanded");
  }
});

test("a member browses the premium preview, grid, gallery and breadcrumb without a page read per photo", async ({ page }) => {
  await seedStagingSize();
  await signIn(page, "member");
  await page.goto("/rewards", { waitUntil: "networkidle" });
  const tile = page.locator('.store-tile[href="/rewards/premium-gifts"]');
  await expect(tile.locator('img[loading=eager][fetchpriority=high]')).toHaveCount(4);
  await proof(page, "member-rewards");
  await tile.click();
  await expect(page.locator(".store-card img[fetchpriority=high]")).toHaveCount(4);
  await expect(page.locator(".store-card img[loading=lazy]").first()).toBeAttached();
  await page.waitForLoadState("networkidle");
  await proof(page, "member-grid");
  await page.getByRole("link", { name: new RegExp(LAUNCH.tumbler.name) }).click();
  const main = page.locator(".gallery-main img");
  await expect(main).toHaveAttribute("fetchpriority", "high");
  await expect(main).toHaveJSProperty("complete", true);
  const initial = await main.getAttribute("src");
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.headers().rsc || request.isNavigationRequest()) reads.push(new URL(request.url()).pathname);
  });
  await page.getByRole("link", { name: "Next photo" }).click();
  await expect(page).toHaveURL(/\?image=1$/);
  await expect(main).toHaveAttribute("src", "/prize-placeholders/lunch.svg");
  await page.keyboard.press("ArrowLeft");
  await expect(main).toHaveAttribute("src", initial!);
  expect(reads).toEqual([]);
  await proof(page, "member-product");
  await page.getByRole("link", { name: "Premium gifts", exact: true }).click();
  await expect(page.locator(".store-card img").first()).toHaveAttribute("src", initial!);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await proof(page, "member-mobile");
});
