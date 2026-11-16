import { appTimezone } from "@/lib/config";
import { PointsRuleError, type SavedKudos } from "@/lib/data/store";
import type { MessageTemplate, Kudos } from "@/lib/domain/types";
import {
  announceKudos,
  friendlyPointsError,
  prepareKudos,
  saveKudos,
  type DraftField,
  type KudosDeps,
  type KudosDraft,
  type PreparedKudos,
} from "@/lib/kudos/give";
import { parseKudosCommand, valueTag } from "@/lib/kudos/parse";
import { ensurePeople, savePersonFromEvent, slackUserToPerson } from "@/lib/people/sync";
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
  /** How long a kudos save may take before Slack is answered and it finishes in the background. */
  replyBudgetMs?: number;
}

/** Slack gives up after 3 seconds; past this we answer and finish the save in the background. */
export const SLACK_REPLY_BUDGET_MS = 2500;

export const ALREADY_SENT_TEXT = ":white_check_mark: That kudos was already sent, so nothing changed.";
export const STILL_SENDING_TEXT = ":hourglass_flowing_sand: Working on it…";
const SOMETHING_WRONG_TEXT = "Sorry, something went wrong sending your kudos. Please try again.";

const ephemeral = (text: string) => Response.json({ response_type: "ephemeral", text });
const ack = () => new Response(null, { status: 200 });

function valuesList(values: MessageTemplate[]): string {
  return values.map((v) => `${escapeMrkdwn(v.emoji)} \`${escapeMrkdwn(valueTag(v.name))}\``).join("  ");
}

/** `canGivePoints`: giving is on for this person (when off they can still check their balance). */
export function helpText(values: MessageTemplate[], pointsEnabled = false, canGivePoints = pointsEnabled): string {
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
  // No picker for a guest or someone from another organization (sending is refused with a reason).
  if (!giver || !giver.id || giver.isGuest) return null;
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
async function trySave(deps: SlackHandlerDeps, prepared: PreparedKudos): Promise<{ ok: true; kudos: SavedKudos } | { ok: false; error: string }> {
  try {
    return { ok: true, kudos: await saveKudos(deps, prepared) };
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, error: friendlyPointsError(error) };
    throw error;
  }
}

type SendOutcome = { ok: true; prepared: PreparedKudos; kudos: SavedKudos } | { ok: false; field: DraftField; error: string };

/** Validate and save (once per Slack request key). Nothing is posted. */
async function prepareAndSave(deps: SlackHandlerDeps, draft: KudosDraft): Promise<SendOutcome> {
  const prepared = await prepareKudos(deps, draft);
  if (!prepared.ok) return prepared;
  const saved = await trySave(deps, prepared);
  if (!saved.ok) return { ok: false, field: "points", error: saved.error };
  return { ok: true, prepared, kudos: saved.kudos };
}

/**
 * Waits for `work` up to the reply budget. In time: its result. Late: Slack is answered now and
 * `late` runs with the result once it's ready (after the response, like defer()).
 */
async function answerInTime<T>(
  deps: SlackHandlerDeps,
  startedAt: number,
  work: Promise<T>,
  late: (result: T) => Promise<void>,
  lateFailed: () => Promise<void>,
): Promise<{ inTime: true; result: T } | { inTime: false }> {
  // The budget counts from when the request arrived, so the reads before the save count too.
  const left = Math.max(0, (deps.replyBudgetMs ?? SLACK_REPLY_BUDGET_MS) - (Date.now() - startedAt));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), left);
  });
  try {
    const first = await Promise.race([work.then((result) => ({ result })), timeout]);
    if (first !== "late") return { inTime: true, result: first.result };
  } finally {
    clearTimeout(timer);
  }
  deps.defer(async () => {
    let result: T;
    try {
      result = await work;
    } catch (error) {
      await lateFailed();
      throw error;
    }
    await late(result);
  });
  return { inTime: false };
}

