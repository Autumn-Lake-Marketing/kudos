import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "@/lib/domain/default-templates";
import { giveKudos } from "@/lib/kudos/give";
import { handleEvent, handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID, MESSAGE_SHORTCUT_CALLBACK_ID } from "@/lib/slack/ids";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";

const teamwork = DEFAULT_TEMPLATES[0]!;
const json = async (res: Response) => (res.headers.get("content-type")?.includes("json") ? res.json() : res.text());

function textOf(blocks: unknown): string {
  return JSON.stringify(blocks);
}

describe("giveKudos (service)", () => {
  it("multiple recipients: saves one kudos, posts one card and sends one DM per recipient", async () => {
    const { deps, store, slack } = setup();
    const result = await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: ["U0ALICE", "U0BOB", "U0CARA"],
      templateId: teamwork.id,
      message: "shipped the redesign together",
      source: "slash_command",
      contextPermalink: null,
    });
    expect(result.ok).toBe(true);

    expect(store.kudos).toHaveLength(1);
    expect(store.kudos[0]!.recipientIds).toHaveLength(3);
    expect(store.kudos[0]!.slackChannelId).toBe(KUDOS_CHANNEL);

    const cards = slack.postsTo(KUDOS_CHANNEL);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.text).toContain("<@U0GIVER> gave kudos to <@U0ALICE>, <@U0BOB> and <@U0CARA>");
    // The template only counts in analytics: the card has no "for Teamwork" line.
    expect(store.kudos[0]!.templateId).toBe(teamwork.id);
    expect(textOf(cards[0])).not.toContain("Teamwork");

    for (const id of ["U0ALICE", "U0BOB", "U0CARA"]) {
      const dms = slack.postsTo(id);
      expect(dms, id).toHaveLength(1);
      expect(dms[0]!.text).toContain("You got kudos from <@U0GIVER>");
      expect(textOf(dms[0]!.blocks)).toContain("See it in the kudos channel");
    }
    expect(slack.posted).toHaveLength(4);
    expect(result.ok && result.announce.dmsSent).toBe(3);
  });

  it("works without a template (it's optional)", async () => {
    const { deps, store, slack } = setup();
    const result = await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: ["U0ALICE"],
      templateId: null,
      message: "thanks!",
      source: "modal",
      contextPermalink: null,
    });
    expect(result.ok).toBe(true);
    expect(store.kudos[0]!.templateId).toBeNull();
    expect(textOf(slack.postsTo(KUDOS_CHANNEL)[0]!.blocks)).not.toContain("Teamwork");
    expect(slack.postsTo("U0ALICE")).toHaveLength(1);
  });

  it("a template id that no longer exists is left off; the kudos is never refused for it", async () => {
    const { deps, store, slack } = setup();
    const result = await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: ["U0ALICE"],
      templateId: "00000000-0000-4000-8000-0000000000aa",
      message: "thanks!",
      source: "modal",
      contextPermalink: null,
    });
    expect(result.ok).toBe(true);
    expect(store.kudos).toHaveLength(1);
    expect(store.kudos[0]!.templateId).toBeNull();
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("a template turned off since it was clicked still counts (analytics)", async () => {
    const { deps, store } = setup();
    store.values[0]!.isActive = false;
    const result = await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: ["U0ALICE"],
      templateId: teamwork.id,
      message: "thanks!",
      source: "modal",
      contextPermalink: null,
    });
    expect(result.ok).toBe(true);
    expect(store.kudos[0]!.templateId).toBe(teamwork.id);
  });

  it.each([
    [["U0GIVER"], /yourself/],
    [["U0ROBOT"], /Bots/],
    [["U0GONE"], /no longer active/],
    [["U0NOBODY"], /couldn't find/],
    [[], /at least one/],
  ])("refuses recipients %j", async (recipients, error) => {
    const { deps, store, slack } = setup();
    const result = await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: recipients,
      templateId: null,
      message: "thanks",
      source: "modal",
      contextPermalink: null,
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(error);
    expect(store.kudos).toHaveLength(0);
    expect(slack.posted).toHaveLength(0);
  });

  it("refuses when no kudos channel is configured", async () => {
    const { deps, store, slack } = setup({ kudosChannelId: null });
    const result = await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: ["U0ALICE"],
      templateId: null,
      message: "thanks",
      source: "modal",
      contextPermalink: null,
    });
    expect(!result.ok && result.error).toMatch(/channel/);
    expect(store.kudos).toHaveLength(0);
    expect(slack.posted).toHaveLength(0);
  });

  it("adds people it hasn't seen before from Slack and links seeded people by email", async () => {
    const { deps, store } = setup();
    store.people.push({
      id: "seed-alice",
      slackUserId: null,
      email: "alice.adams@example.com",
      displayName: "Alice",
      realName: "Alice Adams",
      avatarUrl: null,
      title: null,
      isActive: true,
      isBot: false,
    });
    await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: ["U0ALICE"],
      templateId: null,
      message: "thanks",
      source: "modal",
      contextPermalink: null,
    });
    expect(store.people.find((p) => p.id === "seed-alice")!.slackUserId).toBe("U0ALICE");
    expect(store.people.filter((p) => p.email === "alice.adams@example.com")).toHaveLength(1);
    expect(store.kudos[0]!.recipientIds).toEqual(["seed-alice"]);
  });

  it("still DMs the other recipients when one DM fails", async () => {
    const { deps, slack } = setup();
    slack.failPostsTo.add("U0ALICE");
    const result = await giveKudos(deps, {
      giverSlackId: "U0GIVER",
      recipientSlackIds: ["U0ALICE", "U0BOB"],
      templateId: null,
      message: "thanks",
      source: "modal",
      contextPermalink: null,
    });
    expect(result.ok && result.announce.dmsSent).toBe(1);
    expect(slack.postsTo("U0BOB")).toHaveLength(1);
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });
});

