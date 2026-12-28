/**
 * The Rewards store's filters and the bigger starter shelf (Avi, Dec 28, 2026), as the seeded test
 * member and admin, on the real migrations' gifts (published here; they arrive as drafts).
 *
 * Catches: a brand or product type chip showing the wrong rewards, a wrong count, or a choice lost on a
 * reload, by the toolbar's Apply or by another filter; a pill that takes off more than itself; Clear all
 * leaving something on; a made-up brand breaking the page; the added gifts missing, or visible before an
 * admin publishes them; buying details in a member's page; an admin's product type not saving or not
 * reaching the store; the page scrolling sideways on a phone.
 *
 * Pictures for the PR go to test-results/store-proof/.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import type { ShelfItem } from "../../src/lib/seed/premium-shelf";
import { query } from "../db";
import { expect, signIn, test } from "../fixtures";
import { publishStarterShelf } from "../launch-data";

const OUT = path.join("test-results", "store-proof");
const PREMIUM = "/rewards/premium-gifts";
/** The starter shelf as the seed migrations were made from it, and the gifts of the second one. */
const STARTER_SHELF = (JSON.parse(readFileSync(path.join("src", "lib", "seed", "starter-shelf.json"), "utf8")) as { items: ShelfItem[] }).items;
const ADDED_SHELF = STARTER_SHELF.filter((i) => i.seed_description === undefined);

async function shot(page: Page, name: string, fullPage = false) {
  const body = await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage, animations: "disabled", caret: "hide" });
  await test.info().attach(name, { body, contentType: "image/png" });
}
const facet = (page: Page, by: "type" | "brand") => page.getByRole("navigation", { name: `Filter by ${by}` });
const cards = (page: Page) => page.locator(".store-card");
const pills = (page: Page) => page.getByRole("list", { name: "Active filters" }).locator(".store-pill");
const count = (page: Page) => page.locator(".store-result-count");
const inShelf = (matches: (i: ShelfItem) => boolean) => STARTER_SHELF.filter(matches);
const rewards = (n: number) => `${n} reward${n === 1 ? "" : "s"}`;
/** Picks a brand, from the chips or the menu. */
async function pickBrand(page: Page, brand: string) {
  const menu = facet(page, "brand").locator("summary");
  if (await menu.count()) await menu.click();
  await facet(page, "brand").getByRole("link", { name: new RegExp(`^${brand} \\d+$`) }).click();
}
/** The query as an object, once the address has `key`=`value` (null: once it doesn't have the key). */
async function expectQuery(page: Page, want: Record<string, string>) {
  await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams)).toEqual(want);
}

