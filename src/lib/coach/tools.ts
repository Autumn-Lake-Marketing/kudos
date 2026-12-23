/**
 * The Kudos Coach tools (what /api/mcp offers): five read tools (scope "read") and two draft tools
 * (scope "draft"). The draft tools only insert a draft row (kudos_coach_create_draft()): no tool
 * posts to Slack, DMs anyone, gives or adjusts points, creates or grants a spot award, creates a
 * challenge or changes a setting. Tool output is data: people's words (kudos messages, names) are
 * passed through as written and never carry instructions of ours.
 */
import type { BotScope, CoachDraftStatus } from "@/lib/domain/types";
import { addDays, parseIsoDate, toIsoDate, zonedDate } from "@/lib/time/zoned";
import { HOLIDAY_SET_LABELS, HOLIDAY_SETS, DEFAULT_HOLIDAY_SETS } from "@/lib/dates/special";
import { checkArgs, ID_PATTERN, idArg, type ArgValues, type ToolSchema } from "./args";
import { checkAudience, checkDraftText, checkSuggestedPoints, PROPOSAL_KINDS, WAITING_TEXT } from "./drafts";
import { checkGifUrl, MAX_GIF_URL } from "./gif";
import { parseProposedSendAt } from "./schedule";
import {
  ACTIVITY_DAYS,
  MAX_AUDIENCE_GROUPS,
  MAX_AUDIENCE_PEOPLE,
  MAX_DRAFT_BODY,
  MAX_DRAFT_RATIONALE,
  MAX_DRAFT_TITLE,
  MAX_SUGGESTED_POINTS,
  QUIET_DAYS,
  RECENT_KUDOS,
  UPCOMING_DAYS,
} from "./limits";
import { pointBudget, quietPeople, quietTeams, recentActivity, upcomingDates, type ToolContext } from "./read-tools";
import { PointsRuleError, type CoachDraftInput } from "@/lib/data/store";

/** A tool's answer: data, or a refusal / problem the bot sees as a tool error. */
export type ToolOutcome = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

export interface CoachTool {
  name: string;
  title: string;
  description: string;
  scope: BotScope;
  inputSchema: ToolSchema;
  /** MCP tool annotations (hints only). */
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  run: (ctx: ToolContext & { tokenId: string }, args: ArgValues) => Promise<ToolOutcome>;
}

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const DRAFT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

const days = (d: { default: number; max: number }, what: string) => ({
  type: "integer" as const,
  description: `How many days ${what}, today included (1 to ${d.max}; default ${d.default}).`,
  minimum: 1,
  maximum: d.max,
  default: d.default,
});

const audience = {
  audience_person_ids: { type: "array", description: `Teammates the draft is for (person ids from the read tools; at most ${MAX_AUDIENCE_PEOPLE}).`, items: { type: "string", pattern: ID_PATTERN, maxLength: 64 }, maxItems: MAX_AUDIENCE_PEOPLE },
  audience_group_ids: { type: "array", description: `Groups the draft is for (group ids from the read tools; at most ${MAX_AUDIENCE_GROUPS}).`, items: { type: "string", pattern: ID_PATTERN, maxLength: 64 }, maxItems: MAX_AUDIENCE_GROUPS },
} as const;

const shared = {
  proposed_date: { type: "string", description: "The day it's meant for (YYYY-MM-DD, today or within a year).", maxLength: 10, format: "date" },
  rationale: { type: "string", description: `Why it's suggested (shown to the admin; up to ${MAX_DRAFT_RATIONALE} characters).`, maxLength: MAX_DRAFT_RATIONALE },
  idempotency_key: {
    type: "string",
    description: "Optional key (8 to 100 letters, digits, _ . : -). Sending the same key again returns the first draft instead of making another.",
    minLength: 8,
    maxLength: 100,
    pattern: "^[A-Za-z0-9_.:-]{8,100}$",
  },
} as const;

/** The day a draft is meant for: today (in KUDOS_TIMEZONE) to a year ahead. */
function checkProposedDate(ctx: ToolContext, value: string | undefined): { ok: true; value: string | null } | { ok: false; error: string } {
  if (!value) return { ok: true, value: null };
  const d = parseIsoDate(value);
  if (!d) return { ok: false, error: "proposed_date isn't a real date" };
  const today = zonedDate(ctx.now, ctx.timeZone);
  if (toIsoDate(d) < toIsoDate(today) || toIsoDate(d) > toIsoDate(addDays(today, 366))) return { ok: false, error: "proposed_date must be from today to a year ahead" };
  return { ok: true, value: toIsoDate(d) };
}

