/**
 * The Order queue and the public status page, start to finish, with real roles and row level security:
 * claims, the purchase and its price warning, tracking, one Slack DM per stage (the local fake), the
 * status link, direct gifts, and who is refused. Catches: two people buying one gift, a purchase without
 * a claim, points spent twice, a private detail on the public page or in a DM, a second DM, an old link
 * still working, or Amazon looked at by the daily check.
 */
import type { APIRequestContext, Browser, Page } from "@playwright/test";
import { BASE_URL, E2E_REDEMPTIONS, E2E_TEAM_ID, PERSON_IDS, STREETS, TEST_USERS, type TestUserKey } from "../constants";
import { query } from "../db";
import { checkout, fillDelivery, HOME, orderProof, review } from "../delivery";
import { balanceOf, expect, failNextDm, ledgerFor, signIn, slackCalls, test } from "../fixtures";
import { LAUNCH, seedStagingSize } from "../launch-data";
import { postSignedInteraction } from "../slack";

const { tumbler, headphones } = LAUNCH;
const ORDER_NUMBER = "PRIVATE-ORDER-77";
const PRIVATE = [ORDER_NUMBER, "Corner Shop", "14.20", "1 Example Street", "Apt 4B", "10001", "555-0123", "5550123", "With the doorman", "4521", "E2E Member", "e2e-member@example.com"];
const queuePath = (id: string) => `/admin/rewards/orders?request=${id}`;

test.beforeEach(async () => {
  await seedStagingSize();
});

/** Another person in their own browser. */
async function openAs(browser: Browser, who: TestUserKey | null): Promise<Page> {
  const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Hebron", locale: "en-US" });
  const page = await context.newPage();
  if (who) await signIn(page, who);
  return page;
}

/** The member's tumbler, requested in the browser and approved. */
async function approvedTumbler(page: Page): Promise<string> {
  await signIn(page, "member");
  const id = await checkout(page, tumbler.id);
  await query("update public.redemptions set status = 'approved', approved_at = now() where id = $1", [id]);
  await page.context().clearCookies();
  return id;
}

const claim = async (page: Page) => {
  await page.getByRole("button", { name: "Claim it to buy it" }).click();
  await expect(page.getByLabel("Store you bought it from")).toBeVisible();
};

async function buy(page: Page, paid = "14.20") {
  await page.getByLabel("Store you bought it from").fill("Corner Shop");
  await page.getByLabel("Order number", { exact: true }).fill(ORDER_NUMBER);
  await page.getByLabel(/^Actual paid/).fill(paid);
  await page.getByRole("button", { name: "Mark ordered" }).click();
}

async function ship(page: Page, carrier: string, number: string, url = "") {
  const form = page.locator("form.order-form").first();
  await form.getByLabel("Carrier").selectOption(carrier);
  await form.getByLabel("Tracking number").fill(number);
  await form.getByLabel("Tracking link", { exact: true }).fill(url);
  if (url) await form.getByLabel(/shareable tracking link/).check();
  await page.getByRole("button", { name: "Mark shipped" }).click();
}

const dmsTo = async (who: TestUserKey) => (await slackCalls("chat.postMessage")).filter(({ args }) => args.channel === TEST_USERS[who].slackUserId);
const stageDms = async (who: TestUserKey, words: string) => (await dmsTo(who)).filter(({ args }) => String(args.text).includes(words));
const trackingUrlIn = (call: { args: Record<string, unknown> }) => /<(http:\/\/localhost:\d+\/track\/[A-Za-z0-9_-]{43})\|/.exec(JSON.stringify(call.args.blocks))![1]!;

