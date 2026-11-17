import type { AllowancePeriod, KudosSource, MessageTemplate } from "@/lib/domain/types";
import { MAX_MESSAGE_LENGTH, applyTemplate, capText, offeredTemplates } from "@/lib/kudos/templates";
import { periodPhrase, UNLIMITED_GIVING_TEXT } from "@/lib/points/giving";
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
  /** Points for each person. */
  points?: number;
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
}

function pointsOption(n: number) {
  return { text: plain(n === 0 ? "No points" : `+${n} points`), value: String(n) };
}

/**
 * Only amounts they can still afford for one person (every amount for a super admin); the total
 * is checked again on submit.
 */
function pointsBlock(points: ModalPoints, initial: number | undefined): Block {
  const affordable = points.options.filter((n) => n === 0 || points.unlimited || n <= points.remaining);
  const options = (affordable.includes(0) ? affordable : [0, ...affordable]).map(pointsOption);
  const reset = points.resetsOn ? formatCalendarDate(points.resetsOn) : null;
  const when = periodPhrase(points.period ?? "monthly");
  const select: Record<string, unknown> = {
    type: "static_select",
    action_id: "value",
    placeholder: plain("No points"),
    options,
    initial_option: pointsOption(initial !== undefined && affordable.includes(initial) ? initial : 0),
  };
  return {
    type: "input",
    block_id: "points",
    optional: true,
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
    { type: "input", block_id: "recipients", label: plain("Who are you recognizing?"), element: recipients },
    ...templateBlocks(templates, metadata.templateId),
    { type: "input", block_id: messageBlockId(metadata.rev), label: plain("Your message"), element: message },
  ];
  if (points) blocks.push(pointsBlock(points, initial.points));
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
  points: number;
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
    points: Number.parseInt(state.points?.value?.selected_option?.value ?? "0", 10) || 0,
  };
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
    { recipientSlackIds: answers.recipientSlackIds, message, points: answers.points },
    points,
  );
}
