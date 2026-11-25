import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "@/lib/domain/default-templates";
import type { MessageTemplate } from "@/lib/domain/types";
import { prepareKudos, saveKudos } from "@/lib/kudos/give";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID, MESSAGE_SHORTCUT_CALLBACK_ID } from "@/lib/slack/ids";
import {
  MAX_BUTTON_TEXT,
  TEMPLATES_HINT,
  clickedTemplateId,
  kudosModal,
  readKudosModal,
  type KudosModalView,
  type ModalPoints,
} from "@/lib/slack/views";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";

interface Element {
  type: string;
  action_id?: string;
  value?: string;
  style?: string;
  text?: { type: string; text: string };
  placeholder?: { text: string };
  options?: { text: { text: string }; value: string }[];
  initial_option?: { value: string };
  initial_users?: string[];
  initial_value?: string;
}
interface ViewBlock {
  type: string;
  block_id?: string;
  label?: { text: string };
  element?: Element;
  elements?: Element[];
  hint?: { text: string };
}
interface View {
  callback_id: string;
  private_metadata: string;
  blocks: ViewBlock[];
}

const [teamwork, compassion, extraMile, , growth] = DEFAULT_TEMPLATES as unknown as MessageTemplate[];
const block = (view: unknown, id: string) => (view as View).blocks.find((b) => b.block_id === id);
const ids = (view: unknown) => (view as View).blocks.map((b) => b.block_id ?? b.type);
const metadataOf = (view: unknown) => JSON.parse((view as View).private_metadata);

function template(n: number, extra: Partial<MessageTemplate> = {}): MessageTemplate {
  return {
    id: `00000000-0000-4000-8000-0000000001${n.toString().padStart(2, "0")}`,
    name: `Template ${n}`,
    emoji: "",
    description: "",
    templateText: `Thanks for ___ (${n}).`,
    sortOrder: n,
    isActive: true,
    ...extra,
  };
}

const POINTS: ModalPoints = { options: [0, 10, 25, 50], remaining: 100, allowance: 100, resetsOn: { year: 2026, month: 12, day: 1 }, period: "monthly" };

