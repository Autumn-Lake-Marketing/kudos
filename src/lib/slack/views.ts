import type { AllowancePeriod, KudosSource, MessageTemplate } from "@/lib/domain/types";
import { MAX_MESSAGE_LENGTH, applyTemplate, capText, offeredTemplates } from "@/lib/kudos/templates";
import { centsForPoints, moneyText, rateRuleText } from "@/lib/points/amounts";
import { periodPhrase, UNLIMITED_GIVING_TEXT } from "@/lib/points/giving";
import { isPresetAmount, MAX_POINTS_PER_PERSON, parseTypedPoints } from "@/lib/points/math";
import { formatCalendarDate, type CalendarDate } from "@/lib/time/zoned";
import type { Block } from "./client";
import { KUDOS_MODAL_CALLBACK_ID } from "./ids";

export const MAX_RECIPIENTS = 10;
export { MAX_MESSAGE_LENGTH };

/** Templates shown as buttons; the rest go in one "More templates…" select (Slack: ≤25 elements, ≤100 options). */
export const MAX_TEMPLATE_BUTTONS = 10;
export const MAX_TEMPLATE_OPTIONS = 100;
/** Slack's limit for a button's (or an option's) text. */
export const MAX_BUTTON_TEXT = 75;

export const TEMPLATES_BLOCK_ID = "templates";
export const TEMPLATE_ACTION_PREFIX = "template:";
export const TEMPLATE_MORE_ACTION_ID = "template_more";
export const TEMPLATES_HINT = "Start from a template (optional). You can edit it after.";

/** The points picker (presets), a super admin's typed amount under it, and the gift card line. */
export const POINTS_BLOCK_ID = "points";
export const CUSTOM_POINTS_BLOCK_ID = "points_custom";
export const POINTS_VALUE_BLOCK_ID = "points_value";
export const RECIPIENTS_BLOCK_ID = "recipients";
export const CUSTOM_POINTS_LABEL = "Or type any amount";

/** State carried through the modal (Slack limits private_metadata to 3000 chars). */
export interface KudosModalMetadata {
  source: Extract<KudosSource, "modal" | "message_shortcut">;
  /** Message being recognized (message shortcut). */
  contextChannelId?: string;
  contextMessageTs?: string;
  /** The template the person clicked last (its id; the text is looked up again, never carried). */
  templateId?: string;
  /**
   * How many times a template replaced the message box. Slack only puts new text in an input
   * with a new block_id, so the box is `message` at first, then `message_1`, `message_2`, …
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
  /** The kudos cards this giver may pick (no cards: no Type dropdown). */
  cards?: ModalCard[];
  /** The card picked (kept through a redraw). */
  typeId?: string | null;
}

/** A kudos card the giver may pick in the form (the server checks again when it's sent). */
export interface ModalCard {
  id: string;
  title: string;
}

/** The form's Type dropdown (block `card_type`; "No card" = a plain kudos). */
export const CARD_TYPE_BLOCK_ID = "card_type";
export const NO_CARD_VALUE = "none";
const MAX_CARD_OPTIONS = 99;

