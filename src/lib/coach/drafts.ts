/**
 * Coach drafts (pure parts): what each kind is, the checks a draft's fields go through (the bot's
 * draft tools and an admin's edit share them; kudos_coach_create_draft() / _edit_draft() and the
 * table check the same again), where an approved proposal is carried out, and the Slack post an
 * approved announcement becomes.
 *
 * A draft never does anything by itself: only an admin's Approve on the site posts an
 * announcement (once, through the SlackClient) and only an admin, on the existing pages, gives
 * points or awards for an approved proposal.
 */
import type { CoachDraft, CoachDraftKind, CoachDraftStatus, KudosGroup, Person } from "@/lib/domain/types";
import { isCountedPerson } from "@/lib/awards/rules";
import { isId } from "./args";
import type { Block, SlackMessage } from "@/lib/slack/client";
import { clip } from "@/lib/slack/blockkit";
import { joinNames, mention } from "@/lib/slack/mrkdwn";
import { cleanLine, cleanMessage, slackSafe, slackSafeName } from "@/lib/qr/text";
import { MAX_AUDIENCE_GROUPS, MAX_AUDIENCE_PEOPLE, MAX_DRAFT_BODY, MAX_DRAFT_RATIONALE, MAX_DRAFT_TITLE, MAX_SUGGESTED_POINTS } from "./limits";

export const DRAFT_KINDS: readonly CoachDraftKind[] = ["announcement", "giveaway", "incentive", "spot_award"];
export const PROPOSAL_KINDS: readonly Exclude<CoachDraftKind, "announcement">[] = ["giveaway", "incentive", "spot_award"];

export const KIND_LABELS: Readonly<Record<CoachDraftKind, string>> = {
  announcement: "Announcement",
  giveaway: "Giveaway",
  incentive: "Incentive",
  spot_award: "Spot award",
};

export const STATUS_LABELS: Readonly<Record<CoachDraftStatus, string>> = { pending: "Waiting", approved: "Approved", declined: "Declined" };

/** What the bot is told after a draft is saved (and on a retry with the same key). */
export const WAITING_TEXT = "Waiting for admin approval";

export function isProposalKind(value: unknown): value is Exclude<CoachDraftKind, "announcement"> {
  return typeof value === "string" && (PROPOSAL_KINDS as readonly string[]).includes(value);
}

const charLength = (text: string) => [...text].length;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A draft's own id (always a uuid). */
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** The text fields of a draft, cleaned (control and invisible characters out, blank lines capped). */
export interface DraftText {
  title: string | null;
  body: string;
  rationale: string | null;
}

/** Cleans and checks a draft's text; a problem (the words shown to the bot or the admin) or the cleaned text. */
export function checkDraftText(
  input: { title?: string | null; body: string; rationale?: string | null },
  options: { titleRequired: boolean; /** An announcement: it must fit a Slack post once formatted. */ forSlack: boolean },
): { ok: true; value: DraftText } | { ok: false; error: string } {
  const title = input.title ? cleanLine(input.title) : "";
  const body = cleanMessage(input.body ?? "");
  const rationale = input.rationale ? cleanMessage(input.rationale) : "";
  if (options.titleRequired && !title) return { ok: false, error: "Give it a title" };
  if (charLength(title) > MAX_DRAFT_TITLE) return { ok: false, error: `Keep the title to ${MAX_DRAFT_TITLE} characters` };
  if (!body) return { ok: false, error: "Write the text" };
  if (charLength(body) > MAX_DRAFT_BODY) return { ok: false, error: `Keep the text to ${MAX_DRAFT_BODY.toLocaleString("en-US")} characters` };
  if (charLength(rationale) > MAX_DRAFT_RATIONALE) return { ok: false, error: `Keep the reason to ${MAX_DRAFT_RATIONALE.toLocaleString("en-US")} characters` };
  const tooLong = options.forSlack ? announcementProblem({ title: title || null, body }) : null;
  if (tooLong) return { ok: false, error: tooLong };
  return { ok: true, value: { title: title || null, body, rationale: rationale || null } };
}

/** Slack's limit on a section's text (in UTF-16 units, as Slack counts). */
const SLACK_SECTION_TEXT = 3000;
export const TOO_LONG_FOR_SLACK_TEXT = "That text is too long once it's formatted for Slack. Please shorten it";

/**
 * Why the text can't be posted whole (escaping and emoji make it longer than Slack takes), or
 * null. Checked when the bot drafts, when an admin edits and again before posting, so a post is
 * never cut short.
 */
export function announcementProblem(draft: Pick<CoachDraft, "title" | "body">): string | null {
  if (slackSafe(draft.body).length > SLACK_SECTION_TEXT) return TOO_LONG_FOR_SLACK_TEXT;
  if (draft.title && `*${slackSafeName(draft.title)}*`.length > SLACK_SECTION_TEXT) return TOO_LONG_FOR_SLACK_TEXT;
  return null;
}

