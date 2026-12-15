import { describe, expect, it } from "vitest";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID, MESSAGE_SHORTCUT_CALLBACK_ID } from "@/lib/slack/ids";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";
import { pointsFieldOptions } from "@/lib/slack/options";
/** What the one points field lists when this person opens it (the options endpoint's answer). */
async function fieldOptions(store: Parameters<typeof pointsFieldOptions>[0], slackId = "U0GIVER", query = ""): Promise<string[]> {
  return (await pointsFieldOptions(store, { type: "block_suggestion", block_id: "points", action_id: "value", value: query, user: { id: slackId } })).options.map((o) => o.value);
}


type Ephemeral = { response_type: string; text: string };
type Deps = ReturnType<typeof setup>["deps"];
type Store = ReturnType<typeof setup>["store"];
type Slack = ReturnType<typeof setup>["slack"];
interface PointsBlock {
  block_id?: string;
  hint?: { text: string };
  element?: { options?: { value: string }[] };
}

const send = async (deps: Deps, text: string, user = "U0GIVER") => (await (await handleSlashCommand(deps, slashParams(text, user))).json()) as Ephemeral;
const personId = (store: Store, slackId: string) => store.people.find((p) => p.slackUserId === slackId)!.id;
const givenBy = (store: Store, slackId: string) =>
  store.ledger.filter((e) => e.kind === "give" && e.giverId === personId(store, slackId)).reduce((n, e) => n + e.amount, 0);

/** Everyone is in the directory (a plain kudos syncs everyone involved); Gil's allowance is small. */
async function withPeople() {
  const s = setup();
  await send(s.deps, "<@U0ALICE> <@U0BOB> <@U0CARA> warming up");
  await s.flush();
  s.slack.posted.length = 0;
  s.store.kudos.length = 0;
  s.store.settings.monthlyAllowance = 20;
  return s;
}

async function makeSuper(store: Store, slackId = "U0GIVER") {
  await store.setRole(personId(store, slackId), "super_admin");
}

/** Opens the form (via the message shortcut) and returns its points block, if any. */
async function modalPointsBlock(deps: Deps, slack: Slack) {
  await handleInteraction(deps, { type: "message_action", callback_id: MESSAGE_SHORTCUT_CALLBACK_ID, trigger_id: "t", user: { id: "U0GIVER" }, channel: { id: "C0X" }, message: { user: "U0ALICE", ts: "1.2" } });
  const view = slack.openedViews.at(-1)!.view as { blocks: PointsBlock[] };
  return view.blocks.find((b) => b.block_id === "points") ?? null;
}

let viewCounter = 0;
function submission(recipients: string[], points: number) {
  return {
    type: "view_submission",
    user: { id: "U0GIVER" },
    view: {
      id: `V-super-${(viewCounter += 1)}`,
      callback_id: KUDOS_MODAL_CALLBACK_ID,
      private_metadata: JSON.stringify({ source: "modal" }),
      state: {
        values: {
          recipients: { value: { selected_users: recipients } },
          message: { value: { value: "great work" } },
          points: { value: { selected_option: { value: String(points) } } },
        },
      },
    },
  };
}

