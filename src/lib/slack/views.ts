import type { CompanyValue, KudosSource } from "@/lib/domain/types";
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
  valueId?: string | null;
  message?: string;
}

function plain(text: string) {
  return { type: "plain_text", text, emoji: true };
}

function valueOption(v: CompanyValue) {
  return { text: plain(`${v.emoji} ${v.name}`.trim().slice(0, 75)), value: v.id };
}

export function kudosModal(values: CompanyValue[], metadata: KudosModalMetadata, initial: KudosModalInitial = {}): Block {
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
  const initialValue = values.find((v) => v.id === initial.valueId);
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
}): { metadata: KudosModalMetadata; recipientSlackIds: string[]; valueId: string | null; message: string } {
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
    valueId: state.value?.value?.selected_option?.value ?? null,
    message: state.message?.value?.value ?? "",
  };
}
