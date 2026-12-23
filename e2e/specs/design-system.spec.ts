/**
 * The design system and the rolling numbers in a real browser (docs/DESIGN.md, DESIGN-TODOS.md):
 * Figtree served from our own site on member and admin pages, the accent and canvas tokens applied in
 * light and dark, points and counts that roll in on load without moving the page or warning about
 * hydration and end as plain text, no rolling with reduced motion, and no page that scrolls sideways
 * on a phone. NumberFlow's code only reaches pages that use it.
 */
import type { Page } from "@playwright/test";
import { E2E_REDEMPTIONS, SEED_PRIZES } from "../constants";
import { expect, signIn, test } from "../fixtures";

/** Console errors and warnings (hydration problems are among them), and requests to Google. */
function watch(page: Page) {
  const problems: string[] = [];
  const google: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || /hydrat/i.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    if (/(^|\.)(googleapis|gstatic)\.com$/.test(new URL(r.url()).hostname)) google.push(r.url());
  });
  return { problems, google };
}

const rolling = (page: Page) => page.locator(".rolling-number");

for (const [who, url, numbers] of [
  ["member", "/", 5],
  ["member", "/rewards", 1],
  ["member", "/rewards/premium-gifts", 1],
  ["admin", "/admin/overview", 2],
  ["super_admin", "/admin/points", 4],
] as const) {
  test(`${url} (${who}): Figtree, and its numbers roll in without moving the page`, async ({ page }) => {
    const seen = watch(page);
    await page.addInitScript(() => {
      const w = window as unknown as { shift: number; animated: number };
      w.shift = 0;
      w.animated = 0;
      // Only what moves around a number counts (a late picture elsewhere is not this test's business).
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as unknown as { value: number; sources: { node: Node | null }[] }[])
          if (entry.sources.some((s) => (s.node instanceof Element ? s.node : s.node?.parentElement)?.closest(".rolling-number, .stat-row, .points-cards, .store-balance"))) w.shift += entry.value;
      }).observe({ type: "layout-shift", buffered: true });
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        if ((this.getRootNode() as ShadowRoot).host?.tagName === "NUMBER-FLOW-REACT" || this.tagName === "NUMBER-FLOW-REACT") w.animated += 1;
        return animate.apply(this, args);
      };
    });
    await signIn(page, who);
    await page.goto(url);
    await expect(rolling(page)).toHaveCount(numbers);
    // Every number rolled, and then only its real text is left (nothing extra to find, copy or read out).
    await expect(page.locator('.rolling-number[data-rolling="done"]')).toHaveCount(numbers);
    await expect(page.locator("number-flow-react")).toHaveCount(0);
    for (const text of await page.locator(".rolling-number-text").all()) {
      await expect(text).toHaveCSS("opacity", "1");
      await expect(text).toHaveText(/\d/);
    }
    expect(await page.evaluate(() => (window as unknown as { animated: number }).animated), "digits rolled").toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as unknown as { shift: number }).shift), "layout shift").toBe(0);

    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/^"?Figtree/);
    expect(await page.evaluate(() => [...document.fonts].some((f) => /^"?Figtree"?$/.test(f.family) && f.status === "loaded"))).toBe(true);
    expect(seen.google).toEqual([]);
    expect(seen.problems).toEqual([]);
  });
}

test("reduced motion: the final numbers from the start, nothing rolls", async ({ page }) => {
  const seen = watch(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, "member");
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(rolling(page)).toHaveCount(5);
  await expect(page.locator("number-flow-react")).toHaveCount(0);
  await expect(page.locator(".rolling-number-text").first()).toHaveCSS("opacity", "1");
  expect(seen.problems).toEqual([]);
});

test("a page without a rolling number doesn't download NumberFlow", async ({ page }) => {
  await signIn(page, "member");
  const loads = async (url: string) => {
    const scripts: Promise<string>[] = [];
    const listen = (r: import("@playwright/test").Response) => {
      if (r.request().resourceType() === "script") scripts.push(r.text().catch(() => ""));
    };
    page.on("response", listen);
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    page.off("response", listen);
    return (await Promise.all(scripts)).some((s) => s.includes("number-flow"));
  };
  expect(await loads("/me/celebrations")).toBe(false);
  expect(await loads("/")).toBe(true);
});

test("the accent stays Kudos purple, on Sand in light and warm dark in dark", async ({ page }) => {
  await signIn(page, "member");
  const colours = async (scheme: "light" | "dark") => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/rewards");
    return page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector(".button.primary")!).backgroundColor]);
  };
  expect(await colours("light")).toEqual(["rgb(240, 239, 229)", "rgb(91, 69, 201)"]);
  expect(await colours("dark")).toEqual(["rgb(28, 24, 21)", "rgb(144, 133, 233)"]);
});

test("Premium gifts, Requests and one request sit on Sand with the design's cards", async ({ page }) => {
  await signIn(page, "admin");
  for (const [url, card] of [
    ["/rewards/premium-gifts", ".store-toolbar"],
    ["/admin/redemptions?status=all", ".requests-page .table-card"],
    [`/admin/redemptions/${E2E_REDEMPTIONS.lunchRequested.id}`, ".request-detail .tracker"],
  ] as const) {
    await page.goto(url);
    const surface = page.locator(card);
    await expect(surface, url).toHaveCSS("background-color", "rgb(255, 253, 250)");
    await expect(surface, url).toHaveCSS("font-family", /^"?Figtree/);
    await expect(page.locator("body"), url).toHaveCSS("background-color", "rgb(240, 239, 229)");
  }
});

test("keyboard focus is visible, and a phone never scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "super_admin");
  for (const url of ["/", "/rewards", `/rewards/${SEED_PRIZES.teeShirt.id}`, "/me/celebrations", "/rewards/premium-gifts", "/admin/overview", "/admin/redemptions", "/admin/rewards/orders", "/admin/points", "/admin", "/admin/people", "/admin/settings"]) {
    await page.goto(url);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), url).toBeLessThanOrEqual(0);
  }
  await page.goto("/rewards");
  await page.locator("#store-search").focus();
  await page.keyboard.press("Tab");
  const search = page.getByRole("button", { name: "Search" });
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS("outline-style", "solid");
  await expect(search).toHaveCSS("outline-width", "2px");
});
