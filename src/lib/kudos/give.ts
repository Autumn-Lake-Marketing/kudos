import { appTimezone } from "@/lib/config";
import { PointsRuleError, type KudosStore, type SavedKudos } from "@/lib/data/store";
import type { Kudos, KudosGif, KudosSource, KudosType, Person } from "@/lib/domain/types";
import { isOwner, ownersFrom } from "@/lib/auth/allowlist";
import { cardImageUrl } from "@/lib/kudos/card";
import { canUseType } from "@/lib/kudos/types";
import { ensurePeople, outsider, workspaceOrUnknown } from "@/lib/people/sync";
import type { AllowancePeriod } from "@/lib/domain/types";
import { countedGiving, countedRole, effectiveGiving, hasAdminRole } from "@/lib/points/giving";
import { checkGive, isPresetAmount, notAnOptionText } from "@/lib/points/math";
import { givingAllowance } from "@/lib/points/service";
import { kudosCard, kudosDm } from "@/lib/slack/cards";
import { isBlockRefusal, type SlackClient } from "@/lib/slack/client";
import { MAX_MESSAGE_LENGTH } from "@/lib/kudos/templates";
import { MAX_RECIPIENTS } from "@/lib/slack/views";

export interface KudosDeps {
  store: KudosStore;
  slack: SlackClient;
}

export interface KudosDraft {
  giverSlackId: string;
  recipientSlackIds: string[];
  /** Slack-safe mrkdwn (escape plain text from modals before passing it in). */
  message: string;
  source: KudosSource;
  contextPermalink: string | null;
  /** Points per recipient Slack id (missing = 0). Optional; plain kudos have none. */
  pointsBySlackId?: Record<string, number>;
  /** The amount came from the form's "Or type any amount" box (super admins only, even when it equals a preset). */
  typedPoints?: boolean;
  /** The Slack request this came from (view id / trigger id): saving it twice makes one kudos. */
  slackRequestKey?: string | null;
  /** The kudos type picked in the form (checked again here and in the database). */
  typeId?: string | null;
  /** The GIF picked in the form (from its metadata, already checked against the host allowlist). */
  gif?: KudosGif | null;
}

/** `card_type`: the form's Kudos type dropdown (CARD_TYPE_BLOCK_ID). */
export type DraftField = "recipients" | "message" | "points" | "card_type";

export interface PreparedKudos {
  draft: KudosDraft;
  giver: Person;
  recipients: Person[];
  channelId: string;
  /** Points for each recipient, aligned with `recipients`. All zero for plain kudos. */
  points: number[];
  totalPoints: number;
  /** Giver's allowance left after this kudos; null when no points are attached or they're a super admin (unlimited). */
  remainingAfter: number | null;
  /** The giver's reset period (for "left to give this week"). */
  period: AllowancePeriod;
  /**
   * Giving is off for the giver, so the points they typed were left off and it goes as a plain
   * kudos. The database would refuse them anyway.
   */
  pointsDropped: boolean;
  /** Why: admin-only point giving is on and they're a member (otherwise their switch is off). */
  pointsDroppedAdminsOnly: boolean;
  /** The card it's posted as (null = plain kudos, or the card couldn't be set). */
  cardType?: KudosType | null;
  /** The GIF to add after saving (kudos_set_gif()); null = none. */
  gif?: KudosGif | null;
  /** The GIF couldn't be saved, so it went without one (the giver is told). */
  gifDropped?: boolean;
}

/**
 * Can this teammate use admins-only cards? An owner (an email in admin_allowlist, read with the
 * store: the service role in Slack, or on the site the teammate's own session, which row level
 * security lets read the table exactly when they're an admin), or their counted admin / super admin
 * role. An owner list that can't be read counts as none (fail closed).
 */
export async function isKudosAdminPerson(store: Pick<KudosStore, "getPersonGiving" | "listOwnerEmails">, person: Person): Promise<boolean> {
  if (!person.isActive || person.isBot || person.isGuest) return false;
  if (person.email && isOwner(await ownersFrom(store), person.email)) return true;
  return hasAdminRole(countedRole(person, await store.getPersonGiving(person.id)));
}

