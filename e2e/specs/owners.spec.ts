/**
 * Owners come from the admin_allowlist table, which the app reads on the server with the service
 * role (src/lib/auth/owners.ts), never from the code. Catches: a fresh database seeding a real
 * address, an owner losing admin or the super admin controls, a teammate keeping owner access once
 * out of the table, and an empty table letting anyone in or locking the roles out.
 *
 * No test teammate is an owner (test sign-in can't make one): a test adds a seeded teammate's email
 * to the throwaway database's admin_allowlist, and the reset before the next test takes it out.
 * Never a migration, never a live database (e2e/db.ts refuses anything but a local one).
 */
import type { Page } from "@playwright/test";
import { TEST_USERS } from "../constants";
import { query } from "../db";
import { expect, signIn, test } from "../fixtures";

const NOT_ADMIN = /\/not-allowed\?reason=admin$/;

async function ownerRows(): Promise<string[]> {
  return (await query<{ email: string }>("select email from public.admin_allowlist order by email")).map((r) => r.email);
}

/** Admin > People with the role pickers, and Settings with Reset allowances: owners and super admins only. */
async function expectSuperAdminControls(page: Page) {
  await page.goto("/admin/people");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await expect(page.locator('select[name="role"]').first()).toBeVisible();
  await page.goto("/admin/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reset allowances" })).toBeVisible();
}

test("a fresh database's admin_allowlist holds only the three placeholders", async () => {
  expect(await ownerRows()).toEqual(["owner-1@example.com", "owner-2@example.com", "owner-3@example.com"]);
});

test("a teammate whose email is in admin_allowlist is an owner (super admin controls); out of it, a member again", async ({ page }) => {
  const email = TEST_USERS.member.email;
  await signIn(page, "member");
  await page.goto("/admin/people");
  await expect(page).toHaveURL(NOT_ADMIN);

  await query("insert into public.admin_allowlist (email) values ($1)", [email]);
  await expectSuperAdminControls(page);
  await page.goto("/admin/overview");
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();

  await query("delete from public.admin_allowlist where email = $1", [email]);
  await page.goto("/admin/people");
  await expect(page).toHaveURL(NOT_ADMIN);
});

test("an empty admin_allowlist: nobody is an owner, and the roles keep their access", async ({ page }) => {
  await query("delete from public.admin_allowlist");
  expect(await ownerRows()).toEqual([]);

  await signIn(page, "super_admin");
  await expectSuperAdminControls(page);

  await page.context().clearCookies();
  await signIn(page, "admin");
  await page.goto("/admin/people");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await expect(page.locator('select[name="role"]')).toHaveCount(0);

  await page.context().clearCookies();
  await signIn(page, "rewards_manager");
  await page.goto("/admin/redemptions");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).not.toHaveURL(NOT_ADMIN);
  await page.goto("/admin/people");
  await expect(page).toHaveURL(NOT_ADMIN);

  await page.context().clearCookies();
  await signIn(page, "member");
  await page.goto("/admin");
  await expect(page).toHaveURL(NOT_ADMIN);
});
