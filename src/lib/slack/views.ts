import type { AllowancePeriod, KudosSource, KudosType } from "@/lib/domain/types";
import { MAX_MESSAGE_LENGTH, applyTemplate, capText } from "@/lib/kudos/templates";
import { nextMessageIndex, typeMessages, typeOptionLabel } from "@/lib/kudos/types";
import { centsForPoints, moneyText, rateRuleText } from "@/lib/points/amounts";
import { periodPhrase, UNLIMITED_GIVING_TEXT } from "@/lib/points/giving";
import { isPresetAmount, MAX_POINTS_PER_PERSON, parseTypedPoints } from "@/lib/points/math";
import { formatCalendarDate, type CalendarDate } from "@/lib/time/zoned";
import type { Block } from "./client";
import { KUDOS_MODAL_CALLBACK_ID } from "./ids";

export const MAX_RECIPIENTS = 10;
export { MAX_MESSAGE_LENGTH };

/** Slack's limit for a button's (or an option's) text. */
export const MAX_BUTTON_TEXT = 75;

/** The points picker (presets), a super admin's typed amount under it, and the gift card line. */
export const POINTS_BLOCK_ID = "points";
export const CUSTOM_POINTS_BLOCK_ID = "points_custom";
export const POINTS_VALUE_BLOCK_ID = "points_value";
export const RECIPIENTS_BLOCK_ID = "recipients";
export const CUSTOM_POINTS_LABEL = "Or type any amount";

/** The old template buttons' block (forms opened before this change may still send a click: ignored). */
export const OLD_TEMPLATES_BLOCK_ID = "templates";

/** State carried through the modal (Slack limits private_metadata to 3000 chars). Ids only, never text. */
export interface KudosModalMetadata {
  source: Extract<KudosSource, "modal" | "message_shortcut">;
  /** Message being recognized (message shortcut). */
  contextChannelId?: string;
  contextMessageTs?: string;
  /** Forms opened before kudos types: the template clicked last (read only, never written). */
  templateId?: string;
  /** The type whose message went in the box last (its text is looked up again, never carried)… */
  typeId?: string;
  /** …and which of its messages (Another wording moves on from here). */
  msgIx?: number;
  /**
   * How many times a type's message replaced the box. Slack only puts new text in an input with a
   * new block_id, so the box is `message` at first, then `message_1`, `message_2`, …
   */
  rev?: number;
}

export interface KudosModalInitial {
  recipientSlackIds?: string[];
  message?: string;
  /** Points for each person (a preset; for a super admin, any other amount goes in the typed field). */
  points?: number;
  /** What a super admin typed in "Or type any amount" (kept as typed through a redraw). */
  typedPoints?: string;
  /** The kudos types this giver may pick (none: no Kudos type dropdown). */
  types?: ModalType[];
  /** The type picked (kept through a redraw). */
  typeId?: string | null;
}

/** A kudos type the giver may pick in the form (the server checks again when it's sent). */
export interface ModalType {
  id: string;
  title: string;
  emoji: string;
  /** How many prewritten messages it has (2 or more: an Another wording button). */
  messageCount: number;
}

/** A type as the form offers it. */
export function modalType(type: KudosType): ModalType {
  return { id: type.id, title: type.title, emoji: type.emoji, messageCount: typeMessages(type).length };
}

/** The form's Kudos type dropdown (block `card_type`, kept from the card picker; "No type" = write my own). */
export const CARD_TYPE_BLOCK_ID = "card_type";
export const NO_CARD_VALUE = "none";
export const NO_TYPE_LABEL = "✍️ No type (write my own)";
export const TYPE_HINT = "Picks the card and a ready-to-send message. You can edit it.";
const MAX_TYPE_OPTIONS = 99;

/** "Another wording" (an actions block under the message box, for a type with two or more messages). */
export const TYPE_WORDING_BLOCK_ID = "type_wording";
export const ANOTHER_WORDING_ACTION_ID = "another_wording";

