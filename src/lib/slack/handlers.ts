import { giveAllModal, publishHome, submitGiveAll, toggleCelebrationPost } from "./home";
import { CELEBRATION_ANNIVERSARY_ACTION_ID, CELEBRATION_BIRTHDAY_ACTION_ID, GIVE_ALL_ACTION_ID, GIVE_ALL_CALLBACK_ID, HOME_HELP_ACTION_ID, HOME_LINK_ACTION_ID } from "./ids";
import { isKudosAdminPerson } from "@/lib/kudos/give";
import { usableTypes } from "@/lib/kudos/types";
import { GIVE_KUDOS_ACTION_ID } from "./ids";
import type { KudosType } from "@/lib/domain/types";
import { curatedCandidates } from "@/lib/gifs/curated";
import { chosenService, gifEnv, providerEnabled } from "@/lib/gifs/provider";
import { selectGifs } from "@/lib/gifs/select";
import type { FetchLike } from "@/lib/gifs/types";
import { confirmDirectGiftAddress, openDirectGiftAddress, submitDirectGiftAddress, type AddressView, type ReviewView } from "./direct-gift";
import { DIRECT_GIFT_ADDRESS_ACTION_ID, DIRECT_GIFT_ADDRESS_CALLBACK_ID, DIRECT_GIFT_REVIEW_CALLBACK_ID, SURVEY_MODAL_CALLBACK_ID, SURVEY_START_ACTION_ID } from "./ids";
import { openSurveyModal, submitSurveyModal, type SurveyModalView } from "./surveys";
import { openAwardModal, submitAwardModal, type AwardModalView } from "./awards";
import { AWARD_MODAL_CALLBACK_ID, CHALLENGE_CLAIM_ACTION_ID, CHALLENGE_CLAIM_CALLBACK_ID, CLAIM_REJECT_CALLBACK_ID, GIVE_AWARD_ACTION_ID } from "./ids";
import { handleClaimButton, openClaimModal, submitClaimModal, submitRejectModal, type ClaimModalView, type RejectModalView } from "./challenges";
import { handleQrButton } from "./qr";
import { isOwner, ownersFrom } from "@/lib/auth/allowlist";
import { appLink, appTimezone } from "@/lib/config";
import { PointsRuleError, type SavedKudos } from "@/lib/data/store";
import type { Kudos, Settings } from "@/lib/domain/types";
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
import { parseKudosCommand, type ParsedKudosCommand } from "@/lib/kudos/parse";
import { ensurePeople, savePersonFromEvent, slackUserToPerson } from "@/lib/people/sync";
import { hasAdminRole, periodPhrase } from "@/lib/points/giving";
import { MAX_POINTS_PER_PERSON, OVER_MAX_POINTS_TEXT, POINTS_FORMAT_TEXT, pointsPhrase } from "@/lib/points/math";
import { givingAllowance, givingFor } from "@/lib/points/service";
import { slackJson } from "./blockkit";
import { isBlockRefusal, SlackApiError, type SlackUser } from "./client";
import {
  BALANCE_COMMAND,
  BALANCE_SUBCOMMAND,
  HELP_COMMAND,
  HELP_SUBCOMMAND,
  KUDOS_MODAL_CALLBACK_ID,
  MESSAGE_SHORTCUT_CALLBACK_ID,
  PRIZES_COMMAND,
  PRIZES_SUBCOMMAND,
  REDEEM_CONFIRM_CALLBACK_ID,
  REDEEM_MODAL_CALLBACK_ID,
  SLASH_COMMAND,
} from "./ids";
import { handleHubButton, plainKudosReply } from "./hub";
import { escapeMrkdwn, joinNames, mention } from "./mrkdwn";
import type { Block } from "./client";
import { openRedeemModal, placeFromSlack, PRIZE_SELECT, redrawRedeemModal, submitRedeemModal } from "./redeem";
import { handleRedemptionButton } from "./redemption-buttons";
import { isRedeemOpen, pointsReply, prizesReply, redeemButtonPrizeId } from "./shop";
import {
  chosenGif,
  chosenPoints,
  hasGifPictures,
  withoutGifSection,
  gifActionOf,
  kudosModalWithGifs,
  type GifAction,
  type GifControls,
  type GifPage,
  CUSTOM_POINTS_BLOCK_ID,
  isPointsLineAction,
  viewHasBlock,
  kudosModal,
  kudosModalAfterType,
  kudosModalRedraw,
  modalType,
  POINTS_BLOCK_ID,
  readKudosModal,
  typeActionOf,
  type KudosModalView,
  type ModalPoints,
  type ModalType,
  type TypeAction,
} from "./views";

export interface SlackHandlerDeps extends KudosDeps {
  /** Run work after Slack has been answered (Slack expects a reply within 3 seconds). */
  defer(task: () => Promise<void>): void;
  /** The fetch a GIF service is called with (tests pass a fake; only used when a service is on and keyed). */
  gifFetch?: FetchLike;
  /** How long a kudos save may take before Slack is answered and it finishes in the background. */
  replyBudgetMs?: number;
}

