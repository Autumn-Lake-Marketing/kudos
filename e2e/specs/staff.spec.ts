/**
 * The regular staff pass (Avi, Dec 21, 2026, before the New Year's launch): everything a teammate who
 * isn't an admin visits, signed in as one (test sign-in's `member`: a real session, so row level
 * security and the role checks apply as on staging), on a catalogue the size of staging's. The demo
 * crashed on /rewards/premium-gifts ("canceling statement due to statement timeout"), and staff paid
 * the most for it.
 *
 * Catches: a page that answers an error, has no heading, throws in the browser or logs a console error;
 * a slow or refused store read through the API; a blocked (food and drink) gift card anywhere; a gift
 * card or premium gift request lost or doubled; an admin page or download that lets a member in or
 * crashes; link prefetches coming back; a failed store read showing the crash page.
 *
 * Pictures for the PR go to test-results/launch-proof/ (in the playwright-report artifact).
 */
import path from "node:path";
import type { ConsoleMessage, Page, Request } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { E2E_KUDOS_CHANNEL, E2E_PRIZES, E2E_REDEMPTIONS, PERSON_IDS, SEED_PRIZES } from "../constants";
import { query } from "../db";
import { balanceOf, expect, redemptionsFor, signIn, slackCalls, test } from "../fixtures";
import { LAUNCH, LOAD_REWARDS, seedMemberExtras, seedStagingSize } from "../launch-data";
import { kudosFormSubmission, postSignedCommand, postSignedInteraction } from "../slack";

const OUT = path.join("test-results", "launch-proof");
const NOT_ADMIN = /\/not-allowed\?reason=admin$/;

async function shot(page: Page, name: string, fullPage = false) {
  const body = await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage, animations: "disabled", caret: "hide" });
  await test.info().attach(name, { body, contentType: "image/png" });
}