function cardTypeBlock(cards: ModalCard[], chosen: string | null | undefined): Block[] {
  if (cards.length === 0) return [];
  const none = { text: plain("No card (plain kudos)"), value: NO_CARD_VALUE };
  const options = [none, ...cards.slice(0, MAX_CARD_OPTIONS).map((c) => ({ text: plain(capText(c.title, MAX_BUTTON_TEXT)), value: c.id }))];
  const initial = options.find((o) => o.value === chosen) ?? none;
  return [
    {
      type: "input",
      block_id: CARD_TYPE_BLOCK_ID,
      optional: true,
      label: plain("Kudos type"),
      hint: plain("Pick a card to post your kudos as a picture, or keep it plain."),
      element: { type: "static_select", action_id: "value", options, initial_option: initial },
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

/** `emoji label`, within Slack's 75 characters (plain text, so nothing in it can ping anyone). */
export function templateButtonText(t: Pick<MessageTemplate, "emoji" | "name">): string {
  return capText(`${t.emoji} ${t.name}`.trim(), MAX_BUTTON_TEXT);
}

function templateOption(t: MessageTemplate) {
  return { text: plain(templateButtonText(t)), value: t.id };
}

/**
 * The row of template buttons (directly above the message box): one button per template in sort
 * order, the last clicked one highlighted; past 10, the rest are in a "More templates…" select.
 * No templates: no row.
 */
function templateBlocks(templates: MessageTemplate[], chosenId: string | undefined): Block[] {
  const offered = offeredTemplates(templates);
  if (offered.length === 0) return [];
  const buttons = offered.slice(0, MAX_TEMPLATE_BUTTONS).map((t) => {
    const button: Record<string, unknown> = {
      type: "button",
      action_id: `${TEMPLATE_ACTION_PREFIX}${t.id}`,
      value: t.id,
      text: plain(templateButtonText(t)),
    };
    if (t.id === chosenId) button.style = "primary";
    return button;
  });
  const elements: Record<string, unknown>[] = [...buttons];
  const rest = offered.slice(MAX_TEMPLATE_BUTTONS, MAX_TEMPLATE_BUTTONS + MAX_TEMPLATE_OPTIONS);
  if (rest.length > 0) {
    const select: Record<string, unknown> = {
      type: "static_select",
      action_id: TEMPLATE_MORE_ACTION_ID,
      placeholder: plain("More templates…"),
      options: rest.map(templateOption),
    };
    const chosen = rest.find((t) => t.id === chosenId);
    if (chosen) select.initial_option = templateOption(chosen);
    elements.push(select);
  }
  return [
    { type: "context", block_id: "templates_hint", elements: [{ type: "mrkdwn", text: TEMPLATES_HINT }] },
    { type: "actions", block_id: TEMPLATES_BLOCK_ID, elements },
  ];
}

export function kudosModal(
  templates: MessageTemplate[],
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
    ...templateBlocks(templates, metadata.templateId),
    { type: "input", block_id: messageBlockId(metadata.rev), label: plain("Your message"), element: message },
    ...cardTypeBlock(initial.cards ?? [], initial.typeId),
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
  /** The template clicked last, if any (analytics only; nothing requires one). */
  templateId: string | null;
  message: string;
  /** Where to show a message error (the box's current block_id). */
  messageBlockId: string;
  /** The preset picked (0 = none). */
  points: number;
  /** What was typed in "Or type any amount" (trimmed), or null when it's empty or not in the form. */
  typedPoints: string | null;
  /** The card picked in the Type dropdown (null = none). Checked again on the server. */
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
    templateId: metadata.templateId ?? null,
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
 * The same form again with everything the person entered (recipients, message, template, the
 * preset and the typed amount) carried over from `view.state`, every input keeping its block_id
 * so Slack keeps what's in it, and the gift card line worked out again. `points` comes from the
 * server (re-read for this person), never from the payload.
 */
export function kudosModalRedraw(view: KudosModalView, templates: MessageTemplate[], points: ModalPoints | null, cards: ModalCard[] = []): Block {
  const answers = readKudosModal(view);
  return kudosModal(
    templates,
    answers.metadata,
    { recipientSlackIds: answers.recipientSlackIds, message: answers.message, points: answers.points, typedPoints: answers.typedPoints ?? undefined, cards, typeId: answers.typeId },
    points,
  );
}

/** The template a block_actions click picked (a button, or the "More templates…" select). */
export function clickedTemplateId(action: { action_id?: string; block_id?: string; value?: string; selected_option?: { value?: string } | null }): string | null {
  if (action.block_id !== undefined && action.block_id !== TEMPLATES_BLOCK_ID) return null;
  if (action.action_id?.startsWith(TEMPLATE_ACTION_PREFIX)) return action.value || action.action_id.slice(TEMPLATE_ACTION_PREFIX.length) || null;
  if (action.action_id === TEMPLATE_MORE_ACTION_ID) return action.selected_option?.value || null;
  return null;
}

/**
 * The form after a template click, or null when nothing would change (the same template, still
 * unedited). Everything the person entered is carried over from `view.state`: recipients and
 * points keep their block_ids and are rebuilt from the state too; the message gets the prefill
 * rule and, when its text changes, a new block_id (Slack keeps an input's old value otherwise).
 * `points` comes from the server (re-read for this person), never from the payload.
 */
export function kudosModalAfterTemplate(
  view: KudosModalView,
  templates: MessageTemplate[],
  clickedId: string,
  points: ModalPoints | null,
  cards: ModalCard[] = [],
): Block | null {
  const answers = readKudosModal(view);
  const offered = offeredTemplates(templates);
  const clicked = offered.find((t) => t.id === clickedId);
  if (!clicked) return null;
  const last = answers.metadata.templateId ? templates.find((t) => t.id === answers.metadata.templateId) : undefined;
  const message = applyTemplate({ current: answers.message, lastInserted: last?.templateText ?? null, template: clicked.templateText });
  if (message === answers.message && clicked.id === answers.metadata.templateId) return null;

  const rev = answers.metadata.rev ?? 0;
  const metadata: KudosModalMetadata = { ...answers.metadata, templateId: clicked.id, rev: message === answers.message ? rev : rev + 1 };
  if (metadata.rev === 0) delete metadata.rev;
  return kudosModal(
    templates,
    metadata,
    { recipientSlackIds: answers.recipientSlackIds, message, points: answers.points, typedPoints: answers.typedPoints ?? undefined, cards, typeId: answers.typeId },
    points,
  );
}
