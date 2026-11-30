/**
 * The challenge editor's fields (Admin > Recognition > Challenges), pure. Dates are local days in
 * KUDOS_TIMEZONE: claims open at the start of the start day and close at the end of the end day
 * (both optional). Points are only read for super admins and owners while points are on; left
 * out, the saved points are kept.
 */
import type { Challenge, ChallengeAudience, ChallengeEvidence, KudosGroup } from "@/lib/domain/types";
import { addDays, formatCalendarDate, parseIsoDate, startOfZonedDay, toIsoDate, zonedDate } from "@/lib/time/zoned";
import { challengeProblem, MAX_CHALLENGE_POINTS, type ChallengeInput } from "./rules";

const WHOLE = /^\d+$/;

export interface ChallengeFormFields {
  title: string;
  description: string;
  /** null: the field wasn't on the form. */
  points: string | null;
  evidence: string;
  evidencePrompt: string;
  audience: string;
  groupIds: readonly string[];
  startDate: string;
  endDate: string;
  maxClaimsPerPerson: string;
  announce: boolean;
  postCompletions: boolean;
}

export function parseChallengeForm(
  fields: ChallengeFormFields,
  context: { groups: readonly Pick<KudosGroup, "id">[]; canSetPoints: boolean; timeZone: string },
): { ok: true; input: ChallengeInput } | { ok: false; message: string } {
  let points: number | undefined;
  if (context.canSetPoints && fields.points !== null) {
    const raw = fields.points.trim() || "0";
    if (!WHOLE.test(raw) || Number(raw) > MAX_CHALLENGE_POINTS) return { ok: false, message: "Points are a whole number from 0 to 100,000 (0 = no points)." };
    points = Number(raw);
  }
  if (!["none", "optional", "required"].includes(fields.evidence)) return { ok: false, message: "Pick the evidence: none, optional or required." };
  if (!["everyone", "groups"].includes(fields.audience)) return { ok: false, message: "Pick who the challenge is for." };
  const known = new Set(context.groups.map((g) => g.id));
  const groupIds = [...new Set(fields.groupIds)];
  if (groupIds.some((g) => !known.has(g))) return { ok: false, message: "A group you picked was deleted. Reload the page and try again." };
  if (fields.audience === "groups" && groupIds.length === 0) return { ok: false, message: "Pick at least one group, or make it for everyone." };
  const start = fields.startDate.trim() ? parseIsoDate(fields.startDate) : null;
  if (fields.startDate.trim() && !start) return { ok: false, message: "The start date isn't a date." };
  const end = fields.endDate.trim() ? parseIsoDate(fields.endDate) : null;
  if (fields.endDate.trim() && !end) return { ok: false, message: "The end date isn't a date." };
  const max = fields.maxClaimsPerPerson.trim() || "1";
  if (!WHOLE.test(max)) return { ok: false, message: "Claims per person is a whole number from 1 to 100." };
  const input: ChallengeInput = {
    title: fields.title.trim(),
    description: fields.description.trim(),
    ...(points !== undefined ? { points } : {}),
    evidence: fields.evidence as ChallengeEvidence,
    evidencePrompt: fields.evidence === "none" ? "" : fields.evidencePrompt.trim(),
    audience: fields.audience as ChallengeAudience,
    groupIds: fields.audience === "groups" ? groupIds : [],
    startsAt: start ? startOfZonedDay(start, context.timeZone) : null,
    // The end day is included: claims close when the next day starts.
    endsAt: end ? startOfZonedDay(addDays(end, 1), context.timeZone) : null,
    maxClaimsPerPerson: Number(max),
    announce: fields.announce,
    postCompletions: fields.postCompletions,
  };
  const problem = challengeProblem(input);
  return problem ? { ok: false, message: problem === "The end date comes after the start date" ? "The end date can't be before the start date." : `${problem}.` } : { ok: true, input };
}

/** The date inputs' values for a saved challenge (the end shown is the last day claims are taken). */
export function challengeDateFields(c: Pick<Challenge, "startsAt" | "endsAt">, timeZone: string): { startDate: string; endDate: string } {
  return {
    startDate: c.startsAt ? toIsoDate(zonedDate(c.startsAt, timeZone)) : "",
    endDate: c.endsAt ? toIsoDate(zonedDate(new Date(c.endsAt.getTime() - 1), timeZone)) : "",
  };
}

/** "Dec 1 – Dec 31", "From Dec 5", "Until Dec 31", or "No end date". */
export function challengeDatesText(c: Pick<Challenge, "startsAt" | "endsAt">, timeZone: string): string {
  const day = (d: Date) => formatCalendarDate(zonedDate(d, timeZone));
  const last = c.endsAt ? day(new Date(c.endsAt.getTime() - 1)) : null;
  if (c.startsAt && last) return `${day(c.startsAt)} – ${last}`;
  if (c.startsAt) return `From ${day(c.startsAt)}`;
  if (last) return `Until ${last}`;
  return "No end date";
}