describe("the kudos form's template buttons (builder)", () => {
  it("one button per active template in sort order, with a short hint, directly above the message box", () => {
    const view = kudosModal([...DEFAULT_TEMPLATES], { source: "modal" }, {}, POINTS);
    expect(ids(view)).toEqual(["recipients", "templates_hint", "templates", "message", "points"]);
    expect(JSON.stringify(block(view, "templates_hint"))).toContain(TEMPLATES_HINT);
    const row = block(view, "templates")!;
    expect(row.type).toBe("actions");
    expect(row.elements!.map((e) => e.text!.text)).toEqual(["🤝 Teamwork", "💛 Compassion", "🚀 Going the Extra Mile", "🧭 Integrity", "🌱 Growth"]);
    for (const [i, e] of row.elements!.entries()) {
      const t = DEFAULT_TEMPLATES[i]!;
      expect(e).toMatchObject({ type: "button", action_id: `template:${t.id}`, value: t.id, text: { type: "plain_text" } });
      expect(e.style).toBeUndefined();
    }
    // The template text only goes in the box when someone clicks.
    expect(block(view, "message")!.element!.initial_value).toBeUndefined();
    // Nothing anywhere asks for a value.
    expect(JSON.stringify(view)).not.toMatch(/value did they show|Pick a value/i);
  });

  it("the chosen template's button is primary", () => {
    const view = kudosModal([...DEFAULT_TEMPLATES], { source: "modal", templateId: compassion!.id });
    const row = block(view, "templates")!;
    expect(row.elements!.filter((e) => e.style === "primary").map((e) => e.value)).toEqual([compassion!.id]);
  });

  it("no row (and no hint) when there are no active templates with text", () => {
    expect(ids(kudosModal([], { source: "modal" }))).toEqual(["recipients", "message"]);
    const hidden = [template(1, { isActive: false }), template(2, { templateText: "  " })];
    expect(ids(kudosModal(hidden, { source: "modal" }))).toEqual(["recipients", "message"]);
  });

  it("more than 10: the first 10 are buttons, the rest are in one 'More templates…' select (Slack's limits kept)", () => {
    const many = Array.from({ length: 13 }, (_, i) => template(i + 1));
    const row = block(kudosModal(many, { source: "modal" }), "templates")!;
    expect(row.elements).toHaveLength(11);
    expect(row.elements!.slice(0, 10).every((e) => e.type === "button")).toBe(true);
    expect(row.elements!.slice(0, 10).map((e) => e.value)).toEqual(many.slice(0, 10).map((t) => t.id));
    const more = row.elements![10]!;
    expect(more).toMatchObject({ type: "static_select", action_id: "template_more", placeholder: { text: "More templates…" } });
    expect(more.options!.map((o) => o.value)).toEqual(many.slice(10).map((t) => t.id));
    expect(more.initial_option).toBeUndefined();

    // A chosen template from the select shows as its selected option.
    const picked = block(kudosModal(many, { source: "modal", templateId: many[11]!.id }), "templates")!;
    expect(picked.elements![10]!.initial_option!.value).toBe(many[11]!.id);
    expect(picked.elements!.some((e) => e.style === "primary")).toBe(false);

    // Never more than 25 elements or 100 options, and action ids stay unique.
    const huge = Array.from({ length: 150 }, (_, i) => template(i + 1, { id: `t-${i}` }));
    const hugeRow = block(kudosModal(huge, { source: "modal" }), "templates")!;
    expect(hugeRow.elements!.length).toBeLessThanOrEqual(25);
    expect(hugeRow.elements![10]!.options).toHaveLength(100);
    const actionIds = hugeRow.elements!.map((e) => e.action_id);
    expect(new Set(actionIds).size).toBe(actionIds.length);
  });

  it("button text is `emoji label`, at most 75 characters (and never half an emoji)", () => {
    const long = template(1, { emoji: "🎉", name: "x".repeat(72) + "🎉🎉" });
    const text = block(kudosModal([long], { source: "modal" }), "templates")!.elements![0]!.text!.text;
    expect(text.length).toBeLessThanOrEqual(MAX_BUTTON_TEXT);
    expect(text.startsWith("🎉 xxx")).toBe(true);
    expect(/[\ud800-\udbff]$/.test(text)).toBe(false);
    expect(block(kudosModal([template(2)], { source: "modal" }), "templates")!.elements![0]!.text!.text).toBe("Template 2");
  });

  it("with no points (off, or giving off for this person) there's no points field", () => {
    expect(block(kudosModal([...DEFAULT_TEMPLATES], { source: "modal" }, {}, null), "points")).toBeUndefined();
  });

  it("after a template click the message box has a new block id (message_<rev>) and the text", () => {
    const view = kudosModal([...DEFAULT_TEMPLATES], { source: "modal", templateId: teamwork!.id, rev: 3 }, { message: teamwork!.templateText });
    expect(ids(view)).toContain("message_3");
    expect(block(view, "message_3")!.element!.initial_value).toBe(teamwork!.templateText);
  });
});

/** A block_actions click in an open kudos form, as Slack sends it. */
function click(
  action: Record<string, unknown>,
  state: { users?: string[]; message?: string; messageBlock?: string; points?: string | null },
  metadata: Record<string, unknown> = { source: "modal" },
  view: Partial<KudosModalView> = {},
) {
  const values: Record<string, Record<string, unknown>> = {
    recipients: { value: { selected_users: state.users ?? [] } },
    [state.messageBlock ?? "message"]: { value: { value: state.message ?? null } },
  };
  if (state.points !== undefined) values.points = { value: { selected_option: state.points === null ? null : { value: state.points } } };
  const payload = {
    type: "block_actions",
    user: { id: "U0GIVER" },
    view: {
      id: "V0FORM",
      hash: "1700000000.hash1",
      callback_id: KUDOS_MODAL_CALLBACK_ID,
      private_metadata: JSON.stringify(metadata),
      state: { values },
      ...view,
    },
    actions: [{ block_id: "templates", type: "button", ...action }],
  };
  return payload as unknown as Parameters<typeof handleInteraction>[1];
}
const button = (t: MessageTemplate) => ({ action_id: `template:${t.id}`, value: t.id });