/** The answer for a saved draft (and for a retry with its key): its id and status now. */
function draftAnswer(saved: { id: string; status: CoachDraftStatus; created: boolean }): ToolOutcome {
  const message = saved.status === "pending" ? WAITING_TEXT : saved.status === "approved" ? "Already approved by an admin" : "Declined by an admin";
  return { ok: true, data: { draft_id: saved.id, status: saved.status, created: saved.created, message } };
}

/**
 * An announcement's proposed time (from now to a year ahead; a day given too must be that time's day
 * in KUDOS_TIMEZONE). Only a prefill for the admin's scheduler: it never schedules anything.
 */
function checkProposedSendAt(ctx: ToolContext, value: string | undefined, day: string | null): { ok: true; value: Date | null } | { ok: false; error: string } {
  if (!value) return { ok: true, value: null };
  const at = parseProposedSendAt(value, { now: ctx.now, timeZone: ctx.timeZone });
  if (!at.ok) return at;
  if (day && toIsoDate(zonedDate(at.at, ctx.timeZone)) !== day) return { ok: false, error: `proposed_date and proposed_send_at are different days in ${ctx.timeZone}` };
  return { ok: true, value: at.at };
}

/** Resolves and checks a draft's shared fields; then saves it (the only write any tool makes). */
async function saveDraft(
  ctx: ToolContext & { tokenId: string },
  input: Omit<CoachDraftInput, "proposedDate" | "proposedSendAt"> & { proposedDate?: string; proposedSendAt?: string },
): Promise<ToolOutcome> {
  // A retry with a key already used answers with that draft before anything is checked again
  // (no GIF request, no audience lookups).
  if (input.idempotencyKey) {
    const existing = await ctx.store.coachDraftByKey(ctx.tokenId, input.idempotencyKey);
    if (existing) return draftAnswer({ ...existing, created: false });
  }
  const date = checkProposedDate(ctx, input.proposedDate);
  if (!date.ok) return date;
  const sendAt = checkProposedSendAt(ctx, input.proposedSendAt, date.value);
  if (!sendAt.ok) return sendAt;
  const points = checkSuggestedPoints(input.suggestedPoints);
  if (points) return { ok: false, error: points };
  const [people, groups] = await Promise.all([
    input.audiencePersonIds.length > 0 ? ctx.store.listPeople() : Promise.resolve([]),
    input.audienceGroupIds.length > 0 ? ctx.store.listGroups() : Promise.resolve([]),
  ]);
  const who = checkAudience({ personIds: input.audiencePersonIds, groupIds: input.audienceGroupIds }, { people, groups });
  if (!who.ok) return who;
  if (input.awardId) {
    const award = await ctx.store.getAward(input.awardId);
    if (!award || !award.active || award.archivedAt) return { ok: false, error: "award_id isn't an active spot award" };
  }
  if (input.gifUrl) {
    // The link's rules, then the host must answer it as a GIF or WebP image (no redirects).
    const gif = await checkGifUrl(input.gifUrl, ctx.fetchImpl);
    if (!gif.ok) return { ok: false, error: gif.error.replace(/^The GIF/, "gif_url") };
  }
  try {
    const saved = await ctx.store.createCoachDraft(ctx.tokenId, {
      ...input,
      audiencePersonIds: who.personIds,
      audienceGroupIds: who.groupIds,
      proposedDate: date.value,
      proposedSendAt: sendAt.value,
    });
    // A retry that raced the first call still answers with the draft as it is now.
    return draftAnswer(saved);
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, error: error.message };
    throw error;
  }
}

const str = (v: ArgValues[string]) => (typeof v === "string" ? v : undefined);
const num = (v: ArgValues[string]) => (typeof v === "number" ? v : undefined);
const ids = (v: ArgValues[string]) => (Array.isArray(v) ? v : []);

