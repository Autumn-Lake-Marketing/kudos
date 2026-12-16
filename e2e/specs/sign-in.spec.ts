/**
 * Sign-in. Catches: a page that opens without a session, a forged session cookie getting in, and
 * test sign-in working without its secret or for anyone who isn't a seeded test teammate.
 */
import { TEST_SECRET_HEADER } from "../../src/lib/test-mode";
import { BASE_URL } from "../constants";
import { expect, signIn, test, testSecret } from "../fixtures";

test("signed out, pages go to Sign in with Slack", async ({ page }) => {
  for (const [path, next] of [
    ["/", "%2F"],
    ["/rewards", "%2Frewards"],
    ["/admin/overview", "%2Fadmin%2Foverview"],
  ] as const) {
    await page.goto(path);
    await expect(page, path).toHaveURL(new RegExp(`/login\\?next=${next}$`));
  }
});

test("a forged session cookie doesn't get in", async ({ page, context }) => {
  // The Supabase session cookie, with a token Supabase never issued.
  const forged = Buffer.from(JSON.stringify({ access_token: "e2e.forged.token", refresh_token: "e2e-forged", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: { id: "e2e0a000-0000-4000-8000-000000000004", email: "e2e-admin@example.com" } })).toString("base64url");
  // Named as @supabase/ssr names it: sb-<first part of the Supabase host>-auth-token.
  const name = `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321").hostname.split(".")[0]}-auth-token`;
  await context.addCookies([{ name, value: `base64-${forged}`, url: BASE_URL }]);
  await page.goto("/admin/overview");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Foverview$/);
});

test("test sign-in needs the secret and a seeded test teammate", async ({ request }) => {
  expect((await request.post("/api/test-auth/sign-in", { data: { user: "admin" } })).status()).toBe(404);
  expect((await request.post("/api/test-auth/sign-in", { headers: { [TEST_SECRET_HEADER]: `${testSecret()}x` }, data: { user: "admin" } })).status()).toBe(404);
  expect((await request.get("/api/test-auth/sign-in")).status()).toBe(404);
  const nobody = await request.post("/api/test-auth/sign-in", { headers: { [TEST_SECRET_HEADER]: testSecret() }, data: { user: "owner" } });
  expect(nobody.status()).toBe(400);
  expect(nobody.headers()["set-cookie"]).toBeUndefined();
});

test("a test sign-in is a normal teammate session, and without its cookies pages go back to sign-in", async ({ page }) => {
  await signIn(page, "member");
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".points-card.balance")).toBeVisible();
  await page.context().clearCookies();
  await page.goto("/");
  await expect(page).toHaveURL(/\/login\?next=%2F$/);
});
