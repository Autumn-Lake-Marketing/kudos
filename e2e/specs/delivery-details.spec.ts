/**
 * Delivery details and saved addresses in the browser: what the checkout asks for and refuses, the review
 * step with Google's answers (a local fake), and the address that's kept for next time. Catches: a bad
 * address accepted, points held before the last button, typed text lost, an edit slipping past the
 * review, a saved address changed without asking (or shown to someone else), an order's own copy moving.
 */
import { E2E_REDEMPTIONS, FAKE_GOOGLE_URL, PERSON_IDS, STREETS } from "../constants";
import { query } from "../db";
import { checkout, fillDelivery, HOME, orderProof, review, reviewPart } from "../delivery";
import { balanceOf, expect, redemptionsFor, signIn, test } from "../fixtures";
import { LAUNCH, seedStagingSize } from "../launch-data";

const { tumbler } = LAUNCH;
const checkoutPath = `/prizes/${tumbler.id}/checkout`;
const confirm = `Confirm and request it for ${tumbler.points} points`;
const googleCalls = async () => (await (await fetch(`${FAKE_GOOGLE_URL}/__calls`)).json()) as { address: Record<string, unknown> }[];
const saved = async (who: keyof typeof PERSON_IDS = "member") => (await query<Record<string, string | null>>("select * from public.kudos_saved_addresses where person_id = $1", [PERSON_IDS[who]]))[0];
/** Orders of the same gift need a minute between them. */
const later = () => query("update public.redemptions set requested_at = requested_at - interval '1 hour' where person_id = $1", [PERSON_IDS.member]);

test.beforeEach(async () => {
  await seedStagingSize();
});

test("D1 D2 D3: the form asks for every detail and says what's wrong, keeping what was typed and holding nothing", async ({ page }) => {
  await signIn(page, "member");
  const before = await balanceOf("member");
  await page.goto(checkoutPath);
  for (const label of Object.keys(HOME)) await expect(page.getByLabel(label, { exact: true }), label).toBeVisible();
  await expect(page.getByLabel("No apartment, suite, or unit")).toBeVisible();
  await expect(page.getByLabel("State", { exact: true }).locator("option")).toHaveCount(52);
  await expect(page.locator(".field-fixed")).toHaveText("United States");
  await expect(page.getByLabel("Full name")).toHaveValue("E2E Member");

  await page.getByRole("button", { name: "Review delivery details" }).click();
  for (const message of ["Enter a 10-digit US phone number", "Enter the street address", "or tick “No apartment, suite, or unit”", "Enter the city", "Pick the state", "Enter a ZIP code like", "Say if it's a home or a business", "Say where to leave the package"]) {
    await expect(page.locator(".field-error").filter({ hasText: message })).toBeVisible();
  }
  await expect(page.getByLabel("Phone number")).toBeFocused();
  await orderProof(page, "d2-missing-fields");

  const bad = { ...HOME, "Full name": "Prince", "Phone number": "112 555 0123", "Address line 1": "12345", "ZIP code": "90210", "Address type": "Business" };
  await fillDelivery(page, bad);
  await page.getByRole("button", { name: "Review delivery details" }).click();
  for (const message of ["Enter a full name", "Enter a 10-digit US phone number", "Enter the street address", "That ZIP code isn't in New York", "Enter the business hours"]) await expect(page.locator(".field-error").filter({ hasText: message })).toBeVisible();
  for (const [label, value] of Object.entries({ "Full name": "Prince", "ZIP code": "90210", City: "New York", "Where to leave the package": "With the doorman" })) await expect(page.getByLabel(label, { exact: true })).toHaveValue(value);
  await expect(reviewPart(page)).toHaveCount(0);

  // Ticking "no unit" clears line 2 and is enough.
  await fillDelivery(page, { ...HOME, "Address type": "Business", "Business hours": "Mon–Fri 9–5" });
  await page.getByLabel("No apartment, suite, or unit").check();
  await expect(page.getByLabel("Address line 2 (apartment, suite or unit)")).toHaveValue("");
  const shown = await review(page);
  await expect(shown).toContainText("No apartment, suite, or unit");
  await expect(shown).toContainText("Mon–Fri 9–5");

  // Leaving now changes nothing.
  expect(await redemptionsFor("member", tumbler.id)).toHaveLength(0);
  expect(await balanceOf("member")).toEqual(before);
  expect(await saved()).toBeUndefined();
});