/** Slack gives up after 3 seconds; past this we answer and finish the save in the background. */
export const SLACK_REPLY_BUDGET_MS = 2500;

export const ALREADY_SENT_TEXT = ":white_check_mark: That kudos was already sent, so nothing changed.";
export const STILL_SENDING_TEXT = ":hourglass_flowing_sand: Working on it…";
const SOMETHING_WRONG_TEXT = "Sorry, something went wrong sending your kudos. Please try again.";
/** The kudos went out, but the GIF the giver picked couldn't be saved with it. */
export const GIF_NOT_ADDED_TEXT = "Your kudos was sent, but its GIF couldn't be added.";

const ephemeral = (text: string, blocks?: Block[]) => slackJson({ response_type: "ephemeral", text, ...(blocks ? { blocks } : {}) });
const ack = () => new Response(null, { status: 200 });

/** Who the help is for: what they can do, by the same rules as the form, the balance and the site. */
export interface HelpAudience {
  /** The form offers kudos types (with ready-to-send messages). */
  hasTypes: boolean;
  /** Points are on for the company; when off, the help has no points or prizes lines. */
  pointsEnabled: boolean;
  /** They can attach points right now (effectiveGiving(): their switch, their role and the giving mode). */
  canGivePoints: boolean;
  /** An owner (allowlisted email), admin or super admin: the help links to Kudos admin on the site. */
  isAdmin: boolean;
  /** Surveys are on (Settings): one line about answering them. */
  surveysEnabled?: boolean;
}

/** The help's one survey line (and the App Home's). */
export const SURVEY_HELP_LINE = "• Kudos sends you short surveys in a DM: tap *Start survey* to answer, or answer on the Kudos site under Feedback";

function adminLine(): string {
  const admin = appLink("/admin");
  return admin ? `• <${admin}|Open Kudos admin> on the Kudos site` : "• Open *Admin* on the Kudos site";
}

/**
 * `/kudos help`: everything this person can do. Slack's autocomplete is the same for everyone (one
 * row, `/kudos`), so this reply is where it's personal. With points on, `/kudos` on its own shows
 * points (plainKudosReply()), so the way to the form is a teammate with no message.
 */
export function helpText(audience: Partial<HelpAudience> = {}): string {
  const { hasTypes = false, pointsEnabled = false, isAdmin = false } = audience;
  const canGivePoints = pointsEnabled && (audience.canGivePoints ?? pointsEnabled);
  const give = [
    "*Give kudos* :tada:",
    `• \`${SLASH_COMMAND} @teammate your message\``,
    `• \`${SLASH_COMMAND} @teammate @another thanks for the launch!\` recognizes several people at once`,
    ...(canGivePoints ? [`• \`${SLASH_COMMAND} @teammate +25 thanks!\` adds points (\`@a +25 @b +10\` gives each their own amount)`] : []),
    `• \`${SLASH_COMMAND}${pointsEnabled ? " @teammate" : ""}\` ${pointsEnabled ? "with no message" : "on its own"} opens a form${hasTypes ? ": pick a kudos type for its card and a ready-to-send message (you can edit it)" : ""}`,
    "• Or pick *Give kudos* from the ⋯ menu on any message",
  ];
  const sections = [give.join("\n")];
  if (pointsEnabled) {
    sections.push(
      [
        "*Points and prizes* :gem:",
        canGivePoints
          ? `• \`${SLASH_COMMAND}\` on its own shows your points, with buttons to give kudos and redeem prizes`
          : `• \`${SLASH_COMMAND}\` on its own shows your points and the prizes you can redeem`,
        `• \`${BALANCE_SUBCOMMAND}\` shows your points balance`,
        `• \`${PRIZES_SUBCOMMAND}\` shows prizes you can redeem`,
      ].join("\n"),
    );
  }
  if (audience.surveysEnabled) sections.push(["*Surveys* :memo:", SURVEY_HELP_LINE].join("\n"));
  if (isAdmin) sections.push(["*Kudos admin* :gear:", adminLine()].join("\n"));
  sections.push(`Type \`${HELP_SUBCOMMAND}\` any time to see this list.`);
  return sections.join("\n\n");
}

function pointsSummary(prepared: PreparedKudos): string {
  if (prepared.totalPoints === 0) return "";
  const amounts = new Set(prepared.points);
  if (prepared.recipients.length === 1) return ` with ${pointsPhrase(prepared.totalPoints)}`;
  if (amounts.size === 1) return ` with ${pointsPhrase(prepared.points[0]!)} each`;
  return ` with ${pointsPhrase(prepared.totalPoints)} in all`;
}

export const POINTS_LEFT_OFF_TEXT = "Points aren't turned on for you, so it went without points.";
/** A member's points while admin-only point giving is on. */
export const ADMINS_ONLY_POINTS_LEFT_OFF_TEXT = "Only admins can give points right now, so it went without points.";

