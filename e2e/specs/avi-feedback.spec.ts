import type { Locator, Page } from "@playwright/test";
import { E2E_REDEMPTIONS, PERSON_IDS, TEST_USERS } from "../constants";
import { query } from "../db";
import { expect, ledgerFor, redemptionsFor, signIn, slackCalls, test } from "../fixtures";
import { checkout } from "../delivery";
import { LAUNCH, seedStagingSize } from "../launch-data";

/** Claims the order in `scope` (a page, or one card of the queue). */
async function claimOrder(scope: Page | Locator) {
  await scope.getByRole("button", { name: "Claim it to buy it" }).click();
  await expect(scope.getByLabel("Store you bought it from")).toBeVisible();
}
const trackingLink = (scope: Page | Locator) => scope.getByLabel("Tracking link", { exact: true });

async function expectLoaded(images: Locator) {
  await expect.poll(() => images.evaluateAll((nodes: HTMLImageElement[]) =>
    nodes.length > 0 && nodes.every((image) => image.complete && image.naturalWidth > 0),
  )).toBe(true);
}

async function proof(page: Page, name: string) {
  const body = await page.screenshot({ fullPage: name === "admin-requests", path: `test-results/avi-proof/${name}.png`, animations: "disabled", caret: "hide" });
  await test.info().attach(name, { body, contentType: "image/png" });
}

// Record real click-to-display samples on the same throwaway stack for both roles.
// Wait for the critical pictures to decode and paint. No artificial delays or staging traffic.
for (const role of ["admin", "member"] as const) {
  test(`walkthrough timings on a full catalogue as ${role}`, async ({ page }) => {
    await seedStagingSize();
    await signIn(page, role);
    await page.goto("/", { waitUntil: "networkidle" });
    const sidebar = (name: string) => page.locator("#app-sidebar .sidebar-list").first().getByRole("link", { name, exact: true });
    const grid = page.locator(".store-card img[fetchpriority=high]");
    const tile = page.locator('.store-tile[href="/rewards/premium-gifts"]');
    const timings: Record<string, number> = {};
    async function measure(label: string, link: Locator, visible: Locator, images?: Locator) {
      await link.waitFor({ state: "visible" });
      const start = performance.now();
      await link.click();
      await visible.first().waitFor({ state: "visible" });
      if (images) {
        await images.first().waitFor({ state: "visible" });
        await images.evaluateAll((photos: HTMLImageElement[]) => Promise.all(photos.map((img) => img.decode())));
      }
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const ms = Math.round(performance.now() - start);
      timings[label] = ms;
      test.info().annotations.push({ type: "timing", description: `${role} · ${label} · ${ms} ms` });
    }
    await measure("Rewards", sidebar("Rewards"), tile, grid);
    // The home has a grid too: wait for the category's own heading before looking at its pictures.
    await measure("Premium gifts", tile, page.getByRole("heading", { level: 1, name: "Premium gifts", exact: true }), grid);
    await measure("Product", page.locator(`.store-card[href="/rewards/${LAUNCH.tumbler.id}"]`), page.locator(".gallery-main"), page.locator(".gallery-main img"));
    await measure("Back to grid", page.getByRole("link", { name: "Premium gifts", exact: true }), grid, grid);
    await measure("Home", sidebar("Home"), page.locator(".hero h1"));
    for (const title of ["Feedback", "Challenges", "Celebrations"]) {
      await measure(title, sidebar(title), page.getByRole("heading", { level: 1, name: title, exact: true }));
    }
    if (role === "admin") {
      await measure("Requests", page.locator('a[href="/admin/redemptions?status=needs-action"]').first(), page.locator(".requests-page .row-link"));
    }
    await test.info().attach(`${role}-timings`, { body: JSON.stringify(timings, null, 2), contentType: "application/json" });
  });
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
    const width = await link.evaluate((element) => element.getBoundingClientRect().width);
    try {
      await link.click({ noWaitAfter: true });
      await expect(link.locator(".link-progress")).toBeAttached();
      await expect(page.locator("#navigation-status")).toHaveText("Loading…");
      expect(await link.evaluate((element) => element.getBoundingClientRect().width)).toBe(width);
      if (name === "Feedback") await proof(page, "member-pending");
    } finally {
      gate.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    await expect(page.locator(destination)).toBeVisible();
    await expect(page.locator(".link-progress")).toHaveCount(0);
    await expect(page.locator("#navigation-status")).toBeEmpty();
    if (name.startsWith("Show")) await proof(page, "member-expanded");
  }
});

