/**
 * Redeem in the rewards store, as a member. Catches: points or stock not moving (or moving twice),
 * a request missing from My redemptions, a double click, a resent checkout form or two tabs at once
 * making more than one request, and two teammates both getting the last one.
 */
import type { Request } from "@playwright/test";
import { BASE_URL, E2E_PRIZES } from "../constants";
import { query } from "../db";
import { balanceOf, expect, redemptionsFor, signIn, stockOf, test } from "../fixtures";

const { plant, tickets } = E2E_PRIZES;
const requestLabel = (points: number) => new RegExp(`^Request it for ${points} points$`);

/** Request headers a replay may send again (not the ones the browser computes per request). */
function replayHeaders(request: Request): Promise<Record<string, string>> {
  return request.allHeaders().then((all) => Object.fromEntries(Object.entries(all).filter(([name]) => !name.startsWith(":") && !["content-length", "host", "connection", "cookie"].includes(name))));
}

test("redeeming takes the points and one from stock, and the request shows in My redemptions", async ({ page }) => {
  await signIn(page, "member");
  const before = await balanceOf("member");

  await page.goto(`/rewards/${plant.id}`);
  await expect(page.getByRole("heading", { level: 1, name: plant.name })).toBeVisible();
  await page.getByRole("button", { name: "Redeem", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/prizes/${plant.id}/checkout`));
  await page.getByRole("button", { name: requestLabel(plant.points) }).click();
  await expect(page).toHaveURL(/\/redemptions\/[0-9a-f-]{36}\?placed=1$/);

  const placed = await redemptionsFor("member", plant.id);
  expect(placed).toHaveLength(1);
  expect(placed[0]).toMatchObject({ status: "requested", points: plant.points });
  expect((await balanceOf("member")).available).toBe(before.available - plant.points);
  expect(await stockOf(plant.id)).toBe(plant.stock - 1);

  await page.goto("/redemptions");
  await expect(page.getByRole("main").getByText(plant.name).first()).toBeVisible();
  await test.info().attach("my redemptions", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  // The store's balance is the new one (points only).
  await page.goto("/rewards");
  await expect(page.locator(".store-balance-value strong").first()).toHaveText((before.available - plant.points).toLocaleString("en-US"));
});

test("a double click on the confirm button makes one request", async ({ page }) => {
  await signIn(page, "member");
  const before = await balanceOf("member");
  await page.goto(`/prizes/${plant.id}/checkout`);
  await page.getByRole("button", { name: requestLabel(plant.points) }).dblclick();
  await expect(page).toHaveURL(/\/redemptions\/[0-9a-f-]{36}\?placed=1$/);

  expect(await redemptionsFor("member", plant.id)).toHaveLength(1);
  expect((await balanceOf("member")).available).toBe(before.available - plant.points);
  expect(await stockOf(plant.id)).toBe(plant.stock - 1);
});

test("the same checkout form sent again, even twice at once, makes one request", async ({ page }) => {
  await signIn(page, "member");
  const before = await balanceOf("member");
  await page.goto(`/prizes/${plant.id}/checkout`);

  // Hold the browser's own submit back and keep it (its one-time key included)…
  let held: Request | null = null;
  await page.route(`**/prizes/${plant.id}/checkout`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    held = route.request();
    await route.abort();
  });
  await page.getByRole("button", { name: requestLabel(plant.points) }).click();
  await expect.poll(() => held !== null).toBe(true);
  const submit = held!;
  const headers = await replayHeaders(submit);
  const body = submit.postDataBuffer()!;

  // …then send that exact form twice at the same moment, and once more after.
  const send = () => page.request.fetch(submit.url(), { method: "POST", headers, data: body, maxRedirects: 0 });
  const answers = await Promise.all([send(), send()]);
  answers.push(await send());
  for (const answer of answers) expect(answer.status(), await answer.text()).toBeLessThan(500);

  const placed = await redemptionsFor("member", plant.id);
  expect(placed).toHaveLength(1);
  expect((await balanceOf("member")).available).toBe(before.available - plant.points);
  expect(await stockOf(plant.id)).toBe(plant.stock - 1);
});

test("two tabs of one teammate asking at once get one request between them", async ({ page }) => {
  await signIn(page, "member");
  const before = await balanceOf("member");
  const other = await page.context().newPage();
  await Promise.all([page.goto(`/prizes/${tickets.id}/checkout`), other.goto(`/prizes/${tickets.id}/checkout`)]);
  await Promise.all([page.getByRole("button", { name: requestLabel(tickets.points) }).click(), other.getByRole("button", { name: requestLabel(tickets.points) }).click()]);

  // One tab ends on its request; the other is told it can't have it.
  const placedTab = async (tab: typeof page) => /\/redemptions\/[0-9a-f-]{36}\?placed=1$/.test(tab.url());
  await expect.poll(async () => (await placedTab(page)) || (await placedTab(other))).toBe(true);
  const loser = (await placedTab(page)) ? other : page;
  await expect(loser.locator(".checkout-error")).toBeVisible();

  const placed = await redemptionsFor("member", tickets.id);
  expect(placed).toHaveLength(1);
  expect((await balanceOf("member")).available).toBe(before.available - tickets.points);
  expect(await stockOf(tickets.id)).toBe(0);
  await other.close();
});

test("two teammates asking for the last one at once: one gets it, the other is told it's gone", async ({ page, browser }) => {
  // The member and the admin (who has exactly the 200 points it costs), each in their own browser.
  const otherContext = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Hebron", locale: "en-US" });
  const other = await otherContext.newPage();
  await signIn(page, "member");
  await signIn(other, "admin");
  const before = { member: await balanceOf("member"), admin: await balanceOf("admin") };
  await Promise.all([page.goto(`/prizes/${tickets.id}/checkout`), other.goto(`/prizes/${tickets.id}/checkout`)]);
  await Promise.all([page.getByRole("button", { name: requestLabel(tickets.points) }).click(), other.getByRole("button", { name: requestLabel(tickets.points) }).click()]);

  const placedTab = (tab: typeof page) => /\/redemptions\/[0-9a-f-]{36}\?placed=1$/.test(tab.url());
  await expect.poll(() => placedTab(page) || placedTab(other)).toBe(true);
  const [winner, loser] = placedTab(page) ? (["member", "admin"] as const) : (["admin", "member"] as const);
  await expect((loser === "member" ? page : other).locator(".checkout-error")).toContainText(/out of stock/i);

  const placed = await query<{ n: number }>("select count(*)::int as n from public.redemptions where prize_id = $1", [tickets.id]);
  expect(placed[0]!.n).toBe(1);
  expect(await stockOf(tickets.id)).toBe(0);
  expect((await balanceOf(winner)).available).toBe(before[winner].available - tickets.points);
  expect((await balanceOf(loser)).available).toBe(before[loser].available);
  await otherContext.close();
});
