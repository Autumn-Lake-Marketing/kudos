/**
 * Giving a spot award (step 5) in Slack: "Give an award" on the App Home only for givers and
 * admins; the modal (Loading first, then the form with what's left this period, through the Block
 * Kit guard); the submit (saved once per view id, refusals on their field: non-giver, yourself,
 * guests, bots, the budget); the card in the kudos channel (no points) and the recipient's DM (points
 * only while points are on); a late save DMs the giver.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Person } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { AWARD_BLOCK, MESSAGE_BLOCK, RECIPIENT_BLOCK } from "@/lib/slack/awards";
import { handleEvent, handleInteraction } from "@/lib/slack/handlers";
import { AWARD_MODAL_CALLBACK_ID, GIVE_AWARD_ACTION_ID } from "@/lib/slack/ids";
import { KUDOS_CHANNEL, setup } from "../slack/fixtures";

let ctx: ReturnType<typeof setup>;
let people: Map<string, Person>;
const id = (slackId: string) => people.get(slackId)!.id;
let views = 1000;

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
  ctx = setup();
  ctx.slack.users.push(
    { id: "U0OWNER", profile: { email: PLACEHOLDER_OWNER_EMAILS[0]!, display_name: "Owner" } },
    { id: "U0GUEST", is_restricted: true, profile: { email: "guest.person@example.com", display_name: "Guest" } },
  );
  people = await ensurePeople(ctx.deps, ["U0GIVER", "U0ALICE", "U0BOB", "U0CARA", "U0OWNER"]);
});
afterEach(() => vi.unstubAllEnvs());

type Home = { blocks: { elements?: { action_id?: string; text?: { text: string } }[] }[] };
async function home(slackId: string) {
  await handleEvent(ctx.deps, { type: "event_callback", event_id: `Ev-${Math.random()}`, event: { type: "app_home_opened", user: slackId, tab: "home" } });
  await ctx.flush();
  return ctx.slack.publishedHomes.at(-1)!.view as unknown as Home;
}
const hasGiveAward = (h: Home) => h.blocks.some((b) => b.elements?.some((e) => e.action_id === GIVE_AWARD_ACTION_ID));

async function openModal(slackId: string) {
  await handleInteraction(ctx.deps, { type: "block_actions", user: { id: slackId }, trigger_id: `trig-${slackId}`, view: { type: "home" }, actions: [{ action_id: GIVE_AWARD_ACTION_ID }] } as never);
  await ctx.flush();
  return ctx.slack.updatedViews.at(-1)?.view as Record<string, unknown>;
}

function submit(slackId: string, values: { awardId?: string; recipient?: string; message?: string }, viewId = `V0AWARD${(views += 1)}`) {
  return handleInteraction(ctx.deps, {
    type: "view_submission",
    user: { id: slackId },
    view: {
      id: viewId,
      callback_id: AWARD_MODAL_CALLBACK_ID,
      state: {
        values: {
          [AWARD_BLOCK]: { value: { selected_option: values.awardId ? { value: values.awardId } : null } },
          [RECIPIENT_BLOCK]: { value: { selected_user: values.recipient ?? null } },
          [MESSAGE_BLOCK]: { value: { value: values.message ?? "Shipped the new onboarding guide" } },
        },
      },
    },
  } as never);
}

async function award(over: Record<string, unknown> = {}) {
  return ctx.store.saveAward(null, { name: "Culture Champion", emoji: ":star:", description: "For living our culture", points: 50, budgetCount: 2, period: "quarterly", active: true, ...over } as never);
}

describe("the App Home button", () => {
  it("shows only to delegated givers and admins (owners here), and only while there's an active award", async () => {
    expect(hasGiveAward(await home("U0GIVER"))).toBe(false);
    expect(hasGiveAward(await home("U0OWNER"))).toBe(false);
    const a = await award({ giverIds: [id("U0GIVER")] });
    expect(hasGiveAward(await home("U0GIVER"))).toBe(true);
    expect(hasGiveAward(await home("U0OWNER"))).toBe(true);
    expect(hasGiveAward(await home("U0ALICE"))).toBe(false);
    await ctx.store.setRole(id("U0ALICE"), "admin");
    expect(hasGiveAward(await home("U0ALICE"))).toBe(true);
    await ctx.store.setAwardState(a, "archive");
    expect(hasGiveAward(await home("U0GIVER"))).toBe(false);
  });
});

describe("the award modal", () => {
  it("opens Loading at once, then the form with what's left this period (Block Kit guard passes)", async () => {
    const a = await award({ giverIds: [id("U0GIVER")] });
    await ctx.store.saveAward(null, { name: "Rocket", emoji: "", description: "", points: 0, budgetCount: null, period: "monthly", active: true, giverIds: [] });
    const view = await openModal("U0GIVER");
    expect(JSON.stringify(ctx.slack.openedViews[0]!.view)).toContain("Loading your awards");
    const text = JSON.stringify(view);
    expect(view.callback_id).toBe(AWARD_MODAL_CALLBACK_ID);
    expect(text).toContain("Culture Champion");
    expect(text).not.toContain("Rocket"); // not theirs to give
    expect(text).toContain("2 of 2 left this quarter · 50 points each");
    expect(text).toContain(a);
  });

  it("someone who can't give gets a notice; with points off there are no points words", async () => {
    await award();
    expect(JSON.stringify(await openModal("U0ALICE"))).toContain("You can't give any awards right now");
    ctx.store.settings.pointsEnabled = false;
    const text = JSON.stringify(await openModal("U0OWNER"));
    expect(text).toContain("2 of 2 left this quarter");
    expect(text).not.toMatch(/points/i);
  });
});

describe("submitting", () => {
  it("gives the award once per form: modal says Given, card in the channel (no points), DM with points, reward row", async () => {
    const a = await award({ giverIds: [id("U0GIVER")] });
    const res = await submit("U0GIVER", { awardId: a, recipient: "U0ALICE" }, "V0ONCE00001");
    const body = (await res.json()) as { response_action: string; view: unknown };
    expect(body.response_action).toBe("update");
    expect(JSON.stringify(body.view)).toContain("Given! It's posted in the kudos channel");
    expect(JSON.stringify(body.view)).toContain("1 left this period");
    await ctx.flush();
    const card = ctx.slack.posted.find((p) => p.channel === KUDOS_CHANNEL)!;
    expect(card.text).toContain("<@U0ALICE> received the Culture Champion award from <@U0GIVER>");
    expect(JSON.stringify(card.blocks)).toContain("Shipped the new onboarding guide");
    expect(JSON.stringify(card.blocks)).not.toMatch(/points/i);
    const dm = ctx.slack.posted.find((p) => p.channel === "U0ALICE")!;
    expect(JSON.stringify(dm.blocks)).toContain("*+50 points* added to your balance");
    expect(JSON.stringify(dm.blocks)).toContain("See it in the kudos channel");
    const grants = await ctx.store.listAwardGrants();
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ slackChannelId: KUDOS_CHANNEL, slackMessageTs: card.ts });
    expect(ctx.store.ledger).toMatchObject([{ kind: "reward", personId: id("U0ALICE"), amount: 50, source: "award", sourceId: grants[0]!.id }]);
    // Slack sends the same submit again: nothing new.
    const again = (await (await submit("U0GIVER", { awardId: a, recipient: "U0ALICE" }, "V0ONCE00001")).json()) as { view: unknown };
    await ctx.flush();
    expect(JSON.stringify(again.view)).toContain("already given");
    expect(await ctx.store.listAwardGrants()).toHaveLength(1);
    expect(ctx.slack.posted.filter((p) => p.channel === KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("points off: the DM has no points words and nothing goes in the ledger", async () => {
    ctx.store.settings.pointsEnabled = false;
    const a = await award();
    await submit("U0OWNER", { awardId: a, recipient: "U0BOB" });
    await ctx.flush();
    expect(JSON.stringify(ctx.slack.posted.find((p) => p.channel === "U0BOB"))).not.toMatch(/points/i);
    expect(ctx.store.ledger).toEqual([]);
  });

  it("refusals go on their field: not a giver, yourself, a guest, a bot, an empty message, no budget left", async () => {
    const a = await award({ giverIds: [id("U0GIVER")], budgetCount: 1 });
    const errorsOf = async (res: Response) => ((await res.json()) as { errors: Record<string, string> }).errors;
    expect(await errorsOf(await submit("U0ALICE", { awardId: a, recipient: "U0BOB" }))).toEqual({ [AWARD_BLOCK]: "You can't give the Culture Champion award. Ask a Kudos admin to add you as a giver." });
    expect(await errorsOf(await submit("U0GIVER", { awardId: a, recipient: "U0GIVER" }))).toEqual({ [RECIPIENT_BLOCK]: "You can't give an award to yourself. Pick a teammate instead." });
    expect(Object.keys(await errorsOf(await submit("U0GIVER", { awardId: a, recipient: "U0GUEST" })))).toEqual([RECIPIENT_BLOCK]);
    expect(await errorsOf(await submit("U0GIVER", { awardId: a, recipient: "U0ROBOT" }))).toEqual({ [RECIPIENT_BLOCK]: "Bots can't receive awards. Pick a teammate instead." });
    expect(Object.keys(await errorsOf(await submit("U0GIVER", { awardId: a, recipient: "U0BOB", message: "   " })))).toEqual([MESSAGE_BLOCK]);
    await submit("U0GIVER", { awardId: a, recipient: "U0BOB" });
    expect((await errorsOf(await submit("U0GIVER", { awardId: a, recipient: "U0CARA" })))[AWARD_BLOCK]).toMatch(/^No Culture Champion awards left this quarter/);
    expect(await ctx.store.listAwardGrants()).toHaveLength(1);
  });

  it("too slow for Slack: the modal closes and the giver gets the result as a DM", async () => {
    const a = await award();
    ctx.deps.replyBudgetMs = 20;
    const give = ctx.store.giveAward.bind(ctx.store);
    vi.spyOn(ctx.store, "giveAward").mockImplementation(async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return give(input);
    });
    const res = await submit("U0OWNER", { awardId: a, recipient: "U0CARA" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    await ctx.flush();
    await ctx.flush();
    expect(ctx.slack.posted.find((p) => p.channel === "U0OWNER")?.text).toMatch(/Given! It's posted in the kudos channel/);
    expect(await ctx.store.listAwardGrants()).toHaveLength(1);
  });
});