function typeBlock(types: ModalType[], chosen: string | null | undefined): Block[] {
  if (types.length === 0) return [];
  const none = { text: plain(NO_TYPE_LABEL), value: NO_CARD_VALUE };
  const options = [none, ...types.slice(0, MAX_TYPE_OPTIONS).map((t) => ({ text: plain(typeOptionLabel(t)), value: t.id }))];
  const initial = options.find((o) => o.value === chosen) ?? none;
  return [
    {
      type: "input",
      block_id: CARD_TYPE_BLOCK_ID,
      optional: true,
      // Picking one redraws the form with its message and card (views.update after the ack).
      dispatch_action: true,
      label: plain("Kudos type"),
      hint: plain(TYPE_HINT),
      element: { type: "static_select", action_id: "value", options, initial_option: initial },
    },
  ];
}

function wordingBlock(types: ModalType[], chosen: string | null | undefined): Block[] {
  const type = chosen ? types.find((t) => t.id === chosen) : undefined;
  if (!type || type.messageCount < 2) return [];
  return [
    {
      type: "actions",
      block_id: TYPE_WORDING_BLOCK_ID,
      elements: [{ type: "button", action_id: ANOTHER_WORDING_ACTION_ID, text: plain("Another wording"), value: type.id }],
    },
  ];
}

/** The message box's block_id for a revision (0 keeps the original `message`, so open forms still submit). */
export function messageBlockId(rev = 0): string {
  return rev > 0 ? `message_${rev}` : "message";
}

/** The giver's points for the picker; null/omitted when points are off (no picker). */
export interface ModalPoints {
  options: number[];
  /** A super admin: every option, and "Unlimited points to give" instead of what's left. */
  unlimited?: boolean;
  remaining: number;
  allowance: number;
  /** Null: the allowance only resets when an admin resets it. */
  resetsOn: CalendarDate | null;
  /** Monthly if left out. */
  period?: AllowancePeriod;
  /**
   * The point value (settings.dollarsPerPoint), for a super admin's gift card line and dollar
   * labels; 0 or left out = no point value set, so no dollars are shown.
   */
  dollarsPerPoint?: number;
}

/** A point value is set, so dollars can be shown. */
function hasPointValue(dollarsPerPoint: number | undefined): boolean {
  return centsForPoints(1, dollarsPerPoint ?? 0) !== null;
}

/** "+50 points", or with a point value "+50 points ($5.00)" (well within Slack's 75 characters). */
function pointsOption(n: number, dollarsPerPoint = 0) {
  if (n === 0) return { text: plain("No points"), value: "0" };
  const cents = dollarsPerPoint > 0 ? centsForPoints(n, dollarsPerPoint) : null;
  return { text: plain(`+${n} points${cents === null ? "" : ` (${moneyText(cents)})`}`), value: String(n) };
}

