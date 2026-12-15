import { describe, expect, it } from "vitest";
import { OVER_MAX_POINTS_TEXT, POINTS_FORMAT_TEXT } from "@/lib/points/math";
import type { Block } from "@/lib/slack/client";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID, MESSAGE_SHORTCUT_CALLBACK_ID } from "@/lib/slack/ids";
import { CUSTOM_POINTS_LABEL, kudosModal, type ModalPoints } from "@/lib/slack/views";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";

type Deps = ReturnType<typeof setup>["deps"];
type Store = ReturnType<typeof setup>["store"];
type Slack = ReturnType<typeof setup>["slack"];
type Ephemeral = { response_type: string; text: string };
interface ViewBlock {
  type: string;
  block_id?: string;
  dispatch_action?: boolean;
  label?: { text: string };
  hint?: { text: string };
  elements?: { type: string; text: string }[];
  element?: {
    type: string;
    is_decimal_allowed?: boolean;
    min_value?: string;
    initial_value?: string;
    initial_users?: string[];
    initial_option?: { value: string; text: { text: string } };
    options?: { value: string; text: { text: string } }[];
    dispatch_action_config?: { trigger_actions_on: string[] };
  };
}
type View = { blocks: ViewBlock[]; private_metadata: string };

const blocksOf = (view: Block) => (view as unknown as View).blocks;
const block = (view: Block, id: string) => blocksOf(view).find((b) => b.block_id === id);
const lineOf = (view: Block) => block(view, "points_value")?.elements?.[0]?.text ?? null;
const send = async (deps: Deps, text: string, user = "U0GIVER") => (await (await handleSlashCommand(deps, slashParams(text, user))).json()) as Ephemeral;
const personId = (store: Store, slackId: string) => store.people.find((p) => p.slackUserId === slackId)!.id;
const given = (store: Store, slackId = "U0GIVER") =>
  store.ledger.filter((e) => e.kind === "give" && e.giverId === personId(store, slackId)).map((e) => e.amount);

/** Everyone is in the directory (a plain kudos syncs everyone involved). */
async function withPeople() {
  const s = setup();
  await send(s.deps, "<@U0ALICE> <@U0BOB> <@U0CARA> warming up");
  await s.flush();
  s.slack.posted.length = 0;
  s.store.kudos.length = 0;
  s.store.settings.dollarsPerPoint = 0.1;
  return s;
}
const setRole = (store: Store, role: "member" | "admin" | "super_admin", slackId = "U0GIVER") => store.setRole(personId(store, slackId), role);

async function openForm(deps: Deps, slack: Slack) {
  await handleInteraction(deps, { type: "message_action", callback_id: MESSAGE_SHORTCUT_CALLBACK_ID, trigger_id: "t", user: { id: "U0GIVER" }, channel: { id: "C0X" }, message: { user: "U0ALICE", ts: "1.2" } });
  return slack.openedViews.at(-1)!.view;
}

let counter = 0;
interface FormState {
  users?: string[];
  message?: string;
  messageBlock?: string;
  preset?: string | null;
  typed?: string | null;
}
function values(state: FormState) {
  const v: Record<string, Record<string, unknown>> = {
    recipients: { value: { type: "multi_users_select", selected_users: state.users ?? ["U0ALICE"] } },
    [state.messageBlock ?? "message"]: { value: { type: "plain_text_input", value: state.message ?? "great work" } },
  };
  if (state.preset !== undefined) v.points = { value: { type: "static_select", selected_option: state.preset === null ? null : { value: state.preset } } };
  if (state.typed !== undefined) v.points_custom = { value: { type: "number_input", value: state.typed } };
  return v;
}
function submission(state: FormState, metadata: Record<string, unknown> = { source: "modal" }) {
  return {
    type: "view_submission",
    user: { id: "U0GIVER" },
    view: { id: `V-give-${(counter += 1)}`, callback_id: KUDOS_MODAL_CALLBACK_ID, private_metadata: JSON.stringify(metadata), state: { values: values(state) } },
  };
}
async function submit(deps: Deps, state: FormState) {
  const res = await handleInteraction(deps, submission(state) as unknown as Parameters<typeof handleInteraction>[1]);
  const body = await res.text();
  return body ? (JSON.parse(body) as { response_action?: string; errors?: Record<string, string> }) : null;
}
function change(blockId: string, state: FormState, metadata: Record<string, unknown> = { source: "modal" }) {
  return {
    type: "block_actions",
    user: { id: "U0GIVER" },
    view: { id: "V0FORM", hash: "h1", callback_id: KUDOS_MODAL_CALLBACK_ID, private_metadata: JSON.stringify(metadata), state: { values: values(state) } },
    actions: [{ block_id: blockId, action_id: "value", type: blockId === "points_custom" ? "number_input" : blockId === "points" ? "static_select" : "multi_users_select" }],
  } as unknown as Parameters<typeof handleInteraction>[1];
}

