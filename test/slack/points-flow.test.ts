import { describe, expect, it } from "vitest";
import { PointsRuleError } from "@/lib/data/store";
import { giveKudos } from "@/lib/kudos/give";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";
import { pointsFieldOptions } from "@/lib/slack/options";
/** What the one points field lists when this person opens it (the options endpoint's answer). */
async function fieldOptions(store: Parameters<typeof pointsFieldOptions>[0], slackId = "U0GIVER", query = ""): Promise<string[]> {
  return (await pointsFieldOptions(store, { type: "block_suggestion", block_id: "points", action_id: "value", value: query, user: { id: slackId } })).options.map((o) => o.value);
}


type Ephemeral = { response_type: string; text: string };
const send = async (deps: ReturnType<typeof setup>["deps"], text: string, user = "U0GIVER") =>
  (await (await handleSlashCommand(deps, slashParams(text, user))).json()) as Ephemeral;

const gives = (store: ReturnType<typeof setup>["store"]) => store.ledger.filter((e) => e.kind === "give");
const personId = (store: ReturnType<typeof setup>["store"], slackId: string) => store.people.find((p) => p.slackUserId === slackId)!.id;

interface ViewBlock {
  block_id?: string;
  hint?: { text: string };
  element?: { type?: string; options?: { value: string }[]; initial_option?: { value: string } };
}

function submission(recipients: string[], points: number | null, message = "great work") {
  type Answer = { selected_users?: string[]; selected_option?: { value?: string } | null; value?: string | null };
  const values: Record<string, Record<string, Answer>> = {
    recipients: { value: { selected_users: recipients } },
    message: { value: { value: message } },
  };
  if (points !== null) values.points = { value: { selected_option: { value: String(points) } } };
  return {
    type: "view_submission",
    user: { id: "U0GIVER" },
    view: { callback_id: KUDOS_MODAL_CALLBACK_ID, private_metadata: JSON.stringify({ source: "modal" }), state: { values } },
  };
}