/** Everything that goes wrong in the browser from here on: thrown errors, console errors, failed requests to our own site. */
function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (message: ConsoleMessage) => {
    if (message.type() === "error") problems.push(`console error: ${message.text()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400 && new URL(response.url()).hostname === "localhost") problems.push(`${response.status()} ${response.url()}`);
  });
  return problems;
}

/** The member's own Supabase access token, from their session cookie (what the site sends for them). */
async function accessToken(page: Page): Promise<string> {
  const parts = (await page.context().cookies()).filter((c) => /^sb-.*-auth-token(\.\d+)?$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const raw = decodeURIComponent(parts.map((c) => c.value).join(""));
  const json = raw.startsWith("base64-") ? Buffer.from(raw.slice(7), "base64url").toString("utf8") : raw;
  return (JSON.parse(json) as { access_token: string }).access_token;
}

test.beforeEach(async () => {
  await seedStagingSize();
  await seedMemberExtras();
});

/** `what`: said in the test's name where the route and heading alone aren't unique. */
const PAGES: { route: string; heading: string | RegExp; what?: string; proof?: string; lands?: RegExp }[] = [
  { route: "/", heading: /^Hi E2E Member/, proof: "home" },
  { route: "/rewards", heading: "Rewards", proof: "rewards" },
  { route: "/rewards/all", heading: "All rewards" },
  { route: "/rewards/featured", heading: "Featured and new" },
  { route: "/rewards/gift-cards", heading: "Gift cards", proof: "gift-cards" },
  { route: "/rewards/gift-cards?group=grocery_and_supermarkets&sort=name", heading: "Gift cards" },
  { route: "/rewards/premium-gifts", heading: "Premium gifts", proof: "premium-gifts" },
  { route: "/rewards/apparel", heading: "Apparel" },
  { route: "/rewards/experiences", heading: "Experiences" },
  { route: "/rewards/give-back", heading: "Give back" },
  { route: "/rewards/history", heading: "My redemptions" },
  { route: `/rewards/${LAUNCH.grocer.id}`, heading: LAUNCH.grocer.name },
  { route: `/rewards/${LAUNCH.tumbler.id}`, heading: LAUNCH.tumbler.name, proof: "premium-gift" },
  { route: `/rewards/${SEED_PRIZES.teeShirt.id}`, heading: SEED_PRIZES.teeShirt.name },
  { route: `/prizes/${LAUNCH.grocer.id}/checkout?option=${LAUNCH.grocer.tenId}`, heading: "Checkout", what: "checkout, gift card" },
  { route: `/prizes/${LAUNCH.visa.id}/checkout`, heading: "Checkout", what: "checkout, any-amount gift card" },
  { route: `/prizes/${LAUNCH.tumbler.id}/checkout`, heading: "Checkout", what: "checkout, premium gift", proof: "premium-gift-checkout" },
  { route: "/prizes", heading: "Rewards" },
  { route: `/prizes/${E2E_PRIZES.plant.id}`, heading: E2E_PRIZES.plant.name, lands: /\/rewards\/[0-9a-f-]{36}$/ },
  { route: "/redemptions", heading: "My redemptions" },
  { route: `/redemptions/${E2E_REDEMPTIONS.coffeeRequested.id}`, heading: SEED_PRIZES.coffeeCard.name },
  { route: `/redemptions/${E2E_REDEMPTIONS.shirtApproved.id}`, heading: SEED_PRIZES.teeShirt.name },
  { route: "/leaderboard", heading: "Leaderboard", proof: "leaderboard" },
  { route: "/leaderboard?range=all", heading: "Leaderboard" },
  { route: "/challenges", heading: "Challenges", proof: "challenges" },
  { route: `/challenges/${LAUNCH.challenge.id}`, heading: LAUNCH.challenge.title },
  { route: "/feedback", heading: "Feedback", proof: "feedback" },
  { route: `/feedback/surveys/${LAUNCH.survey.roundId}`, heading: LAUNCH.survey.title },
  { route: "/awards/give", heading: "Give an award" },
  { route: "/me/celebrations", heading: "Celebrations" },
];

for (const { route, heading, what, proof, lands } of PAGES) {
  test(`staff page ${route.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "[id]")} (${what ?? (typeof heading === "string" ? heading : "home")})`, async ({ page }) => {
    await signIn(page, "member");
    const problems = watchProblems(page);
    const response = await page.goto(route, { waitUntil: "load" });
    expect(response!.status(), route).toBeLessThan(400);
    if (lands) await expect(page).toHaveURL(lands);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    // Let the page's own scripts and pictures finish, so a late error counts too.
    await page.waitForLoadState("networkidle");
    // A member's page: no admin links in the menu, and nothing crashed.
    await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/Application error|couldn't load rewards|statement timeout/i);
    expect(problems, route).toEqual([]);
    if (proof) await shot(page, `staff-${proof}`);
  });
}

test("the store's reads through the API as this member: no errors, all of the shop, well under a second", async ({ page }) => {
  await signIn(page, "member");
  const token = await accessToken(page);
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const timed = async () => {
    const started = performance.now();
    const res = await supabase
      .from("prizes")
      .select("*, prize_denominations(*), prize_variants(*), prize_images(*)")
      .eq("is_published", true)
      .eq("is_archived", false)
      .order("sort_order")
      .range(0, 999);
    return { ms: performance.now() - started, res };
  };
  await timed();
  const { ms, res } = await timed();
  expect(res.error).toBeNull();
  expect(res.data!.length).toBeGreaterThanOrEqual(LOAD_REWARDS + 4);
  expect(res.data!.flatMap((p) => p.prize_images as unknown[]).length).toBeGreaterThan(250);
  expect(ms).toBeLessThan(1_000);
  test.info().annotations.push({ type: "timing", description: `staff reward list (${res.data!.length} rewards) through PostgREST: ${Math.round(ms)} ms` });
  console.log(`staff reward list (${res.data!.length} rewards) through PostgREST: ${Math.round(ms)} ms`);

  // Every other table a staff page reads: answers without an error (some pages hide a failed read).
  for (const table of ["people", "kudos", "kudos_recipients", "kudos_types", "kudos_type_messages", "points_ledger", "redemptions", "redemption_codes", "people_giving_settings", "kudos_awards", "kudos_award_grants", "kudos_award_givers", "kudos_challenges", "kudos_challenge_groups", "kudos_challenge_claims", "kudos_groups", "kudos_group_members", "kudos_surveys", "kudos_survey_rounds", "kudos_survey_questions", "kudos_survey_invites", "kudos_survey_completions", "kudos_celebration_prefs"]) {
    const read = await supabase.from(table).select("*").limit(1000);
    expect(read.error, table).toBeNull();
  }
  // Their own requests only, and no admin-only buying data.
  const redemptions = await supabase.from("redemptions").select("person_id");
  expect(new Set(redemptions.data!.map((r) => r.person_id))).toEqual(new Set([PERSON_IDS.member]));
  expect((await supabase.from("prize_sourcing").select("*")).data).toEqual([]);
});

test("opening and scrolling the gift cards asks the server for no other page (each card used to load one)", async ({ page }) => {
  await signIn(page, "member");
  const prefetches: string[] = [];
  page.on("request", (request: Request) => {
    if (request.url().includes("_rsc=")) prefetches.push(request.url());
  });
  await page.goto("/rewards/gift-cards");
  await expect(page.locator(".store-item")).toHaveCount(LOAD_REWARDS - 30 + 3);
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 800) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  });
  await page.waitForLoadState("networkidle");
  // The breadcrumb and the balance's button at most.
  expect(prefetches.length, prefetches.slice(0, 5).join("\n")).toBeLessThanOrEqual(3);
});

test("no food and drink gift card (Panera Bread) in the shop, by search, by link or in Slack; grocery and Visa are there", async ({ page, request }) => {
  await signIn(page, "member");
  for (const route of ["/rewards", "/rewards/gift-cards", "/rewards/all", "/rewards/featured", "/rewards/all?q=panera", "/rewards/gift-cards?group=food_and_drink"]) {
    await page.goto(route);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("main"), route).not.toContainText("Panera Bread");
    await expect(page.locator("main"), route).not.toContainText(LAUNCH.diner.name);
  }
  await page.goto("/rewards/gift-cards");
  await expect(page.getByRole("link", { name: new RegExp(LAUNCH.grocer.name) })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(LAUNCH.visa.name) })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Gift card types" })).not.toContainText("Food and drink");
  await shot(page, "staff-gift-cards-no-food");
  expect((await page.goto(`/rewards/${LAUNCH.panera.id}`))!.status()).toBe(404);
  expect((await page.goto(`/prizes/${LAUNCH.panera.id}/checkout`))!.status()).toBe(404);

  const reply = await postSignedCommand(request, "member", "/kudos-prizes");
  expect(reply.status()).toBe(200);
  const text = await reply.text();
  expect(text).toContain("You can redeem");
  expect(text).not.toContain("Panera");
});

/** Fills a checkout's shipping address. */
async function fillAddress(page: Page) {
  const fields = { "Full name": "E2E Member", "Address line 1": "1 Example Street", City: "Sampletown", "Postal code": "00001", Country: "Example Country", "Phone (for the courier)": "+1 555 0100" };
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value);
}

/** The "In progress" row of a request on My redemptions, with its status. */
const waitingRow = (page: Page, name: string) => page.locator("section.card").filter({ has: page.getByRole("heading", { level: 2, name: "In progress" }) }).locator(".redemption-row", { hasText: name });

test("a gift card request: from the shop to My redemptions as waiting; a double click makes one", async ({ page }) => {
  await signIn(page, "member");
  const problems = watchProblems(page);
  const before = await balanceOf("member");
  await page.goto("/rewards/gift-cards");
  await page.getByRole("link", { name: new RegExp(LAUNCH.grocer.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: LAUNCH.grocer.name })).toBeVisible();
  await page.getByRole("button", { name: "Redeem", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/prizes/${LAUNCH.grocer.id}/checkout`));
  await page.getByRole("button", { name: `Request it for ${LAUNCH.grocer.points} points` }).dblclick();
  await expect(page).toHaveURL(/\/redemptions\/[0-9a-f-]{36}\?placed=1$/);
  await expect(page.getByRole("status").first()).toContainText("Request placed!");

  expect(await redemptionsFor("member", LAUNCH.grocer.id)).toEqual([expect.objectContaining({ status: "requested", points: LAUNCH.grocer.points })]);
  expect((await balanceOf("member")).available).toBe(before.available - LAUNCH.grocer.points);
  await page.goto("/redemptions");
  await expect(waitingRow(page, LAUNCH.grocer.name)).toHaveCount(1);
  await expect(waitingRow(page, LAUNCH.grocer.name).locator(".status-badge")).toHaveText("Requested");
  await shot(page, "staff-my-redemptions-gift-card");
  expect(problems).toEqual([]);
});