export const CARD_NOT_ALLOWED_TEXT = "You can't use that kudos type. Pick another one, or send it without a type.";

export const GIVER_OUTSIDER_MESSAGE =
  "Kudos are for teammates in this workspace, so guests and people from other organizations can't send them here.";

export function recipientOutsiderMessage(person: Pick<Person, "displayName">, why: "guest" | "external"): string {
  return why === "guest"
    ? `${person.displayName} is a guest in this workspace, so they can't receive kudos. Pick a teammate instead.`
    : `${person.displayName} is from another organization, so they can't receive kudos here. Pick a teammate instead.`;
}

export type PrepareResult = ({ ok: true } & PreparedKudos) | { ok: false; field: DraftField; error: string };

const fail = (field: DraftField, error: string): PrepareResult => ({ ok: false, field, error });

/** Validates a kudos and resolves the people and channel. Nothing is saved or posted. */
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

  const settings = await deps.store.getSettings();
  if (!settings.kudosChannelId) {
    return fail("message", "Kudos isn't connected to a channel yet. Ask an admin to choose one in Kudos admin → Settings.");
  }

  let requestedPoints = recipientSlackIds.map((id) => draft.pointsBySlackId?.[id] ?? 0);
  let totalPoints = requestedPoints.reduce((n, a) => n + a, 0);
  if (totalPoints > 0 && !settings.pointsEnabled) {
    return fail("points", "Points are turned off right now, so kudos can't carry points. Send it without points.");
  }

  const people = await ensurePeople(deps, [draft.giverSlackId, ...recipientSlackIds]);
  const giver = people.get(draft.giverSlackId);
  if (!giver) return fail("recipients", "We couldn't find your Slack profile. Please try again.");
  // Guests and people from other organizations (Slack Connect) aren't part of Kudos.
  // Unknown right now (auth.test failed): people already in the directory keep their saved guest flag.
  const teamId = [giver, ...recipientSlackIds.map((id) => people.get(id))].some((p) => p?.slackTeamId) ? ((await workspaceOrUnknown(deps.slack)) ?? null) : null;
  if (outsider(giver, teamId)) return fail("recipients", GIVER_OUTSIDER_MESSAGE);

  const recipients: Person[] = [];
  for (const id of recipientSlackIds) {
    const person = people.get(id);
    if (!person) return fail("recipients", "We couldn't find one of those teammates in Slack.");
    if (person.isBot) return fail("recipients", "Bots can't receive kudos. Pick a teammate instead.");
    if (outsider(person, teamId)) return fail("recipients", recipientOutsiderMessage(person, outsider(person, teamId)!));
    if (!person.isActive) return fail("recipients", `${person.displayName} is no longer active in Slack.`);
    recipients.push(person);
  }

  // Plain kudos never touch points, so with points off (or 0 points) this is the Phase 1 path.
  let remainingAfter: number | null = null;
  let pointsDropped = false;
  // The company giving mode is in `settings`: in admin-only mode a member can't give points.
  const giving = effectiveGiving(settings, totalPoints > 0 ? countedGiving(giver, await deps.store.getPersonGiving(giver.id)) : null);
  // Only a super admin (their counted role from the database, never what the form showed) may
  // give an amount that isn't one of the presets. Anyone else is refused, with nothing saved,
  // even when their points would otherwise be left off.
  if (totalPoints > 0 && !giving.unlimited && (draft.typedPoints || requestedPoints.some((n) => !isPresetAmount(n, settings.pointOptions)))) {
    return fail("points", notAnOptionText(settings.pointOptions));
  }
  const pointsDroppedAdminsOnly = totalPoints > 0 && !giving.canGive && giving.adminsOnly;
  if (totalPoints > 0 && !giving.canGive) {
    // Giving is off for them (their switch, or admin-only point giving): send it as a plain
    // kudos and say so, rather than refusing it.
    requestedPoints = requestedPoints.map(() => 0);
    totalPoints = 0;
    pointsDropped = true;
  }
  if (totalPoints > 0) {
    const allowance = await givingAllowance(deps.store, giver.id, giving, new Date(), appTimezone());
    const check = checkGive({
      giverId: giver.id,
      recipients: recipients.map((r, i) => ({ personId: r.id, amount: requestedPoints[i]! })),
      config: settings,
      remaining: allowance.remaining,
      canGive: giving.canGive,
      period: giving.period,
      unlimited: giving.unlimited,
    });
    if (!check.ok) return fail(check.problem === "self" ? "recipients" : "points", check.message);
    // A super admin has no "left to give" to report.
    remainingAfter = giving.unlimited ? null : allowance.remaining - totalPoints;
  }

  // The card: re-checked here from the store (never what the form offered). A forged id, an
  // inactive card or an admins-only card from a member is refused and nothing is saved.
  let cardType: KudosType | null = null;
  if (draft.typeId) {
    const type = await deps.store.getKudosType(draft.typeId);
    if (!type || !canUseType(type, await isKudosAdminPerson(deps.store, giver))) return fail("card_type", CARD_NOT_ALLOWED_TEXT);
    cardType = type;
  }

  return {
    ok: true,
    cardType,
    gif: draft.gif ?? null,
    gifDropped: false,
    draft: { ...draft, message, recipientSlackIds },
    giver,
    recipients,
    channelId: settings.kudosChannelId,
    points: requestedPoints,
    totalPoints,
    remainingAfter,
    period: giving.period,
    pointsDropped,
    pointsDroppedAdminsOnly,
  };
}