describe("giving points with /kudos", () => {
  it("0 points: a plain kudos with no ledger entries, exactly as before", async () => {
    const { deps, store, slack, flush } = setup();
    const body = await send(deps, "<@U0ALICE> thanks for the help!");
    expect(body.text).toBe(`:tada: Kudos sent to <@U0ALICE>! It's posted in <#${KUDOS_CHANNEL}>.`);
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(store.ledger).toHaveLength(0);
    expect(slack.postsTo("U0ALICE")[0]!.text).not.toMatch(/points/);
  });

  it("splits different amounts per recipient and DMs each their own points", async () => {
    const { deps, store, slack, flush } = setup();
    const body = await send(deps, "<@U0ALICE> +25 <@U0BOB> +10 #teamwork shipped it together");
    expect(body.text).toBe(
      `:tada: Kudos sent to <@U0ALICE> and <@U0BOB> with 35 points in all! It's posted in <#${KUDOS_CHANNEL}>. You have 65 points left to give this month.`,
    );
    await flush();
    expect(gives(store).map((g) => [g.personId, g.amount])).toEqual([
      [personId(store, "U0ALICE"), 25],
      [personId(store, "U0BOB"), 10],
    ]);
    expect(gives(store).every((g) => g.giverId === personId(store, "U0GIVER") && g.kudosId === store.kudos[0]!.id)).toBe(true);
    expect(slack.postsTo("U0ALICE")[0]!.text).toContain("with 25 points");
    expect(JSON.stringify(slack.postsTo("U0ALICE")[0]!.blocks)).toContain("+25 points* added to your balance");
    expect(slack.postsTo("U0BOB")[0]!.text).toContain("with 10 points");
    // The public card stays about the recognition, not the points.
    expect(JSON.stringify(slack.postsTo(KUDOS_CHANNEL)[0])).not.toMatch(/points/);
  });

  it("a shared +N goes to each person", async () => {
    const { deps, store } = setup();
    const body = await send(deps, "<@U0ALICE> <@U0BOB> +10 great launch");
    expect(body.text).toContain("with 10 points each!");
    expect(gives(store).map((g) => g.amount)).toEqual([10, 10]);
  });

  it("stops at the monthly allowance and saves nothing over it", async () => {
    const { deps, store, slack, flush } = setup();
    await send(deps, "<@U0ALICE> +50 thanks");
    await send(deps, "<@U0BOB> +50 thanks");
    const body = await send(deps, "<@U0CARA> +10 thanks");
    expect(body.text).toBe("That's 10 points, but you have 0 points left to give this month.");
    await flush();
    expect(store.kudos).toHaveLength(2);
    expect(gives(store).reduce((n, g) => n + g.amount, 0)).toBe(100);
    expect(slack.postsTo("U0CARA")).toHaveLength(0);
    // Plain kudos still work with no allowance left.
    expect((await send(deps, "<@U0CARA> thanks anyway")).text).toContain("Kudos sent to <@U0CARA>!");
  });

  it("only accepts the admin's point options", async () => {
    const { deps, store } = setup();
    expect((await send(deps, "<@U0ALICE> +30 pts thanks")).text).toBe("Points can be 10, 25 or 50 per person.");
    store.settings.pointOptions = [0, 5, 15];
    expect((await send(deps, "<@U0ALICE> +10 points thanks")).text).toBe("Points can be 5 or 15 per person.");
    expect((await send(deps, "<@U0ALICE> +15 thanks")).text).toContain("with 15 points");
    expect(store.kudos).toHaveLength(1);
    expect(store.ledger).toHaveLength(1);
  });

  it('"+1 for the demo" is plain text, not points', async () => {
    const { deps, store, flush } = setup();
    expect((await send(deps, "<@U0ALICE> +1 for the great demo")).text).toBe(`:tada: Kudos sent to <@U0ALICE>! It's posted in <#${KUDOS_CHANNEL}>.`);
    await flush();
    expect(store.kudos[0]!.message).toBe("+1 for the great demo");
    expect(store.ledger).toHaveLength(0);
  });

  it("refuses points to yourself", async () => {
    const { deps, store } = setup();
    expect((await send(deps, "<@U0GIVER> +50 I deserve it")).text).toMatch(/yourself/);
    expect(store.kudos).toHaveLength(0);
    expect(store.ledger).toHaveLength(0);
  });

  it("explains a refusal from the database (e.g. the allowance ran out at the same moment)", async () => {
    const { deps, store, slack, flush } = setup();
    store.insertKudosWithPoints = async () => {
      throw new PointsRuleError("Not enough points left this month: 100 of 100 used, 10 more requested");
    };
    const body = await send(deps, "<@U0ALICE> +10 thanks");
    expect(body.text).toMatch(/don't have enough points left to give this month/);
    await flush();
    expect(slack.posted).toHaveLength(0);
  });

  it("concurrent gives can't overspend the allowance", async () => {
    const { deps, store, flush } = setup();
    // Make sure the giver exists so all three run the same path.
    await send(deps, "<@U0ALICE> hello");
    const results = await Promise.all(["U0ALICE", "U0BOB", "U0CARA"].map((id) => send(deps, `<@${id}> +50 thanks`)));
    await flush();
    expect(results.filter((r) => r.text.startsWith(":tada:"))).toHaveLength(2);
    expect(results.filter((r) => /enough points/.test(r.text))).toHaveLength(1);
    expect(gives(store).reduce((n, g) => n + g.amount, 0)).toBe(100);
  });
});

describe("points turned off", () => {
  it("rejects attached points but plain kudos work as in Phase 1", async () => {
    const { deps, store, slack, flush } = setup();
    store.settings.pointsEnabled = false;
    expect((await send(deps, "<@U0ALICE> +10 thanks")).text).toBe(
      "Points are turned off right now, so kudos can't carry points. Send it without points.",
    );
    expect(store.kudos).toHaveLength(0);
    expect((await send(deps, "<@U0ALICE> thanks")).text).toBe(`:tada: Kudos sent to <@U0ALICE>! It's posted in <#${KUDOS_CHANNEL}>.`);
    // Phase 1 text like "+1 for the demo" still posts as a plain kudos.
    expect((await send(deps, "<@U0BOB> +1 for the great demo")).text).toBe(`:tada: Kudos sent to <@U0BOB>! It's posted in <#${KUDOS_CHANNEL}>.`);
    await flush();
    expect(store.ledger).toHaveLength(0);
    expect(slack.posted).toHaveLength(4);
  });

  it("the form has no points picker and help doesn't mention points", async () => {
    const { deps, store, slack } = setup();
    store.settings.pointsEnabled = false;
    await handleSlashCommand(deps, slashParams(""));
    const blocks = (slack.openedViews[0]!.view as { blocks: ViewBlock[] }).blocks;
    expect(blocks.some((b) => b.block_id === "points")).toBe(false);
    expect((await send(deps, "help")).text).not.toMatch(/points|balance|prizes/);
  });

  it("the service rejects attached points too", async () => {
    const { deps, store } = setup();
    store.settings.pointsEnabled = false;
    const result = await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: ["U0ALICE"],
      message: "thanks",
      source: "modal",
      contextPermalink: null,
      pointsBySlackId: { U0ALICE: 25 },
    });
    expect(result).toMatchObject({ ok: false, field: "points" });
    await expect(
      store.insertKudosWithPoints({
        giverId: "x",
        recipientIds: ["y"],
        points: [10],
        message: "m",
        source: "modal",
        contextPermalink: null,
        timeZone: "Asia/Hebron",
      }),
    ).rejects.toThrow(/Points are turned off/);
  });
});