test("T1–T5 T8 Q4 S4 D7: claim, buy, ship, correct and deliver, with one DM a stage and one private-free page", async ({ page, browser }) => {
  const id = await approvedTumbler(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE_URL });
  await signIn(page, "rewards_manager");
  await page.goto(queuePath(id));

  // D7: every detail, each with its own copy button.
  const details = page.locator(".order-delivery");
  for (const text of ["E2E Member", "(212) 555-0123", "1 Example Street", "Apt 4B", "New York", "NY", "10001", "United States", "Residential", "With the doorman", "4521"]) await expect(details).toContainText(text);
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await details.getByRole("button", { name: "Copy ZIP code" }).click();
  await expect(details.getByRole("status").filter({ hasText: "Copied" })).toHaveCount(1);
  expect(await copied()).toBe("10001");
  await details.getByRole("button", { name: "Copy full address" }).click();
  await expect.poll(copied).toBe("E2E Member\n1 Example Street\nApt 4B\nNew York, NY 10001\nUnited States\n(212) 555-0123");
  await details.getByRole("button", { name: "Copy delivery instructions" }).click();
  await expect.poll(copied).toBe("Address type: Residential\nWhere to leave it: With the doorman\nGate or door code: 4521");
  // When the browser won't copy, it says so and the text is still there to select.
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: () => Promise.reject(new Error("no")) }));
  await details.getByRole("button", { name: "Copy City" }).click();
  await expect(details).toContainText("Couldn't copy. Select the text instead.");
  expect(await details.locator(".detail-text", { hasText: "New York" }).first().evaluate((node) => (window.getSelection()!.selectAllChildren(node), window.getSelection()!.toString()))).toBe("New York");
  await page.reload();

  // Nothing to record before it's claimed.
  await expect(page.getByLabel("Order number", { exact: true })).toHaveCount(0);
  await orderProof(page, "q2-unclaimed");
  await claim(page);
  await expect(page.getByLabel("Store you bought it from")).toHaveValue("");
  await buy(page);
  await expect(page.locator(".order-step")).toContainText("They got a Slack DM with the status link.");
  expect(await ledgerFor(id)).toEqual({ hold: 1, spend: 1 });
  expect((await query("select retailer, order_number, actual_paid_cents, ordered_by from public.gift_orders where redemption_id = $1", [id]))[0]).toEqual({ retailer: "Corner Shop", order_number: ORDER_NUMBER, actual_paid_cents: 1420, ordered_by: TEST_USERS.rewards_manager.email });
  const [ordered] = await stageDms("member", "has been ordered");
  const link = trackingUrlIn(ordered!);

  // T3: anyone with the link, signed out.
  const visitor = await openAs(browser, null);
  const answer = (await visitor.goto(link))!;
  expect(answer.status()).toBe(200);
  const headers = answer.headers();
  expect(headers["x-robots-tag"]).toContain("noindex");
  expect(headers["cache-control"]).toContain("no-store");
  expect(headers["cache-control"]).toContain("private");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  await expect(visitor.getByRole("heading", { level: 1 })).toHaveText(tumbler.name);
  await expect(visitor.locator("main")).toContainText("A gift for E2E");
  await expect(visitor.locator(".tracker .current")).toContainText("Ordered");
  await expect(visitor.locator("#app-sidebar")).toHaveCount(0);
  await expect(visitor.getByRole("link", { name: /Track/ })).toHaveCount(0);

  // T2: no carrier link without a carrier; a private Amazon page is refused; the number alone is enough for UPS.
  await page.goto(queuePath(id));
  await ship(page, "Amazon", "", "https://www.amazon.com/gp/your-account/order-details?orderID=112-1234567-1234567");
  await expect(page.locator(".order-step")).toContainText("private Amazon page");
  await ship(page, "Amazon", "TBA0001");
  await expect(page.locator(".order-step")).toContainText("add a tracking link anyone can open");
  await page.reload();
  await ship(page, "UPS", "1Z999");
  await expect(page.getByRole("button", { name: "Mark delivered" })).toBeVisible();
  await orderProof(page, "t2-shipped-queue");
  await visitor.reload();
  await expect(visitor.locator(".tracker .current")).toContainText("Shipped");
  await expect(visitor.getByRole("link", { name: /Track with UPS/ })).toHaveAttribute("href", "https://www.ups.com/track?tracknum=1Z999");
  await orderProof(visitor, "t3-status-page");
  await visitor.setViewportSize({ width: 390, height: 844 });
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await orderProof(visitor, "t3-status-page-mobile");

  // T5: the correction replaces all of it and sends nothing.
  await page.getByText("Correct the tracking").click();
  const fix = page.locator(".order-more form");
  await expect(fix.getByLabel("Tracking number")).toHaveValue("1Z999");
  await fix.getByLabel("Carrier").selectOption("Other");
  await fix.getByLabel("Tracking number").fill("");
  await fix.getByLabel("Tracking link", { exact: true }).fill("https://tracking.example.com/shipment/2");
  await fix.getByLabel(/shareable tracking link/).check();
  await fix.getByRole("button", { name: "Replace the tracking" }).click();
  await expect(page.locator(".order-facts")).toContainText("Track the package");
  await expect(page.locator(".order-facts")).not.toContainText("1Z999");
  expect(await query("select tracking_carrier, tracking_number, tracking_url from public.redemptions where id = $1", [id])).toEqual([{ tracking_carrier: "Other", tracking_number: null, tracking_url: "https://tracking.example.com/shipment/2" }]);
  await visitor.reload();
  await expect(visitor.getByRole("link", { name: /Track the package/ })).toHaveAttribute("href", "https://tracking.example.com/shipment/2");

  // T4: delivered.
  await page.getByRole("button", { name: "Mark delivered" }).click();
  await expect(page.locator(".order-card .pill").last()).toContainText("Delivered");
  await visitor.reload();
  await expect(visitor.locator(".tracker .current")).toContainText("Delivered");

  // One DM a stage, all with the same link. S4: nothing private in them or anywhere in the page's data.
  for (const words of ["has been ordered", "is on its way", "was delivered"]) {
    const sent = await stageDms("member", words);
    expect(sent, words).toHaveLength(1);
    expect(trackingUrlIn(sent[0]!)).toBe(link);
    for (const secret of [...PRIVATE, "points"]) expect(JSON.stringify(sent[0]!.args), `${words}: ${secret}`).not.toContain(secret);
  }
  const html = await (await visitor.request.get(link)).text();
  for (const secret of [...PRIVATE, id, PERSON_IDS.member]) expect(html, secret).not.toContain(secret);
  await visitor.context().close();

  // T8: the same page from their own request, with the warning.
  await page.context().clearCookies();
  await signIn(page, "member");
  await page.goto(`/redemptions/${id}`);
  await expect(page.getByRole("link", { name: /Status page/ })).toHaveAttribute("href", link);
  await expect(page.locator("main")).toContainText("Anyone with this link can see");
  await expect(page.getByRole("button", { name: "Copy shareable link" })).toBeVisible();
  for (const secret of [ORDER_NUMBER, "Corner Shop", "14.20"]) await expect(page.locator("main")).not.toContainText(secret);
  await orderProof(page, "t8-member-request");
});

