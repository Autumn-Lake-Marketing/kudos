import { describe, expect, it } from "vitest";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { MESSAGE_SHORTCUT_CALLBACK_ID } from "@/lib/slack/ids";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";

type Ephemeral = { response_type: string; text: string };
type Deps = ReturnType<typeof setup>["deps"];
type Store = ReturnType<typeof setup>["store"];

const send = async (deps: Deps, text: string, user = "U0GIVER") => (await (await handleSlashCommand(deps, slashParams(text, user))).json()) as Ephemeral;
const personId = (store: Store, slackId: string) => store.people.find((p) => p.slackUserId === slackId)!.id;

/** Gil is in the directory (a plain kudos syncs everyone involved). */
async function withPeople() {
  const s = setup();
  await send(s.deps, "<@U0ALICE> <@U0BOB> <@U0CARA> warming up");
  await s.flush();
  s.slack.posted.length = 0;
  s.store.kudos.length = 0;
  return s;
}

async function turnOff(store: Store, slackId = "U0GIVER") {
  await store.savePersonGiving({ personId: personId(store, slackId), canGive: false, allowance: null, resetPeriod: null });
}

/** Opens the form (via the message shortcut) and returns its points block, if any. */
async function modalPointsBlock(deps: Deps, slack: ReturnType<typeof setup>["slack"]) {
  await handleInteraction(deps, { type: "message_action", callback_id: MESSAGE_SHORTCUT_CALLBACK_ID, trigger_id: "t", user: { id: "U0GIVER" }, channel: { id: "C0X" }, message: { user: "U0ALICE", ts: "1.2" } });
  const view = slack.openedViews.at(-1)!.view as { blocks: { block_id?: string; hint?: { text: string } }[] };
  return view.blocks.find((b) => b.block_id === "points") ?? null;
}

describe("giving off in Slack", () => {
  it("`/kudos @x +10` from someone with giving off sends the kudos without points and says so (ephemeral)", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await turnOff(store);
    const body = await send(deps, "<@U0ALICE> +10 thanks for the review");
    expect(body).toEqual({
      response_type: "ephemeral",
      text: `:tada: Kudos sent to <@U0ALICE>! It's posted in <#${KUDOS_CHANNEL}>. Points aren't turned on for you, so it went without points.`,
    });
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(store.kudos[0]!.message).toBe("thanks for the review");
    expect(store.ledger.filter((e) => e.kind === "give")).toHaveLength(0);
    expect(slack.postsTo("U0ALICE")[0]!.text).not.toMatch(/points/);
  });

  it("plain kudos from them are exactly as before", async () => {
    const { deps, store } = await withPeople();
    await turnOff(store);
    expect((await send(deps, "<@U0ALICE> thanks!")).text).toBe(`:tada: Kudos sent to <@U0ALICE>! It's posted in <#${KUDOS_CHANNEL}>.`);
  });

  it("`/kudos balance` leaves out the giving line but still shows what they can spend", async () => {
    const { deps, store } = await withPeople();
    const on = await send(deps, "balance");
    expect(on.text).toContain("points left to give this month (resets on");
    await turnOff(store);
    const off = await send(deps, "balance");
    expect(off.text).not.toContain("left to give");
    expect(off.text).toContain("to spend");
  });

  it("the form has no points picker for them", async () => {
    const { deps, store, slack } = await withPeople();
    expect(await modalPointsBlock(deps, slack)).not.toBeNull();
    await turnOff(store);
    expect(await modalPointsBlock(deps, slack)).toBeNull();
  });

  it("help doesn't offer +25 to them", async () => {
    const { deps, store } = await withPeople();
    expect((await send(deps, "help")).text).toContain("+25 thanks!");
    await turnOff(store);
    const help = (await send(deps, "help")).text;
    expect(help).not.toContain("+25");
    expect(help).toContain("balance");
  });

  it("the company default switch covers people without their own setting", async () => {
    const { deps, store } = await withPeople();
    store.settings.givingEnabledDefault = false;
    expect((await send(deps, "<@U0ALICE> +10 thanks")).text).toContain("Points aren't turned on for you");
    await store.savePersonGiving({ personId: personId(store, "U0GIVER"), canGive: true, allowance: null, resetPeriod: null });
    expect((await send(deps, "<@U0ALICE> +10 thanks")).text).toContain("with 10 points! ");
  });
});

describe("per-person amounts and periods in Slack", () => {
  it("uses their own amount and says “this week” for a weekly allowance", async () => {
    const { deps, store, slack } = await withPeople();
    await store.savePersonGiving({ personId: personId(store, "U0GIVER"), canGive: true, allowance: 30, resetPeriod: "weekly" });
    expect((await send(deps, "<@U0ALICE> +25 thanks")).text).toContain("You have 5 points left to give this week.");
    expect((await send(deps, "<@U0BOB> +10 thanks")).text).toBe("That's 10 points, but you have 5 points left to give this week.");
    expect((await send(deps, "balance")).text).toMatch(/\*5 of 30\* points left to give this week \(resets on [A-Z][a-z]{2} \d{1,2}\)/);
    const block = await modalPointsBlock(deps, slack);
    expect(block?.hint?.text).toMatch(/^You have 5 of 30 points left to give this week\. Your allowance resets on [A-Z][a-z]{2} \d{1,2}\.$/);
  });

  it("a manual allowance says an admin resets it", async () => {
    const { deps, store, slack } = await withPeople();
    store.settings.allowancePeriod = "manual";
    expect((await send(deps, "balance")).text).toContain("points left to give since the last reset (an admin resets it)");
    expect((await modalPointsBlock(deps, slack))?.hint?.text).toBe("You have 100 of 100 points left to give since the last reset. An admin resets your allowance.");
  });
});