test("a member browses the home, the premium grid, gallery and breadcrumb without a page read per photo", async ({ page }) => {
  await seedStagingSize();
  await signIn(page, "member");
  await page.goto("/rewards", { waitUntil: "networkidle" });
  const tile = page.locator('.store-tile[href="/rewards/premium-gifts"]');
  await expect(page.locator(".store-card img[loading=eager][fetchpriority=high]")).toHaveCount(4);
  await expectLoaded(page.locator(".store-card img[fetchpriority=high]"));
  const history = page.getByRole("link", { name: "My redemptions", exact: true });
  await page.keyboard.press("Tab");
  await history.focus();
  // The focus ring on the purple header is the panel's own text colour (--accent-panel-text).
  await expect(history).toHaveCSS("outline-color", "rgb(255, 255, 255)");
  await proof(page, "member-rewards");
  await tile.click();
  await expect(page.getByRole("heading", { level: 1, name: "Premium gifts", exact: true })).toBeVisible();
  await expect(page.locator(".store-card img[fetchpriority=high]")).toHaveCount(4);
  await expect(page.locator(".store-card img[loading=lazy]").first()).toBeAttached();
  await page.waitForLoadState("networkidle");
  await expectLoaded(page.locator(".store-card img[fetchpriority=high]"));
  await proof(page, "member-grid");
  await page.getByRole("link", { name: new RegExp(LAUNCH.tumbler.name) }).click();
  const main = page.locator(".gallery-main img");
  await expect(main).toHaveAttribute("fetchpriority", "high");
  await expect(main).toHaveJSProperty("complete", true);
  await expectLoaded(main);
  const initial = await main.getAttribute("src");
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.headers().rsc || request.isNavigationRequest()) reads.push(new URL(request.url()).pathname);
  });
  await page.getByRole("link", { name: "Next photo" }).click();
  await expect(page).toHaveURL(/\?image=1$/);
  await expect(main).toHaveAttribute("src", "/prize-placeholders/lunch.svg");
  await expectLoaded(main);
  await page.keyboard.press("ArrowLeft");
  await expect(main).toHaveAttribute("src", initial!);
  await expectLoaded(main);
  expect(reads).toEqual([]);
  await proof(page, "member-product");
  await page.getByRole("link", { name: "Premium gifts", exact: true }).click();
  await expect(page.locator(".store-card img").first()).toHaveAttribute("src", initial!);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await proof(page, "member-mobile");
  await page.getByRole("link", { name: new RegExp(LAUNCH.tumbler.name) }).click();
  await page.getByRole("link", { name: "Next photo" }).click();
  await expect(page).toHaveURL(/\?image=1$/);
  await page.getByRole("link", { name: "Premium gifts", exact: true }).click();
  await expect(page.locator(".store-card").first()).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\?image=1$/);
  await expect(main).toHaveAttribute("src", "/prize-placeholders/lunch.svg");
});

