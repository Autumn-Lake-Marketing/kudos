import { describe, expect, it } from "vitest";
import { DEFAULT_KUDOS_TYPES } from "@/lib/domain/default-types";
import { assertValidBlocks } from "@/lib/slack/blockkit";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { kudosModal, NO_TYPE_LABEL, readKudosModal, TYPE_HINT, typeActionOf, type KudosModalView } from "@/lib/slack/views";
import { setup, slashParams } from "./fixtures";

/**
 * The Give kudos form's one Kudos type dropdown (step 5): picking a type fills a whole prewritten
 * message (the shared applyTemplate() rule), sets its card and offers Another wording; everything
 * else the person entered is kept; old forms still submit.
 */

interface Element {
  type: string;
  action_id?: string;
  value?: string;
  text?: { type: string; text: string };
  options?: { text: { text: string }; value: string }[];
  initial_option?: { text: { text: string }; value: string };
  initial_users?: string[];
  initial_value?: string;
}
interface ViewBlock {
  type: string;
  block_id?: string;
  dispatch_action?: boolean;
  label?: { text: string };
  hint?: { text: string };
  element?: Element;
  elements?: Element[];
}
interface View {
  callback_id: string;
  private_metadata: string;
  blocks: ViewBlock[];
}

const [teamwork, compassion, , , growth] = DEFAULT_KUDOS_TYPES;
const id = (key: string) => `kudos-type-${key}`;
const TEAMWORK = id("teamwork");
const COMPASSION = id("compassion");
const GROWTH = id("growth");
const STAR = id("shining-star");
const COFFEE = id("coffee-on-me");
const block = (view: unknown, blockId: string) => (view as View).blocks.find((b) => b.block_id === blockId);
const ids = (view: unknown) => (view as View).blocks.map((b) => b.block_id ?? b.type);
const metadataOf = (view: unknown) => JSON.parse((view as View).private_metadata);

/** A block_actions payload from the form, with what's in it (`state`) and what was changed (`action`). */
function change(
  action: Record<string, unknown>,
  state: { users?: string[]; message?: string; messageBlock?: string; type?: string | null; points?: string } = {},
  metadata: object = { source: "modal" },
  userId = "U0GIVER",
) {
  const values: Record<string, Record<string, unknown>> = {
    recipients: { value: { type: "multi_users_select", selected_users: state.users ?? [] } },
    [state.messageBlock ?? "message"]: { value: { type: "plain_text_input", value: state.message ?? "" } },
  };
  if (state.type !== undefined) values.card_type = { value: { type: "static_select", selected_option: state.type === null ? null : { value: state.type } } };
  if (state.points !== undefined) values.points = { value: { selected_option: { value: state.points } } };
  return {
    type: "block_actions",
    user: { id: userId },
    view: { id: "V0FORM", hash: "1700000000.hash1", callback_id: KUDOS_MODAL_CALLBACK_ID, private_metadata: JSON.stringify(metadata), state: { values } },
    actions: [action],
  } as unknown as Parameters<typeof handleInteraction>[1];
}
const pick = (typeId: string | null) => ({ block_id: "card_type", action_id: "value", type: "static_select", selected_option: { value: typeId ?? "none" } });
const wording = (typeId: string) => ({ block_id: "type_wording", action_id: "another_wording", type: "button", value: typeId });