const superPoints: ModalPoints = { options: [0, 10, 25, 50], unlimited: true, remaining: 0, allowance: 100, resetsOn: null, dollarsPerPoint: 0.1 };
const memberPoints: ModalPoints = { options: [0, 10, 25, 50], remaining: 100, allowance: 100, resetsOn: null, dollarsPerPoint: 0.1 };

describe("the form: super admins get a typed amount and the gift card line; members and admins don't", () => {
  it("a super admin: presets with dollars, “Or type any amount” (whole numbers from 1), the rate line, live redraws", async () => {
    const { deps, store, slack } = await withPeople();
    await setRole(store, "super_admin");
    const view = await openForm(deps, slack);
    const ids = blocksOf(view).map((b) => b.block_id);
    expect(ids.slice(ids.indexOf("points"), ids.indexOf("points") + 3)).toEqual(["points", "points_custom", "points_value"]);
    const picker = block(view, "points")!;
    expect(picker.element!.options!.map((o) => o.text.text)).toEqual(["No points", "+10 points ($1.00)", "+25 points ($2.50)", "+50 points ($5.00)"]);
    expect(picker.dispatch_action).toBe(true);
    const typed = block(view, "points_custom")!;
    expect(typed.label!.text).toBe(CUSTOM_POINTS_LABEL);
    expect(typed).toMatchObject({ type: "input", optional: true, dispatch_action: true });
    expect(typed.element).toMatchObject({ type: "number_input", is_decimal_allowed: false, min_value: "1", dispatch_action_config: { trigger_actions_on: ["on_enter_pressed"] } });
    expect(typed.element!.initial_value).toBeUndefined();
    expect(typed.hint!.text).toBe("Up to 100,000 for each person. If you fill in both, this one counts. Press Enter to see what it's worth.");
    // Nothing chosen yet: just the rate.
    expect(lineOf(view)).toBe("10 points = $1 in gift cards.");
    expect(block(view, "recipients")!.dispatch_action).toBe(true);
  });

  it("members and regular admins: unchanged (no typed field, no line, no dollar labels, no redraws)", async () => {
    for (const role of ["member", "admin"] as const) {
      const { deps, store, slack } = await withPeople();
      await setRole(store, role);
      const view = await openForm(deps, slack);
      expect(block(view, "points_custom"), role).toBeUndefined();
      expect(block(view, "points_value"), role).toBeUndefined();
      expect(block(view, "points")!.element!.options!.map((o) => o.text.text), role).toEqual(["No points", "+10 points", "+25 points", "+50 points"]);
      // Only the Kudos type dropdown redraws the form (its message and card); nothing about points does.
      expect(blocksOf(view).filter((b) => b.dispatch_action).map((b) => b.block_id), role).toEqual(["card_type"]);
    }
  });

  it("the line has the chosen or typed amount × the number of people", () => {
    const view = (initial: Parameters<typeof kudosModal>[1]) => kudosModal({ source: "modal" }, initial, superPoints);
    expect(lineOf(view({ recipientSlackIds: ["U0ALICE"], points: 50 }))).toBe("1 person × 50 points = 50 points = $5.00 in gift cards (10 points = $1).");
    expect(lineOf(view({ points: 50 }))).toBe("50 points = $5.00 in gift cards (10 points = $1).");
    expect(lineOf(view({ recipientSlackIds: ["U0ALICE", "U0BOB", "U0CARA"], points: 50 }))).toBe(
      "3 people × 50 points = 150 points = $15.00 in gift cards (10 points = $1).",
    );
    // Typed wins over the preset.
    expect(lineOf(view({ recipientSlackIds: ["U0ALICE", "U0BOB"], points: 50, typedPoints: "37" }))).toBe(
      "2 people × 37 points = 74 points = $7.40 in gift cards (10 points = $1).",
    );
    // A typed amount that isn't valid: just the rate.
    expect(lineOf(view({ recipientSlackIds: ["U0ALICE"], points: 50, typedPoints: "0" }))).toBe("10 points = $1 in gift cards.");
    // An odd point value.
    expect(lineOf(kudosModal({ source: "modal" }, { recipientSlackIds: ["U0ALICE"], typedPoints: "37" }, { ...superPoints, dollarsPerPoint: 0.025 }))).toBe(
      "1 person × 37 points = 37 points = $0.92 in gift cards (40 points = $1).",
    );
    // The line counts at most the 10 people the picker keeps.
    const eleven = Array.from({ length: 11 }, (_, i) => `U${i}`);
    expect(lineOf(view({ recipientSlackIds: eleven, points: 50 }))).toBe("10 people × 50 points = 500 points = $50.00 in gift cards (10 points = $1).");
    // A non-preset amount handed to the form (e.g. `/kudos @a +37` with no message) goes in the typed box.
    const handed = view({ recipientSlackIds: ["U0ALICE"], points: 37 });
    expect(block(handed, "points_custom")!.element!.initial_value).toBe("37");
    expect(block(handed, "points")!.element!.initial_option!.value).toBe("0");
  });

  it("no point value set: the typed field stays, but no dollar line, no dollar labels and no redraws", () => {
    const view = kudosModal({ source: "modal" }, { recipientSlackIds: ["U0ALICE"], points: 50 }, { ...superPoints, dollarsPerPoint: 0 });
    expect(block(view, "points_custom")).toBeDefined();
    expect(block(view, "points_custom")!.hint!.text).toBe("Up to 100,000 for each person. If you fill in both, this one counts.");
    expect(block(view, "points_value")).toBeUndefined();
    expect(block(view, "points")!.element!.options!.map((o) => o.text.text)).toEqual(["No points", "+10 points", "+25 points", "+50 points"]);
    expect(blocksOf(view).some((b) => b.dispatch_action)).toBe(false);
    // A member's form never shows dollars, even with a point value.
    expect(block(kudosModal({ source: "modal" }, {}, memberPoints), "points_value")).toBeUndefined();
  });
});

