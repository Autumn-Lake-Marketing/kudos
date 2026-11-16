import { describe, expect, it, vi } from "vitest";
import { ALREADY_SENT_TEXT, handleEvent, handleInteraction, handleSlashCommand, STILL_SENDING_TEXT } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";

type Ephemeral = { response_type: string; text: string };

/** A kudos modal submission as Slack sends it; resubmitting the same modal keeps its view id. */
const submission = (viewId: string, users: string[], points = 0, message = "thanks for the launch!") => ({
  type: "view_submission",
  user: { id: "U0GIVER" },
  view: {
    id: viewId,
    callback_id: KUDOS_MODAL_CALLBACK_ID,
    private_metadata: JSON.stringify({ source: "modal" }),
    state: {
      values: {
        recipients: { value: { selected_users: users } },
        value: { value: { selected_option: null } },
        message: { value: { value: message } },
        points: { value: { selected_option: { value: String(points) } } },
      },
    },
  },
});

const gives = (store: ReturnType<typeof setup>["store"]) => store.ledger.filter((e) => e.kind === "give");

describe("F1: one Slack request makes one kudos", () => {
  it("a replayed modal submission (same view id) saves once, spends once and still closes the modal", async () => {
    const { deps, store, slack, flush } = setup();
    const save = vi.spyOn(store, "insertKudosWithPoints");
    const first = await handleInteraction(deps, submission("V0MODAL1", ["U0ALICE"], 25));
    await flush();
    const again = await handleInteraction(deps, submission("V0MODAL1", ["U0ALICE"], 25));
    await flush();

    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    expect(await again.text()).toBe("");
    expect(save).toHaveBeenCalledTimes(1);
    expect(store.kudos).toHaveLength(1);
    expect(gives(store).map((g) => g.amount)).toEqual([25]);
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
    expect(slack.postsTo("U0ALICE")).toHaveLength(1);
  });

  it("a replay doesn't trip the allowance check (its points were already counted)", async () => {
    const { deps, store, flush } = setup();
    store.settings.monthlyAllowance = 50;
    await handleInteraction(deps, submission("V0MODAL2", ["U0ALICE"], 50));
    await flush();
    const again = await handleInteraction(deps, submission("V0MODAL2", ["U0ALICE"], 50));
    expect(await again.text()).toBe("");
    expect(store.kudos).toHaveLength(1);
  });

  it("two submissions of the same modal at once make one kudos and one card", async () => {
    const { deps, store, slack, flush } = setup();
    // Both pass the "already sent?" check before either saves; the store's key check decides.
    const [a, b] = await Promise.all([
      handleInteraction(deps, submission("V0MODAL3", ["U0ALICE", "U0BOB"], 10)),
      handleInteraction(deps, submission("V0MODAL3", ["U0ALICE", "U0BOB"], 10)),
    ]);
    await flush();
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(store.kudos).toHaveLength(1);
    expect(gives(store)).toHaveLength(2);
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("different modals are different kudos", async () => {
    const { deps, store, flush } = setup();
    await handleInteraction(deps, submission("V0MODAL4", ["U0ALICE"]));
    await handleInteraction(deps, submission("V0MODAL5", ["U0ALICE"]));
    await flush();
    expect(store.kudos).toHaveLength(2);
  });

  it("a replayed slash command (same trigger id) saves once and says it was already sent", async () => {
    const { deps, store, slack, flush } = setup();
    const params = () => slashParams("<@U0ALICE> +25 thanks for the launch!", "U0GIVER", "T0REPLAYED");
    const first = (await (await handleSlashCommand(deps, params())).json()) as Ephemeral;
    await flush();
    const again = (await (await handleSlashCommand(deps, params())).json()) as Ephemeral;
    await flush();
    expect(first.text).toMatch(/Kudos sent to <@U0ALICE> with 25 points/);
    expect(again.text).toBe(ALREADY_SENT_TEXT);
    expect(store.kudos).toHaveLength(1);
    expect(gives(store).map((g) => g.amount)).toEqual([25]);
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("the request key is stored with the kudos", async () => {
    const { deps, store, flush } = setup();
    await handleSlashCommand(deps, slashParams("<@U0ALICE> thanks!", "U0GIVER", "T0KEYED"));
    await handleInteraction(deps, submission("V0KEYED", ["U0BOB"]));
    await flush();
    expect((await store.findKudosBySlackRequestKey("T0KEYED"))?.id).toBe(store.kudos[0]!.id);
    expect((await store.findKudosBySlackRequestKey("V0KEYED"))?.id).toBe(store.kudos[1]!.id);
  });
});

describe("F1: Slack is answered within its 3 second window", () => {
  /** Makes every kudos save take `ms` (a slow database). */
  function slowSaves(store: ReturnType<typeof setup>["store"], ms: number) {
    const wait = () => new Promise((resolve) => setTimeout(resolve, ms));
    const plain = store.insertKudos.bind(store);
    const withPoints = store.insertKudosWithPoints.bind(store);
    vi.spyOn(store, "insertKudos").mockImplementation(async (input) => (await wait(), plain(input)));
    vi.spyOn(store, "insertKudosWithPoints").mockImplementation(async (input) => (await wait(), withPoints(input)));
  }

  it("a slow slash command answers right away, then confirms through response_url and posts once", async () => {
    const { deps, store, slack, flush } = setup();
    deps.replyBudgetMs = 20;
    slowSaves(store, 80);
    const started = Date.now();
    const reply = (await (await handleSlashCommand(deps, slashParams("<@U0ALICE> +10 thanks!"))).json()) as Ephemeral;
    expect(Date.now() - started).toBeLessThan(80);
    expect(reply.text).toBe(STILL_SENDING_TEXT);
    expect(store.kudos).toHaveLength(0);

    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(slack.responses.map((r) => r.message.text)).toEqual([expect.stringMatching(/Kudos sent to <@U0ALICE> with 10 points/)]);
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("a slow slash command that's refused says why through response_url", async () => {
    const { deps, store, slack, flush } = setup();
    deps.replyBudgetMs = 20;
    slowSaves(store, 60);
    store.settings.monthlyAllowance = 10;
    // Another give uses the allowance while this one is still saving.
    const reply = (await (await handleSlashCommand(deps, slashParams("<@U0ALICE> +10 thanks!"))).json()) as Ephemeral;
    expect(reply.text).toBe(STILL_SENDING_TEXT);
    await handleSlashCommand(deps, slashParams("<@U0BOB> +10 thanks!"));
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(slack.responses.map((r) => r.message.text)).toContainEqual(expect.stringMatching(/don't have enough points left/));
  });

  it("a slow modal closes right away, then posts the card once", async () => {
    const { deps, store, slack, flush } = setup();
    deps.replyBudgetMs = 20;
    slowSaves(store, 80);
    const res = await handleInteraction(deps, submission("V0SLOW1", ["U0ALICE"], 25));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
    expect(slack.postsTo("U0GIVER")).toHaveLength(0);
  });

  it("a slow modal that's refused tells the giver in a DM", async () => {
    const { deps, store, slack, flush } = setup();
    deps.replyBudgetMs = 20;
    slowSaves(store, 60);
    store.settings.monthlyAllowance = 25;
    await handleInteraction(deps, submission("V0SLOW2", ["U0ALICE"], 25));
    await handleInteraction(deps, submission("V0SLOW3", ["U0BOB"], 25));
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(slack.postsTo("U0GIVER").map((m) => m.text)).toEqual([expect.stringMatching(/^Your kudos wasn't sent: You don't have enough points left/)]);
  });

  it("a slow save that fails outright still tells the giver", async () => {
    const { deps, store, slack, flush } = setup();
    deps.replyBudgetMs = 10;
    vi.spyOn(store, "insertKudos").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      throw new Error("database is down");
    });
    const reply = (await (await handleSlashCommand(deps, slashParams("<@U0ALICE> thanks!"))).json()) as Ephemeral;
    expect(reply.text).toBe(STILL_SENDING_TEXT);
    await expect(flush()).rejects.toThrow(/database is down/);
    expect(slack.responses.map((r) => r.message.text)).toEqual(["Sorry, something went wrong sending your kudos. Please try again."]);
  });

  it("a fast save answers with the result, as before", async () => {
    const { deps } = setup();
    const reply = (await (await handleSlashCommand(deps, slashParams("<@U0ALICE> thanks!"))).json()) as Ephemeral;
    expect(reply.text).toMatch(/^:tada: Kudos sent to <@U0ALICE>/);
  });
});

describe("F1: Events API retries", () => {
  const teamJoin = (eventId: string) => ({
    type: "event_callback",
    event_id: eventId,
    event: { type: "team_join", user: { id: "U0NEW", profile: { email: "new.person@example.com", real_name: "New Person" } } },
  });

  it("a retried event (same event id) is handled once", async () => {
    const { deps, store, flush } = setup();
    const upsert = vi.spyOn(store, "upsertPersonFromSlack");
    await handleEvent(deps, teamJoin("Ev0RETRY1"));
    await flush();
    await handleEvent(deps, teamJoin("Ev0RETRY1"));
    await flush();
    expect(upsert).toHaveBeenCalledTimes(1);
    await handleEvent(deps, teamJoin("Ev0RETRY2"));
    await flush();
    expect(upsert).toHaveBeenCalledTimes(2);
  });
});

describe("F1 (review round 1): the reply budget counts from when the request arrived", () => {
  it("slow reads before the save count too: Slack is still answered within the budget", async () => {
    const { deps, store, flush } = setup();
    deps.replyBudgetMs = 60;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const getSettings = store.getSettings.bind(store);
    vi.spyOn(store, "getSettings").mockImplementation(async () => (await wait(25), getSettings()));
    const insert = store.insertKudos.bind(store);
    vi.spyOn(store, "insertKudos").mockImplementation(async (input) => (await wait(40), insert(input)));
    const started = Date.now();
    const reply = (await (await handleSlashCommand(deps, slashParams("<@U0ALICE> thanks!"))).json()) as Ephemeral;
    expect(Date.now() - started).toBeLessThan(100);
    expect(reply.text).toBe(STILL_SENDING_TEXT);
    await flush();
    expect(store.kudos).toHaveLength(1);
  });
});

describe("F1 (review round 2): reads that alone exceed the budget still get Slack an answer in time", () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("slash command: a slow settings read", async () => {
    const { deps, store, slack, flush } = setup();
    deps.replyBudgetMs = 30;
    const getSettings = store.getSettings.bind(store);
    vi.spyOn(store, "getSettings").mockImplementation(async () => (await wait(80), getSettings()));
    const started = Date.now();
    const reply = (await (await handleSlashCommand(deps, slashParams("<@U0ALICE> thanks!"))).json()) as Ephemeral;
    expect(Date.now() - started).toBeLessThan(70);
    expect(reply.text).toBe(STILL_SENDING_TEXT);
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(slack.responses.map((r) => r.message.text)).toEqual([expect.stringMatching(/^:tada: Kudos sent to <@U0ALICE>/)]);
  });

  it("modal: a slow replay lookup", async () => {
    const { deps, store, flush } = setup();
    deps.replyBudgetMs = 30;
    const find = store.findKudosBySlackRequestKey.bind(store);
    vi.spyOn(store, "findKudosBySlackRequestKey").mockImplementation(async (key) => (await wait(80), find(key)));
    const started = Date.now();
    const res = await handleInteraction(deps, submission("V0SLOWREAD", ["U0ALICE"]));
    expect(Date.now() - started).toBeLessThan(70);
    expect(res.status).toBe(200);
    await flush();
    expect(store.kudos).toHaveLength(1);
  });
});