test("Q2 Q3: two people claim at once and one gets it; the other sees who; only they or an admin release it", async ({ page, browser }) => {
  const id = await approvedTumbler(page);
  const manager = await openAs(browser, "rewards_manager");
  const admin = await openAs(browser, "admin");
  await Promise.all([manager.goto(queuePath(id)), admin.goto(queuePath(id))]);
  await Promise.all([manager, admin].map((p) => p.getByRole("button", { name: "Claim it to buy it" }).click()));
  await expect.poll(async () => (await query("select claimed_by from public.kudos_order_claims where redemption_id = $1 and released_at is null", [id])).length).toBe(1);
  const holder = (await query<{ claimed_by: string }>("select claimed_by from public.kudos_order_claims where redemption_id = $1", [id]))[0]!.claimed_by;
  const [winner, loser] = holder === TEST_USERS.admin.email ? [admin, manager] : [manager, admin];
  const name = holder === TEST_USERS.admin.email ? "E2E Admin" : "E2E Rewards Manager";
  await expect(winner.getByLabel("Store you bought it from")).toBeVisible();
  await expect(loser.locator(".order-step")).toContainText(`${name} is buying this one. Claimed`);
  await expect(loser.getByLabel("Order number", { exact: true })).toHaveCount(0);
  await orderProof(loser, "q2-claimed-by-someone-else");

  // Make the admin the holder, so the manager can't release it.
  await query("update public.kudos_order_claims set claimed_by = $2, claimed_by_person_id = $3 where redemption_id = $1", [id, TEST_USERS.admin.email, PERSON_IDS.admin]);
  await manager.goto(queuePath(id));
  await expect(manager.locator(".order-step")).toContainText("E2E Admin is buying this one");
  await expect(manager.getByText("Release their claim")).toHaveCount(0);
  // Claimed: its request can't be declined.
  await manager.goto(`/admin/redemptions/${id}`);
  await expect(manager.getByRole("region", { name: "Next step" })).toContainText("so it can't be declined until it's released");
  await expect(manager.getByRole("button", { name: /Decline/ })).toHaveCount(0);

  // A super admin releases it, saying nothing was bought.
  const boss = await openAs(browser, "super_admin");
  await boss.goto(queuePath(id));
  await boss.getByText("Release their claim").click();
  await boss.getByRole("button", { name: "Release it" }).click();
  expect((await query("select 1 from public.kudos_order_claims where redemption_id = $1 and released_at is null", [id])).length).toBe(1);
  await boss.getByLabel(/nothing was bought/).check();
  await boss.getByRole("button", { name: "Release it" }).click();
  await expect(boss.getByRole("button", { name: "Claim it to buy it" })).toBeVisible();
  // The manager claims it, then changes their mind.
  await manager.goto(queuePath(id));
  await claim(manager);
  await manager.getByText("Not buying it after all?").click();
  await manager.getByLabel("I haven't bought it").check();
  await manager.getByRole("button", { name: "Release it" }).click();
  await expect(manager.getByRole("button", { name: "Claim it to buy it" })).toBeVisible();
  expect(await ledgerFor(id)).toEqual({ hold: 1 });
  for (const p of [manager, admin, boss]) await p.context().close();
});