test("a member reuses a private cover across pages and can recover with a fresh signature", async ({ page }) => {
  await seedStagingSize();
  const edit = `/admin/prizes/${LAUNCH.tumbler.id}`;
  await signIn(page, "admin");
  await page.goto(edit, { waitUntil: "networkidle" });
  // Upload the seed's own generic artwork as a PNG through the admin UI. Only the
  // throwaway local Storage bucket is involved, with the usual upload and read policies.
  const placeholder = page.locator(".photo-row-body img").first();
  await placeholder.scrollIntoViewIfNeeded();
  await expectLoaded(placeholder);
  const buffer = await placeholder.screenshot();
  await page.getByLabel("Add photos", { exact: true }).setInputFiles({ name: "gift.png", mimeType: "image/png", buffer });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const uploaded = page.locator(".photo-row-body").filter({ hasText: "Uploaded" });
  await expect(uploaded).toHaveCount(1);
  try {
    await page.context().clearCookies();
    await signIn(page, "member");
    await page.goto("/rewards", { waitUntil: "networkidle" });
    await page.locator('.store-tile[href="/rewards/premium-gifts"]').click();
    const card = page.locator(`.store-card[href="/rewards/${LAUNCH.tumbler.id}"]`);
    const cover = card.locator('img[src*="/object/sign/kudos-prize-images/"]');
    await expectLoaded(cover);
    // Start a new document with no in-memory photos. The eager private cover may
    // have finished loading before React attaches listeners to the server HTML.
    await page.reload({ waitUntil: "networkidle" });
    await expectLoaded(cover);
    const original = await cover.getAttribute("src");
    // Storage timestamps signatures in whole seconds. Cross a signing interval so an
    // uncached product request cannot pass just because both URLs happen to be identical.
    await page.waitForTimeout(1100);
    await card.click();
    const photo = page.locator(".gallery-main img");
    await expectLoaded(photo);
    // Compare booleans to keep signed URLs out of assertion messages.
    expect((await photo.getAttribute("src")) === original).toBe(true);
    await proof(page, "member-private-cover");
    // A local HTTP denial makes Chromium fail the actual image load. Keep private
    // signatures out of interception logs and avoid relying on a cached response.
    await page.route("**/expired-cover.png", (route) => route.fulfill({ status: 403, body: "" }));
    const denied = page.waitForResponse((response) => response.url().endsWith("/expired-cover.png"));
    await photo.evaluate((node) => node.setAttribute("src", "/expired-cover.png"));
    expect((await denied).status()).toBe(403);
    await expect.poll(async () => {
      const src = await photo.getAttribute("src");
      return src !== original && Boolean(src?.includes("/object/sign/kudos-prize-images/"));
    }).toBe(true);
    await expectLoaded(photo);
    const fresh = await photo.getAttribute("src");
    await page.getByRole("link", { name: "Premium gifts", exact: true }).click();
    await expectLoaded(cover);
    expect((await cover.getAttribute("src")) === fresh).toBe(true);
  } finally {
    await page.context().clearCookies();
    await signIn(page, "admin");
    await page.goto(edit, { waitUntil: "networkidle" });
    await uploaded.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(uploaded).toHaveCount(0);
  }
});