describe("the Kudos type dropdown (builder)", () => {
  const types = [
    { id: TEAMWORK, title: "Teamwork", emoji: "🤝", messageCount: 3 },
    { id: COFFEE, title: "Coffee's on me", emoji: "☕", messageCount: 1 },
  ];

  it("Who → Kudos type → Message: 'No type (write my own)' first, then 'emoji title'; it redraws the form when picked", () => {
    const view = kudosModal({ source: "modal" }, { types });
    expect(ids(view)).toEqual(["recipients", "card_type", "message"]);
    const select = block(view, "card_type")!;
    expect(select).toMatchObject({ type: "input", optional: true, dispatch_action: true, label: { text: "Kudos type" }, hint: { text: TYPE_HINT } });
    expect(select.element!.options!.map((o) => o.text.text)).toEqual([NO_TYPE_LABEL, "🤝 Teamwork", "☕ Coffee's on me"]);
    expect(select.element!.options!.map((o) => o.value)).toEqual(["none", TEAMWORK, COFFEE]);
    expect(select.element!.initial_option!.value).toBe("none");
    expect(NO_TYPE_LABEL).toBe("✍️ No type (write my own)");
    expect(TYPE_HINT).toBe("Picks the card and a ready-to-send message. You can edit it.");
    // No template buttons any more.
    expect(JSON.stringify(view)).not.toMatch(/template|More templates/i);
    assertValidBlocks(view, "modal");
  });

  it("Another wording shows under the message only for a picked type with two or more messages", () => {
    const view = kudosModal({ source: "modal", typeId: TEAMWORK, msgIx: 0 }, { types, typeId: TEAMWORK, message: "Hi" });
    expect(ids(view)).toEqual(["recipients", "card_type", "message", "type_wording"]);
    expect(block(view, "type_wording")!.elements).toEqual([{ type: "button", action_id: "another_wording", text: { type: "plain_text", text: "Another wording", emoji: true }, value: TEAMWORK }]);
    expect(block(view, "card_type")!.element!.initial_option!.value).toBe(TEAMWORK);
    expect(ids(kudosModal({ source: "modal" }, { types, typeId: COFFEE }))).not.toContain("type_wording");
    expect(ids(kudosModal({ source: "modal" }, { types, typeId: null }))).not.toContain("type_wording");
    assertValidBlocks(view, "modal");
  });

  it("no types: no dropdown; at most 99 types plus 'No type' (Slack's 100 options), labels within 75 characters", () => {
    expect(ids(kudosModal({ source: "modal" }, { types: [] }))).toEqual(["recipients", "message"]);
    const many = Array.from({ length: 150 }, (_, i) => ({ id: `t${i}`, title: `${"Type ".repeat(20)}${i}`, emoji: "🎉", messageCount: 2 }));
    const select = block(kudosModal({ source: "modal" }, { types: many }), "card_type")!;
    expect(select.element!.options).toHaveLength(100);
    for (const o of select.element!.options!) expect(o.text.text.length).toBeLessThanOrEqual(75);
  });

  it("the type's text is plain text (an admin's <!channel> title can't ping anyone)", () => {
    const view = kudosModal({ source: "modal" }, { types: [{ id: "t", title: "<!channel> Team", emoji: "<!here>", messageCount: 2 }] });
    expect(block(view, "card_type")!.element!.options![1]!.text).toEqual({ type: "plain_text", text: "<!here> <!channel> Team", emoji: true });
  });

  it("typeActionOf(): the dropdown and Another wording only", () => {
    expect(typeActionOf(pick(TEAMWORK))).toEqual({ kind: "pick", typeId: TEAMWORK });
    expect(typeActionOf(pick(null))).toEqual({ kind: "pick", typeId: null });
    expect(typeActionOf(wording(TEAMWORK))).toEqual({ kind: "wording", typeId: TEAMWORK });
    expect(typeActionOf({ block_id: "templates", action_id: "template:x", value: "x" })).toBeNull();
    expect(typeActionOf({ block_id: "points", action_id: "value" })).toBeNull();
    expect(typeActionOf({ action_id: "another_wording", value: "x".repeat(65) })).toBeNull();
  });
});

