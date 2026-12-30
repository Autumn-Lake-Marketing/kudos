/**
 * The Rewards home (Avi, Dec 30, 2026): brands at the top, one pill bar, then everything in the shop in one
 * grid, as the seeded test member on the migrations' whole catalog.
 *
 * Catches: a reward missing from the grid, or only there after a category click; a card of another size; a
 * sort pill that doesn't reorder; a brand from a tile, a pill or More brands showing the wrong rewards or
 * not coming off with a second tap; a choice lost on a reload, by Back or by another choice, or leaving
 * /rewards; an old link, a category page, an item page or the checkout broken; a phone (390 and 360 px)
 * scrolling sideways, or the chosen brand out of sight; no focus ring; buying details in the page.
 *
 * Pictures for the PR go to test-results/store-finish-proof/.
 */
import path from "node:path";
import type { Page } from "@playwright/test";
import { E2E_PRIZES } from "../constants";
import { query } from "../db";
import { expect, signIn, test } from "../fixtures";
import { publishStarterShelf } from "../launch-data";

const OUT = path.join("test-results", "store-finish-proof");
async function shot(page: Page, name: string) {
  const body = await page.screenshot({ path: path.join(OUT, `${name}.png`), animations: "disabled", caret: "hide" });
  await test.info().attach(name, { body, contentType: "image/png" });
}
const cards = (page: Page) => page.locator(".store-card");
const names = (page: Page) => page.locator(".store-card h3");
const count = (page: Page) => page.locator(".store-result-count");
const tile = (page: Page, brand: string) => page.getByRole("navigation", { name: "Shop by brand" }).getByRole("link", { name: new RegExp(`^${brand} \\d+ items?$`) });
const row = (page: Page, name: string) => page.getByRole("navigation", { name, exact: true });
const brandRow = (page: Page) => row(page, "Filter by brand");
/** A pill in the bar itself, not in an open menu. */
const pill = (page: Page, rowName: string, label: string) => row(page, rowName).locator(".store-facet-chips").getByRole("link", { name: new RegExp(`^${label}( [\\d,]+)?$`) });
const moreBrands = (page: Page) => brandRow(page).locator(".store-menu");
const costs = async (page: Page) => (await page.locator(".store-card .prize-cost > strong").allTextContents()).map((t) => Number(t.replace(/,/g, "")));
const inShop = async () => (await query<{ n: number }>("select count(*)::int as n from public.prizes where is_published and not is_archived and not stock_hidden"))[0]!.n;
const brandCount = async (brand: string) => (await query<{ n: number }>("select count(*)::int as n from public.prizes where is_published and not is_archived and not stock_hidden and brand = $1", [brand]))[0]!.n;
async function expectAddress(page: Page, want: Record<string, string>, pathname = "/rewards") {
  await expect.poll(() => [new URL(page.url()).pathname, Object.fromEntries(new URL(page.url()).searchParams)]).toEqual([pathname, want]);
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.beforeEach(async ({ page }) => {
  await publishStarterShelf();
  await signIn(page, "member");
});

test("brands at the top, then every reward in one grid of same-size cards, reached by scrolling", async ({ page }) => {
  await page.goto("/rewards");
  const total = await inShop();
  expect(total).toBeGreaterThan(92);
  await expect(page.locator(".store-brand")).toHaveCount(8);
  await expect(tile(page, "JBL")).toBeInViewport();
  await expect(count(page)).toHaveText(`${total} rewards`);
  await expect(cards(page)).toHaveCount(total);
  // Gifts, gift cards and the rest, with no category picked.
  for (const name of ["Coffee gift card", E2E_PRIZES.plant.name, "Sonos Era 100", "Brooklinen Dreamweave Waffle Robe"]) await expect(page.getByRole("heading", { level: 3, name, exact: true })).toHaveCount(1);
  const sizes = await cards(page).evaluateAll((all) => [...new Set(all.map((c) => `${Math.round(c.getBoundingClientRect().width)}x${Math.round(c.getBoundingClientRect().height)}`))]);
  expect(sizes).toHaveLength(1);
  await shot(page, "landing-desktop");

  await cards(page).last().scrollIntoViewIfNeeded();
  await expect(cards(page).last()).toBeInViewport();
  // The catalog's last gift, far down the page: its photo loads once it's scrolled to.
  const picture = cards(page).filter({ hasText: "Brooklinen Dreamweave Waffle Robe" }).locator("img");
  await picture.scrollIntoViewIfNeeded();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await shot(page, "landing-desktop-scrolled");
  // Nothing about how we buy them reaches the page.
  const html = await (await page.request.get("/rewards")).text();
  for (const secret of ["target.com", "crutchfield.com", "Crutchfield", "backup_buy_url", "backupBuyUrl", "stock_status", "$50-150"]) expect(html, secret).not.toContain(secret);
});

test("sort pills reorder everything, stay on /rewards and come off with a second tap", async ({ page }) => {
  await page.goto("/rewards");
  const total = await inShop();
  const featured = await names(page).allTextContents();
  await pill(page, "Sort and more filters", "Points: low to high").click();
  await expectAddress(page, { sort: "points_asc" });
  await expect(pill(page, "Sort and more filters", "Points: low to high")).toHaveAttribute("aria-current", "true");
  const low = await costs(page);
  expect(low).toHaveLength(total);
  expect(low).toEqual([...low].sort((a, b) => a - b));
  await pill(page, "Sort and more filters", "Points: high to low").click();
  await expectAddress(page, { sort: "points_desc" });
  await expect.poll(() => costs(page)).toEqual([...low].reverse());
  await shot(page, "sorted-high-to-low-desktop");
  await pill(page, "Sort and more filters", "Points: high to low").click();
  await expectAddress(page, {});
  await expect.poll(() => names(page).allTextContents()).toEqual(featured);
  await pill(page, "Sort and more filters", "Newest first").click();
  await expectAddress(page, { sort: "newest" });
  await expect(cards(page)).toHaveCount(total);
});

test("a brand from its tile, its pill and More brands: filters, survives a reload and Back, and clears", async ({ page }) => {
  await page.goto("/rewards");
  const total = await inShop();
  await tile(page, "Apple").click();
  await expectAddress(page, { brand: "Apple" });
  const apple = await brandCount("Apple");
  await expect(cards(page)).toHaveCount(apple);
  for (const name of await names(page).allTextContents()) expect(name).toMatch(/^Apple /);
  await expect(tile(page, "Apple")).toHaveAttribute("aria-current", "true");
  await expect(pill(page, "Filter by brand", "Apple")).toHaveAttribute("aria-current", "true");
  await page.reload();
  await expect(cards(page)).toHaveCount(apple);
  await tile(page, "Apple").click();
  await expectAddress(page, {});
  await expect(cards(page)).toHaveCount(total);

  await pill(page, "Filter by brand", "JBL").click();
  await expect(cards(page)).toHaveCount(await brandCount("JBL"));
  await pill(page, "Filter by brand", "JBL").click();
  await expect(cards(page)).toHaveCount(total);

  // More brands: every brand is there; typing narrows it.
  await moreBrands(page).locator("summary").click();
  await expect(moreBrands(page).getByRole("link", { name: /^JBL \d+$/ })).toBeVisible();
  await shot(page, "more-brands-desktop");
  await moreBrands(page).getByRole("searchbox", { name: "Find a brand" }).fill("yet");
  await expect(moreBrands(page).getByRole("link")).toHaveCount(1);
  await moreBrands(page).getByRole("link", { name: /^YETI \d+$/ }).click();
  await expectAddress(page, { brand: "YETI" });
  await expect(cards(page)).toHaveCount(await brandCount("YETI"));
  await expect(moreBrands(page).locator(".store-menu-panel")).toBeHidden();
  await expect(pill(page, "Filter by brand", "YETI")).toHaveAttribute("aria-current", "true");

  // Into an item and Back; then Back again through the choices.
  await cards(page).first().click();
  await expect(page.getByRole("heading", { level: 1, name: /^YETI / })).toBeVisible();
  await page.goBack();
  await expectAddress(page, { brand: "YETI" });
  await expect(cards(page)).toHaveCount(await brandCount("YETI"));
  await page.goBack();
  await expectAddress(page, {});
  await expect(cards(page)).toHaveCount(total);
  await page.goForward();
  await expectAddress(page, { brand: "YETI" });

  // Escape closes the menu and gives the focus back to its pill.
  await moreBrands(page).locator("summary").click();
  await page.keyboard.press("Escape");
  await expect(moreBrands(page).locator(".store-menu-panel")).toBeHidden();
  await expect(moreBrands(page).locator("summary")).toBeFocused();
});

test("choices combine: type, brand, sort, points, stock and search, each off on its own, then Clear all; nothing left says so", async ({ page }) => {
  await page.goto("/rewards");
  await pill(page, "Filter by type", "Gift cards").click();
  await expectAddress(page, { product_type: "gift_cards" });
  await expect(names(page)).toHaveText(["Coffee gift card"]);
  await pill(page, "Filter by type", "Gift cards").click();
  await expectAddress(page, {});
  await pill(page, "Filter by type", "Coffee & Food").click();
  await expectAddress(page, { product_type: "coffee_food" });
  await tile(page, "Breville").click();
  await expectAddress(page, { product_type: "coffee_food", brand: "Breville" });
  await pill(page, "Sort and more filters", "Points: low to high").click();
  await expectAddress(page, { product_type: "coffee_food", brand: "Breville", sort: "points_asc" });
  await expect(names(page)).toHaveText(["Breville IQ Kettle", "Breville Smart Grinder Pro", "Breville Bambino Espresso Machine", "Breville Barista Express"]);
  const range = row(page, "Sort and more filters").locator(".store-menu");
  await range.locator("summary").click();
  await range.getByLabel("From").fill("2000");
  await range.getByLabel("to", { exact: true }).fill("4000");
  await range.getByRole("button", { name: "Apply" }).click();
  await expect(names(page)).toHaveText(["Breville Smart Grinder Pro", "Breville Bambino Espresso Machine"]);
  await pill(page, "Sort and more filters", "In stock").click();
  await expectAddress(page, { product_type: "coffee_food", brand: "Breville", min: "2000", max: "4000", stock: "1", sort: "points_asc" });
  await page.getByRole("searchbox", { name: "Search all rewards" }).fill("espresso");
  await page.getByRole("button", { name: "Search" }).click();
  await expectAddress(page, { q: "espresso", product_type: "coffee_food", brand: "Breville", min: "2000", max: "4000", stock: "1", sort: "points_asc" });
  const pills = page.getByRole("list", { name: "Active filters" }).locator(".store-pill");
  await expect(pills).toHaveText(["Coffee & Food", "Breville", "“espresso”", "2,000 to 4,000 points", "In stock"]);
  await shot(page, "combined-filters-desktop");
  await page.getByRole("link", { name: "Remove filter: “espresso”" }).click();
  await expect(names(page)).toHaveText(["Breville Smart Grinder Pro", "Breville Bambino Espresso Machine"]);
  await page.getByRole("link", { name: "Clear all" }).click();
  await expectAddress(page, { sort: "points_asc" });
  await expect(cards(page)).toHaveCount(await inShop());

  await pill(page, "Sort and more filters", "Group by brand").click();
  await expect(page.getByRole("heading", { level: 2, name: /^JBL/ })).toBeVisible();
  await page.goto("/rewards?q=submarine&brand=JBL");
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByText("Nothing matches “submarine”.")).toBeVisible();
  await page.getByRole("link", { name: "Clear all filters" }).click();
  await expect(cards(page)).toHaveCount(await inShop());
});

