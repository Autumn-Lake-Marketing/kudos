import type { KudosStore } from "@/lib/data/store";
import type { CompanyValue, Kudos, KudosSource, Person } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { kudosCard, kudosDm } from "@/lib/slack/cards";
import type { SlackClient } from "@/lib/slack/client";
import { MAX_MESSAGE_LENGTH, MAX_RECIPIENTS } from "@/lib/slack/views";

export interface KudosDeps {
  store: KudosStore;
  slack: SlackClient;
}

export interface KudosDraft {
  giverSlackId: string;
  recipientSlackIds: string[];
  valueId: string | null;
  /** Slack-safe mrkdwn (escape plain text from modals before passing it in). */
  message: string;
  source: KudosSource;
  contextPermalink: string | null;
}

export type DraftField = "recipients" | "value" | "message";

export interface PreparedKudos {
  draft: KudosDraft;
  giver: Person;
  recipients: Person[];
  value: CompanyValue | null;
  channelId: string;
}

export type PrepareResult = ({ ok: true } & PreparedKudos) | { ok: false; field: DraftField; error: string };

const fail = (field: DraftField, error: string): PrepareResult => ({ ok: false, field, error });

/** Validates a kudos and resolves the people, value and channel. Nothing is saved or posted. */
export async function prepareKudos(deps: KudosDeps, draft: KudosDraft): Promise<PrepareResult> {
  const recipientSlackIds = [...new Set(draft.recipientSlackIds)];
  if (recipientSlackIds.length === 0) return fail("recipients", "Pick at least one teammate to recognize.");
  if (recipientSlackIds.length > MAX_RECIPIENTS) return fail("recipients", `You can recognize up to ${MAX_RECIPIENTS} people at once.`);
  if (recipientSlackIds.includes(draft.giverSlackId)) {
    return fail("recipients", "You can't give kudos to yourself. Pick a teammate instead.");
  }

  const message = draft.message.trim();
  if (!message) return fail("message", "Add a short message about what they did.");
  if (message.length > MAX_MESSAGE_LENGTH * 2) return fail("message", "That message is too long. Please shorten it.");

  let value: CompanyValue | null = null;
  if (draft.valueId) {
    value = (await deps.store.listValues()).find((v) => v.id === draft.valueId) ?? null;
    if (!value) return fail("value", "That value isn't available anymore. Pick another one or leave it empty.");
  }

  const settings = await deps.store.getSettings();
  if (!settings.kudosChannelId) {
    return fail("message", "Kudos isn't connected to a channel yet. Ask an admin to choose one in Kudos admin → Settings.");
  }

  const people = await ensurePeople(deps, [draft.giverSlackId, ...recipientSlackIds]);
  const giver = people.get(draft.giverSlackId);
  if (!giver) return fail("recipients", "We couldn't find your Slack profile. Please try again.");

  const recipients: Person[] = [];
  for (const id of recipientSlackIds) {
    const person = people.get(id);
    if (!person) return fail("recipients", "We couldn't find one of those teammates in Slack.");
    if (person.isBot) return fail("recipients", "Bots can't receive kudos. Pick a teammate instead.");
    if (!person.isActive) return fail("recipients", `${person.displayName} is no longer active in Slack.`);
    recipients.push(person);
  }

  return { ok: true, draft: { ...draft, message, recipientSlackIds }, giver, recipients, value, channelId: settings.kudosChannelId };
}

export async function saveKudos(deps: KudosDeps, prepared: PreparedKudos): Promise<Kudos> {
  return deps.store.insertKudos({
    giverId: prepared.giver.id,
    recipientIds: prepared.recipients.map((r) => r.id),
    valueId: prepared.value?.id ?? null,
    message: prepared.draft.message,
    source: prepared.draft.source,
    contextPermalink: prepared.draft.contextPermalink,
  });
}

export interface AnnounceResult {
  cardTs: string | null;
  cardPermalink: string | null;
  dmsSent: number;
  errors: string[];
}

/** Posts one card to the kudos channel, then one DM per recipient. Failures are collected, not thrown. */
export async function announceKudos(deps: KudosDeps, prepared: PreparedKudos, kudos: Kudos): Promise<AnnounceResult> {
  const result: AnnounceResult = { cardTs: null, cardPermalink: null, dmsSent: 0, errors: [] };
  const cardInput = {
    giver: prepared.giver,
    recipients: prepared.recipients,
    value: prepared.value,
    message: kudos.message,
    contextPermalink: kudos.contextPermalink,
  };

  try {
    const posted = await deps.slack.postMessage({ channel: prepared.channelId, ...kudosCard(cardInput) });
    result.cardTs = posted.ts;
    await deps.store.setKudosSlackMessage(kudos.id, posted.channel, posted.ts);
    result.cardPermalink = await deps.slack.getPermalink(posted.channel, posted.ts);
  } catch (error) {
    result.errors.push(`card: ${error instanceof Error ? error.message : String(error)}`);
  }

  for (const recipient of prepared.recipients) {
    if (!recipient.slackUserId) continue;
    try {
      await deps.slack.postMessage({
        channel: recipient.slackUserId,
        ...kudosDm({ ...cardInput, recipient, cardPermalink: result.cardPermalink }),
      });
      result.dmsSent += 1;
    } catch (error) {
      result.errors.push(`dm ${recipient.slackUserId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}

/** prepare → save → announce, for callers that don't need to answer Slack first. */
export async function giveKudos(
  deps: KudosDeps,
  draft: KudosDraft,
): Promise<{ ok: true; kudos: Kudos; announce: AnnounceResult } | { ok: false; field: DraftField; error: string }> {
  const prepared = await prepareKudos(deps, draft);
  if (!prepared.ok) return prepared;
  const kudos = await saveKudos(deps, prepared);
  return { ok: true, kudos, announce: await announceKudos(deps, prepared, kudos) };
}