/**
 * Saves the kudos: with points through the transactional create_kudos_with_points function
 * (which re-checks the allowance under a lock), otherwise exactly as in Phase 1. Throws
 * PointsRuleError if a points rule refuses it (e.g. the allowance ran out in the meantime).
 * kudos.value_id (the old templates) is never written.
 */
export async function saveKudos(deps: KudosDeps, prepared: PreparedKudos): Promise<SavedKudos> {
  return attachGif(deps, prepared, await attachCard(deps, prepared, await saveNew(deps, prepared)));
}

/**
 * Adds the picked GIF to a newly saved kudos (kudos_set_gif(): the giver, once). If that fails,
 * the kudos is already saved, so it goes out without the GIF and the giver is told.
 */
async function attachGif(deps: KudosDeps, prepared: PreparedKudos, saved: SavedKudos): Promise<SavedKudos> {
  if (!prepared.gif || !saved.created) return saved;
  try {
    await deps.store.setKudosGif({ kudosId: saved.id, giverId: prepared.giver.id, gif: prepared.gif });
    return { ...saved, gif: prepared.gif };
  } catch (error) {
    console.error("kudos GIF not added; sending without it", saved.id, error instanceof Error ? error.name : typeof error);
    prepared.gif = null;
    prepared.gifDropped = true;
    return saved;
  }
}

/**
 * Sets the card on a newly saved kudos (kudos_set_type() checks the giver may use it again). If
 * that fails, the kudos is already saved, so it goes out as a plain kudos instead.
 */
async function attachCard(deps: KudosDeps, prepared: PreparedKudos, saved: SavedKudos): Promise<SavedKudos> {
  if (!prepared.cardType || !saved.created) return saved;
  try {
    await deps.store.setKudosType({ kudosId: saved.id, typeId: prepared.cardType.id, giverId: prepared.giver.id });
    return { ...saved, typeId: prepared.cardType.id };
  } catch (error) {
    console.error("kudos card not set; posting a plain kudos", saved.id, error instanceof Error ? error.message : typeof error);
    prepared.cardType = null;
    return saved;
  }
}

async function saveNew(deps: KudosDeps, prepared: PreparedKudos): Promise<SavedKudos> {
  const slackRequestKey = prepared.draft.slackRequestKey ?? null;
  if (prepared.totalPoints > 0) {
    return deps.store.insertKudosWithPoints({
      giverId: prepared.giver.id,
      recipientIds: prepared.recipients.map((r) => r.id),
      message: prepared.draft.message,
      source: prepared.draft.source,
      contextPermalink: prepared.draft.contextPermalink,
      points: prepared.points,
      timeZone: appTimezone(),
      slackRequestKey,
    });
  }
  return deps.store.insertKudos({
    giverId: prepared.giver.id,
    recipientIds: prepared.recipients.map((r) => r.id),
    message: prepared.draft.message,
    source: prepared.draft.source,
    contextPermalink: prepared.draft.contextPermalink,
    slackRequestKey,
  });
}