const pointsWord = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "point" : "points"}`;

/**
 * What the chosen amount is worth in gift cards, for a super admin's form: "50 points = $5.00 in
 * gift cards (10 points = $1)." with nobody picked, "1 person × 50 points = 50 points = …" or
 * "3 people × 50 points = 150 points = $15.00 in gift cards (10 points = $1)." Nothing chosen: just
 * the rate ("10 points = $1 in gift cards."; rateRuleText()). No point value:
 * null (no line). Cents are whole and rounded down, as maxClaim() rounds.
 */
export function giftCardValueText(perPerson: number | null, people: number, dollarsPerPoint: number): string | null {
  if (!hasPointValue(dollarsPerPoint)) return null;
  const rate = rateRuleText(dollarsPerPoint)!;
  if (!perPerson || perPerson <= 0) return `${rate} in gift cards.`;
  const count = Math.max(0, people);
  const total = perPerson * Math.max(1, count);
  const amount = `${pointsWord(total)} = ${moneyText(centsForPoints(total, dollarsPerPoint)!)} in gift cards (${rate}).`;
  // Nobody picked yet: just the amount. Otherwise the people too (one included), so a line that is
  // one change behind (a redraw lost to hash_conflict) says who it was worked out for.
  return count > 0 ? `${count} ${count === 1 ? "person" : "people"} × ${pointsWord(perPerson)} = ${amount}` : amount;
}

/**
 * Only amounts they can still afford for one person (every amount for a super admin); the total
 * is checked again on submit.
 */
function pointsBlock(points: ModalPoints, initial: number | undefined, live: boolean): Block {
  const affordable = points.options.filter((n) => n === 0 || points.unlimited || n <= points.remaining);
  // Dollar labels only for a super admin (Avi's note); members and admins see "+50 points".
  const rate = points.unlimited && hasPointValue(points.dollarsPerPoint) ? points.dollarsPerPoint! : 0;
  const option = (n: number) => pointsOption(n, rate);
  const options = (affordable.includes(0) ? affordable : [0, ...affordable]).map(option);
  const reset = points.resetsOn ? formatCalendarDate(points.resetsOn) : null;
  const when = periodPhrase(points.period ?? "monthly");
  const select: Record<string, unknown> = {
    type: "static_select",
    action_id: "value",
    placeholder: plain("No points"),
    options,
    initial_option: option(initial !== undefined && affordable.includes(initial) ? initial : 0),
  };
  return {
    type: "input",
    block_id: POINTS_BLOCK_ID,
    optional: true,
    // A super admin's choice redraws the gift card line (views.update).
    ...(live ? { dispatch_action: true } : {}),
    label: plain("Points for each person"),
    hint: plain(
      points.unlimited
        ? `${UNLIMITED_GIVING_TEXT}.`
        : points.remaining > 0
        ? `You have ${points.remaining} of ${points.allowance} points left to give ${when}. ${reset ? `Your allowance resets on ${reset}.` : "An admin resets your allowance."}`
        : `You've given all ${points.allowance} of your points ${when}. ${reset ? `They reset on ${reset}` : "An admin resets them"}; kudos without points still work.`,
    ),
    element: select,
  };
}

/**
 * A super admin's "Or type any amount" (whole numbers from 1; the limit is checked on submit with
 * an inline error naming it). Enter redraws the gift card line; a redraw while typing would take
 * the cursor out of the box, so it isn't sent on each character.
 */
function customPointsBlock(typed: string | undefined, live: boolean): Block {
  const element: Record<string, unknown> = {
    type: "number_input",
    action_id: "value",
    is_decimal_allowed: false,
    min_value: "1",
    placeholder: plain("Any whole number"),
  };
  // Only a valid amount goes back in as the box's value (Slack keeps whatever is in it anyway).
  const valid = parseTypedPoints(typed);
  if (valid.ok && valid.amount !== null) element.initial_value = String(valid.amount);
  if (live) element.dispatch_action_config = { trigger_actions_on: ["on_enter_pressed"] };
  const limit = `Up to ${MAX_POINTS_PER_PERSON.toLocaleString("en-US")} for each person. If you fill in both, this one counts.`;
  return {
    type: "input",
    block_id: CUSTOM_POINTS_BLOCK_ID,
    optional: true,
    ...(live ? { dispatch_action: true } : {}),
    label: plain(CUSTOM_POINTS_LABEL),
    hint: plain(live ? `${limit} Press Enter to see what it's worth.` : limit),
    element,
  };
}

/**
 * The amount for each person the form shows: a valid typed amount wins over the preset; a typed
 * amount that isn't valid shows no amount (just the rate). 0 = none.
 */
function shownAmount(preset: number | undefined, typed: string | undefined): number {
  const parsed = parseTypedPoints(typed);
  if (!parsed.ok) return 0;
  return parsed.amount ?? (preset && preset > 0 ? preset : 0);
}

