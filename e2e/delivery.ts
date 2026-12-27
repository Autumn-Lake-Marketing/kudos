/** Filling in and reviewing delivery details in the browser, and the pictures the order tracking PR shows. */
import { expect, test, type Locator, type Page } from "@playwright/test";

/** A whole home address (fake: a 555-01 phone; the local fake of Google confirms it as it is). */
export const HOME = {
  "Full name": "E2E Member",
  "Phone number": "(212) 555-0123",
  "Address line 1": "1 Example Street",
  "Address line 2 (apartment, suite or unit)": "Apt 4B",
  City: "New York",
  State: "New York",
  "ZIP code": "10001",
  "Address type": "Residential",
  "Where to leave the package": "With the doorman",
  "Gate or door code (optional)": "4521",
} as const;
export type Fields = Partial<Record<keyof typeof HOME | "Business hours", string>>;

export async function fillDelivery(page: Page, fields: Fields = HOME): Promise<void> {
  for (const [label, value] of Object.entries(fields)) {
    const field = page.getByLabel(label, { exact: true });
    if (label === "State" || label === "Address type") await field.selectOption(value ? { label: value } : "");
    else await field.fill(value);
  }
}

export const reviewPart = (page: Page): Locator => page.getByRole("region", { name: "Review the delivery details" });

/** "Review delivery details", until the review shows. */
export async function review(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Review delivery details" }).click();
  await expect(reviewPart(page)).toBeVisible();
  return reviewPart(page);
}

/** Fills in, reviews and confirms a checkout; returns the request's id. */
export async function checkout(page: Page, prizeId: string, fields: Fields = HOME, before?: (review: Locator) => Promise<void>): Promise<string> {
  await page.goto(`/prizes/${prizeId}/checkout`);
  await fillDelivery(page, fields);
  const shown = await review(page);
  await before?.(shown);
  await page.getByRole("button", { name: /^Confirm and request it for/ }).click();
  await expect(page).toHaveURL(/\/redemptions\/[0-9a-f-]{36}\?placed=1$/);
  return /\/redemptions\/([0-9a-f-]{36})/.exec(page.url())![1]!;
}

export async function orderProof(page: Page, name: string, fullPage = true): Promise<void> {
  if (fullPage) await page.evaluate(() => window.scrollTo(0, 0));
  const body = await page.screenshot({ fullPage, path: `test-results/order-proof/${name}.png`, animations: "disabled", caret: "hide" });
  await test.info().attach(name, { body, contentType: "image/png" });
}