export interface AnnounceResult {
  cardTs: string | null;
  cardPermalink: string | null;
  dmsSent: number;
  errors: string[];
}

/** What announceKudos() needs (a prepared kudos, or a QR code's kudos: no points, no card). */
export type AnnounceInput = Pick<PreparedKudos, "giver" | "recipients" | "channelId" | "points" | "cardType">;

/** Posts one card to the kudos channel, then one DM per recipient. Failures are collected, not thrown. */
export async function announceKudos(deps: KudosDeps, prepared: AnnounceInput, kudos: Kudos): Promise<AnnounceResult> {
  const result: AnnounceResult = { cardTs: null, cardPermalink: null, dmsSent: 0, errors: [] };
  const cardInput = {
    giver: prepared.giver,
    recipients: prepared.recipients,
    message: kudos.message,
    contextPermalink: kudos.contextPermalink,
  };

  // With a card: the picture (from the card route at the site's public URL) and a "Give Kudos"
  // button under the usual text; the GIF under the card. No public URL, or Slack refusing a
  // picture: without the GIF, then today's plain card.
  const image = prepared.cardType ? cardImageUrl(kudos) : null;
  const card = prepared.cardType && image ? { title: prepared.cardType.title, imageUrl: image } : null;
  const gif = kudos.gif ?? null;
  try {
    let posted: { channel: string; ts: string } | null = null;
    const tries = [
      { card, gif },
      ...(gif ? [{ card, gif: null }] : []),
      ...(card ? [{ card: null, gif: null }] : []),
    ];
    for (const [i, attempt] of tries.entries()) {
      try {
        posted = await deps.slack.postMessage({ channel: prepared.channelId, ...kudosCard({ ...cardInput, ...attempt }) });
        break;
      } catch (error) {
        // Without the GIF only when Slack refused the blocks (nothing was posted); a timeout or a
        // server error may have posted it, so it's never sent twice. (The card's own fallback is as before.)
        if (i === tries.length - 1 || (attempt.gif && !isBlockRefusal(error))) throw error;
        console.error("kudos picture refused; posting without it", kudos.id, error instanceof Error ? error.message : typeof error);
      }
    }
    if (!posted) throw new Error("not posted");
    result.cardTs = posted.ts;
    await deps.store.setKudosSlackMessage(kudos.id, posted.channel, posted.ts);
    result.cardPermalink = await deps.slack.getPermalink(posted.channel, posted.ts);
  } catch (error) {
    result.errors.push(`card: ${error instanceof Error ? error.message : String(error)}`);
  }

  for (const [i, recipient] of prepared.recipients.entries()) {
    if (!recipient.slackUserId) continue;
    try {
      const dm = (withGif: boolean) =>
        deps.slack.postMessage({
          channel: recipient.slackUserId!,
          ...kudosDm({ ...cardInput, recipient, cardPermalink: result.cardPermalink, points: prepared.points[i] ?? 0, gif: withGif ? gif : null }),
        });
      // Slack refusing the GIF never loses the DM (only a block refusal: a timeout may have sent it).
      await dm(true).catch((error: unknown) => (gif && isBlockRefusal(error) ? dm(false) : Promise.reject(error)));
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
  let kudos: Kudos;
  try {
    kudos = await saveKudos(deps, prepared);
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, field: "points", error: friendlyPointsError(error) };
    throw error;
  }
  return { ok: true, kudos, announce: await announceKudos(deps, prepared, kudos) };
}

/** A database refusal, phrased for the giver. */
export function friendlyPointsError(error: PointsRuleError): string {
  const left = /Not enough points left (this month|this week|this two-week period|this quarter|since the last reset)/.exec(error.message);
  if (left) {
    const when = left[1] === "since the last reset" ? "" : ` ${left[1]}`;
    return `You don't have enough points left to give${when} (someone may have just used them). Try a smaller amount.`;
  }
  return `${error.message.replace(/\.$/, "")}.`;
}