/** Post the card and DMs; tell the giver if the card couldn't be posted. */
async function announceAndTell(deps: SlackHandlerDeps, prepared: PreparedKudos, kudos: Kudos, notify: (text: string) => Promise<void>) {
  const result = await announceKudos(deps, prepared, kudos);
  if (result.errors.length > 0) console.error("kudos announce errors", kudos.id, result.errors);
  if (result.cardTs === null) {
    await notify(
      `Your kudos was saved, but we couldn't post it in <#${prepared.channelId}>. If the channel is private, invite the Kudos app to it.`,
    );
  }
}

/** Announce in the background; tell the giver if the card couldn't be posted. */
function deferAnnounce(deps: SlackHandlerDeps, prepared: PreparedKudos, kudos: Kudos, notify: (text: string) => Promise<void>) {
  deps.defer(() => announceAndTell(deps, prepared, kudos, notify));
}

/** POST /api/slack/commands (already signature-verified). */
/** What a slash command answers: ephemeral text (null = nothing, e.g. the form was opened), and a new kudos to announce. */
interface SlashResult {
  reply: string | null;
  sent?: { prepared: PreparedKudos; kudos: SavedKudos };
}

/** Everything a slash command does, so all of it (reads included) counts toward Slack's reply budget. */
async function slashWork(deps: SlackHandlerDeps, params: URLSearchParams): Promise<SlashResult> {
  const giverSlackId = params.get("user_id") ?? "";
  const triggerId = params.get("trigger_id") ?? "";
  const [values, settings] = await Promise.all([deps.store.listTemplates(), deps.store.getSettings()]);
  const parsed = parseKudosCommand(params.get("text") ?? "", values, settings.pointOptions);

  if (parsed.kind === "help") return { reply: helpText(values, settings.pointsEnabled, await givesPoints(deps, giverSlackId, settings.pointsEnabled)) };
  if (parsed.kind === "balance" || parsed.kind === "prizes") return { reply: await pointsReply(deps, giverSlackId, parsed.kind) };

  if (parsed.unknownValue) {
    return {
      reply:
        `I don't know the value \`${escapeMrkdwn(parsed.unknownValue)}\`. Try one of these: ${valuesList(values)}\n` +
        `Or leave the value out: \`${SLASH_COMMAND} @teammate your message\``,
    };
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
          templateId: parsed.templateId,
          message: parsed.message,
          points: amounts.size === 1 ? [...amounts][0] : undefined,
        },
        await modalPoints(deps, giverSlackId),
      ),
    );
    return { reply: null };
  }

  // A replay of a command we already saved (same trigger id): say so, change nothing.
  const slackRequestKey = triggerId || null;
  if (slackRequestKey && (await deps.store.findKudosBySlackRequestKey(slackRequestKey))) return { reply: ALREADY_SENT_TEXT };

  const outcome = await prepareAndSave(deps, {
    giverSlackId,
    recipientSlackIds: parsed.recipientSlackIds,
    templateId: parsed.templateId,
    message: parsed.message,
    source: "slash_command",
    contextPermalink: null,
    pointsBySlackId: parsed.pointsBySlackId,
    slackRequestKey,
  });
  if (!outcome.ok) return { reply: outcome.error };
  if (!outcome.kudos.created) return { reply: ALREADY_SENT_TEXT };
  return { reply: sentText(outcome.prepared), sent: { prepared: outcome.prepared, kudos: outcome.kudos } };
}

/** POST /api/slack/commands (already signature-verified). */
export async function handleSlashCommand(deps: SlackHandlerDeps, params: URLSearchParams): Promise<Response> {
  const startedAt = Date.now();
  const responseUrl = params.get("response_url") ?? "";
  const tell = async (text: string) => {
    if (responseUrl) await deps.slack.respond(responseUrl, { text });
  };

  const answer = await answerInTime(
    deps,
    startedAt,
    slashWork(deps, params),
    // Too slow for Slack: the result follows through response_url.
    async (result) => {
      if (result.reply) await tell(result.reply);
      if (result.sent) await announceAndTell(deps, result.sent.prepared, result.sent.kudos, tell);
    },
    () => tell("Sorry, something went wrong. Please try again."),
  );
  if (!answer.inTime) return ephemeral(STILL_SENDING_TEXT);
  const result = answer.result;
  if (result.sent) deferAnnounce(deps, result.sent.prepared, result.sent.kudos, tell);
  return result.reply === null ? ack() : ephemeral(result.reply);
}