test("Q5: 150 points are $15.00: a cent over warns before and at the purchase, and can be recorded once they say so", async ({ page }) => {
  await query("insert into public.prize_sourcing (prize_id, buy_url, supplier, current_cost_cents, shipping_cents) values ($1, 'https://store.example.com/t', 'Usual Store', 1450, 100)", [tumbler.id]);
  const id = await approvedTumbler(page);
  // Today's points don't matter: the order's own do.
  await query("update public.prizes set point_cost = 900 where id = $1", [tumbler.id]);
  await signIn(page, "admin");
  await page.goto(queuePath(id));
  await expect(page.locator(".order-facts")).toContainText("Points value $15.00 (150 points at 10 points = $1)");
  await expect(page.locator(".order-facts")).toContainText("The known cost ($15.50 with shipping) is $0.50 more than its points are worth.");
  await claim(page);
  const check = page.getByLabel(/^Check checkout price/);
  await check.fill("15.00");
  await expect(page.locator(".price-check")).toContainText("Within what its points are worth ($15.00).");
  await check.fill("15.01");
  await expect(page.locator(".price-check")).toContainText("That's $0.01 more than its points are worth ($15.00).");
  await page.getByLabel(/^Actual paid/).fill("15.01");
  await expect(page.locator(".price-warning")).toContainText("No extra points are charged.");
  await orderProof(page, "q5-over-price");
  await buy(page, "15.01");
  // Not ticked yet: the browser stops it, and nothing is saved.
  expect(await query("select 1 from public.gift_orders where redemption_id = $1", [id])).toHaveLength(0);
  await page.getByLabel(/I know it costs more/).check();
  await page.getByRole("button", { name: "Mark ordered" }).click();
  await expect(page.locator(".order-facts")).toContainText("Bought at Corner Shop");
  expect((await query("select over_price_ack_by, points_value_cents from public.gift_orders where redemption_id = $1", [id]))[0]).toEqual({ over_price_ack_by: TEST_USERS.admin.email, points_value_cents: 1500 });
  expect((await query("select points from public.redemptions where id = $1", [id]))[0]).toEqual({ points: 150 });
  expect(await ledgerFor(id)).toEqual({ hold: 1, spend: 1 });
});