describe("/kudos slash command", () => {
  it("multiple recipients + a #word: confirms, then posts one card and one DM each (the #word is message text)", async () => {
    const { deps, store, slack, flush } = setup();
    const res = await handleSlashCommand(deps, slashParams("<@U0ALICE|alice> <@U0BOB> #teamwork the deck was amazing &amp; on time"));
    expect(await json(res)).toEqual({
      response_type: "ephemeral",
      text: `:tada: Kudos sent to <@U0ALICE> and <@U0BOB>! It's posted in <#${KUDOS_CHANNEL}>.`,
    });
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(store.kudos[0]).toMatchObject({ source: "slash_command", templateId: null, message: "#teamwork the deck was amazing &amp; on time" });
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
    expect(slack.postsTo("U0ALICE")).toHaveLength(1);
    expect(slack.postsTo("U0BOB")).toHaveLength(1);
    expect(slack.posted).toHaveLength(3);
  });

  it("without a #word: still sends", async () => {
    const { deps, store, slack, flush } = setup();
    await handleSlashCommand(deps, slashParams("<@U0ALICE> thank you!"));
    await flush();
    expect(store.kudos[0]!.templateId).toBeNull();
    expect(slack.posted).toHaveLength(2);
  });

  it("any #word is just text: no \"I don't know the value\" error, the kudos is sent as written", async () => {
    const { deps, store, slack, flush } = setup();
    const body = (await json(await handleSlashCommand(deps, slashParams("<@U0ALICE> #heroics thanks")))) as { text: string };
    await flush();
    expect(body.text).toBe(`:tada: Kudos sent to <@U0ALICE>! It's posted in <#${KUDOS_CHANNEL}>.`);
    expect(body.text).not.toMatch(/value/i);
    expect(store.kudos[0]).toMatchObject({ message: "#heroics thanks", templateId: null });
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
  });

  it("opens the modal when there's no recipient or message, prefilled with what it understood", async () => {
    const { deps, slack } = setup();
    type View = { callback_id: string; blocks: { block_id?: string; element?: Record<string, unknown> }[] };
    const block = (view: View, id: string) => view.blocks.find((b) => b.block_id === id);

    const res = await handleSlashCommand(deps, slashParams("<@U0ALICE>"));
    expect(res.status).toBe(200);
    expect(slack.openedViews).toHaveLength(1);
    const view = slack.openedViews[0]!.view as View;
    expect(view.callback_id).toBe(KUDOS_MODAL_CALLBACK_ID);
    expect(block(view, "recipients")!.element!.initial_users).toEqual(["U0ALICE"]);
    // The form offers the message templates; nothing asks for a value.
    expect(block(view, "templates")).toBeDefined();
    expect(JSON.stringify(view)).not.toMatch(/value did they show|Pick a value/i);

    // No recipient yet: a #word is the start of the message.
    await handleSlashCommand(deps, slashParams("#growth"));
    expect(block(slack.openedViews[1]!.view as View, "message")!.element!.initial_value).toBe("#growth");

    await handleSlashCommand(deps, slashParams(""));
    expect(slack.openedViews).toHaveLength(3);
  });

  it("refuses self-kudos with a friendly message", async () => {
    const { deps, store } = setup();
    const body = (await json(await handleSlashCommand(deps, slashParams("<@U0GIVER> I'm great")))) as { text: string };
    expect(body.text).toMatch(/yourself/);
    expect(store.kudos).toHaveLength(0);
  });

  it("tells the giver via response_url when the card can't be posted", async () => {
    const { deps, store, slack, flush } = setup();
    slack.failPostsTo.add(KUDOS_CHANNEL);
    await handleSlashCommand(deps, slashParams("<@U0ALICE> thanks"));
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(slack.responses).toHaveLength(1);
    expect(slack.responses[0]!.message.text).toMatch(/couldn't post it/);
  });

  it("shows help", async () => {
    const { deps } = setup();
    const body = (await json(await handleSlashCommand(deps, slashParams("help")))) as { text: string };
    expect(body.text).toContain("/kudos @teammate your message");
    expect(body.text).toContain("`/kudos` on its own opens a form with message templates to start from");
    expect(body.text).not.toMatch(/#value|Values:|#teamwork/);
  });

  it("help without any templates just says it opens a form", async () => {
    const { deps, store } = setup();
    store.values = [];
    const body = (await json(await handleSlashCommand(deps, slashParams("help")))) as { text: string };
    expect(body.text).toContain("`/kudos` on its own opens a form");
    expect(body.text).not.toContain("templates");
  });
});

describe("message shortcut + modal", () => {
  const submission = (values: { users: string[]; message: string }, metadata: object = { source: "modal" }) => ({
    type: "view_submission",
    user: { id: "U0GIVER" },
    view: {
      callback_id: KUDOS_MODAL_CALLBACK_ID,
      private_metadata: JSON.stringify(metadata),
      state: {
        values: {
          recipients: { value: { selected_users: values.users } },
          message: { value: { value: values.message } },
        },
      },
    },
  });

  it("shortcut opens the modal with the message author as recipient", async () => {
    const { deps, slack } = setup();
    await handleInteraction(deps, {
      type: "message_action",
      callback_id: MESSAGE_SHORTCUT_CALLBACK_ID,
      trigger_id: "trigger-1",
      user: { id: "U0GIVER" },
      channel: { id: "C0GENERAL" },
      message: { user: "U0CARA", ts: "1700000000.000100" },
    });
    const view = slack.openedViews[0]!.view as { private_metadata: string; blocks: { element?: Record<string, unknown> }[] };
    expect(view.blocks[0]!.element!.initial_users).toEqual(["U0CARA"]);
    expect(JSON.parse(view.private_metadata)).toEqual({
      source: "message_shortcut",
      contextChannelId: "C0GENERAL",
      contextMessageTs: "1700000000.000100",
    });
  });

  it("shortcut on your own message doesn't prefill you", async () => {
    const { deps, slack } = setup();
    await handleInteraction(deps, {
      type: "message_action",
      callback_id: MESSAGE_SHORTCUT_CALLBACK_ID,
      trigger_id: "t",
      user: { id: "U0GIVER" },
      channel: { id: "C0GENERAL" },
      message: { user: "U0GIVER", ts: "1.2" },
    });
    const view = slack.openedViews[0]!.view as { blocks: { element?: Record<string, unknown> }[] };
    expect(view.blocks[0]!.element!.initial_users).toBeUndefined();
  });

  it("submitting the modal saves, links the message, posts one card and one DM per recipient", async () => {
    const { deps, store, slack, flush } = setup();
    const res = await handleInteraction(
      deps,
      submission(
        { users: ["U0ALICE", "U0CARA"], message: "Great <work> & thanks" },
        { source: "message_shortcut", contextChannelId: "C0GENERAL", contextMessageTs: "1700000000.000100", templateId: teamwork.id },
      ),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(store.kudos[0]).toMatchObject({
      source: "message_shortcut",
      templateId: teamwork.id,
      message: "Great &lt;work&gt; &amp; thanks",
      contextPermalink: "https://example.slack.com/archives/C0GENERAL/p1700000000000100",
    });
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
    expect(textOf(slack.postsTo(KUDOS_CHANNEL)[0]!.blocks)).toContain("See the message they were thanked for");
    expect(slack.postsTo("U0ALICE")).toHaveLength(1);
    expect(slack.postsTo("U0CARA")).toHaveLength(1);
  });

  it("returns inline modal errors instead of saving", async () => {
    const { deps, store, slack } = setup();
    const self = await handleInteraction(deps, submission({ users: ["U0GIVER"], message: "me" }));
    expect(await self.json()).toEqual({
      response_action: "errors",
      errors: { recipients: "You can't give kudos to yourself. Pick a teammate instead." },
    });
    const blank = await handleInteraction(deps, submission({ users: ["U0ALICE"], message: "   " }));
    expect(await blank.json()).toMatchObject({ response_action: "errors", errors: { message: expect.any(String) } });
    expect(store.kudos).toHaveLength(0);
    expect(slack.posted).toHaveLength(0);
  });
});

describe("Slack events", () => {
  it("adds new teammates and updates changed profiles", async () => {
    const { deps, store, flush } = setup();
    await handleEvent(deps, {
      type: "event_callback",
      event: { type: "team_join", user: { id: "U0NEW", profile: { email: "new.person@example.com", real_name: "New Person" } } },
    });
    await flush();
    expect(store.people.find((p) => p.slackUserId === "U0NEW")).toMatchObject({ displayName: "New Person", isActive: true });

    await handleEvent(deps, { type: "event_callback", event: { type: "user_change", user: { id: "U0NEW", deleted: true, profile: { real_name: "New Person" } } } });
    await flush();
    expect(store.people.find((p) => p.slackUserId === "U0NEW")!.isActive).toBe(false);
  });

  it("ignores bots", async () => {
    const { deps, store, flush } = setup();
    await handleEvent(deps, { type: "event_callback", event: { type: "team_join", user: { id: "U0BOT2", is_bot: true } } });
    await flush();
    expect(store.people).toHaveLength(0);
  });
});