for (const width of [390, 360]) {
  test(`on a phone (${width} px), light and dark: nothing scrolls sideways, the chosen brand is in sight, the pills work by keyboard`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/rewards");
    await expect(tile(page, "JBL")).toBeInViewport();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await shot(page, `landing-phone-${width}`);
    const sizes = await cards(page).evaluateAll((all) => [...new Set(all.map((c) => `${Math.round(c.getBoundingClientRect().width)}x${Math.round(c.getBoundingClientRect().height)}`))]);
    expect(sizes).toHaveLength(1);

    // No tag lies on another, on any card.
    const overlapping = await cards(page).evaluateAll((all) =>
      all.flatMap((card) => {
        const boxes = [...card.querySelectorAll(".prize-tag")].map((t) => t.getBoundingClientRect());
        return boxes.some((x, i) => boxes.slice(i + 1).some((y) => x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom)) ? [card.querySelector("h3")!.textContent] : [];
      }),
    );
    expect(overlapping).toEqual([]);

    await moreBrands(page).locator("summary").click();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await shot(page, `more-brands-phone-${width}`);
    await moreBrands(page).getByRole("searchbox", { name: "Find a brand" }).fill("yeti");
    await moreBrands(page).getByRole("link", { name: /^YETI \d+$/ }).click();
    await expect(cards(page)).toHaveCount(await brandCount("YETI"));
    // Its pill is the last in the row: the row scrolled to it.
    const chosen = pill(page, "Filter by brand", "YETI");
    await expect(chosen).toBeInViewport({ ratio: 1 });
    // The ring is for the keyboard: a key first, as someone tabbing to it would.
    await page.keyboard.press("Tab");
    await chosen.focus();
    expect(await chosen.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await page.keyboard.press("Enter");
    await expect(cards(page)).toHaveCount(await inShop());
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await sideways(page), colorScheme).toBeLessThanOrEqual(0);
      if (colorScheme === "dark") await shot(page, `landing-phone-${width}-dark`);
    }
  });
}