test("D4 A1: the review offers Google's address; only the last button orders; an edit needs a new review; the address is saved", async ({ page }) => {
  await signIn(page, "member");
  const before = await balanceOf("member");
  await page.goto(checkoutPath);
  await fillDelivery(page, { ...HOME, "Address line 1": `7 ${STREETS.misspelled} Street` });
  let shown = await review(page);
  await expect(shown.getByRole("radio", { name: /Suggested address/ })).toBeChecked();
  await expect(shown).toContainText("100 Suggested Avenue");
  await expect(shown).toContainText("10001-4321");
  await expect(shown).toContainText("With the doorman");
  await expect(shown).toContainText("We'll save these details to your Kudos account");
  await expect(shown.locator(".google-attribution")).toHaveText("Google Maps");
  await orderProof(page, "d4-review-suggestion");
  expect(await balanceOf("member")).toEqual(before);
  // Only the address itself went out.
  expect((await googleCalls()).map((c) => c.address)).toEqual([{ regionCode: "US", administrativeArea: "NY", locality: "New York", postalCode: "10001", addressLines: [`7 ${STREETS.misspelled} Street`, "Apt 4B"] }]);

  // Keeping their own spelling has to be said out loud.
  await shown.getByRole("radio", { name: /The address you typed/ }).check();
  await expect(page.getByRole("button", { name: confirm })).toBeDisabled();
  await shown.getByRole("radio", { name: /Suggested address/ }).check();
  await expect(page.getByRole("button", { name: confirm })).toBeEnabled();

  await page.getByRole("button", { name: "Edit details" }).click();
  await expect(page.getByLabel("Address line 1")).toHaveValue(`7 ${STREETS.misspelled} Street`);
  await page.getByLabel("Where to leave the package").fill("At the front desk");
  await expect(page.getByRole("button", { name: confirm })).toHaveCount(0);
  shown = await review(page);
  await expect(shown).toContainText("At the front desk");
  // A double click still makes one request.
  await page.getByRole("button", { name: confirm }).dblclick();
  await expect(page).toHaveURL(/\/redemptions\/[0-9a-f-]{36}\?placed=1$/);
  await expect(page.locator("main")).toContainText("100 Suggested Avenue");
  expect(await redemptionsFor("member", tumbler.id)).toHaveLength(1);
  expect((await balanceOf("member")).available).toBe(before.available - tumbler.points);
  expect(await saved()).toMatchObject({ ship_line1: "100 Suggested Avenue", ship_line2: "Apt 4B", ship_postal_code: "10001-4321", ship_phone: "+12125550123", ship_leave_at: "At the front desk", ship_gate_code: "4521", ship_validation: "confirmed" });
});

test("D4: an address Google can't confirm is used only after they say it's right", async ({ page }) => {
  await signIn(page, "member");
  const id = await checkout(page, tumbler.id, { ...HOME, "Address line 1": `3 ${STREETS.unknown} Road` }, async (shown) => {
    await expect(shown).toContainText("This address couldn't be confirmed");
    await expect(page.getByRole("button", { name: confirm })).toBeDisabled();
    await orderProof(page, "d4-review-unconfirmed");
    await shown.getByLabel(/This address is right/).check();
  });
  expect((await query("select ship_validation, ship_line1 from public.redemptions where id = $1", [id]))[0]).toEqual({ ship_validation: "unconfirmed", ship_line1: `3 ${STREETS.unknown} Road` });
});

for (const [name, street] of [["over its quota", STREETS.quota], ["too slow", STREETS.slow]] as const) {
  test(`D5: with Google ${name}, the format is still checked and the review says so`, async ({ page }) => {
    await signIn(page, "member");
    const id = await checkout(page, tumbler.id, { ...HOME, "Address line 1": `5 ${street} Lane` }, async (shown) => {
      await expect(shown).toContainText("Format checked only; deliverability not verified");
      await orderProof(page, `d5-format-only-${street.toLowerCase()}`);
    });
    expect((await query("select ship_validation, ship_postal_code from public.redemptions where id = $1", [id]))[0]).toEqual({ ship_validation: "format_only", ship_postal_code: "10001" });
  });
}