/** The points section: the picker; for a super admin also the typed amount and the gift card line. */
function pointsBlocks(points: ModalPoints, initial: KudosModalInitial): Block[] {
  if (!points.unlimited) return [pointsBlock(points, initial.points, false)];
  // A preset goes in the picker; any other amount (e.g. `/kudos @a +37` with no message) is typed.
  let { points: preset, typedPoints: typed } = initial;
  if (typed === undefined && preset !== undefined && preset > 0 && !isPresetAmount(preset, points.options)) {
    typed = String(preset);
    preset = 0;
  }
  const people = Math.min(initial.recipientSlackIds?.length ?? 0, MAX_RECIPIENTS);
  const line = giftCardValueText(shownAmount(preset, typed), people, points.dollarsPerPoint ?? 0);
  // Live redraws only when there is a line to keep current (no point value: no line).
  const live = line !== null;
  const blocks: Block[] = [pointsBlock(points, preset, live), customPointsBlock(typed, live)];
  if (line) blocks.push({ type: "context", block_id: POINTS_VALUE_BLOCK_ID, elements: [{ type: "plain_text", text: line, emoji: true }] });
  return blocks;
}

/** A super admin's form redraws its gift card line when the people change too ("3 people × …"). */
function liveRecipients(points: ModalPoints | null): boolean {
  return Boolean(points?.unlimited && hasPointValue(points.dollarsPerPoint));
}

function plain(text: string) {
  return { type: "plain_text", text, emoji: true };
}

export function kudosModal(
  metadata: KudosModalMetadata,
  initial: KudosModalInitial = {},
  points: ModalPoints | null = null,
): Block {
  const recipients: Record<string, unknown> = {
    type: "multi_users_select",
    action_id: "value",
    placeholder: plain("Pick one or more teammates"),
    max_selected_items: MAX_RECIPIENTS,
  };
  if (initial.recipientSlackIds?.length) recipients.initial_users = initial.recipientSlackIds.slice(0, MAX_RECIPIENTS);

  const message: Record<string, unknown> = {
    type: "plain_text_input",
    action_id: "value",
    multiline: true,
    max_length: MAX_MESSAGE_LENGTH,
    placeholder: plain("What did they do, and what difference did it make?"),
  };
  if (initial.message) message.initial_value = capText(initial.message);

  const blocks: Block[] = [
    {
      type: "input",
      block_id: RECIPIENTS_BLOCK_ID,
      ...(liveRecipients(points) ? { dispatch_action: true } : {}),
      label: plain("Who are you recognizing?"),
      element: recipients,
    },
    ...typeBlock(initial.types ?? [], initial.typeId),
    { type: "input", block_id: messageBlockId(metadata.rev), label: plain("Your message"), element: message },
    ...wordingBlock(initial.types ?? [], initial.typeId),
  ];
  if (points) blocks.push(...pointsBlocks(points, initial));
  if (metadata.source === "message_shortcut") {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "We'll link the message you're recognizing them for." }] });
  }

  return {
    type: "modal",
    callback_id: KUDOS_MODAL_CALLBACK_ID,
    title: plain("Give kudos"),
    submit: plain("Send kudos"),
    close: plain("Cancel"),
    private_metadata: JSON.stringify(metadata),
    blocks,
  };
}

type StateAnswer = { selected_users?: string[]; selected_option?: { value?: string } | null; value?: string | null };

/** The parts of a modal Slack sends back (view_submission and block_actions). */
export interface KudosModalView {
  id?: string;
  hash?: string;
  callback_id?: string;
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, StateAnswer>> };
  /** The view's blocks (Slack sends them with view_submission). */
  blocks?: { block_id?: string }[];
}

/** Does the submitted view have this block? (Slack only shows an inline error on a block it has.) Without blocks, the state says. */
export function viewHasBlock(view: KudosModalView, blockId: string): boolean {
  if (Array.isArray(view.blocks)) return view.blocks.some((b) => b?.block_id === blockId);
  return blockId in (view.state?.values ?? {});
}