describe("the kudos form's points picker", () => {
  it("shows the remaining allowance and only the amounts still affordable", async () => {
    const { deps, slack, store } = setup();
    await handleSlashCommand(deps, slashParams("<@U0ALICE>"));
    let points = (slack.openedViews[0]!.view as { blocks: ViewBlock[] }).blocks.find((b) => b.block_id === "points")!;
    expect(points.hint!.text).toMatch(/^You have 100 of 100 points left to give this month\. Your allowance resets on \w+ 1\.$/);
    expect(points.element!.type).toBe("external_select");
    expect(await fieldOptions(store)).toEqual(["0", "10", "25", "50"]);
    expect(points.element!.initial_option!.value).toBe("0");

    await send(deps, "<@U0ALICE> +50 thanks");
    await send(deps, "<@U0BOB> +25 thanks");
    await handleSlashCommand(deps, slashParams("<@U0CARA> +10"));
    points = (slack.openedViews[1]!.view as { blocks: ViewBlock[] }).blocks.find((b) => b.block_id === "points")!;
    expect(points.hint!.text).toMatch(/^You have 25 of 100 points left/);
    expect(await fieldOptions(store)).toEqual(["0", "10", "25"]);
    // `/kudos @cara +10` with no message prefills the picker.
    expect(points.element!.initial_option!.value).toBe("10");
  });

  it("saves the picked points for each person", async () => {
    const { deps, store, slack, flush } = setup();
    const res = await handleInteraction(deps, submission(["U0ALICE", "U0BOB"], 25));
    expect(res.status).toBe(200);
    await flush();
    expect(gives(store).map((g) => g.amount)).toEqual([25, 25]);
    expect(slack.postsTo("U0ALICE")[0]!.text).toContain("with 25 points");
  });

  it("shows an error on the picker when the total is over the allowance", async () => {
    const { deps, store } = setup();
    const res = await handleInteraction(deps, submission(["U0ALICE", "U0BOB", "U0CARA"], 50));
    expect(await res.json()).toEqual({
      response_action: "errors",
      errors: { points: "That's 150 points, but you have 100 points left to give this month." },
    });
    expect(store.kudos).toHaveLength(0);
  });

  it("no picker answer means no points", async () => {
    const { deps, store, flush } = setup();
    await handleInteraction(deps, submission(["U0ALICE"], null));
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(store.ledger).toHaveLength(0);
  });
});
