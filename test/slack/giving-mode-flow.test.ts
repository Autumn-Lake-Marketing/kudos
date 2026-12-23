import { describe, expect, it } from "vitest";
import type { KudosRole } from "@/lib/domain/types";
import { ADMINS_ONLY_POINTS_LEFT_OFF_TEXT, handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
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
  element?: { type?: string; options?: { value: string }[] };
}

const send = async (deps: Deps, text: string, user = "U0GIVER") => (await (await handleSlashCommand(deps, slashParams(text, user))).json()) as Ephemeral;
const personId = (store: Store, slackId: string) => store.people.find((p) => p.slackUserId === slackId)!.id;
const givenBy = (store: Store, slackId: string) =>
  store.ledger.filter((e) => e.kind === "give" && e.giverId === personId(store, slackId)).reduce((n, e) => n + e.amount, 0);

/** Everyone is in the directory (a plain kudos syncs everyone involved); admin-only point giving is on. */
async function adminsOnly() {
  const s = setup();
  await send(s.deps, "<@U0ALICE> <@U0BOB> <@U0CARA> warming up");
  await s.flush();
  s.slack.posted.length = 0;
  s.store.kudos.length = 0;
  s.store.settings.monthlyAllowance = 60;
  s.store.settings.givingMode = "admins_only";
  return s;
}

const setRole = (store: Store, role: KudosRole, slackId = "U0GIVER") => store.setRole(personId(store, slackId), role);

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
      id: `V-mode-${(viewCounter += 1)}`,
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

describe("admin-only point giving in Slack: members", () => {
  it("the Give kudos form has no points field for a member (it's back in Everyone point giving)", async () => {
    const { deps, store, slack } = await adminsOnly();
    expect(await modalPointsBlock(deps, slack)).toBeNull();
    store.settings.givingMode = "everyone";
    expect((await modalPointsBlock(deps, slack))?.hint?.text).toMatch(/^You have 60 of 60 points left to give this month\./);
  });

  it("`/kudos balance` shows what they received all time and can spend, with no “left to give”", async () => {
    const { deps } = await adminsOnly();
    const text = (await send(deps, "balance")).text;
    expect(text).not.toMatch(/left to give|Unlimited|resets/);
    expect(text).toContain("received all time");
    expect(text).toContain("to spend");
  });

  it("`/kudos @x +10` from a member sends the kudos without points and says why (follows the giving-off behavior)", async () => {
    const { deps, store, slack, flush } = await adminsOnly();
    // Their own switch and amount don't count while the mode is on.
    await store.savePersonGiving({ personId: personId(store, "U0GIVER"), canGive: true, allowance: 500, resetPeriod: null });
    expect(await send(deps, "<@U0ALICE> +10 thanks for the review")).toEqual({
      response_type: "ephemeral",
      text: `:tada: Kudos sent to <@U0ALICE>! It's posted in <#${KUDOS_CHANNEL}>. ${ADMINS_ONLY_POINTS_LEFT_OFF_TEXT}`,
    });
    expect(ADMINS_ONLY_POINTS_LEFT_OFF_TEXT).toBe("Only admins can give points right now, so it went without points.");
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(store.kudos[0]!.message).toBe("thanks for the review");
    expect(store.ledger.filter((e) => e.kind === "give")).toHaveLength(0);
    expect(slack.postsTo("U0ALICE")[0]!.text).not.toMatch(/points/);
  });

  it("plain kudos from a member are exactly as before", async () => {
    const { deps, store } = await adminsOnly();
    expect((await send(deps, "<@U0ALICE> thanks!")).text).toBe(`:tada: Kudos sent to <@U0ALICE>! It's posted in <#${KUDOS_CHANNEL}>.`);
    expect(store.kudos).toHaveLength(1);
  });

  it("a form sent with points from an open form (before the switch) goes without points too", async () => {
    const { deps, store, flush } = await adminsOnly();
    const res = await handleInteraction(deps, submission(["U0ALICE"], 10));
    expect(res.status).toBe(200);
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(givenBy(store, "U0GIVER")).toBe(0);
  });

  it("if the mode switches between the check and the save, the database's refusal is shown and nothing is posted half-way", async () => {
    const { deps, store, slack, flush } = await adminsOnly();
    // The check sees "everyone"; the save (MemoryStore mirrors create_kudos_with_points()) sees admin-only.
    const getSettings = store.getSettings.bind(store);
    store.getSettings = async () => ({ ...(await getSettings()), givingMode: "everyone" });
    expect((await send(deps, "<@U0ALICE> +10 thanks")).text).toBe("Only admins can give points right now, so kudos cannot carry points. Send it without points.");
    await flush();
    expect(store.kudos).toHaveLength(0);
    expect(store.ledger.filter((e) => e.kind === "give")).toHaveLength(0);
    expect(slack.posted).toHaveLength(0);
  });

  it("help doesn't offer +25 to a member, but still offers the balance", async () => {
    const { deps, store } = await adminsOnly();
    const help = (await send(deps, "help")).text;
    expect(help).not.toContain("+25");
    expect(help).toContain("balance");
    store.settings.givingMode = "everyone";
    expect((await send(deps, "help")).text).toContain("+25 thanks!");
  });

  it("someone with an admin role who left or is a guest isn't an admin here", async () => {
    const { deps, store } = await adminsOnly();
    await setRole(store, "admin");
    store.people.find((p) => p.slackUserId === "U0GIVER")!.isGuest = true;
    // Guests can't send kudos at all (as before); the points are never attached.
    expect((await send(deps, "<@U0ALICE> +10 thanks")).text).toMatch(/guests/);
    expect(givenBy(store, "U0GIVER")).toBe(0);
  });
});