function readMetadata(view: KudosModalView): KudosModalMetadata {
  try {
    const parsed = JSON.parse(view.private_metadata || "{}") as Partial<KudosModalMetadata>;
    if (parsed.source !== "message_shortcut" && parsed.source !== "modal") return { source: "modal" };
    const metadata: KudosModalMetadata = { source: parsed.source };
    if (typeof parsed.contextChannelId === "string") metadata.contextChannelId = parsed.contextChannelId;
    if (typeof parsed.contextMessageTs === "string") metadata.contextMessageTs = parsed.contextMessageTs;
    if (typeof parsed.templateId === "string" && parsed.templateId) metadata.templateId = parsed.templateId;
    if (typeof parsed.typeId === "string" && parsed.typeId && parsed.typeId.length <= 64) metadata.typeId = parsed.typeId;
    if (Number.isSafeInteger(parsed.msgIx) && parsed.msgIx! >= 0 && parsed.msgIx! < 100) metadata.msgIx = parsed.msgIx;
    if (Number.isSafeInteger(parsed.rev) && parsed.rev! > 0) metadata.rev = parsed.rev;
    return metadata;
  } catch {
    // Ignore malformed metadata and treat it as a plain modal.
    return { source: "modal" };
  }
}

/** The message box's block_id: the one the metadata names if Slack sent it, else the latest `message_<n>` there is. */
function currentMessageBlockId(metadata: KudosModalMetadata, state: Record<string, unknown>): string {
  const named = messageBlockId(metadata.rev);
  if (named in state) return named;
  let latest: { id: string; rev: number } | null = null;
  for (const id of Object.keys(state)) {
    const m = /^message(?:_(\d+))?$/.exec(id);
    if (!m) continue;
    const rev = m[1] ? Number(m[1]) : 0;
    if (!latest || rev > latest.rev) latest = { id, rev };
  }
  return latest?.id ?? named;
}

export interface KudosModalAnswers {
  metadata: KudosModalMetadata;
  recipientSlackIds: string[];
  message: string;
  /** Where to show a message error (the box's current block_id). */
  messageBlockId: string;
  /** The preset picked (0 = none). */
  points: number;
  /** What was typed in "Or type any amount" (trimmed), or null when it's empty or not in the form. */
  typedPoints: string | null;
  /** The kudos type picked (null = none). Checked again on the server. */
  typeId: string | null;
}

/** Pull the user's answers out of a view_submission (or block_actions) payload. */
export function readKudosModal(view: KudosModalView): KudosModalAnswers {
  const metadata = readMetadata(view);
  const state = view.state?.values ?? {};
  const messageBlock = currentMessageBlockId(metadata, state);
  return {
    metadata,
    recipientSlackIds: state.recipients?.value?.selected_users ?? [],
    message: state[messageBlock]?.value?.value ?? "",
    messageBlockId: messageBlock,
    points: Number.parseInt(state[POINTS_BLOCK_ID]?.value?.selected_option?.value ?? "0", 10) || 0,
    typedPoints: state[CUSTOM_POINTS_BLOCK_ID]?.value?.value?.trim() || null,
    typeId: cardChoice(state[CARD_TYPE_BLOCK_ID]?.value?.selected_option?.value),
  };
}

function cardChoice(value: string | undefined): string | null {
  return value && value !== NO_CARD_VALUE && value.length <= 64 ? value : null;
}

/**
 * The points for each person a submitted form asks for: the typed amount when one is filled in
 * (it beats the preset), else the preset. A typed amount that isn't a whole number from 1 to the
 * limit is an inline error on its box. Whether this person may give it at all (a typed or
 * non-preset amount is for super admins only) is decided on the server, from the database role.
 */
export function chosenPoints(answers: Pick<KudosModalAnswers, "points" | "typedPoints">): { ok: true; points: number; typed: boolean } | { ok: false; blockId: string; error: string } {
  const typed = parseTypedPoints(answers.typedPoints);
  if (!typed.ok) return { ok: false, blockId: CUSTOM_POINTS_BLOCK_ID, error: typed.message };
  if (typed.amount !== null) return { ok: true, points: typed.amount, typed: true };
  return { ok: true, points: answers.points, typed: false };
}

/** A change in the form that redraws a super admin's gift card line (the picker, the typed amount, the people). */
export function isPointsLineAction(action: { block_id?: string }): boolean {
  return action.block_id === POINTS_BLOCK_ID || action.block_id === CUSTOM_POINTS_BLOCK_ID || action.block_id === RECIPIENTS_BLOCK_ID;
}

