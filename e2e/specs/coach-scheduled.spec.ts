/**
 * Scheduled Coach announcements and holiday sets (Avi, Dec 20, 2026), as a signed-in test admin
 * (e2e-admin@example.com) on the throwaway database. Catches: Post now not posting once; Schedule for
 * later posting anything, losing its time or showing it in the wrong zone; a scheduled draft missing
 * from the Scheduled section; Reschedule / Post now / Cancel schedule not doing what they say; the
 * cron route posting a due draft twice, or answering without CRON_SECRET; a proposal offering a
 * schedule; holiday set toggles not saving, not persisting or not changing the Special dates page;
 * a member or rewards manager reaching them.
 *
 * The drafts are inserted here (the reset before each test takes them out). Screenshots for the PR
 * go to test-results/coach-proof/ (in the playwright-report artifact) and are attached to the report.
 */
import path from "node:path";
import type { Page } from "@playwright/test";
import { E2E_KUDOS_CHANNEL, TEST_USERS } from "../constants";
import { query } from "../db";
import { expect, signIn, slackCalls, test } from "../fixtures";

const TOKEN = "e2e0e000-0000-4000-8000-000000000001";
const DRAFT = (n: number) => `e2e0e100-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TZ = "Asia/Hebron";
const NOT_ADMIN = /\/not-allowed\?reason=admin$/;
const OUT = path.join("test-results", "coach-proof");

/** A local day n days from now in Asia/Hebron, YYYY-MM-DD. */
function day(n: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + n * 86_400_000));
  return parts;
}
/** "Thu, Dec 24, 2026, 9:00 AM (Asia/Hebron)" for a local date at 09:00 or another HH:MM. */
async function shownAs(date: string, time: string): Promise<string> {
  const rows = await query<{ at: Date }>("select ($1::date + $2::time) at time zone $3 as at", [date, time, TZ]);
  const text = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(rows[0]!.at);
  return `${text} (${TZ})`;
}

async function seedDrafts() {
  await query("insert into public.kudos_bot_tokens (id, name, token_prefix, token_hash, scopes, created_by) values ($1, 'Kudos Coach', 'kudos_coach_E2eCch', $2, '{read,draft}', $3)", [
    TOKEN,
    "c".repeat(64),
    TEST_USERS.super_admin.email,
  ]);
  await query(
    `insert into public.kudos_coach_drafts (id, token_id, kind, title, body, proposed_date, rationale) values
       ($1, $4, 'announcement', 'E2E Hanukkah lights', 'Eight nights of thanks to everyone who kept the lights on this year.', $5::date, 'Hanukkah is coming'),
       ($2, $4, 'announcement', 'E2E Year-end note', 'Thank you all for a great year.', null, null),
       ($3, $4, 'giveaway', 'E2E Raffle', 'A raffle for everyone who gave kudos this month.', null, 'Quiet month')`,
    [DRAFT(1), DRAFT(2), DRAFT(3), TOKEN, day(4)],
  );
}

const draftRow = async (id: string) =>
  (
    await query<{ status: string; scheduled_for: Date | null; scheduled_by: string | null; result_ts: string | null; decided_by: string | null; post_uncertain: boolean }>(
      "select status, scheduled_for, scheduled_by, result_ts, decided_by, post_uncertain from public.kudos_coach_drafts where id = $1",
      [id],
    )
  )[0]!;
const kudosPosts = async () => (await slackCalls("chat.postMessage")).filter((c) => c.args.channel === E2E_KUDOS_CHANNEL);

async function shot(page: Page, name: string) {
  const body = await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true, animations: "disabled", caret: "hide" });
  await test.info().attach(name, { body, contentType: "image/png" });
}

/** Clicks an ActionForm's button (accepting its confirm question, if any). */
async function press(page: Page, scope: ReturnType<Page["locator"]>, button: string, confirm = false) {
  if (confirm) page.once("dialog", (d) => void d.accept());
  await scope.getByRole("button", { name: button, exact: true }).click();
}

/**
 * Clicks an ActionForm's button and reads its result line. Only for results that leave the form on
 * the page (a refusal, or a save that redraws the same form): a success that changes the page's
 * state (posted, scheduled, cancelled) replaces the form, so those are checked on the page itself.
 */
async function submit(page: Page, scope: ReturnType<Page["locator"]>, button: string, confirm = false) {
  await press(page, scope, button, confirm);
  const status = scope.getByRole("status");
  await expect(status).toBeVisible();
  return (await status.textContent()) ?? "";
}

/** The draft page after a post: approved, and the post is in the kudos channel. */
const postedFacts = (page: Page) => expect(page.locator(".coach-draft-facts")).toContainText("posted in the kudos channel");

/** A holiday set's checkbox on Special dates. */
const setBox = (scope: ReturnType<Page["locator"]>, set: "secular" | "jewish" | "other_religious") => scope.locator(`input[name="holidaySets"][value="${set}"]`);
const section = (page: Page, heading: string) => page.locator("section.card").filter({ has: page.getByRole("heading", { level: 2, name: heading, exact: true }) });
const block = (page: Page, heading: string) => page.locator(".coach-schedule > div").filter({ has: page.getByRole("heading", { level: 3, name: heading, exact: true }) });

test.beforeEach(async () => {
  await seedDrafts();
});

test("Approve & post now: a waiting announcement is posted once in the kudos channel and approved", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto(`/admin/coach-drafts/${DRAFT(2)}`);
  await expect(block(page, "Post now")).toBeVisible();
  await expect(block(page, "Schedule for later")).toBeVisible();
  await shot(page, "01-waiting-draft-post-now-or-schedule");
  await press(page, block(page, "Post now"), "Post now", true);
  await postedFacts(page);
  const posts = await kudosPosts();
  expect(posts).toHaveLength(1);
  expect(JSON.stringify(posts[0]!.args)).toContain("E2E Year-end note");
  expect(await draftRow(DRAFT(2))).toMatchObject({ status: "approved", decided_by: TEST_USERS.admin.email, scheduled_for: null });
  expect((await draftRow(DRAFT(2))).result_ts).toMatch(/^\d+\.\d+$/);
});

test("Approve & schedule: prefilled from the proposed day, saved, nothing posted, shown with the time zone; listed under Scheduled; past times refused", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto(`/admin/coach-drafts/${DRAFT(1)}`);
  const scheduler = block(page, "Schedule for later");
  // Prefilled with the bot's proposed day at 09:00, labelled with the app time zone.
  await expect(scheduler.getByLabel("Date")).toHaveValue(day(4));
  await expect(scheduler.getByLabel(`Time in ${TZ}`)).toHaveValue("09:00");
  await expect(scheduler).toContainText("Prefilled with the time the bot proposed.");

  // A time in the past is refused with a clear message (the form's min would stop the picker; type it).
  await scheduler.getByLabel("Date").evaluate((el) => el.removeAttribute("min"));
  await scheduler.getByLabel("Date").fill(day(-1));
  expect(await submit(page, scheduler, "Schedule for later")).toBe(`That time has already passed in ${TZ}. Pick a time in the future.`);
  await shot(page, "02-schedule-refused-past-time");
  expect((await draftRow(DRAFT(1))).scheduled_for).toBeNull();

  await page.reload();
  await block(page, "Schedule for later").getByLabel("Date").fill(day(4));
  await block(page, "Schedule for later").getByLabel(`Time in ${TZ}`).fill("09:30");
  const when = await shownAs(day(4), "09:30");
  await press(page, block(page, "Schedule for later"), "Schedule for later");
  await expect(section(page, "Scheduled")).toContainText(`Scheduled for ${when} by ${TEST_USERS.admin.email}`);
  expect(await kudosPosts()).toHaveLength(0);
  await page.reload();
  await expect(section(page, "Scheduled")).toContainText(`Scheduled for ${when} by ${TEST_USERS.admin.email}`);
  await expect(block(page, "Reschedule")).toBeVisible();
  await expect(block(page, "Cancel schedule")).toBeVisible();
  await shot(page, "03-scheduled-draft-page");
  expect(await draftRow(DRAFT(1))).toMatchObject({ status: "pending", scheduled_by: TEST_USERS.admin.email, result_ts: null });

  // The list: a Scheduled section with the time and who; not also under Waiting.
  await page.goto("/admin/coach-drafts");
  const scheduled = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: /^Scheduled \(\d+\)$/ }) });
  await expect(scheduled.getByRole("heading", { level: 2 })).toHaveText("Scheduled (1)");
  await expect(scheduled).toContainText("E2E Hanukkah lights");
  await expect(scheduled).toContainText(`${when} · by ${TEST_USERS.admin.email}`);
  const waiting = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: /^Waiting \(\d+\)$/ }) });
  await expect(waiting).not.toContainText("E2E Hanukkah lights");
  await expect(waiting.getByRole("heading", { level: 2 })).toHaveText("Waiting (2)");
  await shot(page, "04-coach-drafts-list-scheduled-section");
});

test("a scheduled draft: Reschedule changes the time, Post now posts it once, Cancel schedule sends it back to Waiting", async ({ page }) => {
  await signIn(page, "admin");
  // Schedule both announcements first.
  for (const id of [DRAFT(1), DRAFT(2)]) {
    await page.goto(`/admin/coach-drafts/${id}`);
    await block(page, "Schedule for later").getByLabel("Date").fill(day(5));
    await block(page, "Schedule for later").getByLabel(`Time in ${TZ}`).fill("10:00");
    await press(page, block(page, "Schedule for later"), "Schedule for later");
    await expect(section(page, "Scheduled")).toBeVisible();
  }

  // Reschedule.
  await page.goto(`/admin/coach-drafts/${DRAFT(1)}`);
  const reschedule = block(page, "Reschedule");
  await expect(reschedule.getByLabel("Date")).toHaveValue(day(5));
  await reschedule.getByLabel("Date").fill(day(6));
  await reschedule.getByLabel(`Time in ${TZ}`).fill("15:45");
  const later = await shownAs(day(6), "15:45");
  await press(page, reschedule, "Reschedule");
  await expect(section(page, "Scheduled")).toContainText(`Scheduled for ${later}`);
  await page.reload();
  await expect(section(page, "Scheduled")).toContainText(`Scheduled for ${later}`);
  await shot(page, "05-rescheduled");

  // Post now instead of waiting: posted once, right away.
  await press(page, block(page, "Post now"), "Post now", true);
  await postedFacts(page);
  expect(await kudosPosts()).toHaveLength(1);
  expect(await draftRow(DRAFT(1))).toMatchObject({ status: "approved", scheduled_for: null });
  await page.reload();
  await shot(page, "06-posted-now-from-scheduled");

  // Cancel schedule: back to Waiting as a plain pending draft.
  await page.goto(`/admin/coach-drafts/${DRAFT(2)}`);
  await press(page, block(page, "Cancel schedule"), "Cancel schedule");
  await expect(block(page, "Schedule for later")).toBeVisible();
  await page.reload();
  await expect(block(page, "Schedule for later")).toBeVisible();
  await expect(block(page, "Post now")).toBeVisible();
  expect(await draftRow(DRAFT(2))).toMatchObject({ status: "pending", scheduled_for: null, scheduled_by: null });
  await page.goto("/admin/coach-drafts");
  await expect(page.getByRole("heading", { level: 2, name: /^Scheduled/ })).toHaveText("Scheduled (0)");
  await shot(page, "07-schedule-cancelled-back-to-waiting");
  expect(await kudosPosts()).toHaveLength(1);
});

test("the cron route posts a due scheduled draft once (again: nothing more); without the CRON_SECRET it's 401", async ({ page, request }) => {
  await signIn(page, "admin");
  await page.goto(`/admin/coach-drafts/${DRAFT(1)}`);
  await block(page, "Schedule for later").getByLabel("Date").fill(day(1));
  await press(page, block(page, "Schedule for later"), "Schedule for later");
  await expect(section(page, "Scheduled")).toBeVisible();
  // Its time comes (only the clock makes a schedule due).
  await query("update public.kudos_coach_drafts set scheduled_for = now() - interval '1 minute' where id = $1", [DRAFT(1)]);

  expect((await request.get("/api/cron/coach-scheduled")).status()).toBe(401);
  expect((await request.get("/api/cron/coach-scheduled", { headers: { authorization: "Bearer not-the-secret" } })).status()).toBe(401);
  expect(await kudosPosts()).toHaveLength(0);

  const auth = { authorization: `Bearer ${process.env.E2E_CRON_SECRET}` };
  const first = await request.get("/api/cron/coach-scheduled", { headers: auth });
  expect(first.status()).toBe(200);
  expect(await first.json()).toEqual({ posted: [DRAFT(1)], failed: [], held: [], more: false });
  expect(await kudosPosts()).toHaveLength(1);
  const row = await draftRow(DRAFT(1));
  expect(row).toMatchObject({ status: "approved", scheduled_for: null, decided_by: TEST_USERS.admin.email, post_uncertain: false });
  expect(row.result_ts).toMatch(/^\d+\.\d+$/);

  // Two more runs at once: nothing more is posted.
  const again = await Promise.all([request.get("/api/cron/coach-scheduled", { headers: auth }), request.get("/api/cron/coach-scheduled", { headers: auth })]);
  for (const r of again) expect(await r.json()).toEqual({ posted: [], failed: [], held: [], more: false });
  expect(await kudosPosts()).toHaveLength(1);
  await page.goto(`/admin/coach-drafts/${DRAFT(1)}`);
  await postedFacts(page);
  await shot(page, "08-posted-by-the-cron");
});

test("a proposal: no schedule option; approving it only records the OK", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto(`/admin/coach-drafts/${DRAFT(3)}`);
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Schedule for later" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Post now" })).toHaveCount(0);
  await expect(page.getByLabel("Date")).toHaveCount(0);
  await shot(page, "09-proposal-no-schedule");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Carry it out" })).toBeVisible();
  expect(await draftRow(DRAFT(3))).toMatchObject({ status: "approved", scheduled_for: null, result_ts: null });
  expect(await kudosPosts()).toHaveLength(0);
});

test("holiday sets: Jewish + Secular on by default; toggles save, persist after a reload and change the Special dates page; members and rewards managers can't reach them", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto("/admin/special-dates");
  const sets = section(page, "Holiday sets");
  await expect(sets).toContainText("On: Secular / US holidays and Jewish holidays. Off: Christian / other religious holidays.");
  await expect(setBox(sets, "secular")).toBeChecked();
  await expect(setBox(sets, "jewish")).toBeChecked();
  await expect(setBox(sets, "other_religious")).not.toBeChecked();
  const line = (name: string) => page.locator("li.special-date").filter({ has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }) });
  await expect(line("Christmas Day")).toContainText("Off (set turned off)");
  await expect(line("Hanukkah \\(first day\\)")).not.toContainText("Off (set turned off)");
  await shot(page, "10-special-dates-default-sets");

  await setBox(sets, "other_religious").check();
  await setBox(sets, "jewish").uncheck();
  await press(page, sets, "Save holiday sets");
  await expect(section(page, "Holiday sets")).toContainText("On: Secular / US holidays and Christian / other religious holidays.");
  await page.reload();
  await expect(section(page, "Holiday sets")).toContainText("On: Secular / US holidays and Christian / other religious holidays. Off: Jewish holidays.");
  await expect(setBox(section(page, "Holiday sets"), "other_religious")).toBeChecked();
  await expect(setBox(section(page, "Holiday sets"), "jewish")).not.toBeChecked();
  await expect(line("Christmas Day")).not.toContainText("Off (set turned off)");
  await expect(line("Hanukkah \\(first day\\)")).toContainText("Off (set turned off)");
  expect((await query<{ holiday_sets: string[] }>("select holiday_sets from public.settings"))[0]!.holiday_sets).toEqual(["secular", "other_religious"]);
  await shot(page, "11-special-dates-sets-changed");

  for (const who of ["member", "rewards_manager"] as const) {
    await page.context().clearCookies();
    await signIn(page, who);
    await page.goto("/admin/special-dates");
    await expect(page).toHaveURL(NOT_ADMIN);
  }
  expect((await query<{ holiday_sets: string[] }>("select holiday_sets from public.settings"))[0]!.holiday_sets).toEqual(["secular", "other_religious"]);
});
