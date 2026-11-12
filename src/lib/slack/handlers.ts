import { appTimezone } from "@/lib/config";
import { PointsRuleError } from "@/lib/data/store";
import type { CompanyValue, Kudos } from "@/lib/domain/types";
import { announceKudos, friendlyPointsError, prepareKudos, saveKudos, type KudosDeps, type PreparedKudos } from "@/lib/kudos/give";
import { parseKudosCommand, valueTag } from "@/lib/kudos/parse";
import { ensurePeople, slackUserToPerson } from "@/lib/people/sync";
import { effectiveGiving, periodPhrase } from "@/lib/points/giving";
import { pointsPhrase } from "@/lib/points/math";
import { givingAllowance, givingFor } from "@/lib/points/service";
import type { SlackUser } from "./client";
import { KUDOS_MODAL_CALLBACK_ID, MESSAGE_SHORTCUT_CALLBACK_ID, SLASH_COMMAND } from "./ids";
import { escapeMrkdwn, joinNames, mention } from "./mrkdwn";
import { pointsReply } from "./shop";
import { kudosModal, readKudosModal, type ModalPoints } from "./views";

export interface SlackHandlerDeps extends KudosDeps {
  /** Run work after Slack has been answered (Slack expects a reply within 3 seconds). */
  defer(task: () => Promise<void>): void;
}

const ephemeral = (text: string) => Response.json({ response_type: "ephemeral", text });
const ack = () => new Response(null, { status: 200 });

function valuesList(values: CompanyValue[]): string {
  return values.map((v) => `${v.emoji} \`${valueTag(v.name)}\``).join("  ");
}

/** `canGivePoints`: giving is on for this person (when off they can still check their balance). */
export function helpText(values: CompanyValue[], pointsEnabled = false, canGivePoints = pointsEnabled): string {
  return [
    "*Give kudos* :tada:",
    `• \`${SLASH_COMMAND} @teammate #value your message\` (the value is optional)`,
    `• \`${SLASH_COMMAND} @teammate @another thanks for the launch!\` recognizes several people at once`,
    pointsEnabled && canGivePoints ? `• \`${SLASH_COMMAND} @teammate +25 thanks!\` adds points (\`@a +25 @b +10\` gives each their own amount)` : "",
    `• \`${SLASH_COMMAND}\` on its own opens a form`,
    "• Or pick *Give kudos* from the ⋯ menu on any message",
    pointsEnabled ? `• \`${SLASH_COMMAND} balance\` shows your points; \`${SLASH_COMMAND} prizes\` shows what you can redeem` : "",
    values.length > 0 ? `Values: ${valuesList(values)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function pointsSummary(prepared: PreparedKudos): string {
  if (prepared.totalPoints === 0) return "";
  const amounts = new Set(prepared.points);
  if (prepared.recipients.length === 1) return ` with ${pointsPhrase(prepared.totalPoints)}`;
  if (amounts.size === 1) return ` with ${pointsPhrase(prepared.points[0]!)} each`;
  return ` with ${pointsPhrase(prepared.totalPoints)} in all`;
}

export const POINTS_LEFT_OFF_TEXT = "Points aren't turned on for you, so it went without points.";

function sentText(prepared: PreparedKudos): string {
  const left =
    prepared.remainingAfter === null ? "" : ` You have ${pointsPhrase(prepared.remainingAfter)} left to give ${periodPhrase(prepared.period)}.`;
  const dropped = prepared.pointsDropped ? ` ${POINTS_LEFT_OFF_TEXT}` : "";
  return `:tada: Kudos sent to ${joinNames(prepared.recipients.map(mention))}${pointsSummary(prepared)}! It's posted in <#${prepared.channelId}>.${left}${dropped}`;
}

/** The giver's allowance for the modal's points picker, or null when points are off (for everyone or for them). */
async function modalPoints(deps: SlackHandlerDeps, giverSlackId: string): Promise<ModalPoints | null> {
  const settings = await deps.store.getSettings();
  if (!settings.pointsEnabled) return null;
  const giver = (await ensurePeople(deps, [giverSlackId])).get(giverSlackId);
  if (!giver) return null;
  const giving = await givingFor(deps.store, giver.id, settings);
  if (!giving.canGive) return null;
  const allowance = await givingAllowance(deps.store, giver.id, giving, new Date(), appTimezone());
  return {
    options: settings.pointOptions,
    remaining: allowance.remaining,
    allowance: allowance.allowance,
    resetsOn: allowance.resetsOn,
    period: allowance.period,
  };
}

/** Whether the help should mention points: on for the company, and not turned off for this person. */
async function givesPoints(deps: SlackHandlerDeps, slackUserId: string, pointsEnabled: boolean): Promise<boolean> {
  if (!pointsEnabled) return false;
  // Only people already in the directory; someone new gets the company default.
  const [me] = await deps.store.getPeopleBySlackIds([slackUserId]);
  const settings = await deps.store.getSettings();
  // Same rule as the balance and the form (effectiveGiving): their own switch ?? the default.
  return me ? (await givingFor(deps.store, me.id, settings)).canGive : effectiveGiving(settings, null).canGive;
}

/** Save, turning a points refusal from the database into a message for the giver. */
async function trySave(deps: SlackHandlerDeps, prepared: PreparedKudos): Promise<{ ok: true; kudos: Kudos } | { ok: false; error: string }> {
  try {
    return { ok: true, kudos: await saveKudos(deps, prepared) };
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, error: friendlyPointsError(error) };
    throw error;
  }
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
  const [values, settings] = await Promise.all([deps.store.listValues(), deps.store.getSettings()]);
  const parsed = parseKudosCommand(params.get("text") ?? "", values, settings.pointOptions);

  if (parsed.kind === "help") return ephemeral(helpText(values, settings.pointsEnabled, await givesPoints(deps, giverSlackId, settings.pointsEnabled)));
  if (parsed.kind === "balance" || parsed.kind === "prizes") return ephemeral(await pointsReply(deps, giverSlackId, parsed.kind));

  if (parsed.unknownValue) {
    return ephemeral(
      `I don't know the value \`${escapeMrkdwn(parsed.unknownValue)}\`. Try one of these: ${valuesList(values)}\n` +
        `Or leave the value out: \`${SLASH_COMMAND} @teammate your message\``,
    );
  }

  // Not enough to send yet: open the form with whatever we understood.
  if (parsed.recipientSlackIds.length === 0 || !parsed.message) {
    const amounts = new Set(Object.values(parsed.pointsBySlackId));
    await deps.slack.openView(
      triggerId,
      kudosModal(
        values,
        { source: "modal" },
        {
          recipientSlackIds: parsed.recipientSlackIds,
          valueId: parsed.valueId,
          message: parsed.message,
          points: amounts.size === 1 ? [...amounts][0] : undefined,
        },
        await modalPoints(deps, giverSlackId),
      ),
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
    pointsBySlackId: parsed.pointsBySlackId,
  });
  if (!prepared.ok) return ephemeral(prepared.error);

  const saved = await trySave(deps, prepared);
  if (!saved.ok) return ephemeral(saved.error);
  const kudos = saved.kudos;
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
        await modalPoints(deps, userId),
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
      // The modal's picker is "points for each person".
      pointsBySlackId: Object.fromEntries(answers.recipientSlackIds.map((id) => [id, answers.points])),
    });
    if (!prepared.ok) {
      return Response.json({ response_action: "errors", errors: { [prepared.field]: prepared.error } });
    }

    const saved = await trySave(deps, prepared);
    if (!saved.ok) return Response.json({ response_action: "errors", errors: { points: saved.error } });
    const kudos = saved.kudos;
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