describe("clicking a template (block_actions → views.update)", () => {
  it("answers Slack at once, then updates the form: new message block with the text, everything else kept", async () => {
    const { deps, slack, flush } = setup();
    const metadata = { source: "message_shortcut", contextChannelId: "C0GENERAL", contextMessageTs: "1700000000.000100" };
    const res = await handleInteraction(deps, click(button(teamwork!), { users: ["U0ALICE", "U0BOB"], message: "", points: "25" }, metadata));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    // Nothing sent to Slack before the answer: the update runs after it.
    expect(slack.updatedViews).toHaveLength(0);
    await flush();

    expect(slack.updatedViews).toHaveLength(1);
    const { viewId, hash, view } = slack.updatedViews[0]!;
    expect(viewId).toBe("V0FORM");
    expect(hash).toBe("1700000000.hash1");
    expect((view as unknown as View).callback_id).toBe(KUDOS_MODAL_CALLBACK_ID);
    expect(ids(view)).toEqual(["recipients", "templates_hint", "templates", "message_1", "points", undefined].map((id) => id ?? "context"));
    expect(block(view, "message")).toBeUndefined();
    expect(block(view, "message_1")!.element!.initial_value).toBe(teamwork!.templateText);
    // Recipients and points keep their block ids and what the person picked.
    expect(block(view, "recipients")!.element!.initial_users).toEqual(["U0ALICE", "U0BOB"]);
    expect(block(view, "points")!.element!.initial_option!.value).toBe("25");
    // Metadata keeps the shortcut context and adds the template (an id) and the revision.
    expect(metadataOf(view)).toEqual({ ...metadata, templateId: teamwork!.id, rev: 1 });
    expect((view as unknown as View).private_metadata).not.toContain(teamwork!.templateText);
    // The clicked button is highlighted.
    expect(block(view, "templates")!.elements!.find((e) => e.style === "primary")!.value).toBe(teamwork!.id);
    expect(slack.posted).toHaveLength(0);
  });

  it("another template while the box still holds the first one unedited: replaced (message_2)", async () => {
    const { deps, slack, flush } = setup();
    await handleInteraction(
      deps,
      click(button(growth!), { users: ["U0ALICE"], message: teamwork!.templateText, messageBlock: "message_1" }, { source: "modal", templateId: teamwork!.id, rev: 1 }),
    );
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_2")!.element!.initial_value).toBe(growth!.templateText);
    expect(metadataOf(view)).toEqual({ source: "modal", templateId: growth!.id, rev: 2 });
  });

  it("after they edited the text: the template is added after their words, never replacing them", async () => {
    const { deps, slack, flush } = setup();
    const edited = teamwork!.templateText.replace("___", "the launch");
    await handleInteraction(
      deps,
      click(button(extraMile!), { users: ["U0ALICE"], message: edited, messageBlock: "message_1" }, { source: "modal", templateId: teamwork!.id, rev: 1 }),
    );
    await flush();
    expect(block(slack.updatedViews[0]!.view, "message_2")!.element!.initial_value).toBe(`${edited}\n\n${extraMile!.templateText}`);
  });

  it("they typed first, then clicked: their words stay, the template follows", async () => {
    const { deps, slack, flush } = setup();
    await handleInteraction(deps, click(button(teamwork!), { users: [], message: "You were great today." }));
    await flush();
    expect(block(slack.updatedViews[0]!.view, "message_1")!.element!.initial_value).toBe(`You were great today.\n\n${teamwork!.templateText}`);
  });

  it("the same template again, unedited: no update at all", async () => {
    const { deps, slack, flush } = setup();
    await handleInteraction(
      deps,
      click(button(teamwork!), { message: teamwork!.templateText, messageBlock: "message_1" }, { source: "modal", templateId: teamwork!.id, rev: 1 }),
    );
    await flush();
    expect(slack.updatedViews).toHaveLength(0);
  });

  it("a click that doesn't change the text (template already at the end) only moves the highlight, same block id", async () => {
    const { deps, slack, flush } = setup();
    const text = `Mine.\n\n${growth!.templateText}`;
    await handleInteraction(deps, click(button(growth!), { message: text, messageBlock: "message_1" }, { source: "modal", templateId: teamwork!.id, rev: 1 }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_1")!.element!.initial_value).toBe(text);
    expect(metadataOf(view)).toEqual({ source: "modal", templateId: growth!.id, rev: 1 });
  });

  it("'More templates…' works like a button", async () => {
    const { deps, store, slack, flush } = setup();
    store.values = Array.from({ length: 12 }, (_, i) => template(i + 1));
    const last = store.values[11]!;
    await handleInteraction(deps, click({ type: "static_select", action_id: "template_more", selected_option: { value: last.id } }, { message: "" }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_1")!.element!.initial_value).toBe(last.templateText);
    expect(block(view, "templates")!.elements![10]!.initial_option!.value).toBe(last.id);
  });

  it("the text comes from the store, not the payload; a template turned off or deleted since is ignored", async () => {
    const { deps, store, slack, flush } = setup();
    store.values[0]!.templateText = "Edited by an admin: thanks for ___!";
    await handleInteraction(deps, click(button(teamwork!), { message: "" }));
    await flush();
    expect(block(slack.updatedViews[0]!.view, "message_1")!.element!.initial_value).toBe("Edited by an admin: thanks for ___!");

    store.values[1]!.isActive = false;
    await handleInteraction(deps, click(button(compassion!), { message: "" }));
    await handleInteraction(deps, click({ action_id: "template:gone", value: "00000000-0000-4000-8000-0000000000aa" }, { message: "" }));
    await flush();
    expect(slack.updatedViews).toHaveLength(1);
  });

  it("the last clicked template was turned off meanwhile: its unedited text is still replaced, not kept as their words", async () => {
    const { deps, store, slack, flush } = setup();
    store.values[0]!.isActive = false;
    await handleInteraction(
      deps,
      click(button(growth!), { message: teamwork!.templateText, messageBlock: "message_1" }, { source: "modal", templateId: teamwork!.id, rev: 1 }),
    );
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_2")!.element!.initial_value).toBe(growth!.templateText);
    // A turned-off template is still never offered as a button.
    expect(block(view, "templates")!.elements!.some((e) => e.value === teamwork!.id)).toBe(false);
  });

  it("the points field is rebuilt from the server: giving off means no points field and no giving line", async () => {
    const { deps, store, slack, flush } = setup();
    // Gil is in the directory once a kudos syncs him.
    await handleSlashCommand(deps, slashParams("<@U0ALICE> warming up"));
    await flush();
    const gil = store.people.find((p) => p.slackUserId === "U0GIVER")!;
    await store.savePersonGiving({ personId: gil.id, canGive: false, allowance: null, resetPeriod: null });

    // The payload still has a points answer (an old form): it isn't trusted.
    await handleInteraction(deps, click(button(teamwork!), { users: ["U0ALICE"], message: "", points: "50" }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "points")).toBeUndefined();
    expect(JSON.stringify(view)).not.toMatch(/points left to give|Points for each person/);
    expect(block(view, "message_1")).toBeDefined();
  });

  it("the points picker uses today's allowance: an amount they can no longer afford falls back to no points", async () => {
    const { deps, slack, flush } = setup();
    await handleSlashCommand(deps, slashParams("<@U0BOB> +50 thanks"));
    await handleSlashCommand(deps, slashParams("<@U0CARA> +25 thanks"));
    await flush();
    await handleInteraction(deps, click(button(teamwork!), { users: ["U0ALICE"], message: "", points: "50" }));
    await flush();
    const points = block(slack.updatedViews[0]!.view, "points")!;
    expect(points.hint!.text).toMatch(/^You have 25 of 100 points left/);
    expect(points.element!.options!.map((o) => o.value)).toEqual(["0", "10", "25"]);
    expect(points.element!.initial_option!.value).toBe("0");
  });

  it("points off for the company: the form has no points field after a click either", async () => {
    const { deps, store, slack, flush } = setup();
    store.settings.pointsEnabled = false;
    await handleInteraction(deps, click(button(teamwork!), { users: ["U0ALICE"], message: "" }));
    await flush();
    expect(block(slack.updatedViews[0]!.view, "points")).toBeUndefined();
  });

  it("hash_conflict (the form changed meanwhile): the update is dropped quietly", async () => {
    const { deps, slack, flush } = setup();
    slack.failUpdatesWith = "hash_conflict";
    const res = await handleInteraction(deps, click(button(teamwork!), { message: "" }));
    expect(res.status).toBe(200);
    await expect(flush()).resolves.toBeUndefined();
    expect(slack.updatedViews).toHaveLength(0);
  });

  it("other Slack errors aren't hidden (the deferred task fails and is logged in production)", async () => {
    const { deps, slack, flush } = setup();
    slack.failUpdatesWith = "view_not_found";
    await handleInteraction(deps, click(button(teamwork!), { message: "" }));
    await expect(flush()).rejects.toThrow("views.update failed: view_not_found");
  });

  it("clicks outside the kudos form, or not on a template, do nothing", async () => {
    const { deps, slack, flush } = setup();
    const other = click(button(teamwork!), { message: "" }, { source: "modal" }, { callback_id: "some_other_modal" });
    expect((await handleInteraction(deps, other)).status).toBe(200);
    const notTemplate = click({ action_id: "something_else", block_id: "elsewhere", value: "x" }, { message: "" });
    expect((await handleInteraction(deps, notTemplate)).status).toBe(200);
    await flush();
    expect(slack.updatedViews).toHaveLength(0);
    expect(clickedTemplateId({ action_id: "template:abc", block_id: "other", value: "abc" })).toBeNull();
    expect(clickedTemplateId({ action_id: "template:abc", block_id: "templates", value: "abc" })).toBe("abc");
  });

  it("works from the message shortcut's form too (it opens with the buttons)", async () => {
    const { deps, slack } = setup();
    await handleInteraction(deps, {
      type: "message_action",
      callback_id: MESSAGE_SHORTCUT_CALLBACK_ID,
      trigger_id: "t",
      user: { id: "U0GIVER" },
      channel: { id: "C0GENERAL" },
      message: { user: "U0CARA", ts: "1.2" },
    });
    expect(block(slack.openedViews[0]!.view, "templates")!.elements).toHaveLength(5);
  });
});

describe("readKudosModal", () => {
  const view = (values: Record<string, unknown>, metadata: Record<string, unknown>) =>
    ({ private_metadata: JSON.stringify(metadata), state: { values } }) as unknown as KudosModalView;

  it("reads the message from the latest message_<n> block and returns the template id", () => {
    const answers = readKudosModal(
      view(
        { recipients: { value: { selected_users: ["U0ALICE"] } }, message_2: { value: { value: "Latest" } }, points: { value: { selected_option: { value: "10" } } } },
        { source: "modal", templateId: growth!.id, rev: 2 },
      ),
    );
    expect(answers).toEqual({
      metadata: { source: "modal", templateId: growth!.id, rev: 2 },
      recipientSlackIds: ["U0ALICE"],
      templateId: growth!.id,
      message: "Latest",
      messageBlockId: "message_2",
      points: 10,
      typedPoints: null,
      // No Type dropdown in this form: no card.
      typeId: null,
    });
  });

  it("without a matching rev it takes the highest message_<n> there is; a form never clicked uses `message`", () => {
    expect(readKudosModal(view({ message_1: { value: { value: "one" } }, message_3: { value: { value: "three" } } }, { source: "modal" }))).toMatchObject({
      message: "three",
      messageBlockId: "message_3",
      templateId: null,
    });
    expect(readKudosModal(view({ message: { value: { value: "plain" } } }, { source: "modal" }))).toMatchObject({ message: "plain", messageBlockId: "message" });
  });

  it("ignores junk metadata (wrong types, unknown keys)", () => {
    const answers = readKudosModal(view({ message: { value: { value: "x" } } }, { source: "modal", templateId: 5, rev: "7", extra: "no" }));
    expect(answers.metadata).toEqual({ source: "modal" });
    expect(answers.templateId).toBeNull();
    expect(readKudosModal({ private_metadata: "{not json", state: {} }).metadata).toEqual({ source: "modal" });
  });
});

describe("sending the form after a template click", () => {
  const submit = (message: string, metadata: Record<string, unknown>, messageBlock = "message_1") => ({
    type: "view_submission",
    user: { id: "U0GIVER" },
    view: {
      id: `V0SUBMIT-${Math.random()}`,
      callback_id: KUDOS_MODAL_CALLBACK_ID,
      private_metadata: JSON.stringify(metadata),
      state: { values: { recipients: { value: { selected_users: ["U0ALICE"] } }, [messageBlock]: { value: { value: message } } } },
    },
  });

  it("saves what's in the box (edited) with the last clicked template id; the card shows only the message", async () => {
    const { deps, store, slack, flush } = setup();
    const edited = teamwork!.templateText.replace("___", "the migration");
    const res = await handleInteraction(deps, submit(edited, { source: "modal", templateId: teamwork!.id, rev: 1 }));
    expect(res.status).toBe(200);
    await flush();
    expect(store.kudos).toHaveLength(1);
    expect(store.kudos[0]).toMatchObject({ templateId: teamwork!.id, message: edited, source: "modal" });
    const card = JSON.stringify(slack.postsTo(KUDOS_CHANNEL)[0]);
    expect(card).toContain("the migration");
    expect(card).not.toContain("*Teamwork*");
  });

  it("a message error points at the current message block", async () => {
    const { deps, store } = setup();
    const res = await handleInteraction(deps, submit("   ", { source: "modal", templateId: teamwork!.id, rev: 2 }, "message_2"));
    expect(await res.json()).toEqual({ response_action: "errors", errors: { message_2: "Add a short message about what they did." } });
    expect(store.kudos).toHaveLength(0);
  });

  it("the template was deleted before sending: the kudos goes without it", async () => {
    const { deps, store, flush } = setup();
    await store.deleteTemplate(teamwork!.id);
    await handleInteraction(deps, submit("Thanks!", { source: "modal", templateId: teamwork!.id, rev: 1 }));
    await flush();
    expect(store.kudos[0]).toMatchObject({ templateId: null, message: "Thanks!" });
  });

  it("the template is deleted between the checks and the save: the kudos is saved without it (with or without points)", async () => {
    for (const points of [0, 25]) {
      const { deps, store } = setup();
      const prepared = await prepareKudos(deps, {
        giverSlackId: "U0GIVER",
        recipientSlackIds: ["U0ALICE"],
        templateId: teamwork!.id,
        message: "Thanks!",
        source: "modal",
        contextPermalink: null,
        pointsBySlackId: { U0ALICE: points },
        slackRequestKey: `V0RACE-${points}`,
      });
      if (!prepared.ok) throw new Error(prepared.error);
      expect(prepared.templateId).toBe(teamwork!.id);
      await store.deleteTemplate(teamwork!.id);
      const saved = await saveKudos(deps, prepared);
      expect(saved).toMatchObject({ created: true, templateId: null, message: "Thanks!" });
      expect(store.kudos).toHaveLength(1);
      expect(store.ledger.filter((e) => e.kind === "give").reduce((n, e) => n + e.amount, 0)).toBe(points);
    }
  });

  it("sending the same form twice still makes one kudos (create_kudos_once, keyed by the view id)", async () => {
    const { deps, store, flush } = setup();
    const payload = submit("Thanks!", { source: "modal", templateId: teamwork!.id, rev: 1 });
    await handleInteraction(deps, payload);
    await handleInteraction(deps, payload);
    await flush();
    expect(store.kudos).toHaveLength(1);
  });
});
