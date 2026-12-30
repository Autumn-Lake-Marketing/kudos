/**
 * Admin → Overview. Catches: a count that doesn't match the requests in the database, a count that
 * doesn't move when a request is approved, and a rewards manager seeing (or reaching) admin-only
 * queues and pages.
 *
 * The seeded requests (supabase/seed.sql + e2e/seed.ts), by status:
 *   requested: Maya's $25 coffee card, Daniel's T-shirt (M · Navy), the receiver's team lunch, the
 *              member's $10 coffee card                                                  → 4
 *   approved:  Noa's team lunch, the receiver's donation, the member's T-shirt (S · Navy)  → 3
 *   ordered, shipped, delivered ×2, declined: not waiting on anyone here
 * Needs action = requested + approved (manual fulfilment) = 7; waiting for approval = 4; the Order
 * queue holds approved apparel and premium gifts = 1 (the member's T-shirt); no challenge claims and
 * no QR notes are seeded.
 */
import type { Page } from "@playwright/test";
import { expect, signIn, test } from "../fixtures";

/** Daniel's T-shirt request (supabase/seed.sql): apparel, so approving it puts it in the Order queue. */
const DANIEL_SHIRT = "80000000-0000-4000-8000-000000000002";

async function counts(page: Page) {
  await page.goto("/admin/overview");
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  const inbox = page.locator("section.overview-inbox");
  const queue = (id: string) => page.locator(`section[aria-labelledby="${id}-title"]`);
  const number = async (section: ReturnType<typeof queue>) => ((await section.locator(".overview-count").count()) ? Number((await section.locator(".overview-count").innerText()).replace(/,/g, "")) : 0);
  const waiting = inbox.getByRole("link", { name: /waiting for approval/ });
  return {
    needsAction: await number(inbox),
    awaitingApproval: (await waiting.count()) ? Number(/^([\d,]+)/.exec(await waiting.innerText())![1]!.replace(/,/g, "")) : 0,
    toOrder: await number(queue("orders")),
    claims: (await queue("claims").count()) ? await number(queue("claims")) : null,
    qr: (await queue("qr").count()) ? await number(queue("qr")) : null,
    inboxRows: await inbox.locator("tbody tr").count(),
  };
}

test("an admin's overview counts match the seed, and approving a request moves them", async ({ page }) => {
  await signIn(page, "admin");
  expect(await counts(page)).toEqual({ needsAction: 7, awaitingApproval: 4, toOrder: 1, claims: 0, qr: 0, inboxRows: 5 });
  await expect(page.locator("section.overview-inbox")).toContainText("7 requests need action; the 5 oldest:");
  await expect(page.getByRole("heading", { name: "Quick links" })).toBeVisible();

  // Approve Daniel's T-shirt: no longer waiting for approval, now in the Order queue, still needs action.
  await page.goto(`/admin/redemptions/${DANIEL_SHIRT}`);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.locator(".toolbar .status-badge")).toHaveText("Approved");
  expect(await counts(page)).toEqual({ needsAction: 7, awaitingApproval: 3, toOrder: 2, claims: 0, qr: 0, inboxRows: 5 });
});

test("a rewards manager's overview has only Requests and the Order queue, and other admin pages stay closed", async ({ page }) => {
  await signIn(page, "rewards_manager");
  expect(await counts(page)).toEqual({ needsAction: 7, awaitingApproval: 4, toOrder: 1, claims: null, qr: null, inboxRows: 5 });
  await expect(page.getByRole("heading", { name: "Quick links" })).toHaveCount(0);

  for (const path of ["/admin/people", "/admin/prizes", "/admin/settings", "/admin"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/not-allowed\?reason=admin$/);
  }
});

test("a member can't open the admin overview", async ({ page }) => {
  await signIn(page, "member");
  await page.goto("/admin/overview");
  await expect(page).toHaveURL(/\/not-allowed\?reason=admin$/);
});
