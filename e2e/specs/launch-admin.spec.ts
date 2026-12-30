/**
 * The admin side of the launch hardening (Avi, Dec 21, 2026), as the seeded test admin and rewards
 * manager. Catches: the blocked gift card groups not showing, not saving or not taking cards out of
 * the shop; a rewards manager who can't reach or save their email choices; the email notice missing
 * while email isn't set up; the digest or price-check cron answering without CRON_SECRET or failing;
 * the Gift shelf not saying which gifts need a manual check, or a price or shipping change moving
 * points without an admin.
 *
 * Email is off and no gift has a real link here, so nothing is sent or fetched. Pictures for the PR go
 * to test-results/launch-proof/.
 */
import path from "node:path";
import type { Page } from "@playwright/test";
import { PERSON_IDS } from "../constants";
import { query } from "../db";
import { expect, signIn, test } from "../fixtures";
import { LAUNCH, seedStagingSize } from "../launch-data";

const OUT = path.join("test-results", "launch-proof");

async function shot(target: Page | ReturnType<Page["locator"]>, name: string) {
  const body = await target.screenshot({ path: path.join(OUT, `${name}.png`), animations: "disabled", caret: "hide" });
  await test.info().attach(name, { body, contentType: "image/png" });
}
const cron = (page: Page, route: string, secret?: string) => page.request.get(route, secret === undefined ? {} : { headers: { authorization: `Bearer ${secret}` } });
const section = (page: Page, heading: string | RegExp) => page.locator("section.card").filter({ has: page.getByRole("heading", { level: 2, name: heading }) });

test.beforeEach(async () => {
  await seedStagingSize();
});

test("blocked gift card groups: an admin sees Food and drink blocked with its cards archived, blocks another group and unblocks it", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto("/admin/prizes");
  const card = page.locator("#blocked-groups");
  await expect(card).toContainText("Food and drink");
  await expect(card).toContainText("2 cards archived");
  await expect(section(page, /^Archived \(/)).toContainText(LAUNCH.panera.name);
  await shot(card, "admin-blocked-groups");

  // A blocked card can't be put back.
  const row = section(page, /^Archived \(/).locator(".admin-prize-row", { hasText: LAUNCH.panera.name });
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(row).toContainText("Food and drink gift cards are blocked");
  // The message wraps; the card's name keeps its room.
  expect((await row.locator(".admin-prize-name").boundingBox())!.width).toBeGreaterThan(180);
  expect((await query<{ is_archived: boolean }>("select is_archived from public.prizes where id = $1", [LAUNCH.panera.id]))[0]!.is_archived).toBe(true);

  page.on("dialog", (dialog) => void dialog.accept());
  await card.getByLabel("Block another group").selectOption("visa_card");
  await card.getByRole("button", { name: "Block group" }).click();
  await expect(card.locator(".blocked-groups")).toContainText("Prepaid cards");
  // Ready for another pick, not already on the next group.
  await expect(card.getByLabel("Block another group")).toHaveValue("");
  await expect.poll(async () => (await query<{ is_archived: boolean }>("select is_archived from public.prizes where id = $1", [LAUNCH.visa.id]))[0]!.is_archived).toBe(true);
  await card.locator(".blocked-groups li", { hasText: "Prepaid cards" }).getByRole("button", { name: "Unblock" }).click();
  await expect(card.locator(".blocked-groups")).not.toContainText("Prepaid cards");
  await page.reload();
  expect((await query<{ g: string[] }>("select blocked_gift_card_groups as g from public.settings"))[0]!.g).toEqual(["food_and_drink"]);
});

test("a rewards manager chooses their emails on Overview: the digest switch saves, and it says email isn't set up", async ({ page }) => {
  await signIn(page, "rewards_manager");
  await page.goto("/admin/overview");
  const card = section(page, "Request notifications");
  // By name: the label's text starts with a space.
  const digest = card.locator('input[name="requestDigest"]');
  await expect(card).toContainText("Weekly email digest");
  await expect(digest).toBeChecked();
  await expect(card).toContainText("Email isn't turned on for Kudos yet");
  await digest.uncheck();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status")).toContainText("The weekly digest is off.");
  await shot(card, "rewards-manager-request-notifications");
  await page.reload();
  await expect(digest).not.toBeChecked();
  expect(await query("select request_slack, request_email, request_digest from public.kudos_notification_prefs where person_id = $1", [PERSON_IDS.rewards_manager])).toEqual([{ request_slack: true, request_email: true, request_digest: false }]);
  // The pages its emails link to open for them.
  for (const route of ["/admin/redemptions", "/admin/redemptions/e2e0c000-0000-4000-8000-000000000001"]) expect((await page.goto(route))!.url(), route).toContain(route);
});

test("the requests digest: only with CRON_SECRET, and with email not set up it sends nothing and doesn't fail", async ({ page }) => {
  for (const secret of [undefined, "wrong"]) expect((await cron(page, "/api/cron/requests-digest", secret)).status()).toBe(401);
  const response = await cron(page, "/api/cron/requests-digest", process.env.E2E_CRON_SECRET!);
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ status: "off", sent: 0 });
  expect((await query<{ week: string | null }>("select last_requests_digest_week_start as week from public.settings"))[0]!.week).toBeNull();
});