describe("admin-only point giving in Slack: admins and super admins", () => {
  it("an admin gets the picker and gives within their allowance; past it they're refused as before", async () => {
    const { deps, store, slack } = await adminsOnly();
    await setRole(store, "admin");
    const block = await modalPointsBlock(deps, slack);
    expect(block?.hint?.text).toMatch(/^You have 60 of 60 points left to give this month\./);
    expect(block?.element?.type).toBe("external_select");
    expect(await fieldOptions(store)).toEqual(["0", "10", "25", "50"]);
    expect((await send(deps, "<@U0ALICE> +50 thanks")).text).toBe(
      `:tada: Kudos sent to <@U0ALICE> with 50 points! It's posted in <#${KUDOS_CHANNEL}>. You have 10 points left to give this month.`,
    );
    expect((await send(deps, "<@U0BOB> +25 thanks")).text).toBe("That's 25 points, but you have 10 points left to give this month.");
    expect((await send(deps, "balance")).text).toContain("*10 of 60* points left to give this month");
    expect((await send(deps, "help")).text).toContain("+25 thanks!");
    expect(givenBy(store, "U0GIVER")).toBe(50);
  });

  it("an admin's own amount and switch still apply", async () => {
    const { deps, store } = await adminsOnly();
    await setRole(store, "admin");
    await store.savePersonGiving({ personId: personId(store, "U0GIVER"), canGive: true, allowance: 30, resetPeriod: "weekly" });
    expect((await send(deps, "<@U0ALICE> +25 thanks")).text).toContain("You have 5 points left to give this week.");
    await store.savePersonGiving({ personId: personId(store, "U0GIVER"), canGive: false, allowance: 30, resetPeriod: "weekly" });
    expect((await send(deps, "<@U0ALICE> +10 thanks")).text).toContain("Points aren't turned on for you, so it went without points.");
    expect(givenBy(store, "U0GIVER")).toBe(25);
  });

  it("a super admin is unlimited: “Unlimited points to give” in the form and balance, and gives past any allowance", async () => {
    const { deps, store, slack, flush } = await adminsOnly();
    await setRole(store, "super_admin");
    expect((await modalPointsBlock(deps, slack))?.hint?.text).toBe("Type an amount, then pick it from the list. 10 points = $1. Unlimited points to give.");
    expect((await send(deps, "balance")).text).toContain("• *Unlimited points to give*");
    for (let i = 0; i < 3; i += 1) {
      expect((await send(deps, "<@U0ALICE> +50 <@U0BOB> +50 thanks")).text).toBe(
        `:tada: Kudos sent to <@U0ALICE> and <@U0BOB> with 50 points each! It's posted in <#${KUDOS_CHANNEL}>.`,
      );
    }
    const res = await handleInteraction(deps, submission(["U0ALICE", "U0BOB", "U0CARA"], 50));
    expect(res.status).toBe(200);
    await flush();
    expect(givenBy(store, "U0GIVER")).toBe(450);
  });
});

describe("Everyone point giving in Slack is today's behavior", () => {
  it("a member gives within their limit and gets the picker", async () => {
    const { deps, store, slack } = await adminsOnly();
    store.settings.givingMode = "everyone";
    expect((await modalPointsBlock(deps, slack))?.hint?.text).toMatch(/^You have 60 of 60 points left to give this month\./);
    expect((await send(deps, "<@U0ALICE> +50 thanks")).text).toContain("You have 10 points left to give this month.");
    expect((await send(deps, "balance")).text).toContain("*10 of 60* points left to give this month");
    expect(givenBy(store, "U0GIVER")).toBe(50);
  });
});
