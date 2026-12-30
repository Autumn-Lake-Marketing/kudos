import { describe, expect, it } from "vitest";
import { OVER_MAX_POINTS_TEXT, POINTS_FORMAT_TEXT } from "@/lib/points/math";
import type { Block } from "@/lib/slack/client";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID, MESSAGE_SHORTCUT_CALLBACK_ID } from "@/lib/slack/ids";
import { kudosModal, type ModalPoints } from "@/lib/slack/views";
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
    min_query_length?: number;
    placeholder?: { text: string };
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
  // The presets (an external_select); `typed` is a super admin's custom amount box under them.
  if (state.preset !== undefined) v.points = { value: { type: "external_select", selected_option: state.preset === null ? null : { value: state.preset } } };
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
    actions: [{ block_id: blockId, action_id: "value", type: blockId === "points_custom" ? "number_input" : blockId === "points" ? "external_select" : "multi_users_select" }],
  } as unknown as Parameters<typeof handleInteraction>[1];
}

const superPoints: ModalPoints = { options: [0, 10, 25, 50], unlimited: true, remaining: 0, allowance: 100, resetsOn: null, dollarsPerPoint: 0.1 };
const memberPoints: ModalPoints = { options: [0, 10, 25, 50], remaining: 100, allowance: 100, resetsOn: null, dollarsPerPoint: 0.1 };

/** No "$", rate or typing wording anywhere in it (regular admins and members never see dollars). */
const noDollars = (view: Block) => !/\$|points = \$|in gift cards|Type an amount|type any amount|custom amount|any whole number/i.test(JSON.stringify(view));