describe("sending the form", () => {
  it("a super admin's typed amount is saved for each person, posted, DMed and counted like a preset", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    expect(await submit(deps, { users: ["U0ALICE", "U0BOB"], typed: "37" })).toBeNull();
    await flush();
    expect(given(store)).toEqual([37, 37]);
    expect(store.ledger.filter((e) => e.kind === "give" && e.personId === personId(store, "U0ALICE")).map((e) => e.amount)).toEqual([37]);
    expect(slack.posted.find((m) => m.channel === KUDOS_CHANNEL)).toBeDefined();
    const dm = slack.posted.find((m) => m.channel === "U0ALICE")!;
    expect(dm.text).toContain("with 37 points");
    expect(await send(deps, "balance", "U0ALICE")).toMatchObject({ text: expect.stringContaining("37") });
  });

  it("typed beats the preset", async () => {
    const { deps, store, flush } = await withPeople();
    await setRole(store, "super_admin");
    expect(await submit(deps, { preset: "50", typed: "1500" })).toBeNull();
    await flush();
    expect(given(store)).toEqual([1500]);
  });

  it("bad typed values get an inline error on the typed box, and nothing is written", async () => {
    const { deps, store } = await withPeople();
    await setRole(store, "super_admin");
    for (const bad of ["0", "-5", "1.5", "abc"]) {
      expect(await submit(deps, { preset: "10", typed: bad }), bad).toEqual({
        response_action: "errors",
        errors: { points_custom: "Enter a whole number of points, 1 or more." },
      });
    }
    expect(await submit(deps, { typed: "100001" })).toEqual({ response_action: "errors", errors: { points_custom: "You can give up to 100,000 points per person." } });
    expect(store.kudos).toHaveLength(0);
    expect(given(store)).toEqual([]);
  });

  it("a member or admin with a forged non-preset amount (typed box or picker) is refused, with nothing written", async () => {
    for (const role of ["member", "admin"] as const) {
      const { deps, store, flush } = await withPeople();
      await setRole(store, role);
      expect(await submit(deps, { typed: "37" }), role).toEqual({ response_action: "errors", errors: { points_custom: "Points can be 10, 25 or 50 per person." } });
      expect(await submit(deps, { preset: "37" }), role).toEqual({ response_action: "errors", errors: { points: "Points can be 10, 25 or 50 per person." } });
      await flush();
      expect(store.kudos, role).toHaveLength(0);
      expect(given(store), role).toEqual([]);
      // Their presets still work.
      expect(await submit(deps, { preset: "25" }), role).toBeNull();
      await flush();
      expect(given(store), role).toEqual([25]);
    }
  });

  it("a refusal goes on a block the submitted view has: a typed amount in a view without the typed box is reported on the picker", async () => {
    const { deps, store } = await withPeople();
    const forged = submission({ typed: "37", preset: "0" }) as unknown as { view: Record<string, unknown> };
    forged.view.blocks = [{ block_id: "recipients" }, { block_id: "message" }, { block_id: "points" }];
    const res = await handleInteraction(deps, forged as unknown as Parameters<typeof handleInteraction>[1]);
    expect(await res.json()).toEqual({ response_action: "errors", errors: { points: "Points can be 10, 25 or 50 per person." } });
    forged.view.id = "V-forged-2";
    (forged.view.state as { values: Record<string, unknown> }).values.points_custom = { value: { type: "number_input", value: "0" } };
    const bad = await handleInteraction(deps, forged as unknown as Parameters<typeof handleInteraction>[1]);
    expect(await bad.json()).toEqual({ response_action: "errors", errors: { points: "Enter a whole number of points, 1 or more." } });
    expect(store.kudos).toHaveLength(0);
  });

  it("the server decides from the role now, not the form: a super admin demoted with the form open is refused", async () => {
    const { deps, store, slack } = await withPeople();
    await setRole(store, "super_admin");
    expect(block(await openForm(deps, slack), "points_custom")).toBeDefined();
    await setRole(store, "member");
    expect(await submit(deps, { typed: "37" })).toEqual({ response_action: "errors", errors: { points_custom: "Points can be 10, 25 or 50 per person." } });
    expect(store.kudos).toHaveLength(0);
  });

  it("a typed amount from a member or admin is refused even when it equals a preset (the typed box is for super admins)", async () => {
    for (const role of ["member", "admin"] as const) {
      const { deps, store, flush } = await withPeople();
      await setRole(store, role);
      expect(await submit(deps, { typed: "25" }), role).toEqual({ response_action: "errors", errors: { points_custom: "Points can be 10, 25 or 50 per person." } });
      await flush();
      expect(store.kudos, role).toHaveLength(0);
    }
  });

  it("a member with points switched off who forges a non-preset amount is refused too (not sent without points)", async () => {
    const { deps, store } = await withPeople();
    await store.savePersonGiving({ personId: personId(store, "U0GIVER"), canGive: false, allowance: null, resetPeriod: null });
    expect(await submit(deps, { typed: "37" })).toEqual({ response_action: "errors", errors: { points_custom: "Points can be 10, 25 or 50 per person." } });
    expect(store.kudos).toHaveLength(0);
  });
});