/** Suggested points: a whole number 1–100,000, or none. */
export function checkSuggestedPoints(value: number | null): string | null {
  if (value === null) return null;
  if (!Number.isInteger(value) || value < 1 || value > MAX_SUGGESTED_POINTS) return `Suggested points are a whole number from 1 to ${MAX_SUGGESTED_POINTS.toLocaleString("en-US")}`;
  return null;
}

/**
 * The audience's ids: at most 50 people (active teammates, not guests or bots) and 20 groups, all
 * existing. Duplicates are dropped.
 */
export function checkAudience(
  input: { personIds: readonly string[]; groupIds: readonly string[] },
  known: { people: readonly Person[]; groups: readonly Pick<KudosGroup, "id">[] },
): { ok: true; personIds: string[]; groupIds: string[] } | { ok: false; error: string } {
  const personIds = [...new Set(input.personIds)];
  const groupIds = [...new Set(input.groupIds)];
  if (personIds.length > MAX_AUDIENCE_PEOPLE) return { ok: false, error: `At most ${MAX_AUDIENCE_PEOPLE} people in the audience` };
  if (groupIds.length > MAX_AUDIENCE_GROUPS) return { ok: false, error: `At most ${MAX_AUDIENCE_GROUPS} groups in the audience` };
  const people = new Map(known.people.map((p) => [p.id, p]));
  if (personIds.some((id) => !isId(id) || !isCountedPerson(people.get(id)))) return { ok: false, error: "Someone in the audience isn't an active teammate" };
  if (groupIds.some((id) => !isId(id) || !known.groups.some((g) => g.id === id))) return { ok: false, error: "A group in the audience doesn't exist" };
  return { ok: true, personIds, groupIds };
}

/** Where an admin carries out an approved proposal (nothing is given automatically). */
export function carryOutLinks(kind: CoachDraftKind, options: { canManagePoints: boolean; awardId?: string | null }): { href: string; label: string }[] {
  const points = options.canManagePoints ? [{ href: "/admin/points?tab=give", label: "Give points (Admin > Points)" }] : [];
  if (kind === "spot_award") return [{ href: "/awards/give", label: "Give a spot award" }, { href: "/admin/recognition/awards", label: "Spot awards" }];
  if (kind === "incentive") return [{ href: "/admin/recognition/challenges/new", label: "New challenge" }, ...points];
  if (kind === "giveaway") return [...points, { href: "/admin/recognition/challenges/new", label: "New challenge" }];
  return [];
}

/** The Slack text of an approved announcement: the title in bold, then the body, then who it's for. All of it Slack-safe (no @here / @channel, escaped). */
export function announcementMessage(
  draft: Pick<CoachDraft, "title" | "body" | "audiencePersonIds" | "audienceGroupIds">,
  audience: { people: readonly Pick<Person, "id" | "slackUserId" | "displayName">[]; groups: readonly Pick<KudosGroup, "id" | "name">[] },
): Omit<SlackMessage, "channel"> {
  const title = draft.title ? `*${slackSafeName(draft.title)}*` : null;
  const body = slackSafe(draft.body);
  const people = draft.audiencePersonIds.flatMap((id) => {
    const p = audience.people.find((x) => x.id === id);
    return p ? [mention({ slackUserId: p.slackUserId, displayName: slackSafeName(p.displayName) })] : [];
  });
  const groups = draft.audienceGroupIds.flatMap((id) => {
    const g = audience.groups.find((x) => x.id === id);
    return g ? [`*${slackSafeName(g.name)}*`] : [];
  });
  const who = [...people, ...groups];
  const blocks: Block[] = [];
  if (title) blocks.push({ type: "section", text: { type: "mrkdwn", text: clip(title, 3000) } });
  blocks.push({ type: "section", text: { type: "mrkdwn", text: clip(body, 3000) } });
  if (who.length > 0) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: clip(`For ${joinNames(who)}`, 3000) }] });
  const text = clip([draft.title ? slackSafe(draft.title) : null, body].filter(Boolean).join("\n"), 3000);
  return { text, blocks };
}

/**
 * Whether a Slack error means nothing was posted (Slack answered and refused), so posting again
 * can't double up. A timeout, an HTTP or server error may have posted: the admin is asked to check
 * the channel before trying again.
 */
export function slackDefinitelyRefused(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code !== "string" || (error as Error).name !== "SlackApiError") return false;
  return !code.startsWith("http_") && !["internal_error", "fatal_error", "request_timeout", "service_unavailable", "unknown_error"].includes(code);
}
