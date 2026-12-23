/**
 * Handling a request on its own page (/admin/redemptions/[id]). Catches: Approve or Mark redeemed not
 * changing the status, points spent twice (a double click or a resent form), and a rewards manager
 * losing (or gaining) what the request pages allow them.
 */
import type { Page, Request } from "@playwright/test";
import { E2E_REDEMPTIONS } from "../constants";
import { query } from "../db";
import { balanceOf, expect, ledgerFor, signIn, test } from "../fixtures";

const { lunchRequested, donationApproved, coffeeRequested } = E2E_REDEMPTIONS;

const statusOf = async (id: string) => (await query<{ status: string }>("select status from public.redemptions where id = $1", [id]))[0]?.status;
const badge = (page: Page) => page.locator(".toolbar .status-badge");

test("an admin approves a waiting request", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto(`/admin/redemptions/${lunchRequested.id}`);
  await expect(badge(page)).toHaveText("Requested");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(badge(page)).toHaveText("Approved");
  expect(await statusOf(lunchRequested.id)).toBe("approved");
  // Approving keeps the points on hold; nothing is spent yet.
  expect(await ledgerFor(lunchRequested.id)).toEqual({ hold: 1 });
  await test.info().attach("approved", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

test("an admin marks an approved donation redeemed: the points are spent once, even if it's sent twice", async ({ page }) => {
  await signIn(page, "admin");
  const before = await balanceOf("receiver");
  await page.goto(`/admin/redemptions/${donationApproved.id}`);
  await expect(badge(page)).toHaveText("Approved");

  // Keep the form the browser sends, to send it again afterwards.
  let sent: Request | null = null;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes(`/admin/redemptions/${donationApproved.id}`) && !sent) sent = r;
  });
  await page.getByRole("button", { name: `Mark redeemed (spends ${donationApproved.points} pts)` }).click();
  // What stays on the page (the form's own "Marked redeemed." note goes with the form when the page
  // refreshes to the finished request, so it isn't always there to see).
  await expect(badge(page)).toHaveText("Redeemed");
  await expect(page.getByRole("region", { name: "Next step" })).toContainText("Nothing left to do");
  expect(await statusOf(donationApproved.id)).toBe("delivered");
  expect(await ledgerFor(donationApproved.id)).toEqual({ hold: 1, spend: 1 });
  const after = await balanceOf("receiver");
  expect(after.spent).toBe(before.spent + donationApproved.points);
  expect(after.available).toBe(before.available);

  // The same form again (a double click that got through, a resend): nothing more is spent.
  const again = sent!;
  const headers = Object.fromEntries(Object.entries(await again.allHeaders()).filter(([name]) => !name.startsWith(":") && !["content-length", "host", "connection", "cookie"].includes(name)));
  const replay = await page.request.fetch(again.url(), { method: "POST", headers, data: again.postDataBuffer()!, maxRedirects: 0 });
  expect(replay.status()).toBeLessThan(500);
  expect(await replay.text()).toContain("Already redeemed. Nothing changed.");
  expect(await ledgerFor(donationApproved.id)).toEqual({ hold: 1, spend: 1 });
  await page.reload();
  await expect(badge(page)).toHaveText("Redeemed");
  await expect(page.getByRole("button", { name: /Mark redeemed/ })).toHaveCount(0);
});

test("a rewards manager approves and marks redeemed on the request pages, and nothing else in admin", async ({ page }) => {
  await signIn(page, "rewards_manager");
  await page.goto(`/admin/redemptions/${coffeeRequested.id}`);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(badge(page)).toHaveText("Approved");
  expect(await statusOf(coffeeRequested.id)).toBe("approved");

  await page.goto(`/admin/redemptions/${donationApproved.id}`);
  await page.getByRole("button", { name: /^Mark redeemed/ }).click();
  await expect(badge(page)).toHaveText("Redeemed");
  expect(await ledgerFor(donationApproved.id)).toEqual({ hold: 1, spend: 1 });

  await page.goto("/admin/redemptions");
  await expect(page).toHaveURL(/\/admin\/redemptions/);
  await page.goto("/admin/rewards/orders");
  await expect(page).toHaveURL(/\/admin\/rewards\/orders/);
  for (const path of ["/admin/points", "/admin/prizes"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/not-allowed\?reason=admin$/);
  }
});