test("A2 A3 A4 A6: the next checkout is filled in; a change is for that order only unless they tick to keep it", async ({ page }) => {
  await signIn(page, "member");
  const first = await checkout(page, tumbler.id);
  await later();

  await page.goto(checkoutPath);
  await expect(page.locator("main")).toContainText("Filled in from your saved address");
  for (const [label, value] of Object.entries({ ...HOME, State: "NY", "Address type": "residential" })) await expect(page.getByLabel(label, { exact: true }), label).toHaveValue(value);
  await orderProof(page, "a2-prefilled");
  // Unchanged: nothing to ask.
  await expect((await review(page)).getByLabel("Update my saved address with these details")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByLabel("Address line 1").fill("2 Elsewhere Road");
  let update = (await review(page)).getByLabel("Update my saved address with these details");
  await expect(update).not.toBeChecked();
  await orderProof(page, "a4-update-unchecked");
  await page.getByRole("button", { name: confirm }).click();
  await expect(page).toHaveURL(/placed=1$/);
  await expect(page.locator("main")).toContainText("2 Elsewhere Road");
  expect((await saved())!.ship_line1).toBe("1 Example Street");
  await later();

  await page.goto(checkoutPath);
  await expect(page.getByLabel("Address line 1")).toHaveValue("1 Example Street");
  await page.getByLabel("Address line 1").fill("3 New Home Way");
  update = (await review(page)).getByLabel("Update my saved address with these details");
  await update.check();
  await page.getByRole("button", { name: confirm }).click();
  await expect(page).toHaveURL(/placed=1$/);
  expect((await saved())!.ship_line1).toBe("3 New Home Way");
  await page.goto(checkoutPath);
  await expect(page.getByLabel("Address line 1")).toHaveValue("3 New Home Way");
  // The first order kept what it was placed with.
  await page.goto(`/redemptions/${first}`);
  await expect(page.locator("address")).toContainText("1 Example Street");
});

test("A5 A6 A9: My settings adds and edits the address with the same review; nobody else sees it there", async ({ page }) => {
  await signIn(page, "member");
  await page.goto("/");
  await page.locator("#app-sidebar").getByRole("link", { name: "My settings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "My settings" })).toBeVisible();
  await expect(page.locator("main")).toContainText("No address saved yet");
  await fillDelivery(page, { ...HOME, "ZIP code": "90210" });
  await page.getByRole("button", { name: "Review delivery details" }).click();
  await expect(page.locator(".field-error")).toContainText("isn't in New York");
  await page.getByLabel("ZIP code").fill("10001");
  await review(page);
  expect(await saved()).toBeUndefined();
  await page.getByRole("button", { name: "Save this address" }).click();
  await expect(page.getByText("Address saved.")).toBeVisible();
  const section = page.getByRole("region", { name: "Saved address" });
  await expect(section).toContainText("1 Example Street");
  await expect(section).toContainText("With the doorman");
  await orderProof(page, "a5-my-settings");

  // The next checkout uses it; then an edit here leaves that order alone.
  const id = await checkout(page, tumbler.id, {});
  await page.goto("/me/settings");
  await page.getByLabel("Address line 1").fill("8 Moved Street");
  await review(page);
  await page.getByRole("button", { name: "Save this address" }).click();
  await expect(section).toContainText("8 Moved Street");
  await page.goto(`/redemptions/${id}`);
  await expect(page.locator("address")).toContainText("1 Example Street");

  for (const who of ["receiver", "rewards_manager", "admin"] as const) {
    await page.context().clearCookies();
    await signIn(page, who);
    await page.goto("/me/settings");
    await expect(page.locator("main")).toContainText("No address saved yet");
    await expect(page.locator("main")).not.toContainText("8 Moved Street");
  }
  await page.context().clearCookies();
  await page.goto("/me/settings");
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("A7: with only an older order, its address fills the form and the new details are asked for", async ({ page }) => {
  await query("update public.redemptions set ship_line1 = '44 Older Road', ship_city = 'Austin', ship_region = 'Texas', ship_postal_code = '78701', ship_country = 'USA', ship_phone = '512-555-0144' where id = $1", [E2E_REDEMPTIONS.shirtApproved.id]);
  await signIn(page, "member");
  await page.goto(checkoutPath);
  await expect(page.locator("main")).toContainText("Filled in from your last order");
  await expect(page.getByLabel("Address line 1")).toHaveValue("44 Older Road");
  await expect(page.getByLabel("State", { exact: true })).toHaveValue("TX");
  await page.getByRole("button", { name: "Review delivery details" }).click();
  await expect(page.locator(".field-error")).toHaveCount(3);
  await page.getByLabel("No apartment, suite, or unit").check();
  await fillDelivery(page, { "Address type": "Residential", "Where to leave the package": "Porch" });
  await review(page);
  await page.getByRole("button", { name: confirm }).click();
  await expect(page).toHaveURL(/placed=1$/);
  expect(await saved()).toMatchObject({ ship_line1: "44 Older Road", ship_region: "TX", ship_no_unit: true, ship_leave_at: "Porch" });
});

test("the checkout and its review work on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "member");
  await page.goto(checkoutPath);
  await fillDelivery(page, { ...HOME, "Address line 1": `7 ${STREETS.misspelled} Street` });
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await wide()).toBeLessThanOrEqual(0);
  await orderProof(page, "mobile-checkout");
  await review(page);
  expect(await wide()).toBeLessThanOrEqual(0);
  await orderProof(page, "mobile-review");
  await page.getByRole("button", { name: confirm }).click();
  await expect(page).toHaveURL(/placed=1$/);
});