describe("super admins in Slack", () => {
  it("the form says “Unlimited points to give” and offers every amount, even after they've given more than an allowance", async () => {
    const { deps, store, slack } = await withPeople();
    const before = await modalPointsBlock(deps, slack);
    expect(before?.hint?.text).toMatch(/^You have 20 of 20 points left to give this month\./);
    expect(await fieldOptions(store)).toEqual(["0", "10"]);

    await makeSuper(store);
    await send(deps, "<@U0ALICE> +50 <@U0BOB> +50 thanks");
    const block = await modalPointsBlock(deps, slack);
    expect(block?.hint?.text).toBe("Type an amount, then pick it from the list. 10 points = $1. Unlimited points to give.");
    expect(await fieldOptions(store)).toEqual(["0", "10", "25", "50"]);
  });

  it("`/kudos balance` says “Unlimited points to give” instead of “X of Y left”, and still shows what they can spend", async () => {
    const { deps, store } = await withPeople();
    expect((await send(deps, "balance")).text).toContain("*20 of 20* points left to give this month");
    await makeSuper(store);
    const text = (await send(deps, "balance")).text;
    expect(text).toContain("• *Unlimited points to give*");
    expect(text).not.toMatch(/ of \d+\*|left to give|resets/);
    expect(text).toContain("to spend");
  });

  it("`/kudos @x +50` goes through over any allowance, with no “left to give” line; the points reach the recipients", async () => {
    const { deps, store, slack, flush } = await withPeople();
    expect((await send(deps, "<@U0ALICE> +50 thanks")).text).toBe("That's 50 points, but you have 20 points left to give this month.");
    await makeSuper(store);
    for (let i = 0; i < 3; i += 1) {
      expect((await send(deps, "<@U0ALICE> +50 <@U0BOB> +25 thanks")).text).toBe(
        `:tada: Kudos sent to <@U0ALICE> and <@U0BOB> with 75 points in all! It's posted in <#${KUDOS_CHANNEL}>.`,
      );
    }
    await flush();
    expect(givenBy(store, "U0GIVER")).toBe(225);
    expect(slack.postsTo("U0ALICE")[0]!.text).toContain("with 50 points");
  });

  it("the form's send goes through over any allowance too", async () => {
    const { deps, store, flush } = await withPeople();
    expect(await (await handleInteraction(deps, submission(["U0ALICE", "U0BOB", "U0CARA"], 50))).json()).toEqual({
      response_action: "errors",
      errors: { points: "That's 150 points, but you have 20 points left to give this month." },
    });
    await makeSuper(store);
    const res = await handleInteraction(deps, submission(["U0ALICE", "U0BOB", "U0CARA"], 50));
    expect(res.status).toBe(200);
    await flush();
    expect(givenBy(store, "U0GIVER")).toBe(150);
  });

  it("their giving switch and the company default don't apply; help offers +25", async () => {
    const { deps, store } = await withPeople();
    await store.savePersonGiving({ personId: personId(store, "U0GIVER"), canGive: false, allowance: null, resetPeriod: null });
    store.settings.givingEnabledDefault = false;
    expect((await send(deps, "help")).text).not.toContain("+25");
    await makeSuper(store);
    expect((await send(deps, "help")).text).toContain("+25 thanks!");
    expect((await send(deps, "<@U0ALICE> +25 thanks")).text).toBe(`:tada: Kudos sent to <@U0ALICE> with 25 points! It's posted in <#${KUDOS_CHANNEL}>.`);
    expect(givenBy(store, "U0GIVER")).toBe(25);
  });

  it("every other rule still applies: points off, the per-person limit, yourself (any amount up to the limit is fine)", async () => {
    const { deps, store } = await withPeople();
    await makeSuper(store);
    // Super give: any whole number up to 100,000 per person, not only the presets.
    expect((await send(deps, "<@U0ALICE> +100001 pts thanks")).text).toBe("You can give up to 100,000 points per person.");
    expect(givenBy(store, "U0GIVER")).toBe(0);
    expect((await send(deps, "<@U0ALICE> +30 pts thanks")).text).toMatch(/^:tada: Kudos sent to <@U0ALICE> with 30 points!/);
    expect(givenBy(store, "U0GIVER")).toBe(30);
    store.ledger.length = 0;
    expect((await send(deps, "<@U0GIVER> +10 me")).text).toMatch(/yourself/);
    store.settings.pointsEnabled = false;
    expect((await send(deps, "<@U0ALICE> +10 thanks")).text).toMatch(/Points are turned off/);
    expect(givenBy(store, "U0GIVER")).toBe(0);
  });

  it("someone else is still held to their allowance, and turning the flag off brings it back", async () => {
    const { deps, store } = await withPeople();
    await makeSuper(store, "U0ALICE");
    expect((await send(deps, "<@U0BOB> +25 thanks")).text).toBe("That's 25 points, but you have 20 points left to give this month.");
    await makeSuper(store);
    await send(deps, "<@U0BOB> +50 thanks");
    await store.setRole(personId(store, "U0GIVER"), "member");
    expect((await send(deps, "<@U0BOB> +10 thanks")).text).toBe("That's 10 points, but you have 0 points left to give this month.");
    expect((await send(deps, "balance")).text).toContain("*0 of 20* points left to give this month");
  });
});