test("an admin opens a whole row, orders just that gift and shares Amazon tracking without the cost", async ({ page }) => {
  await seedStagingSize();
  await query("update public.settings set redemption_approval_mode = 'auto_notify' where id");
  await query(`insert into public.prize_sourcing (prize_id, supplier, buy_url, regular_cost_cents)
    values ($1, 'Amazon', 'https://store.example.com/tumbler', 1850)`, [LAUNCH.tumbler.id]);
  await signIn(page, "member");
  await checkout(page, LAUNCH.tumbler.id);
  const requests = () => redemptionsFor("member", LAUNCH.tumbler.id);
  await expect.poll(async () => (await requests())[0]?.status).toBe("approved");
  const { id } = (await requests())[0]!;
  const orderPath = `/admin/rewards/orders?request=${id}`;
  const other = E2E_REDEMPTIONS.shirtApproved.id;
  const waiting = E2E_REDEMPTIONS.lunchRequested.id;
  await page.context().clearCookies();
  await signIn(page, "admin");
  await page.goto("/admin/redemptions");
  await expect(page.locator(".approval-mode")).toContainText("Auto-approval is on");
  const row = page.locator("tbody tr").filter({ hasText: LAUNCH.tumbler.name });
  await expect(row.locator(".status-badge")).toHaveText("Auto-approved");
  await expect(row.getByRole("link", { name: /Details/ })).toHaveCount(0);
  await expect(row.getByRole("link", { name: /Order gift/ })).toHaveAttribute("href", orderPath);
  await expect(row.locator(".row-link")).toHaveAccessibleName(`${LAUNCH.tumbler.name} for E2E Member`);
  // Capture the whole page from the top so the sticky header leaves the mode visible.
  await proof(page, "admin-requests");
  await row.scrollIntoViewIfNeeded();
  // A selected name can be copied without opening the request.
  const person = row.getByRole("cell").first();
  await person.evaluate((cell) => {
    if (!(cell instanceof HTMLTableCellElement)) throw new Error("Expected a request cell");
    const selection = window.getSelection()!;
    selection.selectAllChildren(cell);
    cell.click();
  });
  await expect(page).toHaveURL("/admin/redemptions");
  expect(await page.evaluate(() => window.getSelection()?.toString().trim())).toBe("E2E Member");
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  // Click on points, away from the prize name and the order button.
  const box = (await row.locator(".num").boundingBox())!;
  await page.mouse.click(box.x + 5, box.y + box.height / 2);
  await expect(page).toHaveURL(`/admin/redemptions/${id}`);
  await expect(page.locator(".tracker .current")).toContainText("Auto-approved");
  await expect(page.getByRole("region", { name: "History" })).toContainText("Points held");
  const order = page.getByRole("link", { name: /Order gift/ });
  await expect(order).toHaveClass(/button primary/);
  await proof(page, "admin-detail");
  await order.click();
  await expect(page).toHaveURL(orderPath);
  await expect(page.locator(".order-card")).toHaveCount(1);
  await expect(page.locator(".order-card")).toContainText(LAUNCH.tumbler.name);
  await expect(page.getByRole("link", { name: /Buy at Amazon/ })).toHaveAttribute("href", "https://store.example.com/tumbler");
  // Nothing to fill in until someone claims it.
  await expect(page.getByLabel("Order number", { exact: true })).toHaveCount(0);
  await proof(page, "admin-order");
  await page.getByRole("link", { name: "All orders", exact: true }).click();
  await expect(page.locator(`a[href="/admin/redemptions/${other}"]`)).toBeVisible();
  // Make it one of the five oldest in the isolated inbox, then verify real manager RLS.
  await query("update public.redemptions set requested_at = '2025-01-01' where id = $1", [id]);
  await page.context().clearCookies();
  await signIn(page, "rewards_manager");
  for (const path of ["/admin/overview", "/admin/redemptions"]) {
    await page.goto(path);
    const gift = page.getByRole("row").filter({ hasText: LAUNCH.tumbler.name });
    await gift.getByRole("link", { name: /Order gift/ }).click();
    await expect(page).toHaveURL(orderPath);
    await expect(page.locator(".order-card")).toHaveCount(1);
    await expect(page.locator(".order-card")).toContainText(LAUNCH.tumbler.name);
    await expect(page.locator(".order-card")).not.toContainText("Team T-shirt");
    if (path === "/admin/overview") await proof(page, "manager-order");
  }
  await page.context().clearCookies();
  await signIn(page, "admin");
  await page.goto("/admin/redemptions");
  const waitingLink = page.locator(`a.row-link[href="/admin/redemptions/${waiting}"]`);
  await waitingLink.press("Enter");
  await expect(page.locator(".toolbar .status-badge")).toHaveText("Requested");
  expect(await ledgerFor(waiting)).toEqual({ hold: 1 });
  await page.goto("/admin/redemptions");
  await row.getByRole("link", { name: /Order gift/ }).click();
  await expect(page).toHaveURL(orderPath);
  await claimOrder(page);
  await expect(page.locator(".order-step")).toContainText("Only admins and rewards managers");
  await expect(page.getByLabel("Order number", { exact: true })).toHaveJSProperty("required", true);
  await page.getByLabel("Store you bought it from").fill("Amazon");
  await page.getByLabel("Order number", { exact: true }).fill("E2E-ORDER-234");
  await page.getByLabel(/^Actual paid/).fill("13.71");
  await page.getByRole("button", { name: "Mark ordered" }).click();
  await expect(page.getByLabel("Tracking number")).toBeVisible();
  await expect(page).toHaveURL(orderPath);
  await expect(page.locator(".order-form")).toContainText("For Amazon");
  await expect(page.locator(".order-form")).toContainText("Never paste a private order page");
  await expect(page.getByLabel("Tracking number")).toHaveValue("");
  await expect(trackingLink(page)).toHaveValue("");
  await trackingLink(page).fill("https://tracking.example.com/shipment");
  await page.getByLabel("Tracking number").fill("TBA0001");
  await page.getByLabel("Carrier").selectOption("Amazon");
  await page.getByLabel(/shareable tracking link/).check();
  await proof(page, "admin-tracking");
  await page.getByRole("button", { name: "Mark shipped" }).click();
  await expect(page.locator(".order-card")).toContainText("Amazon TBA0001");
  expect(await ledgerFor(id)).toEqual({ hold: 1, spend: 1 });
  expect(await ledgerFor(other)).toEqual({ hold: 1 });
  await page.context().clearCookies();
  await signIn(page, "member");
  await page.goto(`/redemptions/${id}`);
  await expect(page.locator("main")).toContainText("Amazon TBA0001");
  await expect(page.getByRole("link", { name: /^Track (with|the)/ })).toHaveAttribute("href", "https://tracking.example.com/shipment");
  await expect(page.locator("main")).not.toContainText("E2E-ORDER-234");
  await expect(page.locator("main")).not.toContainText("13.71");
  await expect(page.locator(".tracker")).not.toContainText("Auto-approved");
  await expect(page.locator(".tracker")).toContainText("Approved");
  await proof(page, "member-tracking");
  await page.goto(orderPath);
  await expect(page).toHaveURL(/\/not-allowed\?reason=admin$/);
});

