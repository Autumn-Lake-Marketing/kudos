/**
 * `/kudos` on its own, sent to the running app as Slack sends it (signed), on the real database.
 * Catches: someone who can't give points seeing giving controls, or losing their prizes and Redeem
 * buttons; a giver not getting the hub; a hub button answering nothing, or something other than the
 * subcommand does; the old command names no longer answered. The answers are attached to the report.
 */
import type { APIRequestContext } from "@playwright/test";
import { E2E_TEAM_ID, TEST_USERS, type TestUserKey } from "../constants";
import { query } from "../db";
import { expect, slackCalls, test } from "../fixtures";
import { postSignedCommand, postSignedInteraction } from "../slack";

interface Reply {
  response_type: string;
  text: string;
  blocks?: { type: string; text?: { text: string }; elements?: { text: { text: string }; action_id: string; value?: string }[] }[];
}

const GIVING = /left to give|Unlimited points to give/;
const buttons = (reply: Reply) => (reply.blocks ?? []).filter((b) => b.type === "actions").flatMap((b) => b.elements!);
const labels = (reply: Reply) => buttons(reply).map((b) => b.text.text);

async function kudos(request: APIRequestContext, who: TestUserKey, text = "", command = "/kudos"): Promise<Reply> {
  const response = await postSignedCommand(request, who, command, text);
  expect(response.status()).toBe(200);
  const reply = (await response.json()) as Reply;
  await test.info().attach(`${who} ${command} ${text}`.trim(), { body: JSON.stringify(reply, null, 2), contentType: "application/json" });
  return reply;
}

async function click(request: APIRequestContext, who: TestUserKey, button: { action_id: string; value?: string }) {
  const response = await postSignedInteraction(request, {
    type: "block_actions",
    team: { id: E2E_TEAM_ID },
    user: { id: TEST_USERS[who].slackUserId, team_id: E2E_TEAM_ID },
    trigger_id: `e2e.${Date.now()}`,
    response_url: "https://hooks.slack.com/actions/TE2E00000/1/e2e",
    container: { type: "message", is_ephemeral: true },
    actions: [{ type: "button", action_id: button.action_id, ...(button.value ? { value: button.value } : {}) }],
  });
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe("");
}

test("only admins give points (as on staging): a member and a rewards manager get points and prizes, an admin and a super admin the hub", async ({ request }) => {
  await query("update public.settings set giving_mode = 'admins_only' where id");
  const member = await kudos(request, "member");
  expect(member.response_type).toBe("ephemeral");
  expect(member.text).toContain("to spend");
  expect(member.text).toContain("You can redeem");
  expect(labels(member)).toContain("Redeem a reward");
  expect(labels(member)).not.toContain("Give Kudos");
  expect(JSON.stringify(member)).not.toMatch(GIVING);
  const manager = await kudos(request, "rewards_manager");
  expect(JSON.stringify(manager)).not.toMatch(GIVING);
  expect(labels(manager)).not.toContain("Give Kudos");

  for (const [who, giving] of [["admin", /of 100\* points left to give/], ["super_admin", /Unlimited points to give/]] as const) {
    const hub = await kudos(request, who);
    expect(hub.text).toMatch(giving);
    expect(labels(hub)).toEqual(["Give Kudos", "Redeem prizes", "My points"]);
  }

  // The member's Redeem button opens the redeem form.
  await click(request, "member", buttons(member)[0]!);
  await expect.poll(async () => (await slackCalls("views.open")).length).toBe(1);
  expect(JSON.stringify((await slackCalls("views.open"))[0]!.args)).toContain("kudos_redeem_modal");
});

test("everyone can give: the hub's three buttons each do what they say", async ({ request }) => {
  const hub = await kudos(request, "member");
  expect(labels(hub)).toEqual(["Give Kudos", "Redeem prizes", "My points"]);
  const [give, prizes, points] = buttons(hub);

  await click(request, "member", give!);
  await expect.poll(async () => (await slackCalls("views.open")).length).toBe(1);
  expect(JSON.stringify((await slackCalls("views.open"))[0]!.args)).toContain("kudos_modal");

  await click(request, "member", prizes!);
  await expect.poll(async () => (await slackCalls("response_url")).length).toBe(1);
  const list = JSON.stringify((await slackCalls("response_url"))[0]!.args);
  expect(list).toContain("You can redeem");
  expect(list).toContain("Redeem a reward");

  await click(request, "member", points!);
  await expect.poll(async () => (await slackCalls("response_url")).length).toBe(2);
  const balance = JSON.stringify((await slackCalls("response_url"))[1]!.args);
  expect(balance).toContain("received all time");
  expect(balance).not.toContain("You can redeem");
});

test("an older manifest's commands answer exactly like the subcommands", async ({ request }) => {
  for (const name of ["balance", "prizes", "help"]) expect(await kudos(request, "member", "", `/kudos-${name}`)).toEqual(await kudos(request, "member", name));
});
