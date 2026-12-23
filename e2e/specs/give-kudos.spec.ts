/**
 * Give kudos. Giving happens in Slack, so this sends what Slack sends when the Give kudos form is
 * submitted (signed with the run's signing secret) and then checks the site like a teammate would.
 * Catches: a kudos that isn't saved or shown, points moved twice or not at all, the allowance not
 * counting a gift, a resent form making a second kudos, the channel card not being posted.
 */
import { E2E_KUDOS_CHANNEL, PERSON_IDS } from "../constants";
import { query } from "../db";
import { balanceOf, expect, signIn, slackCalls, test } from "../fixtures";
import { kudosFormSubmission, postSignedInteraction } from "../slack";

const MESSAGE = "E2E: thanks for untangling the launch checklist before the client call";

async function kudosWithMessage(message: string) {
  return query<{ id: string; giver_id: string }>("select id, giver_id from public.kudos where message = $1", [message]);
}

async function givesFor(kudosId: string) {
  return query<{ person_id: string; giver_id: string; amount: number }>("select person_id, giver_id, amount from public.points_ledger where kind = 'give' and kudos_id = $1", [kudosId]);
}

test("a kudos with points shows in the feed, moves the points once, and a resent form adds nothing", async ({ page, request }) => {
  const before = { receiver: await balanceOf("receiver") };
  const form = kudosFormSubmission({ giver: "member", recipients: ["receiver"], message: MESSAGE, points: 10, viewId: "VE2EGIVE000001" });

  const sent = await postSignedInteraction(request, form);
  expect(sent.status()).toBe(200);
  // An empty answer closes Slack's form; a refusal would be {"response_action":"errors",…}.
  expect(await sent.text()).toBe("");

  // Saved once: one kudos from the member, one 10-point give to the receiver.
  await expect.poll(async () => (await kudosWithMessage(MESSAGE)).length).toBe(1);
  const [kudos] = await kudosWithMessage(MESSAGE);
  expect(kudos!.giver_id).toBe(PERSON_IDS.member);
  expect(await givesFor(kudos!.id)).toEqual([{ person_id: PERSON_IDS.receiver, giver_id: PERSON_IDS.member, amount: 10 }]);

  // Slack resends the same form (same view id) after a timeout: nothing new is saved.
  const resent = await postSignedInteraction(request, form);
  expect(resent.status()).toBe(200);
  expect(await kudosWithMessage(MESSAGE)).toHaveLength(1);
  expect(await givesFor(kudos!.id)).toHaveLength(1);

  // The card went to the kudos channel once (to the fake Slack API; never a real workspace).
  await expect.poll(async () => (await slackCalls("chat.postMessage")).filter((c) => c.args.channel === E2E_KUDOS_CHANNEL).length).toBe(1);

  // The giver sees it in the feed, and 10 of their 100 this month are used.
  await signIn(page, "member");
  await page.goto("/");
  await expect(page.getByText(MESSAGE).first()).toBeVisible();
  await expect(page.locator(".points-card.allowance .points-card-value")).toHaveText(/^\s*90\s+of 100\s*$/);
  await test.info().attach("giver home", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  // The receiver's balance went up by exactly 10.
  await page.context().clearCookies();
  await signIn(page, "receiver");
  await page.goto("/");
  await expect(page.getByText(MESSAGE).first()).toBeVisible();
  await expect(page.locator(".points-card.balance .points-card-value")).toHaveText(new RegExp(`^\\s*${(before.receiver.available + 10).toLocaleString("en-US")}\\s+points\\s*$`));
  expect((await balanceOf("receiver")).available).toBe(before.receiver.available + 10);
  await test.info().attach("receiver home", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

test("a form that isn't signed by Slack is refused and saves nothing", async ({ request }) => {
  const form = kudosFormSubmission({ giver: "member", recipients: ["receiver"], message: `${MESSAGE} (forged)`, points: 10, viewId: "VE2EGIVE000002" });
  const body = new URLSearchParams({ payload: JSON.stringify(form) }).toString();
  const forged = await request.post("/api/slack/interactions", {
    headers: { "content-type": "application/x-www-form-urlencoded", "x-slack-request-timestamp": String(Math.floor(Date.now() / 1000)), "x-slack-signature": `v0=${"0".repeat(64)}` },
    data: body,
  });
  expect(forged.status()).toBe(401);
  expect(await kudosWithMessage(`${MESSAGE} (forged)`)).toHaveLength(0);
});