function sentText(prepared: PreparedKudos): string {
  const left =
    prepared.remainingAfter === null ? "" : ` You have ${pointsPhrase(prepared.remainingAfter)} left to give ${periodPhrase(prepared.period)}.`;
  const dropped = prepared.pointsDropped ? ` ${prepared.pointsDroppedAdminsOnly ? ADMINS_ONLY_POINTS_LEFT_OFF_TEXT : POINTS_LEFT_OFF_TEXT}` : "";
  return `:tada: Kudos sent to ${joinNames(prepared.recipients.map(mention))}${pointsSummary(prepared)}! It's posted in <#${prepared.channelId}>.${left}${dropped}`;
}

/** The giver and their effective giving (the store's role and settings), or null with points off or for a guest / outsider. */
async function giverGiving(deps: SlackHandlerDeps, giverSlackId: string, settings: Settings) {
  if (!settings.pointsEnabled) return null;
  const giver = (await ensurePeople(deps, [giverSlackId])).get(giverSlackId);
  // No picker for a guest or someone from another organization (sending is refused with a reason).
  if (!giver || !giver.id || giver.isGuest) return null;
  return { giver, giving: await givingFor(deps.store, giver.id, settings) };
}

/** The kudos types this giver may pick, with their messages (admins-only ones for admins); none: no dropdown. */
async function usableKudosTypes(deps: SlackHandlerDeps, giverSlackId: string, types?: KudosType[]): Promise<KudosType[]> {
  const all = types ?? (await deps.store.listKudosTypes());
  if (all.length === 0) return [];
  const giver = (await deps.store.getPeopleBySlackIds([giverSlackId]))[0];
  const admin = giver ? await isKudosAdminPerson(deps.store, giver) : false;
  return usableTypes(all, admin);
}

/** The types for the form's dropdown. */
async function modalTypes(deps: SlackHandlerDeps, giverSlackId: string): Promise<ModalType[]> {
  return (await usableKudosTypes(deps, giverSlackId)).map(modalType);
}

/** The giver's allowance for the modal's points picker, or null when points are off (for everyone or for them). */
async function modalPoints(deps: SlackHandlerDeps, giverSlackId: string): Promise<ModalPoints | null> {
  const settings = await deps.store.getSettings();
  const found = await giverGiving(deps, giverSlackId, settings);
  if (!found || !found.giving.canGive) return null;
  const allowance = await givingAllowance(deps.store, found.giver.id, found.giving, new Date(), appTimezone());
  return {
    options: settings.pointOptions,
    unlimited: allowance.unlimited === true,
    remaining: allowance.remaining,
    allowance: allowance.allowance,
    resetsOn: allowance.resetsOn,
    period: allowance.period,
    dollarsPerPoint: settings.dollarsPerPoint,
  };
}

/**
 * `/kudos` text with a `+N` from a super admin: any amount is points, not only the presets. Only
 * read when there's a `+digit` in the text. This only decides how the text is read; the save
 * checks the role again from the database and refuses a non-preset amount from anyone else.
 */
async function readsAnyAmount(deps: SlackHandlerDeps, giverSlackId: string, settings: Settings, text: string): Promise<boolean> {
  // "+,1500" too: a super admin's badly placed comma is refused, never message text.
  if (!/\+[\d,]/.test(text)) return false;
  return (await giverGiving(deps, giverSlackId, settings))?.giving.unlimited === true;
}

/**
 * What the help offers this person. They're found the way `/kudos balance` and the form find them
 * (ensurePeople(): someone new is added from Slack, a guest or someone from another organization
 * comes back unsaved), and their giving is the same givingFor() / effectiveGiving() (their own
 * switch ?? the company default, their counted role, the giving mode).
 */