interface InteractionPayload {
  type: string;
  callback_id?: string;
  trigger_id?: string;
  user?: { id: string };
  channel?: { id: string };
  message?: { user?: string; ts?: string };
  view?: Parameters<typeof readKudosModal>[0] & { id?: string; callback_id?: string };
}

/** POST /api/slack/interactions (already signature-verified). */
export async function handleInteraction(deps: SlackHandlerDeps, payload: InteractionPayload): Promise<Response> {
  const startedAt = Date.now();
  const userId = payload.user?.id ?? "";

  if (payload.type === "message_action" && payload.callback_id === MESSAGE_SHORTCUT_CALLBACK_ID) {
    const values = await deps.store.listTemplates();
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
    // Submitting the same modal again (e.g. after Slack's timeout) keeps its view id: one kudos.
    const slackRequestKey = payload.view.id || null;
    const view = payload.view;
    // Null: a repeat of a modal already saved (it just closes).
    const work = (async (): Promise<SendOutcome | null> => {
      if (slackRequestKey && (await deps.store.findKudosBySlackRequestKey(slackRequestKey))) return null;
      const answers = readKudosModal(view);
      const { contextChannelId, contextMessageTs } = answers.metadata;
      const contextPermalink =
        contextChannelId && contextMessageTs ? await deps.slack.getPermalink(contextChannelId, contextMessageTs) : null;
      return prepareAndSave(deps, {
        giverSlackId: userId,
        recipientSlackIds: answers.recipientSlackIds,
        templateId: answers.templateId,
        // Modal text is plain text; make it Slack-safe before storing/posting.
        message: escapeMrkdwn(answers.message),
        source: answers.metadata.source,
        contextPermalink,
        // The modal's picker is "points for each person".
        pointsBySlackId: Object.fromEntries(answers.recipientSlackIds.map((id) => [id, answers.points])),
        slackRequestKey,
      });
    })();
    const dm = async (text: string) => {
      await deps.slack.postMessage({ channel: userId, text });
    };

    const answer = await answerInTime(
      deps,
      startedAt,
      work,
      // Too slow for Slack: the modal is closed now, and a problem arrives as a DM.
      async (outcome) => {
        if (!outcome) return;
        if (!outcome.ok) await dm(`Your kudos wasn't sent: ${outcome.error}`);
        else if (outcome.kudos.created) await announceAndTell(deps, outcome.prepared, outcome.kudos, dm);
      },
      () => dm(SOMETHING_WRONG_TEXT),
    );
    if (!answer.inTime) return ack();
    const outcome = answer.result;
    if (!outcome) return ack();
    if (!outcome.ok) return Response.json({ response_action: "errors", errors: { [outcome.field]: outcome.error } });
    if (outcome.kudos.created) deferAnnounce(deps, outcome.prepared, outcome.kudos, dm);
    // Empty 200 closes the modal; the card shows up in the channel.
    return ack();
  }

  return ack();
}

interface EventPayload {
  type?: string;
  event_id?: string;
  event?: { type?: string; user?: SlackUser };
}

/**
 * Keeps people in sync when someone joins or changes their profile. Each event id is handled
 * once: Slack retries a delivery it thinks we missed (X-Slack-Retry-Num), and a retry of one we
 * already took is skipped.
 */
export async function handleEvent(deps: SlackHandlerDeps, body: EventPayload): Promise<void> {
  const event = body.event;
  if (body.type !== "event_callback" || !event?.user) return;
  if (event.type !== "team_join" && event.type !== "user_change") return;
  if (body.event_id && !(await deps.store.claimSlackEvent(body.event_id))) return;
  const user = event.user;
  if (slackUserToPerson(user).isBot) return;
  deps.defer(async () => {
    // Guests and other organizations are never added (one already here is deactivated).
    await savePersonFromEvent(deps, user);
  });
}