test("a rewards manager can act inline without opening the row, including on mobile", async ({ page }) => {
  // Ephemeral, non-redeemable stand-in. Only the local fake Slack API sees it.
  const coffee = E2E_REDEMPTIONS.coffeeRequested.id;
  const dummy = new URL(crypto.randomUUID(), "https://example.invalid/").href;
  await query(`update public.redemptions set status = 'shipped', provider = 'tremendous',
    provider_status = 'placed', approved_at = now(), ordered_at = now(), shipped_at = now()
    where id = $1`, [coffee]);
  await query("insert into public.redemption_codes (redemption_id, code) values ($1, $2)", [coffee, dummy]);
  await signIn(page, "rewards_manager");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/redemptions");
  await expect(page.getByRole("button", { name: "Send the link", exact: true })).toBeVisible();
  const id = E2E_REDEMPTIONS.lunchRequested.id;
  const row = page.locator("tbody tr").filter({ has: page.locator(`a[href="/admin/redemptions/${id}"]`) });
  await expect(row.locator(".status-badge")).toHaveText("Requested");
  await row.scrollIntoViewIfNeeded();
  await expect(row.getByRole("cell")).toHaveCount(6);
  await expect(page.getByRole("columnheader", { name: "Points" })).toHaveCount(1);
  await proof(page, "manager-requests");
  const send = page.getByRole("button", { name: "Send the link", exact: true });
  await send.click();
  await expect(send).toHaveCount(0);
  await expect(page.locator(`a.row-link[href="/admin/redemptions/${coffee}"]`)).toHaveCount(0);
  await expect(page).toHaveURL("/admin/redemptions");
  expect((await query("select status from public.redemptions where id = $1", [coffee]))[0]?.status).toBe("delivered");
  const messages = await slackCalls("chat.postMessage");
  expect(messages.filter(({ args }) =>
    args.channel === TEST_USERS.member.slackUserId && JSON.stringify(args.blocks).includes(dummy),
  ).length).toBe(1);
  await proof(page, "manager-sent");
  await row.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(row.locator(".status-badge")).toHaveText("Approved");
  await row.locator(".manual-note").click();
  await expect(page).toHaveURL("/admin/redemptions");
  await row.locator(".num").click();
  await expect(page).toHaveURL(`/admin/redemptions/${id}`);
  await page.goto("/admin/rewards/orders?request=invalid");
  await expect(page.getByText("No order found for this request.")).toBeVisible();
  await expect(page.locator("address")).toHaveCount(0);
});