async function helpAudience(deps: SlackHandlerDeps, slackUserId: string, settings: Settings): Promise<HelpAudience> {
  const [types, people] = await Promise.all([deps.store.listKudosTypes(), ensurePeople(deps, [slackUserId])]);
  const me = people.get(slackUserId);
  const base = { hasTypes: types.some((t) => t.isActive && t.permission === "all_members"), pointsEnabled: settings.pointsEnabled, surveysEnabled: settings.surveysEnabled };
  // Not found, a guest, someone from another organization or someone who left: no points to give, not an admin here.
  if (!me || !me.id || me.isGuest || !me.isActive) return { ...base, surveysEnabled: false, canGivePoints: false, isAdmin: false };
  const [giving, owners] = await Promise.all([givingFor(deps.store, me.id, settings), ownersFrom(deps.store)]);
  return {
    ...base,
    canGivePoints: settings.pointsEnabled && giving.canGive,
    // Owners as notifyAdminsOfRequest() finds them in Slack (active, an email in admin_allowlist), or
    // their counted role, which gives admin access only with an email (roleForEmail(), is_admin()).
    isAdmin: isOwner(owners, me.email) || (Boolean(me.email?.trim()) && hasAdminRole(giving.role)),
  };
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
export async function answerInTime<T>(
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
  if (prepared.gifDropped) await notify(GIF_NOT_ADDED_TEXT);
}

/** Announce in the background; tell the giver if the card couldn't be posted. */
function deferAnnounce(deps: SlackHandlerDeps, prepared: PreparedKudos, kudos: Kudos, notify: (text: string) => Promise<void>) {
  deps.defer(() => announceAndTell(deps, prepared, kudos, notify));
}

/** What a slash command answers: ephemeral text (null = nothing, e.g. the form was opened), and a new kudos to announce. */
interface SlashResult {
  reply: string | null;
  /** Buttons with the reply (the prize list's Redeem, the hub's). */
  blocks?: Block[];
  sent?: { prepared: PreparedKudos; kudos: SavedKudos };
}

/** An older manifest's commands, still answered: each does one thing whatever text follows it. */
const SINGLE_PURPOSE_COMMANDS: ReadonlyMap<string, "balance" | "prizes" | "help"> = new Map([
  [BALANCE_COMMAND, "balance"],
  [PRIZES_COMMAND, "prizes"],
  [HELP_COMMAND, "help"],
]);

/** A command this app doesn't answer (e.g. one added to the Slack app before the code knows it). */
export const UNKNOWN_COMMAND_TEXT = `Sorry, Kudos doesn't know that command. Type \`${HELP_SUBCOMMAND}\` to see everything you can do.`;

/** Everything a slash command does, so all of it (reads included) counts toward Slack's reply budget. */
async function slashWork(deps: SlackHandlerDeps, params: URLSearchParams): Promise<SlashResult> {
  const command = (params.get("command") ?? "").trim().toLowerCase();
  const singlePurpose = SINGLE_PURPOSE_COMMANDS.get(command);
  // Nothing is read, opened or saved for a command we don't know.
  if (command !== SLASH_COMMAND && !singlePurpose) return { reply: UNKNOWN_COMMAND_TEXT };
  const giverSlackId = params.get("user_id") ?? "";
  const triggerId = params.get("trigger_id") ?? "";
  const settings = await deps.store.getSettings();
  const text = params.get("text") ?? "";
  const anyAmount = !singlePurpose && (await readsAnyAmount(deps, giverSlackId, settings, text));
  const parsed: ParsedKudosCommand = singlePurpose
    ? { kind: singlePurpose, recipientSlackIds: [], pointsBySlackId: {}, message: "" }
    : parseKudosCommand(text, settings.pointOptions, { anyAmount });

  if (parsed.kind === "help") return { reply: helpText(await helpAudience(deps, giverSlackId, settings)) };
  if (parsed.kind === "prizes") {
    const prizes = await prizesReply(deps, giverSlackId);
    return { reply: prizes.text, blocks: prizes.blocks };
  }
  if (parsed.kind === "balance") return { reply: await pointsReply(deps, giverSlackId, parsed.kind) };

  // `/kudos` on its own: their points and what they can do with them. Points off: the form, below.
  if (settings.pointsEnabled && !text.trim()) {
    const plain = await plainKudosReply(deps, giverSlackId, settings);
    return { reply: plain.text, blocks: plain.blocks };
  }

  // A super admin's amount that is badly written or over the limit is refused now, before the form opens or anything is saved.
  if (anyAmount && Object.values(parsed.pointsBySlackId).some((n) => Number.isNaN(n))) return { reply: POINTS_FORMAT_TEXT };
  if (anyAmount && Object.values(parsed.pointsBySlackId).some((n) => n > MAX_POINTS_PER_PERSON)) return { reply: OVER_MAX_POINTS_TEXT };

  // Not enough to send yet: open the form with whatever we understood.
  if (parsed.recipientSlackIds.length === 0 || !parsed.message) {
    const amounts = new Set(Object.values(parsed.pointsBySlackId));
    await deps.slack.openView(
      triggerId,
      kudosModal(
        { source: "modal" },
        {
          recipientSlackIds: parsed.recipientSlackIds,
          message: parsed.message,
          points: amounts.size === 1 ? [...amounts][0] : undefined,
          types: await modalTypes(deps, giverSlackId),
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
    // The slash command has no type; `#words` are part of the message.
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

/**
 * POST /api/slack/commands (already signature-verified): `/kudos` (on its own, `balance` /
 * `prizes` / `help`, or give), and an older manifest's `/kudos-balance`, `/kudos-prizes` and `/kudos-help`.
 */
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
      if (result.reply) await (result.blocks ? deps.slack.respond(responseUrl, { text: result.reply, blocks: result.blocks }) : tell(result.reply));
      if (result.sent) await announceAndTell(deps, result.sent.prepared, result.sent.kudos, tell);
    },
    () => tell("Sorry, something went wrong. Please try again."),
  );
  if (!answer.inTime) return ephemeral(STILL_SENDING_TEXT);
  const result = answer.result;
  if (result.sent) deferAnnounce(deps, result.sent.prepared, result.sent.kudos, tell);
  return result.reply === null ? ack() : ephemeral(result.reply, result.blocks);
}

interface InteractionPayload {
  type: string;
  callback_id?: string;
  trigger_id?: string;
  user?: { id: string };
  channel?: { id: string };
  message?: { user?: string; ts?: string };
  /** block_actions on a message: where an ephemeral reply (or a replacement) goes. */
  response_url?: string;
  view?: KudosModalView;
  /** block_actions: what was clicked. */
  actions?: { action_id?: string; block_id?: string; value?: string; selected_option?: { value?: string } | null }[];
}

/**
 * The GIF section's controls, or null when an admin turned GIFs off (Settings → GIFs) or the
 * switches can't be read (closed: no GIFs, no message words to any GIF service; kudos still send).
 */
async function gifControls(deps: SlackHandlerDeps): Promise<{ controls: GifControls | null; matchMessage: boolean }> {
  let settings;
  try {
    settings = await deps.store.getGifSettings();
  } catch (error) {
    console.warn("GIF settings unreadable; no GIFs this time", error instanceof Error ? error.name : typeof error);
    return { controls: null, matchMessage: false };
  }
  if (!settings.gifsEnabled) return { controls: null, matchMessage: false };
  const env = gifEnv();
  const service = providerEnabled(env) ? chosenService(env) : null;
  return { controls: { service, findForMessage: service !== null && settings.matchMessage }, matchMessage: settings.matchMessage };
}

/**
 * A page of GIFs for a type: a GIF service when one is on (keywords only, the giver's hashed id),
 * else the type's curated GIFs; null when there are none. Never throws (selectGifs()).
 */
async function gifPage(
  deps: SlackHandlerDeps,
  userId: string,
  type: Pick<KudosType, "id" | "title" | "gifKeywords">,
  input: { message: string; offset: number; matchMessage: boolean; search?: string | null; curatedOnly?: boolean },
): Promise<GifPage | null> {
  const env = gifEnv();
  try {
    const curated = curatedCandidates(await deps.store.listCuratedGifs({ kind: "type", typeId: type.id }), (g) => deps.store.curatedGifUrl(g), env);
    // The giver's Kudos id is only needed (hashed) when a service will be asked.
    const personId = providerEnabled(env) ? ((await deps.store.getPeopleBySlackIds([userId]))[0]?.id ?? null) : null;
    const selection = await selectGifs({ type, curated, message: input.message, matchMessage: input.matchMessage, search: input.search, offset: input.offset, curatedOnly: input.curatedOnly, personId, env, fetchImpl: deps.gifFetch });
    if (selection.source === "none") return null;
    return { candidates: selection.candidates, nextOffset: selection.nextOffset, service: selection.service, search: selection.source === "provider" ? (input.search ?? null) : null };
  } catch (error) {
    // GIFs never stop a kudos: no GIF section this time.
    console.warn("GIFs not loaded", error instanceof Error ? error.name : typeof error);
    return null;
  }
}

/**
 * A kudos type picked in the form (or Another wording): answered at once, then the form is
 * redrawn with views.update. The types, their messages, their GIFs and the points picker are read
 * again on the server; only what the person typed or picked comes from the payload (a type they
 * can't use is ignored). If the form changed in the meantime (hash_conflict), this update is
 * dropped.
 */
async function updateFormForType(deps: SlackHandlerDeps, userId: string, view: KudosModalView & { id: string }, action: TypeAction) {
  // Turned-off ones too, so the last message put in the box is still known (only usable ones are offered).
  const all = await deps.store.listKudosTypes({ includeInactive: true });
  const usable = (await usableKudosTypes(deps, userId, all.filter((t) => t.isActive))).map(modalType);
  const { controls, matchMessage } = await gifControls(deps);
  const updated = await kudosModalAfterType(view, action, all, usable, await modalPoints(deps, userId), {
    controls,
    page: (type, message) => gifPage(deps, userId, type, { message, offset: 0, matchMessage }),
  });
  if (!updated) return;
  await updateOrDrop(deps, view, updated);
}

/**
 * Shuffle, Find GIFs for my message or a GIF search (Enter): answered at once, then the GIFs are
 * loaded again for the type picked (Shuffle: the next three, wrapping around) and the form redrawn
 * with the GIF choice cleared. Nothing happens when GIFs are off or the button doesn't apply.
 */
async function updateFormForGifs(deps: SlackHandlerDeps, userId: string, view: KudosModalView & { id: string }, action: GifAction) {
  const answers = readKudosModal(view);
  const meta = answers.metadata;
  const { controls, matchMessage } = await gifControls(deps);
  if (!controls || !answers.typeId) return;
  if (action.kind === "shuffle" && (meta.gn === undefined || !meta.g?.length)) return;
  if (action.kind === "find" && !controls.findForMessage) return;
  if (action.kind === "search" && (!controls.service || !action.text.trim())) return;
  const types = await usableKudosTypes(deps, userId);
  const type = types.find((t) => t.id === answers.typeId);
  if (!type) return;
  const search = action.kind === "search" ? action.text : action.kind === "shuffle" ? (meta.gq ?? null) : null;
  const page = await gifPage(deps, userId, type, {
    message: answers.message,
    offset: action.kind === "shuffle" ? meta.gn! : 0,
    // "Find GIFs for my message" is only offered with Match my message on.
    matchMessage: action.kind === "find" ? true : matchMessage,
    search,
    // Shuffle on the type's own GIFs (no service, or it failed) walks that set, never the service.
    curatedOnly: action.kind === "shuffle" && !meta.gs,
  });
  await updateOrDrop(deps, view, kudosModalWithGifs(view, page, await modalPoints(deps, userId), types.map(modalType), controls));
}

/**
 * views.update with the form's hash; a newer change (hash_conflict) wins and this one is dropped.
 * Slack refusing a form that shows GIFs (it couldn't load a picture) gets the same form once more
 * without its GIF section, so the type's message, card and points still change.
 */
async function updateOrDrop(deps: SlackHandlerDeps, view: KudosModalView & { id: string }, updated: Block) {
  try {
    await deps.slack.updateView({ viewId: view.id, hash: view.hash, view: updated });
  } catch (error) {
    if (error instanceof SlackApiError && error.code === "hash_conflict") return;
    // Only Slack refusing the blocks (a picture it can't load): anything else isn't the GIFs' doing.
    if (!isBlockRefusal(error) || !hasGifPictures(updated)) throw error;
    console.warn("form refused with its GIFs; sending it without them", error.code);
    try {
      await deps.slack.updateView({ viewId: view.id, hash: view.hash, view: withoutGifSection(updated) });
    } catch (retry) {
      if (retry instanceof SlackApiError && retry.code === "hash_conflict") return;
      throw retry;
    }
  }
}

/**
 * A super admin changed the points (the picker, the typed amount after Enter) or the people:
 * answered at once, then the form is redrawn with views.update so the gift card line shows the
 * new total. Everything they entered is kept (each input keeps its block_id); the points come
 * from the store again. If the form changed in the meantime (hash_conflict), this one is dropped,
 * as type redraws are: sending it without the hash could undo a newer redraw (a type's new
 * message box). The line names the amount and people it was worked out for, and the next change
 * redraws it.
 */
async function updateFormForPoints(deps: SlackHandlerDeps, userId: string, view: KudosModalView & { id: string }) {
  const updated = kudosModalRedraw(view, await modalPoints(deps, userId), await modalTypes(deps, userId), (await gifControls(deps)).controls);
  await updateOrDrop(deps, view, updated);
}

/** Opens the give form (empty, with this giver's points and types). The trigger id lasts 3 seconds. */
export async function openGiveForm(deps: SlackHandlerDeps, userId: string, triggerId: string, initial: { recipientSlackIds?: string[] } = {}): Promise<void> {
  if (!triggerId) return;
  const [types, points] = await Promise.all([modalTypes(deps, userId), modalPoints(deps, userId)]);
  await deps.slack.openView(triggerId, kudosModal({ source: "modal" }, { ...initial, types }, points));
}

/** POST /api/slack/interactions (already signature-verified). */
export async function handleInteraction(deps: SlackHandlerDeps, payload: InteractionPayload): Promise<Response> {
  const startedAt = Date.now();
  const userId = payload.user?.id ?? "";

  if (payload.type === "message_action" && payload.callback_id === MESSAGE_SHORTCUT_CALLBACK_ID) {
    const author = payload.message?.user;
    await deps.slack.openView(
      payload.trigger_id ?? "",
      kudosModal(
        { source: "message_shortcut", contextChannelId: payload.channel?.id, contextMessageTs: payload.message?.ts },
        { recipientSlackIds: author && author !== userId ? [author] : [], types: await modalTypes(deps, userId) },
        await modalPoints(deps, userId),
      ),
    );
    return ack();
  }

  // "Start survey" (a DM, the reminder, the channel post or the App Home): the modal opens now; who
  // may answer is checked for whoever clicked.
  if (payload.type === "block_actions" && payload.actions?.[0]?.action_id === SURVEY_START_ACTION_ID && userId) {
    await openSurveyModal(deps, { slackUserId: userId, triggerId: payload.trigger_id ?? "", roundId: payload.actions[0].value ?? "" });
    return ack();
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === SURVEY_MODAL_CALLBACK_ID && userId) {
    return submitSurveyModal(deps, userId, payload.view as SurveyModalView);
  }

  // "Submit a claim" (a challenge's announcement or the App Home): the modal opens now; who may
  // claim is checked for whoever clicked.
  if (payload.type === "block_actions" && payload.actions?.[0]?.action_id === CHALLENGE_CLAIM_ACTION_ID && userId) {
    await openClaimModal(deps, { slackUserId: userId, triggerId: payload.trigger_id ?? "", challengeId: payload.actions[0].value ?? "" });
    return ack();
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === CHALLENGE_CLAIM_CALLBACK_ID && userId) {
    return submitClaimModal(deps, userId, payload.view as ClaimModalView);
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === CLAIM_REJECT_CALLBACK_ID && userId) {
    return submitRejectModal(deps, userId, payload.view as RejectModalView);
  }
  // Approve / Reject on a reviewer's claim DM; Approve / Reject / Mark spam on a QR note DM.
  if (payload.type === "block_actions" && !payload.view) {
    const handled = (await handleClaimButton(deps, payload)) ?? (await handleQrButton(deps, payload));
    if (handled) return handled;
  }

  if (payload.type === "block_actions" && payload.view?.callback_id === KUDOS_MODAL_CALLBACK_ID) {
    const view = payload.view;
    const action = payload.actions?.[0] ?? {};
    const typeAction = typeActionOf(action);
    const gifAction = gifActionOf(action);
    // Answer Slack right away; the redraw happens after the response. (A click on an old form's
    // template buttons does nothing: the form still sends what's in the box.)
    if (typeAction && view.id && userId) deps.defer(() => updateFormForType(deps, userId, { ...view, id: view.id! }, typeAction));
    else if (gifAction && view.id && userId) deps.defer(() => updateFormForGifs(deps, userId, { ...view, id: view.id! }, gifAction));
    else if (isPointsLineAction(action) && view.id && userId) deps.defer(() => updateFormForPoints(deps, userId, { ...view, id: view.id! }));
    return ack();
  }

  // The App Home tab: a shout-out to the whole team, Help, and URL buttons (Slack opens the link).
  if (payload.type === "block_actions" && !payload.view?.callback_id && userId) {
    const actionId = payload.actions?.[0]?.action_id ?? "";
    if (actionId === GIVE_ALL_ACTION_ID) {
      if (payload.trigger_id) await deps.slack.openView(payload.trigger_id, giveAllModal());
      return ack();
    }
    if (actionId === HOME_HELP_ACTION_ID) {
      const audience = await helpAudience(deps, userId, await deps.store.getSettings());
      if (payload.trigger_id) {
        await deps.slack.openView(payload.trigger_id, { type: "modal", title: { type: "plain_text", text: "Kudos help", emoji: true }, close: { type: "plain_text", text: "Close", emoji: true }, blocks: [{ type: "section", text: { type: "mrkdwn", text: helpText(audience) } }] });
      }
      return ack();
    }
    if (actionId.startsWith(HOME_LINK_ACTION_ID)) return ack();
    // The Celebrations switches: acked now, saved for whoever clicked and the home redrawn after.
    if (actionId === CELEBRATION_BIRTHDAY_ACTION_ID || actionId === CELEBRATION_ANNIVERSARY_ACTION_ID) {
      const value = payload.actions?.[0]?.value;
      deps.defer(() =>
        toggleCelebrationPost(deps, userId, actionId, value).catch((error: unknown) => {
          console.error("celebration switch failed", error instanceof Error ? error.name : typeof error);
        }),
      );
      return ack();
    }
    // "Give an award" (shown to givers and admins; who may give is checked again on submit).
    if (actionId === GIVE_AWARD_ACTION_ID) {
      await openAwardModal(deps, { slackUserId: userId, triggerId: payload.trigger_id ?? "" });
      return ack();
    }
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === AWARD_MODAL_CALLBACK_ID && userId) {
    return submitAwardModal(deps, userId, payload.view as AwardModalView);
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === GIVE_ALL_CALLBACK_ID && userId) {
    return submitGiveAll(deps, userId, payload.view as Parameters<typeof submitGiveAll>[2]);
  }

  // "Give Kudos" on a posted kudos card, the App Home or the `/kudos` hub: the give form, empty.
  if (payload.type === "block_actions" && payload.actions?.[0]?.action_id === GIVE_KUDOS_ACTION_ID && userId) {
    await openGiveForm(deps, userId, payload.trigger_id ?? "");
    return ack();
  }

  // A direct gift's "Confirm shipping address": the modal opens now (only for the person it's for).
  if (payload.type === "block_actions" && !payload.view && payload.actions?.[0]?.action_id === DIRECT_GIFT_ADDRESS_ACTION_ID && userId) {
    await openDirectGiftAddress(deps, { slackUserId: userId, triggerId: payload.trigger_id ?? "", giftId: payload.actions[0].value ?? "" });
    return ack();
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === DIRECT_GIFT_ADDRESS_CALLBACK_ID && userId) {
    return submitDirectGiftAddress(deps, userId, payload.view as AddressView);
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === DIRECT_GIFT_REVIEW_CALLBACK_ID && userId) {
    return confirmDirectGiftAddress(deps, userId, payload.view as ReviewView);
  }

  // Approve / Decline / Mark redeemed on the admins' DMs, Cancel request on the requester's.
  if (payload.type === "block_actions" && !payload.view) {
    // Redeem prizes / My points on the `/kudos` hub.
    const handled = handleHubButton(deps, payload) ?? handleRedemptionButton(deps, payload);
    if (handled) return handled;
    // "Redeem" on /kudos prizes, "Redeem another reward" on a DM: the modal opens now (the
    // trigger id lasts 3 seconds).
    const action = payload.actions?.[0];
    if (isRedeemOpen(action?.action_id) && userId) {
      await openRedeemModal(deps, { slackUserId: userId, triggerId: payload.trigger_id ?? "", prizeId: redeemButtonPrizeId(action?.value) });
      return ack();
    }
  }

  // A prize picked in the redeem modal: answered at once, redrawn with its fields after.
  if (payload.type === "block_actions" && payload.view?.callback_id === REDEEM_MODAL_CALLBACK_ID) {
    const view = payload.view;
    if (payload.actions?.[0]?.action_id === PRIZE_SELECT && userId) deps.defer(() => redrawRedeemModal(deps, userId, view));
    return ack();
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === REDEEM_MODAL_CALLBACK_ID && userId) {
    return submitRedeemModal(deps, userId, payload.view);
  }
  if (payload.type === "view_submission" && payload.view?.callback_id === REDEEM_CONFIRM_CALLBACK_ID && userId) {
    return placeFromSlack(deps, userId, payload.view);
  }

  if (payload.type === "view_submission" && payload.view?.callback_id === KUDOS_MODAL_CALLBACK_ID) {
    // Submitting the same modal again (e.g. after Slack's timeout) keeps its view id: one kudos.
    const slackRequestKey = payload.view.id || null;
    const view = payload.view;
    const answers = readKudosModal(view);
    // A super admin's custom amount wins over the preset; one that isn't a whole number from 1 to the limit is
    // an inline error on its box, before anything is read or saved.
    const chosen = chosenPoints(answers);
    if (!chosen.ok) {
      const blockId = viewHasBlock(view, chosen.blockId) ? chosen.blockId : POINTS_BLOCK_ID;
      return Response.json({ response_action: "errors", errors: { [blockId]: chosen.error } });
    }
    // Null: a repeat of a modal already saved (it just closes).
    const work = (async (): Promise<SendOutcome | null> => {
      if (slackRequestKey && (await deps.store.findKudosBySlackRequestKey(slackRequestKey))) return null;
      const { contextChannelId, contextMessageTs } = answers.metadata;
      const contextPermalink =
        contextChannelId && contextMessageTs ? await deps.slack.getPermalink(contextChannelId, contextMessageTs) : null;
      // The GIF picked: read from the form's metadata (never a URL the form sent) and checked
      // against the host allowlist again; none while an admin has GIFs turned off.
      const gif = (await gifControls(deps)).controls ? chosenGif(answers, gifEnv()) : null;
      return prepareAndSave(deps, {
        giverSlackId: userId,
        recipientSlackIds: answers.recipientSlackIds,
        // Modal text is plain text; make it Slack-safe before storing/posting.
        message: escapeMrkdwn(answers.message),
        source: answers.metadata.source,
        contextPermalink,
        // The modal's picker (or a super admin's typed amount) is "points for each person". Only a
        // super admin's role, read again on save, lets an amount that isn't a preset through.
        pointsBySlackId: Object.fromEntries(answers.recipientSlackIds.map((id) => [id, chosen.points])),
        typedPoints: chosen.typed,
        slackRequestKey,
        // The type picked; prepareKudos() checks it again (a forged or admins-only type from a member is refused).
        typeId: answers.typeId,
        gif,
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
    if (!outcome.ok) {
      // The message box's block_id changes when a type fills it (message_<n>); a points
      // problem with a typed amount goes on the typed box.
      const blockId =
        outcome.field === "message"
          ? answers.messageBlockId
          : outcome.field === "points"
            ? chosen.typed && viewHasBlock(view, CUSTOM_POINTS_BLOCK_ID)
              ? CUSTOM_POINTS_BLOCK_ID
              : POINTS_BLOCK_ID
            : outcome.field;
      return Response.json({ response_action: "errors", errors: { [blockId]: outcome.error } });
    }
    if (outcome.kudos.created) deferAnnounce(deps, outcome.prepared, outcome.kudos, dm);
    // Empty 200 closes the modal; the card shows up in the channel.
    return ack();
  }

  return ack();
}

interface EventPayload {
  type?: string;
  event_id?: string;
  /** user: a profile for team_join / user_change, a user id for app_home_opened. */
  event?: { type?: string; user?: SlackUser | string; tab?: string };
}

/**
 * Keeps people in sync when someone joins or changes their profile. Each event id is handled
 * once: Slack retries a delivery it thinks we missed (X-Slack-Retry-Num), and a retry of one we
 * already took is skipped.
 */
export async function handleEvent(deps: SlackHandlerDeps, body: EventPayload): Promise<void> {
  const event = body.event;
  if (body.type !== "event_callback" || !event?.user) return;
  // Someone opened Kudos's Home tab: publish it for them (after Slack is answered).
  if (event.type === "app_home_opened") {
    if (event.tab !== "home" || typeof event.user !== "string") return;
    if (body.event_id && !(await deps.store.claimSlackEvent(body.event_id))) return;
    const userId = event.user;
    deps.defer(() => publishHome(deps, userId));
    return;
  }
  if (event.type !== "team_join" && event.type !== "user_change") return;
  if (typeof event.user === "string") return;
  if (body.event_id && !(await deps.store.claimSlackEvent(body.event_id))) return;
  const user = event.user;
  if (slackUserToPerson(user).isBot) return;
  deps.defer(async () => {
    // Guests and other organizations are never added (one already here is deactivated).
    await savePersonFromEvent(deps, user);
  });
}