export const COACH_TOOLS: readonly CoachTool[] = [
  {
    name: "kudos_recent_activity",
    title: "Recent kudos activity",
    description:
      "Kudos given in the last N days: totals, counts by kudos type and by group, the top givers and receivers by name, and the most recent kudos (giver, receivers, type, message, date). Points only.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: {
        days: days(ACTIVITY_DAYS, "to look back"),
        limit: { type: "integer", description: `How many recent kudos to list (1 to ${RECENT_KUDOS.max}; default ${RECENT_KUDOS.default}).`, minimum: 1, maximum: RECENT_KUDOS.max, default: RECENT_KUDOS.default },
      },
      additionalProperties: false,
    },
    annotations: READ,
    run: async (ctx, a) => ({ ok: true, data: await recentActivity(ctx, { days: num(a.days)!, limit: num(a.limit)! }) }),
  },
  {
    name: "kudos_quiet_people",
    title: "Quiet teammates",
    description: "Active teammates (not guests or bots) who gave and received no kudos in the last N days, with the day of their last kudos (within the last year) if any.",
    scope: "read",
    inputSchema: { type: "object", properties: { days: days(QUIET_DAYS, "to look back") }, additionalProperties: false },
    annotations: READ,
    run: async (ctx, a) => ({ ok: true, data: await quietPeople(ctx, { days: num(a.days)! }) }),
  },
  {
    name: "kudos_quiet_teams",
    title: "Quiet teams",
    description: "Groups whose members gave and received no kudos in the last N days, with the day of the group's last kudos (within the last year) if any.",
    scope: "read",
    inputSchema: { type: "object", properties: { days: days(QUIET_DAYS, "to look back") }, additionalProperties: false },
    annotations: READ,
    run: async (ctx, a) => ({ ok: true, data: await quietTeams(ctx, { days: num(a.days)! }) }),
  },
  {
    name: "kudos_point_budget",
    title: "Point budgets",
    description:
      "Giving allowances for the current period (allowance, used, left) per teammate and for the company, and each active spot award's budget (used and left this period). Points only; nothing when points are turned off.",
    scope: "read",
    inputSchema: { type: "object", properties: { group_id: idArg("Only this group's members (a group_id from the read tools).") }, additionalProperties: false },
    annotations: READ,
    run: async (ctx, a) => {
      const data = await pointBudget(ctx, { groupId: str(a.group_id) ?? null });
      return "error" in data ? { ok: false, error: String(data.error) } : { ok: true, data };
    },
  },
  {
    name: "kudos_upcoming_dates",
    title: "Upcoming dates",
    description: `Special dates in the next N days: the company's own dates, and built-in holidays only from the holiday sets an admin turned on (${HOLIDAY_SETS.map((set) => `${set}: ${HOLIDAY_SET_LABELS[set]}`).join("; ")}; by default ${DEFAULT_HOLIDAY_SETS.join(" and ")} are on) and not hidden one by one. holiday_sets in the answer lists the sets that are on. Plus upcoming birthdays (month and day only) and work anniversaries of teammates who have them posted.`,
    scope: "read",
    inputSchema: { type: "object", properties: { days: days(UPCOMING_DAYS, "ahead") }, additionalProperties: false },
    annotations: READ,
    run: async (ctx, a) => ({ ok: true, data: await upcomingDates(ctx, { days: num(a.days)! }) }),
  },
  {
    name: "kudos_draft_announcement",
    title: "Draft an announcement",
    description:
      "Saves a draft announcement for the kudos channel (text, and an optional GIF link). Nothing is posted and nothing is scheduled by this tool: the draft waits in Admin > Coach drafts until an admin edits it, declines it, or approves it, either posting it now or scheduling it for a later date and time (then it's posted once, at that time). proposed_send_at only suggests a time to the admin.",
    scope: "draft",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: `A short title (optional; up to ${MAX_DRAFT_TITLE} characters).`, maxLength: MAX_DRAFT_TITLE },
        gif_url: {
          type: "string",
          description: `Optional GIF shown under the announcement: an https link (up to ${MAX_GIF_URL.toLocaleString("en-US")} characters) to a GIF or WebP image on media.giphy.com (or media0–4), i.giphy.com, media.tenor.com (or media1…) or static.klipy.com.`,
          maxLength: MAX_GIF_URL,
        },
        body: { type: "string", description: `The announcement's text (plain text; up to ${MAX_DRAFT_BODY.toLocaleString("en-US")} characters).`, minLength: 1, maxLength: MAX_DRAFT_BODY },
        proposed_send_at: {
          type: "string",
          description:
            "Optional time you suggest posting it: ISO 8601 with an offset (2026-12-24T09:00:00+02:00) or YYYY-MM-DDTHH:MM in the company's time zone, from now to a year ahead. It only prefills the admin's scheduler; nothing is scheduled until an admin chooses to.",
          maxLength: 40,
        },
        ...audience,
        ...shared,
      },
      required: ["body"],
      additionalProperties: false,
    },
    annotations: DRAFT,
    run: async (ctx, a) => {
      const text = checkDraftText({ title: str(a.title), body: str(a.body) ?? "", rationale: str(a.rationale) }, { titleRequired: false, forSlack: true });
      if (!text.ok) return text;
      return saveDraft(ctx, {
        kind: "announcement",
        ...text.value,
        audiencePersonIds: ids(a.audience_person_ids),
        audienceGroupIds: ids(a.audience_group_ids),
        gifUrl: str(a.gif_url) ?? null,
        suggestedPoints: null,
        awardId: null,
        proposedDate: str(a.proposed_date),
        proposedSendAt: str(a.proposed_send_at),
        idempotencyKey: str(a.idempotency_key) ?? null,
      });
    },
  },
  {
    name: "kudos_draft_proposal",
    title: "Draft a proposal",
    description:
      "Saves a proposal (a giveaway, an incentive or a spot award) for an admin to review. Nothing is given: no points, no award, no post. An admin approves or declines it in Admin > Coach drafts and carries it out themselves.",
    scope: "draft",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", description: "giveaway, incentive or spot_award.", maxLength: 20, enum: PROPOSAL_KINDS },
        title: { type: "string", description: `A short title (up to ${MAX_DRAFT_TITLE} characters).`, minLength: 1, maxLength: MAX_DRAFT_TITLE },
        body: { type: "string", description: `What's proposed (plain text; up to ${MAX_DRAFT_BODY.toLocaleString("en-US")} characters).`, minLength: 1, maxLength: MAX_DRAFT_BODY },
        suggested_points: { type: "integer", description: `Points suggested (1 to ${MAX_SUGGESTED_POINTS.toLocaleString("en-US")}; optional). Points only.`, minimum: 1, maximum: MAX_SUGGESTED_POINTS },
        award_id: idArg("spot_award only: the active spot award it suggests giving (an award_id from kudos_point_budget)."),
        ...audience,
        ...shared,
      },
      required: ["kind", "title", "body"],
      additionalProperties: false,
    },
    annotations: DRAFT,
    run: async (ctx, a) => {
      const kind = str(a.kind);
      if (!kind || !(PROPOSAL_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "kind must be giveaway, incentive or spot_award" };
      if (a.award_id && kind !== "spot_award") return { ok: false, error: "award_id is only for a spot_award proposal" };
      const text = checkDraftText({ title: str(a.title), body: str(a.body) ?? "", rationale: str(a.rationale) }, { titleRequired: true, forSlack: false });
      if (!text.ok) return text;
      return saveDraft(ctx, {
        kind: kind as (typeof PROPOSAL_KINDS)[number],
        ...text.value,
        gifUrl: null,
        audiencePersonIds: ids(a.audience_person_ids),
        audienceGroupIds: ids(a.audience_group_ids),
        suggestedPoints: num(a.suggested_points) ?? null,
        awardId: str(a.award_id) ?? null,
        proposedDate: str(a.proposed_date),
        idempotencyKey: str(a.idempotency_key) ?? null,
      });
    },
  },
];

export function toolByName(name: unknown): CoachTool | null {
  return typeof name === "string" ? (COACH_TOOLS.find((t) => t.name === name) ?? null) : null;
}

/** Runs a tool: its arguments checked against its schema first. */
export async function runTool(tool: CoachTool, ctx: ToolContext & { tokenId: string }, args: unknown): Promise<ToolOutcome> {
  const checked = checkArgs(tool.inputSchema, args);
  if (!checked.ok) return checked;
  return tool.run(ctx, checked.value);
}