describe("picking a type (block_actions → views.update)", () => {
  it("answers at once, then redraws: the type's first message in a new message block, its card picked, recipients and points kept", async () => {
    const { deps, slack, flush } = setup();
    const metadata = { source: "message_shortcut", contextChannelId: "C0GENERAL", contextMessageTs: "1700000000.000100" };
    const res = await handleInteraction(deps, change(pick(TEAMWORK), { users: ["U0ALICE", "U0BOB"], type: TEAMWORK, points: "25" }, metadata));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(slack.updatedViews).toHaveLength(0);
    await flush();

    expect(slack.updatedViews).toHaveLength(1);
    const { viewId, hash, view } = slack.updatedViews[0]!;
    expect(viewId).toBe("V0FORM");
    expect(hash).toBe("1700000000.hash1");
    expect(ids(view)).toEqual(["recipients", "card_type", "message_1", "type_wording", "points", "points_value", "context"]);
    expect(block(view, "message_1")!.element!.initial_value).toBe(teamwork!.messages[0]);
    expect(block(view, "card_type")!.element!.initial_option).toEqual({ text: { type: "plain_text", text: "🤝 Teamwork", emoji: true }, value: TEAMWORK });
    expect(block(view, "recipients")!.element!.initial_users).toEqual(["U0ALICE", "U0BOB"]);
    expect(block(view, "points")!.element!.initial_option!.value).toBe("25");
    // Ids only in the metadata, never the text (gr: the GIFs were loaded for the type; it has none).
    expect(metadataOf(view)).toEqual({ ...metadata, typeId: TEAMWORK, msgIx: 0, rev: 1, gr: 1 });
    expect((view as unknown as View).private_metadata).not.toContain(teamwork!.messages[0]!.slice(0, 20));
    expect(slack.posted).toHaveLength(0);
    assertValidBlocks(view as never, "modal");
  });

  it("another type while the box still holds the last message unedited: replaced (message_2)", async () => {
    const { deps, slack, flush } = setup();
    await handleInteraction(deps, change(pick(GROWTH), { users: ["U0ALICE"], message: teamwork!.messages[0], messageBlock: "message_1", type: GROWTH }, { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_2")!.element!.initial_value).toBe(growth!.messages[0]);
    expect(metadataOf(view)).toEqual({ source: "modal", typeId: GROWTH, msgIx: 0, rev: 2, gr: 1 });
  });

  it("after they edited the message: their words stay and the new type's message goes after them", async () => {
    const { deps, slack, flush } = setup();
    const edited = `${teamwork!.messages[0]} Especially on Friday.`;
    await handleInteraction(deps, change(pick(COMPASSION), { message: edited, messageBlock: "message_1", type: COMPASSION }, { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 }));
    await flush();
    expect(block(slack.updatedViews[0]!.view, "message_2")!.element!.initial_value).toBe(`${edited}\n\n${compassion!.messages[0]}`);
  });

  it("they typed first, then picked: their words stay, the message follows", async () => {
    const { deps, slack, flush } = setup();
    await handleInteraction(deps, change(pick(TEAMWORK), { message: "You were great today.", type: TEAMWORK }));
    await flush();
    expect(block(slack.updatedViews[0]!.view, "message_1")!.element!.initial_value).toBe(`You were great today.\n\n${teamwork!.messages[0]}`);
  });

  it("the same type's message already in the box: same block id, but the form is redrawn (card and wording)", async () => {
    const { deps, slack, flush } = setup();
    await handleInteraction(deps, change(pick(TEAMWORK), { message: teamwork!.messages[0], messageBlock: "message_1", type: TEAMWORK }, { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_1")!.element!.initial_value).toBe(teamwork!.messages[0]);
    expect(metadataOf(view)).toEqual({ source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1, gr: 1 });
    expect(ids(view)).toContain("type_wording");
  });

  it("'No type' clears the card and Another wording but never throws away the message", async () => {
    const { deps, slack, flush } = setup();
    await handleInteraction(deps, change(pick(null), { message: teamwork!.messages[0], messageBlock: "message_1", type: null }, { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_1")!.element!.initial_value).toBe(teamwork!.messages[0]);
    expect(block(view, "card_type")!.element!.initial_option!.value).toBe("none");
    expect(ids(view)).not.toContain("type_wording");
    // The last message put in is still remembered: picking a type next replaces it.
    expect(metadataOf(view)).toEqual({ source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1, gr: 1 });
  });

  it("the messages come from the store, not the payload (an admin's edit shows at once)", async () => {
    const { deps, store, slack, flush } = setup();
    store.kudosTypes.find((t) => t.id === TEAMWORK)!.messages = [{ id: "m", body: "Edited by an admin. Thank you!", sortOrder: 0 }];
    await handleInteraction(deps, change(pick(TEAMWORK), { type: TEAMWORK }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_1")!.element!.initial_value).toBe("Edited by an admin. Thank you!");
    expect(ids(view)).not.toContain("type_wording");
  });

  it("a type the giver can't use (admins only, a forged id, turned off) changes nothing", async () => {
    const { deps, store, slack, flush } = setup();
    await handleInteraction(deps, change(pick(STAR), { type: STAR }));
    await handleInteraction(deps, change(pick("00000000-0000-4000-8000-0000000000aa"), {}));
    store.kudosTypes.find((t) => t.id === GROWTH)!.isActive = false;
    await handleInteraction(deps, change(pick(GROWTH), { type: GROWTH }));
    await handleInteraction(deps, change(wording(STAR), { type: STAR }, { source: "modal", typeId: STAR, msgIx: 0 }));
    await flush();
    expect(slack.updatedViews).toHaveLength(0);
  });

  it("an admin's form offers the admins-only type, and picking it works", async () => {
    const { deps, store, slack, flush } = setup();
    await handleSlashCommand(deps, slashParams("<@U0ALICE> warming up"));
    await flush();
    const gil = store.people.find((p) => p.slackUserId === "U0GIVER")!;
    await store.setRole(gil.id, "admin");
    await handleSlashCommand(deps, slashParams("<@U0ALICE>"));
    expect(block(slack.openedViews.at(-1)!.view, "card_type")!.element!.options!.some((o) => o.value === STAR)).toBe(true);
    await handleInteraction(deps, change(pick(STAR), { type: STAR }));
    await flush();
    expect(block(slack.updatedViews[0]!.view, "message_1")!.element!.initial_value).toBe(DEFAULT_KUDOS_TYPES.at(-1)!.messages[0]);
  });

  it("the last type put in was turned off meanwhile: its unedited message is still replaced, not kept as their words", async () => {
    const { deps, store, slack, flush } = setup();
    store.kudosTypes.find((t) => t.id === TEAMWORK)!.isActive = false;
    await handleInteraction(deps, change(pick(GROWTH), { message: teamwork!.messages[0], messageBlock: "message_1", type: GROWTH }, { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_2")!.element!.initial_value).toBe(growth!.messages[0]);
    expect(block(view, "card_type")!.element!.options!.some((o) => o.value === TEAMWORK)).toBe(false);
  });

  it("hash_conflict (the form changed meanwhile): the update is dropped quietly", async () => {
    const { deps, slack, flush } = setup();
    slack.failUpdatesWith = "hash_conflict";
    const res = await handleInteraction(deps, change(pick(TEAMWORK), { type: TEAMWORK }));
    expect(res.status).toBe(200);
    await expect(flush()).resolves.toBeUndefined();
    expect(slack.posted).toHaveLength(0);
  });

  it("a click on an old form's template buttons does nothing (the form still sends what's in the box)", async () => {
    const { deps, slack, flush } = setup();
    const res = await handleInteraction(deps, change({ block_id: "templates", type: "button", action_id: "template:00000000-0000-4000-8000-000000000001", value: "00000000-0000-4000-8000-000000000001" }, {}, { source: "modal", templateId: "x" }));
    expect(res.status).toBe(200);
    await flush();
    expect(slack.updatedViews).toHaveLength(0);
  });

  it("points are rebuilt from the server: giving off means no points field after a pick", async () => {
    const { deps, store, slack, flush } = setup();
    await handleSlashCommand(deps, slashParams("<@U0ALICE> warming up"));
    await flush();
    const gil = store.people.find((p) => p.slackUserId === "U0GIVER")!;
    await store.savePersonGiving({ personId: gil.id, canGive: false, allowance: null, resetPeriod: null });
    await handleInteraction(deps, change(pick(TEAMWORK), { users: ["U0ALICE"], type: TEAMWORK, points: "50" }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "points")).toBeUndefined();
    expect(JSON.stringify(view)).not.toMatch(/points left to give|Points for each person/);
  });
});

describe("Another wording", () => {
  it("cycles through the type's messages, replacing an unedited box (new block id each time) and back to the first", async () => {
    const { deps, slack, flush } = setup();
    let meta: object = { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 };
    let box = teamwork!.messages[0]!;
    let messageBlock = "message_1";
    for (const expected of [1, 2, 0]) {
      await handleInteraction(deps, change(wording(TEAMWORK), { message: box, messageBlock, type: TEAMWORK }, meta));
      await flush();
      const view = slack.updatedViews.at(-1)!.view;
      meta = metadataOf(view);
      messageBlock = ids(view).find((b) => b.startsWith("message"))!;
      box = block(view, messageBlock)!.element!.initial_value!;
      expect(box).toBe(teamwork!.messages[expected]);
      expect(meta).toMatchObject({ typeId: TEAMWORK, msgIx: expected });
    }
    expect(messageBlock).toBe("message_4");
  });

  it("their own edits are kept: the next wording goes after them", async () => {
    const { deps, slack, flush } = setup();
    const edited = `${teamwork!.messages[0]} You're the best.`;
    await handleInteraction(deps, change(wording(TEAMWORK), { message: edited, messageBlock: "message_1", type: TEAMWORK }, { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 }));
    await flush();
    expect(block(slack.updatedViews[0]!.view, "message_2")!.element!.initial_value).toBe(`${edited}\n\n${teamwork!.messages[1]}`);
  });

  it("their words, then the type's message unchanged: Another wording swaps that message, never theirs (review r1)", async () => {
    const { deps, slack, flush } = setup();
    const mine = "Thanks for Friday.";
    await handleInteraction(deps, change(wording(TEAMWORK), { message: `${mine}\n\n${teamwork!.messages[0]}`, messageBlock: "message_1", type: TEAMWORK }, { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 }));
    await flush();
    expect(block(slack.updatedViews[0]!.view, "message_2")!.element!.initial_value).toBe(`${mine}\n\n${teamwork!.messages[1]}`);
  });

  it("a type with one message has no other wording", async () => {
    const { deps, store, slack, flush } = setup();
    store.kudosTypes.find((t) => t.id === COFFEE)!.messages.splice(1);
    await handleInteraction(deps, change(wording(COFFEE), { message: "x", type: COFFEE }, { source: "modal", typeId: COFFEE, msgIx: 0 }));
    await flush();
    expect(slack.updatedViews).toHaveLength(0);
  });
});

describe("submitting", () => {
  const submit = (state: Record<string, unknown>, metadata: object = { source: "modal" }, viewId = "V0SEND") =>
    ({ type: "view_submission", user: { id: "U0GIVER" }, view: { id: viewId, callback_id: KUDOS_MODAL_CALLBACK_ID, private_metadata: JSON.stringify(metadata), state: { values: state } } }) as unknown as Parameters<typeof handleInteraction>[1];

  it("the type picked is checked on the server and set on the kudos; value_id is never written", async () => {
    const { deps, store, slack, flush } = setup();
    const res = await handleInteraction(
      deps,
      submit({ recipients: { value: { selected_users: ["U0ALICE"] } }, message_1: { value: { value: teamwork!.messages[0] } }, card_type: { value: { selected_option: { value: TEAMWORK } } } }, { source: "modal", typeId: TEAMWORK, msgIx: 0, rev: 1 }),
    );
    expect(res.status).toBe(200);
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(store.kudos[0]).toMatchObject({ typeId: TEAMWORK, templateId: null, message: teamwork!.messages[0] });
    expect(slack.postsTo("C0KUDOS")).toHaveLength(1);
  });

  it("a forged admins-only type from a member is refused, nothing saved", async () => {
    const { deps, store } = setup();
    const res = await handleInteraction(deps, submit({ recipients: { value: { selected_users: ["U0ALICE"] } }, message: { value: { value: "Thanks!" } }, card_type: { value: { selected_option: { value: STAR } } } }));
    expect(await res.json()).toEqual({ response_action: "errors", errors: { card_type: "You can't use that kudos type. Pick another one, or send it without a type." } });
    expect(store.kudos).toHaveLength(0);
  });

  it("a form opened before this change (template metadata, message_<n>, the old card picker) still sends", async () => {
    const { deps, store, flush } = setup();
    const old = submit(
      { recipients: { value: { selected_users: ["U0ALICE"] } }, message_2: { value: { value: "Thanks for the help with the launch!" } }, card_type: { value: { selected_option: { value: COFFEE } } } },
      { source: "modal", templateId: "00000000-0000-4000-8000-000000000001", rev: 2 },
      "V0OLD",
    );
    expect(readKudosModal((old as unknown as { view: KudosModalView }).view)).toMatchObject({ message: "Thanks for the help with the launch!", messageBlockId: "message_2", typeId: COFFEE });
    expect((await handleInteraction(deps, old)).status).toBe(200);
    await flush();
    expect(store.kudos[0]).toMatchObject({ message: "Thanks for the help with the launch!", typeId: COFFEE, templateId: null });
  });
});