describe("the points fields: super admins have a box for any amount and see dollars; everyone else picks presets, points only", () => {
  it("a super admin: the presets (never marked optional), then a plain number box for any custom amount; the rate in the hint, live redraws", async () => {
    const { deps, store, slack } = await withPeople();
    await setRole(store, "super_admin");
    const view = await openForm(deps, slack);
    const ids = blocksOf(view).map((b) => b.block_id);
    expect(ids.indexOf("points_custom")).toBe(ids.indexOf("points") + 1);
    const field = block(view, "points")!;
    // Slack adds "(optional)" to an optional field's label, which read as if points were optional.
    expect(field).toMatchObject({ type: "input", optional: false, dispatch_action: true, label: { text: "Points for each person: pick a preset" } });
    expect(field.element).toEqual({
      type: "external_select",
      action_id: "value",
      min_query_length: 0,
      placeholder: { type: "plain_text", text: "Pick an amount", emoji: true },
      initial_option: { text: { type: "plain_text", text: "No points", emoji: true }, value: "0" },
    });
    expect(field.hint!.text).toBe("10 points = $1. Unlimited points to give.");
    const custom = block(view, "points_custom")!;
    expect(custom).toMatchObject({ type: "input", optional: true, dispatch_action: true, label: { text: "Or enter any custom amount" } });
    expect(custom.hint!.text).toBe("Points for each person, from 1 to 100,000. Used instead of the preset. Press Enter to see the total.");
    expect(custom.element).toEqual({
      type: "number_input",
      action_id: "value",
      is_decimal_allowed: false,
      min_value: "1",
      placeholder: { type: "plain_text", text: "Any whole number, like 75", emoji: true },
      dispatch_action_config: { trigger_actions_on: ["on_enter_pressed"] },
    });
    // One person picked: no total line yet.
    expect(lineOf(view)).toBeNull();
    expect(block(view, "recipients")!.dispatch_action).toBe(true);
  });

  it("members and regular admins: the same field, 'Pick an amount', their allowance only: no rate, no dollars, no typing", async () => {
    for (const role of ["member", "admin"] as const) {
      const { deps, store, slack } = await withPeople();
      await setRole(store, role);
      const view = await openForm(deps, slack);
      const field = block(view, "points")!;
      expect(field.element!.type, role).toBe("external_select");
      expect(field.element!.placeholder!.text, role).toBe("Pick an amount");
      expect(field.label!.text, role).toBe("Points for each person");
      expect(field.hint!.text, role).toMatch(/^You have 100 of 100 points left to give this month\. /);
      expect(block(view, "points_custom"), role).toBeUndefined();
      expect(lineOf(view), role).toBeNull();
      expect(noDollars(view), role).toBe(true);
      // The people and the amount redraw the total line (and the type its message).
      expect(blocksOf(view).filter((b) => b.dispatch_action).map((b) => b.block_id), role).toEqual(["recipients", "card_type", "points"]);
    }
  });

  it("the amount picked comes back as the field's initial option, labelled the same way the options are", () => {
    const view = (initial: Parameters<typeof kudosModal>[1], points: ModalPoints) => kudosModal({ source: "modal" }, initial, points);
    const initialOf = (v: Block) => block(v, "points")!.element!.initial_option!;
    // A super admin's 5,000 (typed in the menu) round-trips on a redraw; a preset keeps its "+" label.
    expect(initialOf(view({ points: 5000, typedPoints: null }, superPoints))).toEqual({ text: { type: "plain_text", text: "5,000 points ($500.00)", emoji: true }, value: "5000" });
    expect(initialOf(view({ points: 25 }, superPoints))).toEqual({ text: { type: "plain_text", text: "+25 points ($2.50)", emoji: true }, value: "25" });
    // Everyone else: presets they can afford only, points only.
    expect(initialOf(view({ points: 25 }, memberPoints))).toEqual({ text: { type: "plain_text", text: "+25 points", emoji: true }, value: "25" });
    expect(initialOf(view({ points: 5000 }, memberPoints)).value).toBe("0");
    expect(initialOf(view({ points: 50 }, { ...memberPoints, remaining: 25 })).value).toBe("0");
    // Past the limit is never kept.
    expect(initialOf(view({ points: 100_001 }, superPoints)).value).toBe("0");
    // The custom amount stays in its own box, and the preset in its field.
    const both = view({ points: 10, typedPoints: "37" }, superPoints);
    expect(initialOf(both).value).toBe("10");
    expect(block(both, "points_custom")!.element!.initial_value).toBe("37");
    // Nothing that isn't a whole amount goes back in the box (Slack keeps what's typed anyway).
    for (const typed of ["1.5", "0", "abc", "100001"]) expect(block(view({ typedPoints: typed }, superPoints), "points_custom")!.element!.initial_value, typed).toBeUndefined();
    // Nobody else has the box, whatever a form says was typed.
    expect(block(view({ points: 10, typedPoints: "37" }, memberPoints), "points_custom")).toBeUndefined();
    expect(initialOf(view({ points: 10, typedPoints: "37" }, memberPoints)).value).toBe("10");
  });

  it("the total line: two or more people and an amount; dollars only for a super admin", () => {
    const view = (initial: Parameters<typeof kudosModal>[1], points: ModalPoints) => kudosModal({ source: "modal" }, initial, points);
    const three = ["U0ALICE", "U0BOB", "U0CARA"];
    expect(lineOf(view({ recipientSlackIds: three, points: 500 }, superPoints))).toBe("3 people × 500 points = 1,500 points = $150.00 in gift cards (10 points = $1).");
    expect(lineOf(view({ recipientSlackIds: three, points: 10 }, memberPoints))).toBe("3 people × 10 points = 30 points. You'll have 70 left.");
    expect(lineOf(view({ recipientSlackIds: three, points: 50 }, memberPoints))).toBe("3 people × 50 points = 150 points, more than the 100 points you have left.");
    expect(lineOf(view({ recipientSlackIds: ["U0ALICE"], points: 50 }, superPoints))).toBeNull();
    expect(lineOf(view({ recipientSlackIds: three, points: 0 }, superPoints))).toBeNull();
    expect(lineOf(view({ recipientSlackIds: three }, memberPoints))).toBeNull();
    // The custom amount is what counts; with a preset picked too, the line says so (for one person as well).
    expect(lineOf(view({ recipientSlackIds: three, typedPoints: "37" }, superPoints))).toBe("3 people × 37 points = 111 points = $11.10 in gift cards (10 points = $1).");
    expect(lineOf(view({ recipientSlackIds: three, points: 50, typedPoints: "37" }, superPoints))).toBe(
      "Using your custom amount (37 points), not the preset. Clear it to use the preset. 3 people × 37 points = 111 points = $11.10 in gift cards (10 points = $1).",
    );
    expect(lineOf(view({ recipientSlackIds: ["U0ALICE"], points: 50, typedPoints: "1" }, superPoints))).toBe("Using your custom amount (1 point), not the preset. Clear it to use the preset.");
    // A mistake in the box: no total for an amount that won't be sent.
    expect(lineOf(view({ recipientSlackIds: three, points: 50, typedPoints: "100001" }, superPoints))).toBeNull();
    expect(noDollars(view({ recipientSlackIds: three, points: 50 }, memberPoints))).toBe(true);
    // An admin with a point value set still sees points only.
    expect(noDollars(view({ recipientSlackIds: three, points: 25 }, { ...memberPoints, dollarsPerPoint: 0.1 }))).toBe(true);
  });

  it("no point value set: a super admin types and sees points, with no rate and no dollars", async () => {
    const { deps, store, slack } = await withPeople();
    await setRole(store, "super_admin");
    store.settings.dollarsPerPoint = 0;
    const view = await openForm(deps, slack);
    expect(block(view, "points")!.hint!.text).toBe("Unlimited points to give.");
    const line = lineOf(kudosModal({ source: "modal" }, { recipientSlackIds: ["U0ALICE", "U0BOB"], points: 37 }, { ...superPoints, dollarsPerPoint: 0 }));
    expect(line).toBe("2 people × 37 points = 74 points.");
  });
});