describe("keeping the gift card line current (block_actions → views.update)", () => {
  it("a typed amount (Enter): answered at once, then redrawn with the line; recipients, message, template and amounts kept", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    const template = (await store.listTemplates())[0]!;
    const metadata = { source: "message_shortcut", contextChannelId: "C0GENERAL", contextMessageTs: "1700000000.000100", templateId: template.id, rev: 2 };
    const res = await handleInteraction(
      deps,
      change("points_custom", { users: ["U0ALICE", "U0BOB"], message: "Shipped the launch", messageBlock: "message_2", preset: "10", typed: "37" }, metadata),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(slack.updatedViews).toHaveLength(0);
    await flush();

    expect(slack.updatedViews).toHaveLength(1);
    const { viewId, hash, view } = slack.updatedViews[0]!;
    expect([viewId, hash]).toEqual(["V0FORM", "h1"]);
    expect(lineOf(view)).toBe("2 people × 37 points = 74 points = $7.40 in gift cards (10 points = $1).");
    // Every input keeps its block id (so Slack keeps what's in it) and what they entered.
    expect(block(view, "recipients")!.element!.initial_users).toEqual(["U0ALICE", "U0BOB"]);
    expect(block(view, "message")).toBeUndefined();
    expect(block(view, "message_2")!.element!.initial_value).toBe("Shipped the launch");
    expect(block(view, "points")!.element!.initial_option!.value).toBe("10");
    expect(block(view, "points_custom")!.element!.initial_value).toBe("37");
    expect(JSON.parse((view as unknown as View).private_metadata)).toEqual(metadata);
    expect(slack.posted).toHaveLength(0);
    expect(store.kudos).toHaveLength(0);
  });

  it("a preset picked or the people changed: the line follows", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    await handleInteraction(deps, change("points", { users: ["U0ALICE"], preset: "25" }));
    await handleInteraction(deps, change("recipients", { users: ["U0ALICE", "U0BOB", "U0CARA"], preset: "25" }));
    await handleInteraction(deps, change("points", { users: ["U0ALICE"], preset: "0" }));
    await flush();
    expect(slack.updatedViews.map((u) => lineOf(u.view))).toEqual([
      "1 person × 25 points = 25 points = $2.50 in gift cards (10 points = $1).",
      "3 people × 25 points = 75 points = $7.50 in gift cards (10 points = $1).",
      "10 points = $1 in gift cards.",
    ]);
  });

  it("the points are re-read on the server: a redraw for someone who is no longer a super admin has no typed field or line", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "member");
    await handleInteraction(deps, change("points_custom", { typed: "37" }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "points_custom")).toBeUndefined();
    expect(block(view, "points_value")).toBeUndefined();
  });

  it("a redraw whose hash is stale (the form changed meanwhile) is dropped, never sent without the hash (it could undo a template)", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    slack.staleHashes.add("h1");
    await handleInteraction(deps, change("points", { preset: "25" }));
    await expect(flush()).resolves.toBeUndefined();
    expect(slack.updatedViews).toHaveLength(0);
  });

  it("any other Slack error is not swallowed", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    slack.failUpdatesWith = "not_found";
    await handleInteraction(deps, change("points", { preset: "25" }));
    await expect(flush()).rejects.toThrow(/not_found/);
  });

  it("picking a kudos type keeps a super admin's typed amount and shows the line", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    const type = (await store.listKudosTypes())[0]!;
    await handleInteraction(deps, {
      ...change("card_type", { users: ["U0ALICE"], message: "", typed: "37" }),
      actions: [{ block_id: "card_type", action_id: "value", type: "static_select", selected_option: { value: type.id } }],
    } as unknown as Parameters<typeof handleInteraction>[1]);
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_1")!.element!.initial_value).toBe(type.messages[0]!.body);
    expect(block(view, "points_custom")!.element!.initial_value).toBe("37");
    expect(lineOf(view)).toBe("1 person × 37 points = 37 points = $3.70 in gift cards (10 points = $1).");
  });
});

