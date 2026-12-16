/**
 * The Kudos Coach tools (what /api/mcp offers): five read tools (scope "read") and two draft tools
 * (scope "draft"). The draft tools only insert a draft row (kudos_coach_create_draft()): no tool
 * posts to Slack, DMs anyone, gives or adjusts points, creates or grants a spot award, creates a
 * challenge or changes a setting. Tool output is data: people's words (kudos messages, names) are
 * passed through as written and never carry instructions of ours.
 */
import type { BotScope } from "@/lib/domain/types";
import { isAllowedGifUrl } from "@/lib/gifs/hosts";
import { addDays, parseIsoDate, toIsoDate, zonedDate } from "@/lib/time/zoned";
import { checkArgs, ID_PATTERN, idArg, type ArgValues, type ToolSchema } from "./args";
import { checkAudience, checkDraftText, checkSuggestedPoints, PROPOSAL_KINDS, WAITING_TEXT } from "./drafts";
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
import { curatedGifIndex, curatedGifs, pointBudget, quietPeople, quietTeams, recentActivity, upcomingDates, type ToolContext } from "./read-tools";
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

/** Resolves and checks a draft's shared fields; then saves it (the only write any tool makes). */
async function saveDraft(ctx: ToolContext & { tokenId: string }, input: Omit<CoachDraftInput, "gifUrl" | "gifAlt" | "gifCuratedId" | "proposedDate"> & { gif?: string; proposedDate?: string }): Promise<ToolOutcome> {
  const date = checkProposedDate(ctx, input.proposedDate);
  if (!date.ok) return date;
  const points = checkSuggestedPoints(input.suggestedPoints);
  if (points) return { ok: false, error: points };
  const [people, groups] = await Promise.all([
    input.audiencePersonIds.length > 0 ? ctx.store.listPeople() : Promise.resolve([]),
    input.audienceGroupIds.length > 0 ? ctx.store.listGroups() : Promise.resolve([]),
  ]);
  const who = checkAudience({ personIds: input.audiencePersonIds, groupIds: input.audienceGroupIds }, { people, groups });
  if (!who.ok) return who;
  let gif: { url: string; alt: string; curatedId: string | null } | null = null;
  if (input.gif) {
    if (!input.gif.startsWith("https://")) {
      const found = (await curatedGifIndex(ctx)).get(input.gif);
      if (!found) return { ok: false, error: "gif isn't one of the curated GIFs (see kudos_curated_gifs)" };
      gif = { url: found.url, alt: found.alt, curatedId: input.gif };
    } else if (isAllowedGifUrl(input.gif, ctx.env)) {
      gif = { url: input.gif, alt: "GIF", curatedId: null };
    } else {
      return { ok: false, error: "gif must be a curated GIF's id or a URL on the allowed GIF hosts" };
    }
  }
  if (input.awardId) {
    const award = await ctx.store.getAward(input.awardId);
    if (!award || !award.active || award.archivedAt) return { ok: false, error: "award_id isn't an active spot award" };
  }
  try {
    const saved = await ctx.store.createCoachDraft(ctx.tokenId, {
      ...input,
      gifUrl: gif?.url ?? null,
      gifAlt: gif?.alt ?? null,
      gifCuratedId: gif?.curatedId ?? null,
      audiencePersonIds: who.personIds,
      audienceGroupIds: who.groupIds,
      proposedDate: date.value,
    });
    return { ok: true, data: { draft_id: saved.id, status: "pending", created: saved.created, message: WAITING_TEXT } };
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
    description:
      "Special dates (built-in holidays and the company's own dates) in the next N days, plus upcoming birthdays (month and day only) and work anniversaries of teammates who have them posted.",
    scope: "read",
    inputSchema: { type: "object", properties: { days: days(UPCOMING_DAYS, "ahead") }, additionalProperties: false },
    annotations: READ,
    run: async (ctx, a) => ({ ok: true, data: await upcomingDates(ctx, { days: num(a.days)! }) }),
  },
  {
    name: "kudos_curated_gifs",
    title: "Curated GIFs",
    description: "The admins' curated GIFs for each active kudos type and for announcements, with alt text and a full URL. A draft can use one by its gif_id.",
    scope: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ,
    run: async (ctx) => ({ ok: true, data: await curatedGifs(ctx) }),
  },
  {
    name: "kudos_draft_announcement",
    title: "Draft an announcement",
    description:
      "Saves a draft announcement for the kudos channel. Nothing is posted: the draft waits in Admin > Coach drafts until an admin edits, approves (then it's posted once) or declines it.",
    scope: "draft",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: `A short title (optional; up to ${MAX_DRAFT_TITLE} characters).`, maxLength: MAX_DRAFT_TITLE },
        body: { type: "string", description: `The announcement's text (plain text; up to ${MAX_DRAFT_BODY.toLocaleString("en-US")} characters).`, minLength: 1, maxLength: MAX_DRAFT_BODY },
        gif: { type: "string", description: "Optional GIF: a curated GIF's gif_id (kudos_curated_gifs), or an https URL on the allowed GIF hosts.", maxLength: 1000 },
        ...audience,
        ...shared,
      },
      required: ["body"],
      additionalProperties: false,
    },
    annotations: DRAFT,
    run: async (ctx, a) => {
      const text = checkDraftText({ title: str(a.title), body: str(a.body) ?? "", rationale: str(a.rationale) }, { titleRequired: false });
      if (!text.ok) return text;
      return saveDraft(ctx, {
        kind: "announcement",
        ...text.value,
        gif: str(a.gif),
        audiencePersonIds: ids(a.audience_person_ids),
        audienceGroupIds: ids(a.audience_group_ids),
        suggestedPoints: null,
        awardId: null,
        proposedDate: str(a.proposed_date),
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
      const text = checkDraftText({ title: str(a.title), body: str(a.body) ?? "", rationale: str(a.rationale) }, { titleRequired: true });
      if (!text.ok) return text;
      return saveDraft(ctx, {
        kind: kind as (typeof PROPOSAL_KINDS)[number],
        ...text.value,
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