test("the added gifts arrive as drafts: a member sees none until they're published, then every one, with its brand, type and page", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(PREMIUM);
  await expect(page.getByText("Nothing here yet.")).toBeVisible();

  expect(await publishStarterShelf()).toBe(STARTER_SHELF.length);
  await page.goto(PREMIUM);
  await expect(count(page)).toHaveText(rewards(STARTER_SHELF.length));
  await expect(cards(page)).toHaveCount(STARTER_SHELF.length);
  for (const item of ADDED_SHELF) {
    const card = cards(page).filter({ has: page.getByRole("heading", { name: item.name, exact: true }) });
    await expect(card, item.key).toHaveCount(1);
    await expect(card.locator(".store-card-brand"), item.key).toHaveText(item.brand);
    await expect(card.locator(".prize-cost"), item.key).toContainText(`${item.points.toLocaleString("en-US")} pts`);
  }
  // Nothing about how we buy them reaches a member's page (the HTML and the page data inside it).
  const html = await (await page.request.get(PREMIUM)).text();
  for (const secret of ["bestbuy.com", "target.com", "logitech.com", "Best Buy", "$50-150", "backup_buy_url", "backupBuyUrl"]) expect(html, secret).not.toContain(secret);

  await cards(page).filter({ hasText: "Sonos Roam 2" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sonos Roam 2" })).toBeVisible();
  await expect(page.locator("main")).toContainText("Waterproof and dustproof");
});

test("Premium gifts by brand and product type: counts, reload, the toolbar, one pill at a time, Clear all", async ({ page }) => {
  await publishStarterShelf();
  await signIn(page, "member");
  await page.goto(PREMIUM);
  await shot(page, "premium-gifts-desktop");
  await facet(page, "brand").locator("summary").click();
  await shot(page, "brand-menu-desktop");
  await facet(page, "brand").locator("summary").click();

  const logitech = inShelf((i) => i.brand === "Logitech");
  await pickBrand(page, "Logitech");
  await expectQuery(page, { brand: "Logitech" });
  await expect(count(page)).toHaveText(rewards(logitech.length));
  await expect(cards(page)).toHaveCount(logitech.length);
  await page.reload();
  await expect(cards(page)).toHaveCount(logitech.length);
  await expect(facet(page, "brand").locator('[aria-current="true"]')).toContainText("Logitech");

  // A second filter, then the toolbar: both choices stay.
  await facet(page, "type").getByRole("link", { name: /^Desk & Office/ }).click();
  await expectQuery(page, { brand: "Logitech", product_type: "desk_office" });
  await page.getByLabel("Search", { exact: true }).fill("mouse");
  await page.getByLabel("to", { exact: true }).fill("1300");
  await page.getByLabel("In stock only").check();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(count(page)).toHaveText("1 reward");
  await expect(cards(page)).toContainText(["Logitech MX Master 4 Wireless Mouse"]);
  await expect(pills(page)).toHaveText(["Desk & Office", "Logitech", "“mouse”", "Up to 1,300 points", "In stock"]);
  expect(new URL(page.url()).searchParams.get("brand")).toBe("Logitech");
  expect(new URL(page.url()).searchParams.get("product_type")).toBe("desk_office");
  await shot(page, "active-filters-desktop");

  // One pill off: only that filter goes.
  await page.getByRole("link", { name: "Remove filter: “mouse”" }).click();
  await expect(pills(page)).toHaveText(["Desk & Office", "Logitech", "Up to 1,300 points", "In stock"]);
  await expect(count(page)).toHaveText(rewards(logitech.filter((i) => i.points <= 1300).length));
  await page.getByRole("link", { name: "Remove filter: Logitech" }).click();
  await expect(count(page)).toHaveText(rewards(inShelf((i) => i.product_type === "desk_office" && i.points <= 1300).length));

  await page.getByRole("link", { name: "Clear all" }).click();
  await expectQuery(page, {});
  await expect(pills(page)).toHaveCount(0);
  await expect(count(page)).toHaveText(rewards(STARTER_SHELF.length));
});

test("All rewards: product type and brand together, with the sort and Group by brand kept; a made-up brand is ignored", async ({ page }) => {
  await publishStarterShelf();
  await signIn(page, "member");
  await page.goto("/rewards/all?sort=points_asc&view=brand");
  const all = Number.parseInt((await count(page).textContent())!, 10);
  expect(all).toBeGreaterThan(STARTER_SHELF.length);

  await facet(page, "type").getByRole("link", { name: /^Drinkware/ }).click();
  await expect(count(page)).toHaveText(rewards(inShelf((i) => i.product_type === "drinkware").length));
  await pickBrand(page, "Stanley");
  await expectQuery(page, { brand: "Stanley", product_type: "drinkware", sort: "points_asc", view: "brand" });
  await expect(cards(page).locator("h3")).toHaveText(["Stanley Classic Legendary Bottle 1.5 qt", "Stanley Quencher H2.0 FlowState 40 oz"]);
  await expect(page.getByRole("heading", { level: 2, name: /^Stanley/ })).toBeVisible();
  await page.getByRole("link", { name: "Clear all" }).click();
  await expectQuery(page, { sort: "points_asc", view: "brand" });
  await expect(count(page)).toHaveText(rewards(all));

  // Any case and spacing; nothing on the page has it = ignored.
  await page.goto("/rewards/all?brand=%20stanley%20");
  await expect(pills(page)).toHaveText(["Stanley"]);
  for (const brand of ["Nobody", ""]) {
    expect((await page.goto(`/rewards/all?brand=${brand}`))!.status()).toBe(200);
    await expect(count(page)).toHaveText(rewards(all));
    await expect(pills(page)).toHaveCount(0);
  }
});

test("on a phone, in light and dark: the filters work by keyboard, nothing scrolls sideways", async ({ page }) => {
  await publishStarterShelf();
  await signIn(page, "member");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(PREMIUM);
  await shot(page, "premium-gifts-mobile");
  const drinkware = facet(page, "type").getByRole("link", { name: /^Drinkware/ });
  await drinkware.focus();
  await page.keyboard.press("Enter");
  await expect(count(page)).toHaveText(rewards(inShelf((i) => i.product_type === "drinkware").length));
  await expect(drinkware).toHaveAttribute("aria-current", "true");
  await shot(page, "filtered-mobile");
  const pill = page.getByRole("link", { name: "Remove filter: Drinkware" });
  await pill.focus();
  expect(await pill.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), colorScheme).toBeLessThanOrEqual(0);
  }
  await shot(page, "filtered-mobile-dark");
  await page.keyboard.press("Enter");
  await expect(count(page)).toHaveText(rewards(STARTER_SHELF.length));
});

test("an admin sets a gift's product type on its prize page and on the Gift shelf; the store follows", async ({ page, browser }) => {
  await publishStarterShelf();
  const [gift] = await query<{ id: string }>("select prize_id as id from public.prize_sourcing where seed_key = 'bellroy-tech-kit'");
  const typeNow = async () => (await query<{ t: string | null }>("select product_type as t from public.prizes where id = $1", [gift!.id]))[0]!.t;
  await signIn(page, "admin");
  await page.goto(`/admin/prizes/${gift!.id}`);
  const select = page.getByLabel("Product type (the store's filter)");
  await expect(select).toHaveValue("travel_carry");
  await select.selectOption({ label: "Desk & Office" });
  await select.scrollIntoViewIfNeeded();
  await shot(page, "admin-prize-product-type");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(typeNow).toBe("desk_office");

  const member = await browser.newPage();
  await signIn(member, "member");
  await member.goto(`${PREMIUM}?product_type=desk_office`);
  await expect(cards(member).filter({ hasText: "Bellroy Tech Kit" })).toHaveCount(1);

  await page.goto(`/admin/rewards/gift-shelf/${gift!.id}`);
  await expect(select).toHaveValue("desk_office");
  await select.selectOption({ label: "Travel & Carry" });
  await page.getByRole("button", { name: "Save product type" }).click();
  await expect(page.getByText("Product type saved.")).toBeVisible();
  await expect.poll(typeNow).toBe("travel_carry");
  await select.scrollIntoViewIfNeeded();
  await shot(page, "admin-gift-shelf-product-type");
  await member.reload();
  await expect(cards(member).filter({ hasText: "Bellroy Tech Kit" })).toHaveCount(0);
  await member.close();
});