test("T6: a refused DM leaves the order saved, shows, and goes out once when it's sent again", async ({ page }) => {
  const id = await approvedTumbler(page);
  await signIn(page, "admin");
  await page.goto(queuePath(id));
  await claim(page);
  await failNextDm("member");
  await buy(page);
  await expect(page.locator(".order-step")).toContainText("The Slack DM didn't go out: Slack refused it (channel_not_found).");
  expect((await query("select status from public.redemptions where id = $1", [id]))[0]).toEqual({ status: "ordered" });
  expect(await stageDms("member", "has been ordered")).toHaveLength(0);
  // The full queue says so on every tab, since the order has left "To order".
  await page.goto("/admin/rewards/orders");
  await page.getByRole("link", { name: `${tumbler.name} (ordered)` }).click();
  await expect(page).toHaveURL(queuePath(id));
  const problem = page.locator(".order-dm");
  await expect(problem).toContainText("didn't go out");
  await orderProof(page, "t6-dm-failed");
  // Two tabs marking it shipped: one move, one DM.
  const second = await page.context().newPage();
  await Promise.all([page.goto(queuePath(id)), second.goto(queuePath(id))]);
  await Promise.all([ship(page, "USPS", "9400 1000"), ship(second, "USPS", "9400 1000")]);
  await expect.poll(async () => (await query<{ status: string }>("select status from public.redemptions where id = $1", [id]))[0]!.status).toBe("shipped");
  await expect(second.getByRole("button", { name: "Mark delivered" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark delivered" })).toBeVisible();
  expect(await stageDms("member", "is on its way")).toHaveLength(1);

  // The order moved on, and the first DM can still be seen to have failed and be sent, once.
  await page.goto("/admin/rewards/orders");
  await expect(page.getByRole("link", { name: `${tumbler.name} (ordered)` })).toBeVisible();
  await page.goto(queuePath(id));
  await expect(page.locator(".order-facts")).toContainText("“On its way” Slack DM sent");
  await problem.getByRole("button", { name: "Send the DM again" }).dblclick();
  await expect(problem).toHaveCount(0);
  expect(await stageDms("member", "has been ordered")).toHaveLength(1);
});

test("T7: a replaced, expired or made-up link is the same not-found page; the recipient can replace it", async ({ page, browser }) => {
  const id = await approvedTumbler(page);
  await signIn(page, "admin");
  await page.goto(queuePath(id));
  await claim(page);
  await buy(page);
  await expect(page.getByRole("link", { name: /Status page/ })).toBeVisible();
  const first = (await page.getByRole("link", { name: /Status page/ }).getAttribute("href"))!;
  await page.context().clearCookies();
  await signIn(page, "member");
  await page.goto(`/redemptions/${id}`);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Replace the link" }).click();
  await expect(page.getByRole("link", { name: /Status page/ })).not.toHaveAttribute("href", first);
  const next = (await page.getByRole("link", { name: /Status page/ }).getAttribute("href"))!;

  const visitor = await openAs(browser, null);
  const gone = async (url: string) => {
    expect((await visitor.goto(url))!.status(), url).toBe(404);
    const text = await visitor.locator("body").innerText();
    expect(text).not.toContain(tumbler.name);
    return text;
  };
  const texts = [await gone(first), await gone(`/track/${"a".repeat(43)}`), await gone("/track/nope")];
  await orderProof(visitor, "t7-not-found", false);
  expect((await visitor.goto(next))!.status()).toBe(200);
  await query("update public.redemptions set status = 'delivered', delivered_at = now() - interval '91 days' where id = $1", [id]);
  texts.push(await gone(next));
  expect(new Set(texts).size).toBe(1);
  await visitor.context().close();
  // Replacing sent nothing.
  expect(await dmsTo("member")).toHaveLength((await stageDms("member", "has been ordered")).length + (await stageDms("member", "We got your request")).length);
});

test("D8 T8 Q7: an older shirt still shows, says what it never had, and can only be bought through the queue", async ({ page }) => {
  const id = E2E_REDEMPTIONS.shirtApproved.id;
  await signIn(page, "admin");
  // Its request page has no way around the queue.
  await page.goto(`/admin/redemptions/${id}`);
  await expect(page.getByRole("button", { name: /Mark ordered|Mark shipped|Mark delivered/ })).toHaveCount(0);
  await page.getByRole("link", { name: /Order gift/ }).click();
  await expect(page.locator(".order-delivery")).toContainText("Address never checked (an older order)");
  await expect(page.locator(".order-delivery")).toContainText("Not provided");
  await expect(page.locator(".order-delivery")).toContainText("Example Country");
  await orderProof(page, "d8-older-order");
  // One that was already shipped before this: it gets a link when it's opened, and nobody is told again.
  await query("update public.redemptions set status = 'shipped', ordered_at = now() - interval '3 days', shipped_at = now() - interval '2 days', tracking_carrier = 'ups', tracking_number = '1Z111' where id = $1", [id]);
  await page.context().clearCookies();
  await signIn(page, "member");
  await page.goto(`/redemptions/${id}`);
  await expect(page.getByRole("link", { name: /Status page/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Track with UPS/ })).toHaveAttribute("href", "https://www.ups.com/track?tracknum=1Z111");
  await page.goto((await page.getByRole("link", { name: /Status page/ }).getAttribute("href"))!);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("T-shirt");
  expect(await dmsTo("member")).toHaveLength(0);
});

/** The recipient's Slack modal steps, as Slack sends them. */
async function slackAddress(request: APIRequestContext, who: TestUserKey, giftId: string, values: Record<string, unknown>) {
  const user = TEST_USERS[who];
  const submit = async (view: Record<string, unknown>) =>
    (await postSignedInteraction(request, { type: "view_submission", team: { id: E2E_TEAM_ID }, user: { id: user.slackUserId, team_id: E2E_TEAM_ID }, view: { id: "VE2EADDR", hash: "h", team_id: E2E_TEAM_ID, ...view } })).json();
  const reviewed = await submit({ callback_id: "kudos_direct_gift_address_modal", private_metadata: JSON.stringify({ giftId }), state: { values } });
  return { reviewed, confirm: (state: Record<string, unknown>) => submit({ callback_id: reviewed.view.callback_id, private_metadata: reviewed.view.private_metadata, state: { values: state } }) };
}
const slackValues = (line1: string) => {
  const text = (value: string) => ({ value: { type: "plain_text_input", value } });
  const pick = (value: string) => ({ value: { type: "static_select", selected_option: { value } } });
  return {
    address_name: text("E2E Receiver"), address_phone: text("212 555 0177"), address_line1: text(line1), address_line2: text(""), address_noUnit: { value: { type: "checkboxes", selected_options: [{ value: "on" }] } },
    address_city: text("New York"), address_region: pick("NY"), address_postalCode: text("10002"), address_addressType: pick("residential"), address_businessHours: text(""), address_leaveAt: text("Side door"), address_gateCode: text(""),
  };
};

test("D6 A8 Q6: a direct gift by the admin's address or the recipient's own, compared with the gift's points", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto("/admin/rewards/direct-gifts");
  const pickGift = async () => {
    await page.locator('select[name="personId"]').selectOption({ label: "E2E Receiver" });
    await page.locator('select[name="prizeId"]').selectOption({ label: headphones.name });
  };
  await pickGift();
  await page.getByLabel(/I'll enter it now/).check();
  await page.getByRole("button", { name: "Review delivery details" }).click();
  await expect(page.locator(".field-error").first()).toBeVisible();
  await fillDelivery(page, { ...HOME, "Full name": "E2E Receiver", "Address line 1": "50 Admin Typed Road" });
  await expect(await review(page)).toContainText("50 Admin Typed Road");
  await orderProof(page, "d6-direct-gift-review");
  await page.getByRole("button", { name: "Confirm address and send the gift" }).click();
  await expect(page.getByText("Sent. It's in the Order queue")).toBeVisible();
  const own = () => query<{ ship_line1: string }>("select ship_line1 from public.kudos_saved_addresses where person_id = $1", [PERSON_IDS.receiver]);
  expect(await own()).toHaveLength(0);

  // Asked in Slack: the same fields, checks and review; the first one is kept, a later change only when ticked.
  const ask = async () => {
    await page.goto("/admin/rewards/direct-gifts");
    await pickGift();
    await page.getByLabel(/Ask them in Slack/).check();
    await page.getByRole("button", { name: "Send the gift" }).click();
    await expect(page.getByText("They'll get a Slack DM to confirm")).toBeVisible();
    return (await query<{ id: string }>("select id from public.direct_gifts where status = 'awaiting_address'"))[0]!.id;
  };
  let gift = await ask();
  const bad = await slackAddress(page.request, "receiver", gift, { ...slackValues("9 Slack Street"), address_postalCode: { value: { value: "90210" } } });
  expect(bad.reviewed).toMatchObject({ response_action: "errors", errors: { address_postalCode: expect.stringContaining("isn't in New York") } });
  const first = await slackAddress(page.request, "receiver", gift, slackValues("9 Slack Street"));
  expect(first.reviewed.response_action).toBe("push");
  expect(JSON.stringify(first.reviewed.view.blocks)).toContain("9 Slack Street");
  expect(JSON.stringify(await first.confirm({}))).toContain("Thanks! We'll order it");
  expect(await own()).toEqual([{ ship_line1: "9 Slack Street" }]);

  gift = await ask();
  const other = await slackAddress(page.request, "receiver", gift, slackValues(`7 ${STREETS.misspelled} Street`));
  expect(JSON.stringify(other.reviewed.view.blocks)).toContain("Update my saved address with these details");
  await other.confirm({ review_pick: { value: { selected_option: { value: "suggested" } } } });
  expect(await own()).toEqual([{ ship_line1: "9 Slack Street" }]);
  expect((await query("select ship_line1, ship_validation, status from public.direct_gifts where id = $1", [gift]))[0]).toEqual({ ship_line1: "100 Suggested Avenue", ship_validation: "confirmed", status: "to_order" });

  // Q6: compared with the gift's own points, and none are spent. Claimed, its address is settled.
  await page.goto("/admin/rewards/orders");
  const card = page.locator(".order-card").filter({ hasText: "100 Suggested Avenue" });
  await expect(card).toContainText(`Points value $${headphones.points / 10}.00 (the gift's current points; a direct gift costs none at 10 points = $1)`);
  await card.getByRole("button", { name: "Claim it to buy it" }).click();
  await expect(card.getByLabel("Store you bought it from")).toBeVisible();
  const late = await slackAddress(page.request, "receiver", gift, slackValues("12 Too Late Road"));
  expect(JSON.stringify(await late.confirm({}))).toContain("already ordering it");
  await card.getByLabel(/^Check checkout price/).fill("45.01");
  await expect(card.locator(".price-check")).toContainText("$0.01 more");
  await card.getByLabel("Store you bought it from").fill("Corner Shop");
  await card.getByLabel("Order number", { exact: true }).fill(ORDER_NUMBER);
  await card.getByLabel(/^Actual paid/).fill("45.00");
  await orderProof(page, "q6-direct-gift");
  await card.getByRole("button", { name: "Mark ordered" }).click();
  await expect(card).toHaveCount(0);
  expect(await stageDms("receiver", "has been ordered")).toHaveLength(1);
  expect((await balanceOf("receiver")).spent).toBe(0);

  // The recipient finds the same link on My redemptions.
  await page.context().clearCookies();
  await signIn(page, "receiver");
  await page.goto("/redemptions");
  const sentTo = page.locator("section.card").filter({ has: page.getByRole("heading", { name: "Gifts sent to you" }) });
  await expect(sentTo).toContainText(headphones.name);
  await expect(sentTo.getByRole("link", { name: /Status page/ })).toHaveAttribute("href", trackingUrlIn((await stageDms("receiver", "has been ordered"))[0]!));
  await orderProof(page, "t8-gifts-sent-to-you");
});

for (const mode of ["manual", "auto_notify", "auto_silent"] as const) {
  test(`S1: approval mode ${mode}: an approved gift waits in the queue for a claim`, async ({ page }) => {
    await query("update public.settings set redemption_approval_mode = $1 where id", [mode]);
    await signIn(page, "member");
    const id = await checkout(page, tumbler.id);
    const status = async () => (await query<{ status: string }>("select status from public.redemptions where id = $1", [id]))[0]!.status;
    await page.context().clearCookies();
    await signIn(page, "admin");
    if (mode === "manual") {
      await page.goto(`/admin/redemptions/${id}`);
      expect(await status()).toBe("requested");
      await page.getByRole("button", { name: "Approve", exact: true }).click();
    }
    await expect.poll(status).toBe("approved");
    await page.goto(queuePath(id));
    await expect(page.getByRole("button", { name: "Claim it to buy it" })).toBeVisible();
    expect(await ledgerFor(id)).toEqual({ hold: 1 });
    // The admins hear about it as before: with the buttons, for information, or not at all.
    const notices = (await dmsTo("admin")).filter(({ args }) => JSON.stringify(args).includes(tumbler.name));
    expect(notices.length > 0).toBe(mode !== "auto_silent");
  });
}

test("Q1 Q8: a backup store beside the main link, never Amazon; Amazon gifts are updated by hand and never checked", async ({ page }) => {
  await query("insert into public.prize_sourcing (prize_id, buy_url, supplier, current_cost_cents, stock_status) values ($1, 'https://www.amazon.com/dp/E2E', 'Amazon', 1450, 'in_stock'), ($2, 'https://store.invalid/h', 'E2E Store', 4200, 'in_stock')", [tumbler.id, headphones.id]);
  const id = await approvedTumbler(page);
  await signIn(page, "admin");
  const shelf = `/admin/rewards/gift-shelf/${tumbler.id}`;
  await page.goto(shelf);
  const backup = page.getByLabel(/^Backup link/);
  for (const [link, message] of [["https://amzn.to/abc", "not Amazon"], ["http://shop.example.com/t", "must start with https://"]] as const) {
    await backup.fill(link);
    await page.getByRole("button", { name: "Save buying details" }).click();
    await expect(page.locator("main")).toContainText(message);
  }
  await backup.fill("https://backup.example.com/tumbler");
  await page.getByLabel("Backup store").fill("Second Store");
  await page.getByRole("button", { name: "Save buying details" }).click();
  await expect(page.getByText("Buying details saved.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Update price manually" })).toBeVisible();
  await orderProof(page, "q8-amazon-gift");
  await page.goto(queuePath(id));
  await expect(page.getByRole("link", { name: /Buy at Amazon/ })).toHaveAttribute("href", "https://www.amazon.com/dp/E2E");
  await expect(page.getByRole("link", { name: /Backup: Second Store/ })).toHaveAttribute("href", "https://backup.example.com/tumbler");

  const run = await page.request.get("/api/cron/price-check", { headers: { authorization: `Bearer ${process.env.E2E_CRON_SECRET}` } });
  expect(await run.json()).toMatchObject({ status: "checked", manual: 1, errors: [] });
  expect((await query<{ prize_id: string }>("select prize_id from public.prize_price_checks where checked_by = 'bot'")).map((r) => r.prize_id)).toEqual([headphones.id]);
  expect((await query("select current_cost_cents, stock_status, bot_checked_at from public.prize_sourcing where prize_id = $1", [tumbler.id]))[0]).toEqual({ current_cost_cents: 1450, stock_status: "in_stock", bot_checked_at: null });
  await page.goto("/admin/rewards/gift-shelf");
  await expect(page.locator(".shelf-table tr", { hasText: tumbler.name })).toContainText("Update price manually");
  // An admin still records a price by hand, and takes the backup away.
  await page.goto(shelf);
  await backup.fill("");
  await page.getByRole("button", { name: "Save buying details" }).click();
  await expect.poll(async () => (await query<{ backup_buy_url: string | null }>("select backup_buy_url from public.prize_sourcing where prize_id = $1", [tumbler.id]))[0]!.backup_buy_url).toBeNull();

  // S3: members see neither link nor the pages; a rewards manager can't open the shelf.
  await page.context().clearCookies();
  await signIn(page, "member");
  await page.goto(`/rewards/${tumbler.id}`);
  for (const secret of ["amazon.com", "backup.example.com"]) expect(await page.content(), secret).not.toContain(secret);
  for (const path of [queuePath(id), shelf]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/not-allowed\?reason=admin$/);
  }
  await page.context().clearCookies();
  await signIn(page, "rewards_manager");
  await page.goto(shelf);
  await expect(page).toHaveURL(/\/not-allowed\?reason=admin$/);
  await page.context().clearCookies();
  await page.goto(queuePath(id));
  await expect(page).toHaveURL(/\/login\?next=/);
});
