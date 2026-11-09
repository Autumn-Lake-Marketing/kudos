import type { CompanyValue } from "@/lib/domain/types";
import { announceKudos, prepareKudos, saveKudos, type KudosDeps, type PreparedKudos } from "@/lib/kudos/give";
import { parseKudosCommand, valueTag } from "@/lib/kudos/parse";
import { slackUserToPerson } from "@/lib/people/sync";
import type { SlackUser } from "./client";
import { KUDOS_MODAL_CALLBACK_ID, MESSAGE_SHORTCUT_CALLBACK_ID, SLASH_COMMAND } from "./ids";
import { escapeMrkdwn, joinNames, mention } from "./mrkdwn";
import { kudosModal, readKudosModal } from "./views";

export interface SlackHandlerDeps extends KudosDeps {
  /** Run work after Slack has been answered (Slack expects a reply within 3 seconds). */
  defer(task: () => Promise<void>): void;
}

const ephemeral = (text: string) => Response.json({ response_type: "ephemeral", text });
const ack = () => new Response(null, { status: 200 });

function valuesList(values: CompanyValue[]): string {
  return values.map((v) => `${v.emoji} \`${valueTag(v.name)}\``).join("  ");
}

export function helpText(values: CompanyValue[]): string {
  return [
    "*Give kudos* :tada:",
    `• \`${SLASH_COMMAND} @teammate #value your message\` (the value is optional)`,
    `• \`${SLASH_COMMAND} @teammate @another thanks for the launch!\` recognizes several people at once`,
    `• \`${SLASH_COMMAND}\` on its own opens a form`,
    "• Or pick *Give kudos* from the ⋯ menu on any message",
    values.length > 0 ? `Values: ${valuesList(values)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function sentText(prepared: PreparedKudos): string {
  return `:tada: Kudos sent to ${joinNames(prepared.recipients.map(mention))}! It's posted in <#${prepared.channelId}>.`;
}

/** Announce in the background; tell the giver if the card couldn't be posted. */
function deferAnnounce(deps: SlackHandlerDeps, prepared: PreparedKudos, kudos: Awaited<ReturnType<typeof saveKudos>>, notify: (text: string) => Promise<void>) {
  deps.defer(async () => {
    const result = await announceKudos(deps, prepared, kudos);
    if (result.errors.length > 0) console.error("kudos announce errors", kudos.id, result.errors);
    if (result.cardTs === null) {
      await notify(
        `Your kudos was saved, but we couldn't post it in <#${prepared.channelId}>. If the channel is private, invite the Kudos app to it.`,
      );
    }
  });
}

/** POST /api/slack/commands (already signature-verified). */
export async function handleSlashCommand(deps: SlackHandlerDeps, params: URLSearchParams): Promise<Response> {
  const giverSlackId = params.get("user_id") ?? "";
  const triggerId = params.get("trigger_id") ?? "";
  const responseUrl = params.get("response_url") ?? "";
  const values = await deps.store.listValues();
  const parsed = parseKudosCommand(params.get("text") ?? "", values);

  if (parsed.kind === "help") return ephemeral(helpText(values));

  if (parsed.unknownValue) {
    return ephemeral(
      `I don't know the value \`${escapeMrkdwn(parsed.unknownValue)}\`. Try one of these: ${valuesList(values)}\n` +
        `Or leave the value out: \`${SLASH_COMMAND} @teammate your message\``,
    );
  }

  // Not enough to send yet: open the form with whatever we understood.
  if (parsed.recipientSlackIds.length === 0 || !parsed.message) {
    await deps.slack.openView(
      triggerId,
      kudosModal(values, { source: "modal" }, {
        recipientSlackIds: parsed.recipientSlackIds,
        valueId: parsed.valueId,
        message: parsed.message,
      }),
    );
    return ack();
  }

  const prepared = await prepareKudos(deps, {
    giverSlackId,
    recipientSlackIds: parsed.recipientSlackIds,
    valueId: parsed.valueId,
    message: parsed.message,
    source: "slash_command",
    contextPermalink: null,
  });
  if (!prepared.ok) return ephemeral(prepared.error);

  const kudos = await saveKudos(deps, prepared);
  deferAnnounce(deps, prepared, kudos, async (text) => {
    if (responseUrl) await deps.slack.respond(responseUrl, { text });
  });
  return ephemeral(sentText(prepared));
}

interface InteractionPayload {
  type: string;
  callback_id?: string;
  trigger_id?: string;
  user?: { id: string };
  channel?: { id: string };
  message?: { user?: string; ts?: string };
  view?: Parameters<typeof readKudosModal>[0] & { callback_id?: string };
}

/** POST /api/slack/interactions (already signature-verified). */
export async function handleInteraction(deps: SlackHandlerDeps, payload: InteractionPayload): Promise<Response> {
  const userId = payload.user?.id ?? "";

  if (payload.type === "message_action" && payload.callback_id === MESSAGE_SHORTCUT_CALLBACK_ID) {
    const values = await deps.store.listValues();
    const author = payload.message?.user;
    await deps.slack.openView(
      payload.trigger_id ?? "",
      kudosModal(
        values,
        { source: "message_shortcut", contextChannelId: payload.channel?.id, contextMessageTs: payload.message?.ts },
        { recipientSlackIds: author && author !== userId ? [author] : [] },
      ),
    );
    return ack();
  }

  if (payload.type === "view_submission" && payload.view?.callback_id === KUDOS_MODAL_CALLBACK_ID) {
    const answers = readKudosModal(payload.view);
    const { contextChannelId, contextMessageTs } = answers.metadata;
    const contextPermalink =
      contextChannelId && contextMessageTs ? await deps.slack.getPermalink(contextChannelId, contextMessageTs) : null;

    const prepared = await prepareKudos(deps, {
      giverSlackId: userId,
      recipientSlackIds: answers.recipientSlackIds,
      valueId: answers.valueId,
      // Modal text is plain text; make it Slack-safe before storing/posting.
      message: escapeMrkdwn(answers.message),
      source: answers.metadata.source,
      contextPermalink,
    });
    if (!prepared.ok) {
      return Response.json({ response_action: "errors", errors: { [prepared.field]: prepared.error } });
    }

    const kudos = await saveKudos(deps, prepared);
    deferAnnounce(deps, prepared, kudos, async (text) => {
      await deps.slack.postMessage({ channel: userId, text });
    });
    // Empty 200 closes the modal; the card shows up in the channel.
    return ack();
  }

  return ack();
}

interface EventPayload {
  type?: string;
  event?: { type?: string; user?: SlackUser };
}

/** Keeps people in sync when someone joins or changes their profile. */
export async function handleEvent(deps: SlackHandlerDeps, body: EventPayload): Promise<void> {
  const event = body.event;
  if (body.type !== "event_callback" || !event?.user) return;
  if (event.type !== "team_join" && event.type !== "user_change") return;
  const person = slackUserToPerson(event.user);
  if (person.isBot) return;
  deps.defer(async () => {
    await deps.store.upsertPersonFromSlack(person);
  });
}