test("the daily price check: only with CRON_SECRET; a page it can't read needs a manual check; a price change waits for an admin; shipping is flagged", async ({ page }) => {
  // A link no store answers (a reserved name: the check refuses it without any request).
  const sourcing = (prizeId: string) => query("insert into public.prize_sourcing (prize_id, buy_url, supplier, regular_cost_cents, current_cost_cents, stock_status, last_checked_at) values ($1, $2, 'E2E Store', 4200, 4200, 'in_stock', now() - interval '26 days')", [prizeId, `https://store.invalid/${prizeId}`]);
  await sourcing(LAUNCH.tumbler.id);
  await sourcing(LAUNCH.headphones.id);
  for (const secret of [undefined, "wrong"]) expect((await cron(page, "/api/cron/price-check", secret)).status()).toBe(401);
  expect((await query("select id from public.prize_price_checks where checked_by = 'bot'")).length).toBe(0);

  const response = await cron(page, "/api/cron/price-check", process.env.E2E_CRON_SECRET!);
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ status: "checked", read: 0, manual: 2, reviews: 0, errors: [] });

  // What a page it can read leads to, through the same database function the cron calls.
  const seen = (cents: number, shipping: number) =>
    query("select set_config('role', 'service_role', true), public.kudos_record_bot_check($1, 'ok', $2, null, 'in_stock', false, $3, 'https://store.invalid/x', null)", [LAUNCH.headphones.id, cents, shipping]);
  await seen(4200, 0);
  await seen(6000, 799);

  await signIn(page, "admin");
  await page.goto("/admin/rewards/gift-shelf");
  await expect(section(page, /^Price reviews waiting \(1\)/)).toContainText("$42.00 → $60.00");
  await expect(section(page, /^Shipping changed \(1\)/)).toContainText("free → $7.99");
  const row = page.locator(".shelf-table tr", { hasText: LAUNCH.tumbler.name });
  await expect(row).toContainText("Needs a manual check");
  await expect(row).toContainText("Daily check:");
  await expect(row).toContainText(`${LAUNCH.tumbler.points}`);
  const points = async (id: string) => (await query<{ point_cost: number }>("select point_cost from public.prizes where id = $1", [id]))[0]!.point_cost;
  expect(await points(LAUNCH.headphones.id)).toBe(LAUNCH.headphones.points);
  await shot(page, "admin-gift-shelf-price-check");

  await page.goto(`/admin/rewards/gift-shelf/${LAUNCH.tumbler.id}`);
  await expect(section(page, "Needs a manual check")).toContainText("The buy link isn't a public web address.");
  await shot(page, "admin-gift-needs-manual-check");

  // Only Accept changes the points.
  await page.goto("/admin/rewards/gift-shelf");
  await section(page, /^Shipping changed/).getByRole("button", { name: "Got it" }).click();
  await expect(section(page, /^Shipping changed/)).toHaveCount(0);
  await section(page, /^Price reviews waiting/).getByRole("button", { name: "Accept new points" }).click();
  await expect(section(page, /^Price reviews waiting/)).toHaveCount(0);
  expect(await points(LAUNCH.headphones.id)).toBe(645);
});