test("old links, /prizes, the category pages, an item with a bundled photo and its checkout still work", async ({ page }) => {
  await page.goto("/rewards?category=gift_cards&sort=name");
  await expectAddress(page, { sort: "name" }, "/rewards/gift-cards");
  await page.goto("/prizes?category=premium_gifts&brand=JBL");
  await expectAddress(page, { brand: "JBL" }, "/rewards/premium-gifts");
  await page.goto("/prizes");
  await expect(cards(page)).toHaveCount(await inShop());
  await page.getByRole("navigation", { name: "Reward categories" }).getByRole("link", { name: /^Apparel/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Apparel" })).toBeVisible();
  for (const url of ["/rewards/all", "/rewards/featured", "/rewards/experiences", "/rewards/give-back"]) expect((await page.goto(url))!.status(), url).toBe(200);

  await page.goto("/rewards?brand=Sonos");
  await cards(page).filter({ hasText: "Sonos Roam 2" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sonos Roam 2" })).toBeVisible();
  const photo = page.locator(".gallery-main img");
  await expect(photo).toHaveAttribute("src", "/prize-photos/sonos-roam-2/01.jpg");
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await shot(page, "item-page-bundled-photo-desktop");
  // Enough points for a small gift: its checkout opens.
  const [beanie] = await query<{ id: string }>("select prize_id as id from public.prize_sourcing where seed_key = 'carhartt-knit-cuffed-beanie-a18'");
  expect((await page.goto(`/prizes/${beanie!.id}/checkout`))!.status()).toBe(200);
  await expect(page.locator("main")).toContainText("Carhartt Knit Cuffed Beanie");
});

test("an admin sees the same store, and the bundled photo on the Gift shelf, where a gift out of stock comes back with a price check", async ({ page, browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await admin.goto("/rewards");
  await expect(cards(admin)).toHaveCount(await inShop());
  const [ember] = await query<{ id: string }>("select prize_id as id from public.prize_sourcing where seed_key = 'ember-mug-2-10-oz'");
  await admin.goto("/admin/rewards/gift-shelf");
  const thumb = admin.locator(".shelf-table tr", { hasText: "Sonos Roam 2" }).locator("img");
  await thumb.scrollIntoViewIfNeeded();
  await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);

  await admin.goto(`/admin/rewards/gift-shelf/${ember!.id}`);
  await expect(admin.locator('textarea[name="notes"]')).toHaveValue(/Check the stock by hand/);
  await shot(admin, "admin-out-of-stock-gift");
  expect((await page.goto(`/rewards/${ember!.id}`))!.status()).toBe(404);
  await admin.getByLabel("Price you saw (USD)").fill("89.99");
  await admin.getByLabel("Regular price, if it shows one (USD)").fill("129.95");
  await admin.locator('select[name="stockStatus"]').selectOption("in_stock");
  await admin.getByLabel("It's a sale price").check();
  await admin.getByRole("button", { name: "Save price check" }).click();
  await expect.poll(async () => (await query<{ h: boolean }>("select stock_hidden as h from public.prizes where id = $1", [ember!.id]))[0]!.h).toBe(false);
  await page.goto("/rewards?q=ember+mug+2");
  await expect(cards(page).filter({ hasText: "Ember Mug 2, 10 oz" })).toHaveCount(1);
  await admin.close();
});