test("an any-amount gift card: the amount typed is priced, confirmed and requested once", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(`/rewards/${LAUNCH.visa.id}`);
  await page.getByRole("button", { name: "Redeem", exact: true }).click();
  await page.getByLabel("Gift card amount (USD)").fill("20");
  await page.getByRole("button", { name: /^(Review|Continue)/ }).click();
  await page.getByRole("button", { name: "Place request for 200 points" }).dblclick();
  await expect(page).toHaveURL(/\/redemptions\/[0-9a-f-]{36}\?placed=1$/);
  expect(await redemptionsFor("member", LAUNCH.visa.id)).toEqual([expect.objectContaining({ status: "requested", points: 200 })]);
});

test("a premium gift request: the shipping address, then waiting in My redemptions; a double click makes one", async ({ page }) => {
  await signIn(page, "member");
  const problems = watchProblems(page);
  const before = await balanceOf("member");
  await page.goto("/rewards/premium-gifts");
  await page.getByRole("link", { name: new RegExp(LAUNCH.tumbler.name) }).click();
  await page.getByRole("button", { name: "Redeem", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Shipping address" })).toBeVisible();
  await fillAddress(page);
  await shot(page, "staff-premium-gift-address", true);
  await page.getByRole("button", { name: `Request it for ${LAUNCH.tumbler.points} points` }).dblclick();
  await expect(page).toHaveURL(/\/redemptions\/[0-9a-f-]{36}\?placed=1$/);
  await expect(page.locator("address")).toContainText("1 Example Street");
  await shot(page, "staff-premium-gift-placed", true);

  expect(await redemptionsFor("member", LAUNCH.tumbler.id)).toEqual([expect.objectContaining({ status: "requested", points: LAUNCH.tumbler.points })]);
  expect((await balanceOf("member")).available).toBe(before.available - LAUNCH.tumbler.points);
  await page.goto("/redemptions");
  await expect(waitingRow(page, LAUNCH.tumbler.name)).toHaveCount(1);
  await expect(waitingRow(page, LAUNCH.tumbler.name).locator(".status-badge")).toHaveText("Requested");
  await shot(page, "staff-my-redemptions-premium-gift");
  expect(problems).toEqual([]);
});

test("admin pages send a member to Admins only, and admin downloads and other people's requests are refused", async ({ page }) => {
  await signIn(page, "member");
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  for (const route of ["/admin", "/admin/overview", "/admin/redemptions", "/admin/approvals", "/admin/prizes", "/admin/rewards", "/admin/rewards/gift-shelf", `/admin/rewards/gift-shelf/${LAUNCH.tumbler.id}`, "/admin/rewards/orders", "/admin/people", "/admin/points", "/admin/settings", "/admin/coach-drafts", "/admin/special-dates"]) {
    const response = await page.goto(route);
    expect(response!.status(), route).toBeLessThan(400);
    await expect(page, route).toHaveURL(NOT_ADMIN);
    await expect(page.getByRole("heading", { level: 1, name: "Admins only" }), route).toBeVisible();
  }
  await shot(page, "staff-admins-only");
  for (const route of ["/admin/export", "/admin/export/redemptions", "/admin/export/ledger", "/admin/export/report", "/admin/export/spend"]) expect((await page.request.get(route)).status(), route).toBe(403);
  // Someone else's request isn't there for them.
  expect((await page.goto(`/redemptions/${E2E_REDEMPTIONS.lunchRequested.id}`))!.status()).toBe(404);
  expect(problems).toEqual([]);
});

test("Slack, as on staging where only admins give points: a member's kudos is saved without points and posted once", async ({ request, page }) => {
  await query("update public.settings set giving_mode = 'admins_only' where id");
  const message = "E2E: thanks for covering the front desk all week";
  const sent = await postSignedInteraction(request, kudosFormSubmission({ giver: "member", recipients: ["receiver"], message, points: 0, viewId: "VE2ESTAFF00001" }));
  expect(sent.status()).toBe(200);
  expect(await sent.text()).toBe("");
  await expect.poll(async () => (await query("select id from public.kudos where message = $1", [message])).length).toBe(1);
  expect(await query("select l.id from public.points_ledger l join public.kudos k on k.id = l.kudos_id where k.message = $1", [message])).toEqual([]);
  await expect.poll(async () => (await slackCalls("chat.postMessage")).filter((c) => c.args.channel === E2E_KUDOS_CHANNEL).length).toBe(1);
  const balance = await postSignedCommand(request, "member", "/kudos-balance");
  expect(await balance.text()).toContain("to spend");
  await signIn(page, "member");
  await page.goto("/");
  await expect(page.getByText(message).first()).toBeVisible();
});

test("a store read that fails says so with Try again, which loads the page once it works", async ({ page }) => {
  await signIn(page, "member");
  await query("revoke select on table public.prizes from authenticated");
  try {
    const response = await page.goto("/rewards/premium-gifts");
    // Still an error for monitoring, but a page people can use.
    expect(response!.status()).toBe(500);
    await expect(page.getByRole("heading", { level: 1, name: "We couldn't load rewards" })).toBeVisible();
    await expect(page.locator("main")).toContainText("Your points and requests are safe");
    await expect(page.locator("body")).not.toContainText(/permission denied|Application error/);
    await shot(page, "staff-rewards-try-again");
  } finally {
    await query("grant select on table public.prizes to authenticated");
  }
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Premium gifts" })).toBeVisible();
  await expect(page.locator(".store-item").first()).toBeVisible();
});