describe("sending the form", () => {
  it("a super admin's typed amount (picked from the field) is saved for each person, posted, DMed and counted like a preset", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    expect(await submit(deps, { users: ["U0ALICE", "U0BOB"], preset: "37" })).toBeNull();
    await flush();
    expect(given(store)).toEqual([37, 37]);
    expect(store.ledger.filter((e) => e.kind === "give" && e.personId === personId(store, "U0ALICE")).map((e) => e.amount)).toEqual([37]);
    expect(slack.posted.find((m) => m.channel === KUDOS_CHANNEL)).toBeDefined();
    const dm = slack.posted.find((m) => m.channel === "U0ALICE")!;
    expect(dm.text).toContain("with 37 points");
    expect(await send(deps, "balance", "U0ALICE")).toMatchObject({ text: expect.stringContaining("37") });
  });

  it("a custom amount from the box is saved, and beats a preset picked too", async () => {
    const { deps, store, flush } = await withPeople();
    await setRole(store, "super_admin");
    expect(await submit(deps, { preset: "50", typed: "1500" })).toBeNull();
    await flush();
    expect(given(store)).toEqual([1500]);
  });

  it("a value in the field that isn't a whole amount, or past the limit, is an inline error on the field; nothing is written", async () => {
    const { deps, store } = await withPeople();
    await setRole(store, "super_admin");
    for (const bad of ["-5", "1.5", "abc", "5000abc"]) {
      expect(await submit(deps, { preset: bad }), bad).toEqual({ response_action: "errors", errors: { points: "Enter a whole number of points, 1 or more." } });
    }
    expect(await submit(deps, { preset: "100001" })).toEqual({ response_action: "errors", errors: { points: "You can give up to 100,000 points per person." } });
    expect(store.kudos).toHaveLength(0);
    expect(given(store)).toEqual([]);
  });

  it("a form opened before the box (no points_custom in it): a preset or an amount typed in the menu still sends", async () => {
    const { deps, store, flush } = await withPeople();
    await setRole(store, "super_admin");
    expect(await submit(deps, { preset: "50" })).toBeNull();
    expect(await submit(deps, { preset: "5000" })).toBeNull();
    // An empty box is no custom amount.
    expect(await submit(deps, { preset: "25", typed: null })).toBeNull();
    await flush();
    expect(given(store)).toEqual([50, 5000, 25]);
  });

  it("the custom amount box: bad values get an inline error on that box, and nothing is written", async () => {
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
    expect(await submit(deps, { preset: "37" })).toEqual({ response_action: "errors", errors: { points: "Points can be 10, 25 or 50 per person." } });
    expect(store.kudos).toHaveLength(0);
  });

  it("a custom amount sent by a member or admin is refused even when it equals a preset (it was for super admins)", async () => {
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

describe("keeping the total line current (block_actions → views.update)", () => {
  it("an amount picked: answered at once, then redrawn with the line; recipients, message, type and the amount kept", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    const metadata = { source: "message_shortcut", contextChannelId: "C0GENERAL", contextMessageTs: "1700000000.000100", typeId: "kudos-type-teamwork", msgIx: 0, rev: 2 };
    const res = await handleInteraction(deps, change("points", { users: ["U0ALICE", "U0BOB"], message: "Shipped the launch", messageBlock: "message_2", preset: "37" }, metadata));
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
    expect(block(view, "points")!.element!.initial_option).toEqual({ text: { type: "plain_text", text: "37 points ($3.70)", emoji: true }, value: "37" });
    expect(JSON.parse((view as unknown as View).private_metadata)).toEqual(metadata);
    expect(slack.posted).toHaveLength(0);
    expect(store.kudos).toHaveLength(0);
  });

  it("the people or the amount change: the line follows (a member's in points only)", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    await handleInteraction(deps, change("points", { users: ["U0ALICE"], preset: "25" }));
    await handleInteraction(deps, change("recipients", { users: ["U0ALICE", "U0BOB", "U0CARA"], preset: "25" }));
    await handleInteraction(deps, change("points", { users: ["U0ALICE", "U0BOB"], preset: "0" }));
    // The redraws run after Slack is answered: let them finish before the role changes.
    await flush();
    await setRole(store, "member");
    await handleInteraction(deps, change("recipients", { users: ["U0ALICE", "U0BOB"], preset: "25" }));
    await flush();
    expect(slack.updatedViews.map((u) => lineOf(u.view))).toEqual([null, "3 people × 25 points = 75 points = $7.50 in gift cards (10 points = $1).", null, "2 people × 25 points = 50 points. You'll have 50 left."]);
    expect(noDollars(slack.updatedViews.at(-1)!.view)).toBe(true);
  });

  it("the points are re-read on the server: a redraw for someone who is no longer a super admin offers presets only and drops a typed amount", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "member");
    await handleInteraction(deps, change("points", { users: ["U0ALICE", "U0BOB"], preset: "37" }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "points")!.element!.placeholder!.text).toBe("Pick an amount");
    expect(block(view, "points")!.element!.initial_option!.value).toBe("0");
    expect(block(view, "points_value")).toBeUndefined();
    expect(noDollars(view)).toBe(true);
  });

  it("a custom amount (Enter) redraws the total with it; the box, the preset and everything else stay as they were", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    await handleInteraction(deps, change("points_custom", { users: ["U0ALICE", "U0BOB"], preset: "10", typed: "37" }));
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "points_custom")!.element!.initial_value).toBe("37");
    expect(block(view, "points")!.element!.initial_option!.value).toBe("10");
    expect(lineOf(view)).toBe("Using your custom amount (37 points), not the preset. Clear it to use the preset. 2 people × 37 points = 74 points = $7.40 in gift cards (10 points = $1).");
  });

  it("a redraw whose hash is stale (the form changed meanwhile) is dropped, never sent without the hash (it could undo a type's message)", async () => {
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

  it("picking a kudos type keeps a super admin's amount and the line", async () => {
    const { deps, store, slack, flush } = await withPeople();
    await setRole(store, "super_admin");
    const type = (await store.listKudosTypes())[0]!;
    await handleInteraction(deps, {
      ...change("card_type", { users: ["U0ALICE", "U0BOB"], message: "", preset: "37" }),
      actions: [{ block_id: "card_type", action_id: "value", type: "static_select", selected_option: { value: type.id } }],
    } as unknown as Parameters<typeof handleInteraction>[1]);
    await flush();
    const view = slack.updatedViews[0]!.view;
    expect(block(view, "message_1")!.element!.initial_value).toBe(type.messages[0]!.body);
    expect(block(view, "points")!.element!.initial_option!.value).toBe("37");
    expect(lineOf(view)).toBe("2 people × 37 points = 74 points = $7.40 in gift cards (10 points = $1).");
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

  it("a super admin with just people and +N opens the form with the amount in the custom amount box (a preset in the presets)", async () => {
    const { deps, store, slack } = await withPeople();
    await setRole(store, "super_admin");
    expect((await handleSlashCommand(deps, slashParams("<@U0ALICE> <@U0BOB> +37"))).status).toBe(200);
    const view = slack.openedViews.at(-1)!.view;
    expect(block(view, "points")!.element!.initial_option!.value).toBe("0");
    expect(block(view, "points_custom")!.element!.initial_value).toBe("37");
    expect(lineOf(view)).toBe("2 people × 37 points = 74 points = $7.40 in gift cards (10 points = $1).");
    await handleSlashCommand(deps, slashParams("<@U0ALICE> +25"));
    const preset = slack.openedViews.at(-1)!.view;
    expect(block(preset, "points")!.element!.initial_option!.value).toBe("25");
    expect(block(preset, "points_custom")!.element!.initial_value).toBeUndefined();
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