/**
 * The same form again with everything the person entered (recipients, message, type, the preset
 * and the typed amount) carried over from `view.state`, every input keeping its block_id so Slack
 * keeps what's in it, and the gift card line worked out again. `points` and `types` come from the
 * server (re-read for this person), never from the payload.
 */
export function kudosModalRedraw(view: KudosModalView, points: ModalPoints | null, types: ModalType[] = []): Block {
  const answers = readKudosModal(view);
  return kudosModal(
    answers.metadata,
    { recipientSlackIds: answers.recipientSlackIds, message: answers.message, points: answers.points, typedPoints: answers.typedPoints ?? undefined, types, typeId: usable(types, answers.typeId) },
    points,
  );
}

const usable = (types: ModalType[], id: string | null) => (id && types.some((t) => t.id === id) ? id : null);

/** What changed the type: picking one in the dropdown, or Another wording. */
export type TypeAction = { kind: "pick"; typeId: string | null } | { kind: "wording"; typeId: string };

/** The kudos type a block_actions payload is about, or null when it isn't one. */
export function typeActionOf(action: { action_id?: string; block_id?: string; value?: string; selected_option?: { value?: string } | null }): TypeAction | null {
  if (action.block_id === CARD_TYPE_BLOCK_ID) return { kind: "pick", typeId: cardChoice(action.selected_option?.value) };
  if (action.action_id === ANOTHER_WORDING_ACTION_ID && action.value && action.value.length <= 64) return { kind: "wording", typeId: action.value };
  return null;
}

/**
 * The form after a type is picked (or Another wording), or null when it isn't one this giver can
 * use. The message gets the shared prefill rule (applyTemplate(): an empty or unedited box is
 * replaced; their own words are kept and the message goes after them) and, when its text changes,
 * a new block_id (Slack keeps an input's old value otherwise). "No type" keeps the message and
 * clears the card. Recipients and points are carried over from `view.state`. `allTypes` (every
 * type, inactive ones too, so the last message put in is still known) and `usableTypes` (what this
 * giver may pick) come from the server, never the payload.
 */
export function kudosModalAfterType(
  view: KudosModalView,
  action: TypeAction,
  allTypes: KudosType[],
  usableTypes: ModalType[],
  points: ModalPoints | null,
): Block | null {
  const answers = readKudosModal(view);
  const meta = answers.metadata;
  const initial = { recipientSlackIds: answers.recipientSlackIds, points: answers.points, typedPoints: answers.typedPoints ?? undefined, types: usableTypes };
  if (action.kind === "pick" && action.typeId === null) {
    // No type: the message stays exactly as it is; the card and Another wording go.
    return kudosModal(meta, { ...initial, message: answers.message, typeId: null }, points);
  }
  const picked = usableTypes.find((t) => t.id === action.typeId);
  const type = picked ? allTypes.find((t) => t.id === picked.id) : undefined;
  if (!type) return null;
  const messages = typeMessages(type);
  if (messages.length === 0) return kudosModal(meta, { ...initial, message: answers.message, typeId: type.id }, points);

  const lastType = meta.typeId ? allTypes.find((t) => t.id === meta.typeId) : undefined;
  const lastText = lastType ? (typeMessages(lastType)[meta.msgIx ?? 0] ?? null) : null;
  let index = 0;
  if (action.kind === "wording") {
    if (messages.length < 2) return null;
    index = nextMessageIndex(meta.typeId === type.id ? (meta.msgIx ?? 0) : -1, messages.length);
  }
  const message = applyTemplate({ current: answers.message, lastInserted: lastText, template: messages[index]! });
  const rev = meta.rev ?? 0;
  const metadata: KudosModalMetadata = { ...meta, typeId: type.id, msgIx: index, rev: message === answers.message ? rev : rev + 1 };
  if (metadata.rev === 0) delete metadata.rev;
  return kudosModal(metadata, { ...initial, message, typeId: type.id }, points);
}
