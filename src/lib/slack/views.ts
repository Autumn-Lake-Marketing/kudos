import type { AllowancePeriod, MessageTemplate, KudosSource } from "@/lib/domain/types";
import { periodPhrase } from "@/lib/points/giving";
import { formatCalendarDate, type CalendarDate } from "@/lib/time/zoned";
import type { Block } from "./client";
import { KUDOS_MODAL_CALLBACK_ID } from "./ids";

export const MAX_RECIPIENTS = 10;
export const MAX_MESSAGE_LENGTH = 1000;

/** State carried through the modal (Slack limits private_metadata to 3000 chars). */
export interface KudosModalMetadata {
  source: Extract<KudosSource, "modal" | "message_shortcut">;
  /** Message being recognized (message shortcut). */
  contextChannelId?: string;
  contextMessageTs?: string;
}

export interface KudosModalInitial {
  recipientSlackIds?: string[];
  templateId?: string | null;
  message?: string;
  /** Points for each person. */
  points?: number;
}

/** The giver's points for the picker; null/omitted when points are off (no picker). */
export interface ModalPoints {
  options: number[];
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

/** Only amounts they can still afford for one person; the total is checked again on submit. */
function pointsBlock(points: ModalPoints, initial: number | undefined): Block {
  const affordable = points.options.filter((n) => n === 0 || n <= points.remaining);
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
      points.remaining > 0
        ? `You have ${points.remaining} of ${points.allowance} points left to give ${when}. ${reset ? `Your allowance resets on ${reset}.` : "An admin resets your allowance."}`
        : `You've given all ${points.allowance} of your points ${when}. ${reset ? `They reset on ${reset}` : "An admin resets them"}; kudos without points still work.`,
    ),
    element: select,
  };
}

function plain(text: string) {
  return { type: "plain_text", text, emoji: true };
}

function valueOption(v: MessageTemplate) {
  return { text: plain(`${v.emoji} ${v.name}`.trim().slice(0, 75)), value: v.id };
}

export function kudosModal(
  values: MessageTemplate[],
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

  const valueSelect: Record<string, unknown> = {
    type: "static_select",
    action_id: "value",
    placeholder: plain("Pick a value (optional)"),
    options: values.map(valueOption),
  };
  const initialValue = values.find((v) => v.id === initial.templateId);
  if (initialValue) valueSelect.initial_option = valueOption(initialValue);

  const message: Record<string, unknown> = {
    type: "plain_text_input",
    action_id: "value",
    multiline: true,
    max_length: MAX_MESSAGE_LENGTH,
    placeholder: plain("What did they do, and what difference did it make?"),
  };
  if (initial.message) message.initial_value = initial.message.slice(0, MAX_MESSAGE_LENGTH);

  const blocks: Block[] = [
    { type: "input", block_id: "recipients", label: plain("Who are you recognizing?"), element: recipients },
  ];
  if (values.length > 0) {
    blocks.push({ type: "input", block_id: "value", optional: true, label: plain("Which value did they show?"), element: valueSelect });
  }
  blocks.push({ type: "input", block_id: "message", label: plain("Your message"), element: message });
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

/** Pull the user's answers out of a view_submission payload. */
export function readKudosModal(view: {
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, { selected_users?: string[]; selected_option?: { value?: string } | null; value?: string | null }>> };
}): { metadata: KudosModalMetadata; recipientSlackIds: string[]; templateId: string | null; message: string; points: number } {
  let metadata: KudosModalMetadata = { source: "modal" };
  try {
    const parsed = JSON.parse(view.private_metadata || "{}") as Partial<KudosModalMetadata>;
    if (parsed.source === "message_shortcut" || parsed.source === "modal") metadata = { ...parsed, source: parsed.source };
  } catch {
    // Ignore malformed metadata and treat it as a plain modal.
  }
  const state = view.state?.values ?? {};
  return {
    metadata,
    recipientSlackIds: state.recipients?.value?.selected_users ?? [],
    templateId: state.value?.value?.selected_option?.value ?? null,
    message: state.message?.value?.value ?? "",
    points: Number.parseInt(state.points?.value?.selected_option?.value ?? "0", 10) || 0,
  };
}