describe("/kudos text with a custom number", () => {
  it("a super admin: any +N up to the limit is points", async () => {
    const { deps, store, flush } = await withPeople();
    await setRole(store, "super_admin");
    expect((await send(deps, "<@U0ALICE> +37 thanks for the demo")).text).toMatch(/^:tada: Kudos sent to <@U0ALICE> with 37 points!/);
    expect((await send(deps, "<@U0ALICE> +1500 <@U0BOB> +3 thanks")).text).toMatch(/with 1,503 points in all!/);
    expect((await send(deps, "<@U0ALICE> +100001 thanks")).text).toBe("You can give up to 100,000 points per person.");
    await flush();
    expect(given(store).sort((a, b) => a - b)).toEqual([3, 37, 1500]);
    expect(store.kudos.find((k) => k.message.includes("demo"))!.message).toBe("thanks for the demo");
  });

  it("a super admin's amount past the limit is refused, however many digits, and with or without a message (nothing is opened or saved)", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    for (const text of ["<@U0ALICE> +1000000 thanks", "<@U0ALICE> +99999999999999999999999 pts thanks", "<@U0ALICE> +100001", "<@U0ALICE> <@U0BOB> +1000000"]) {
      expect((await send(deps, text)).text, text).toBe("You can give up to 100,000 points per person.");
    }
    await flush();
    expect(slack.openedViews).toHaveLength(0);
    expect(store.kudos).toHaveLength(0);
    expect(given(store)).toEqual([]);
  });

  it("a super admin's thousands separators are read: +1,500 is 1,500 points and +100,001 is over the limit (never 100 points)", async () => {
    const { deps, store, flush } = await withPeople();
    await setRole(store, "super_admin");
    expect((await send(deps, "<@U0ALICE> +100,001 thanks")).text).toBe("You can give up to 100,000 points per person.");
    expect((await send(deps, "<@U0ALICE> +1,500 <@U0BOB> +25, thanks")).text).toMatch(/with 1,525 points in all!/);
    await flush();
    expect(given(store).sort((a, b) => a - b)).toEqual([25, 1500]);
    expect(store.kudos.at(-1)!.message).toBe("thanks");
  });

  it("a super admin's badly placed comma is refused with a reason, never read as a smaller amount", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    for (const text of ["<@U0ALICE> +1,5000 thanks", "<@U0ALICE> +15,00 thanks", "<@U0ALICE> +100,0000", "<@U0ALICE> +1000,000 thanks", "<@U0ALICE> +10,000,0000 thanks"]) {
      expect((await send(deps, text)).text, text).toBe("Write the points as a whole number, like +1500 or +1,500.");
    }
    // Punctuation straight after the number keeps today's rule (the +N is message text), never a smaller amount.
    expect((await send(deps, "<@U0ALICE> +1,500. thanks")).text).toMatch(/^:tada: Kudos sent to <@U0ALICE>! /);
    await flush();
    expect(slack.openedViews).toHaveLength(0);
    expect(given(store)).toEqual([]);
    expect(store.kudos.map((k) => k.message)).toEqual(["+1,500. thanks"]);
  });

  it("the +1,,500 fix: doubled or misplaced commas get the format reply (nothing saved); good amounts still work", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    for (const bad of ["+1,,500", "+1,,", "+,1500", "+1,5000", "+15,00", "+1,500,,000"]) {
      for (const text of [`<@U0ALICE> ${bad} thanks`, `<@U0ALICE> ${bad}`]) {
        expect((await send(deps, text)).text, text).toBe(POINTS_FORMAT_TEXT);
      }
    }
    await flush();
    expect(slack.openedViews).toHaveLength(0);
    expect(store.kudos).toHaveLength(0);
    expect(given(store)).toEqual([]);
    expect((await send(deps, "<@U0ALICE> +1,000,000 thanks")).text).toBe(OVER_MAX_POINTS_TEXT);
    for (const [text, points] of [
      ["<@U0ALICE> +1,500 thanks", 1500],
      ["<@U0ALICE> +1500 thanks", 1500],
      ["<@U0ALICE> +100,000 thanks", 100000],
      ["<@U0ALICE> +25, thanks", 25],
      ["<@U0ALICE> +1,500, great job", 1500],
      ["<@U0ALICE> +1,500 pts thanks", 1500],
    ] as const) {
      expect((await send(deps, text)).text, text).toMatch(new RegExp(`^:tada: Kudos sent to <@U0ALICE> with ${points.toLocaleString("en-US")} points!`));
    }
    await flush();
    expect(given(store).sort((a, b) => a - b)).toEqual([25, 1500, 1500, 1500, 1500, 100000]);
    expect(store.kudos.find((k) => k.message === "great job")).toBeDefined();
  });

  it("a super admin with just people and +N opens the form with the amount typed in", async () => {
    const { deps, store, slack } = await withPeople();
    await setRole(store, "super_admin");
    expect((await handleSlashCommand(deps, slashParams("<@U0ALICE> <@U0BOB> +37"))).status).toBe(200);
    const view = slack.openedViews.at(-1)!.view;
    expect(block(view, "points_custom")!.element!.initial_value).toBe("37");
    expect(lineOf(view)).toBe("2 people × 37 points = 74 points = $7.40 in gift cards (10 points = $1).");
  });

  it("a member: today's behaviour (a bare +37 is message text; +37 pts is refused)", async () => {
    const { deps, store, flush } = await withPeople();
    expect((await send(deps, "<@U0ALICE> +37 thanks")).text).toMatch(/^:tada: Kudos sent to <@U0ALICE>! /);
    expect((await send(deps, "<@U0ALICE> +37 pts thanks")).text).toBe("Points can be 10, 25 or 50 per person.");
    await flush();
    expect(given(store)).toEqual([]);
    expect(store.kudos.at(-1)!.message).toBe("+37 thanks");
    // A member's explicit +N pts past the limit gets the preset refusal, not the super admin limit.
    expect((await send(deps, "<@U0ALICE> +100001 pts thanks")).text).toBe("Points can be 10, 25 or 50 per person.");
    // A member's long +N is still message text, as before.
    expect((await send(deps, "<@U0ALICE> +1234567 for the demo")).text).toMatch(/^:tada: Kudos sent to <@U0ALICE>! /);
    await flush();
    expect(store.kudos.at(-1)!.message).toBe("+1234567 for the demo");
    expect(given(store)).toEqual([]);
  });
});
