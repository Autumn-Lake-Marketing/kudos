/**
 * The before / after pictures of the design system change (DESIGN-TODOS.md, docs/screenshots/design-system):
 * the pages Avi reviews, as seeded test teammates on the throwaway database, 1440x900 (and Home on a
 * phone), in light and dark. Not a check: it runs only with E2E_DOCS_SCREENSHOTS=1 (CI: Actions → CI →
 * Run workflow with "docs_screenshots") and writes to test-results/design-shots/ (in the
 * playwright-report artifact). The same spec takes both sets, so only the app differs between them.
 */
import path from "node:path";
import type { Page } from "@playwright/test";
import { PERSON_IDS, type TestUserKey } from "../constants";
import { query } from "../db";
import { expect, signIn, test } from "../fixtures";
import { LAUNCH, seedMemberExtras, seedStagingSize } from "../launch-data";

test.skip(process.env.E2E_DOCS_SCREENSHOTS !== "1", "design screenshots only on request (E2E_DOCS_SCREENSHOTS=1)");

const OUT = path.join("test-results", "design-shots");

/** A few kudos for the member, a spot award to give, so the pages show what a real one does. */
async function seedPictures() {
  await seedStagingSize();
  await seedMemberExtras();
  const notes: [giver: string, receiver: string, message: string, minutes: number, points: number][] = [
    [PERSON_IDS.receiver, PERSON_IDS.member, "Thanks for walking me through the new intake form, it saved me an afternoon.", 90, 25],
    [PERSON_IDS.admin, PERSON_IDS.member, "You kept the family tour calm and on time. Thank you!", 1500, 50],
    [PERSON_IDS.member, PERSON_IDS.receiver, "Great catch on the schedule mix-up this morning.", 240, 10],
  ];
  for (const [n, [giver, receiver, message, minutes, points]] of notes.entries()) {
    const id = `e2e0d000-0000-4000-8000-00000000000${n + 1}`;
    await query("insert into public.kudos (id, giver_id, message, source, created_at) values ($1, $2, $3, 'modal', now() - make_interval(mins => $4))", [id, giver, message, minutes]);
    await query("insert into public.kudos_recipients (kudos_id, person_id) values ($1, $2)", [id, receiver]);
    await query("insert into public.points_ledger (kind, person_id, amount, giver_id, kudos_id, created_at) values ('give', $1, $2, $3, $4, now() - make_interval(mins => $5))", [receiver, points, giver, id, minutes]);
  }
  await query(
    "insert into public.kudos_awards (name, emoji, description, points, budget_count, period, created_by) values ('Teammate of the month', ':trophy:', 'Someone who made the month better for everyone.', 100, 3, 'monthly', 'e2e-super-admin@example.com')",
  );
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  // Rolling numbers (after the change) come to rest.
  await page.waitForTimeout(1_500);
}

interface Shot {
  file: string;
  url: string;
  who: TestUserKey;
  dark?: boolean;
  phone?: boolean;
}

const SHOTS: Shot[] = [
  { file: "member-home", url: "/", who: "member" },
  { file: "member-home-dark", url: "/", who: "member", dark: true },
  { file: "member-home-mobile", url: "/", who: "member", phone: true },
  // Kudos are given in Slack; the site's giving page is Give an award.
  { file: "give-kudos-award", url: "/awards/give", who: "admin" },
  { file: "rewards", url: "/rewards", who: "member" },
  { file: "rewards-dark", url: "/rewards", who: "member", dark: true },
  { file: "premium-gifts", url: "/rewards/premium-gifts", who: "member" },
  { file: "reward-detail", url: `/rewards/${LAUNCH.tumbler.id}`, who: "member" },
  { file: "checkout", url: `/prizes/${LAUNCH.tumbler.id}/checkout`, who: "member" },
  { file: "points-leaderboard", url: "/leaderboard", who: "member" },
  { file: "my-redemptions", url: "/rewards/history", who: "member" },
  { file: "challenges", url: "/challenges", who: "member" },
  { file: "celebrations", url: "/me/celebrations", who: "member" },
  { file: "admin-overview", url: "/admin/overview", who: "admin" },
  { file: "admin-overview-dark", url: "/admin/overview", who: "admin", dark: true },
  { file: "admin-requests", url: "/admin/redemptions?status=needs-action", who: "admin" },
  { file: "admin-points", url: "/admin/points", who: "super_admin" },
  { file: "admin-analytics", url: "/admin", who: "super_admin" },
  { file: "admin-settings", url: "/admin/settings", who: "super_admin" },
];

for (const { file, url, who, dark, phone } of SHOTS) {
  test(`design screenshot ${file}`, async ({ page }) => {
    await seedPictures();
    if (phone) await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    await signIn(page, who);
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await settle(page);
    await page.screenshot({ path: path.join(OUT, `${file}.png`), animations: "disabled", caret: "hide" });
  });
}