test("an already-ordered shirt ships with a link alone and keeps the order number and cost private", async ({ page }) => {
  const id = E2E_REDEMPTIONS.shirtApproved.id;
  const reference = "FAKE-SHIRT-123";
  const cost = "57.23";
  const tracking = "https://tracking.example.com/shirt";
  // As the page before claims left it: ordered, its points spent, no purchase saved.
  await query("update public.redemptions set status = 'ordered', ordered_at = now() where id = $1", [id]);
  await query("insert into public.points_ledger (kind, person_id, amount, redemption_id) values ('spend', $1, 200, $2)", [PERSON_IDS.member, id]);
  await signIn(page, "admin");

  // Recording details now changes the fields but leaves the card in Ordered.
  await page.goto("/admin/rewards/orders?stage=ordered");
  const card = page.locator(".order-card").filter({ has: page.locator(`a[href="/admin/redemptions/${id}"]`) });
  await claimOrder(card);
  await card.getByLabel("Store you bought it from").fill("Shirt Shop");
  await card.getByLabel("Order number", { exact: true }).fill(reference);
  await card.getByLabel(/^Actual paid/).fill(cost);
  await card.getByLabel(/I know it costs more/).check();
  await card.getByRole("button", { name: "Mark ordered" }).click();
  await expect(trackingLink(card)).toHaveValue("");
  await expect(card.getByLabel("Tracking number")).toHaveValue("");
  await expect(card.getByLabel("Carrier")).toHaveValue("");
  await card.getByLabel("Carrier").selectOption("Other");
  await trackingLink(card).fill(tracking);
  await card.getByLabel(/shareable tracking link/).check();
  await proof(page, "admin-link-only");
  await card.getByRole("button", { name: "Mark shipped" }).click();
  await expect(card).toHaveCount(0);
  expect(await query("select tracking_url, tracking_number, tracking_carrier from public.redemptions where id = $1", [id]))
    .toEqual([{ tracking_url: tracking, tracking_number: null, tracking_carrier: "Other" }]);
  expect(await ledgerFor(id)).toEqual({ hold: 1, spend: 1 });

  // The shipping notification goes to the local fake service only.
  const shippingMessages = async () => (await slackCalls("chat.postMessage"))
    .filter(({ args }) => args.channel === TEST_USERS.member.slackUserId && JSON.stringify(args.blocks).includes(tracking));
  await expect.poll(async () => (await shippingMessages()).length).toBe(1);
  const message = JSON.stringify((await shippingMessages())[0]!.args);
  expect(message).not.toContain(cost);
  expect(message).not.toContain(reference);
  await page.context().clearCookies();
  await signIn(page, "member");
  await page.goto(`/redemptions/${id}`);
  await expect(page.getByRole("link", { name: /^Track (with|the)/ })).toHaveAttribute("href", tracking);
  await expect(page.locator("main")).not.toContainText(cost);
  await expect(page.locator("main")).not.toContainText(reference);
  await proof(page, "member-link-only");
});

test("a second order tab keeps the first buyer's warning after the tracking fields appear", async ({ page }) => {
  const id = E2E_REDEMPTIONS.shirtApproved.id;
  const path = `/admin/rewards/orders?request=${id}`;
  await signIn(page, "admin");
  const second = await page.context().newPage();
  try {
    await page.goto(path);
    await claimOrder(page);
    await second.goto(path);
    for (const tab of [page, second]) {
      await tab.getByLabel("Store you bought it from").fill("Shirt Shop");
      await tab.getByLabel("Order number", { exact: true }).fill(tab === page ? "FIRST-123" : "STALE-456");
      await tab.getByLabel(/^Actual paid/).fill(tab === page ? "15.00" : "16.23");
    }
    await page.getByRole("button", { name: "Mark ordered" }).click();
    await expect(trackingLink(page)).toBeVisible();
    await second.getByRole("button", { name: "Mark ordered" }).click();
    await expect(trackingLink(second)).toHaveValue("");
    await expect(second.getByLabel("Tracking number")).toHaveValue("");
    await expect(second.locator(".order-step .result").first()).toContainText(/Already ordered by .*FIRST-123.*Nothing changed/);
    await expect(second.locator(".order-card")).not.toContainText("STALE-456");
    expect(await ledgerFor(id)).toEqual({ hold: 1, spend: 1 });
  } finally {
    await second.close();
  }
});
