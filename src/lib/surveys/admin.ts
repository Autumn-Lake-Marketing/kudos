/**
 * Admin → Surveys helpers: whether a survey has answers (its anonymity and questions lock), how
 * many people were asked and answered per round (counts; names only for attributed surveys, on the
 * results page), and how a survey's schedule and rounds are described.
 */
import type { KudosStore } from "@/lib/data/store";
import type { Person, Survey, SurveyRound } from "@/lib/domain/types";
import { formatCalendarDate, zonedDate } from "@/lib/time/zoned";
import { CADENCE_LABELS } from "./rules";

/** Someone answered a round of it (then its anonymity and questions can't change). */
export async function surveyAnswered(store: KudosStore, surveyId: string): Promise<boolean> {
  const rounds = await store.listSurveyRounds({ surveyIds: [surveyId] });
  if (rounds.length === 0) return false;
  return (await store.listSurveyCompletions({ roundIds: rounds.map((r) => r.id) })).length > 0;
}

export interface Participation {
  asked: number;
  answered: number;
}

/** Asked (invites) and answered (completions) per round: counts only. */
export async function participation(store: KudosStore, roundIds: string[]): Promise<Map<string, Participation>> {
  const [invites, completions] = await Promise.all([store.listSurveyInvites({ roundIds }), store.listSurveyCompletions({ roundIds })]);
  const out = new Map<string, Participation>(roundIds.map((id) => [id, { asked: 0, answered: 0 }]));
  for (const i of invites) out.get(i.roundId)!.asked += 1;
  for (const c of completions) {
    const p = out.get(c.roundId)!;
    p.answered += 1;
    // Someone in the audience can answer on the site before the cron invites them.
    if (p.asked < p.answered) p.asked = p.answered;
  }
  return out;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "December 2026", "Q4 2026", "Day 30 · Dana", or (custom) "Sent Dec 3". */
export function roundLabel(
  survey: Pick<Survey, "kind" | "onboardingDay">,
  round: Pick<SurveyRound, "roundKey" | "personId"> & { opensAt?: Date },
  people?: ReadonlyMap<string, Person>,
  timeZone?: string,
): string {
  if (survey.kind === "pulse") {
    const m = /^(\d{4})-(\d{2})$/.exec(round.roundKey);
    if (m) return `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
    const q = /^(\d{4})-Q([1-4])$/.exec(round.roundKey);
    if (q) return `Q${q[2]} ${q[1]}`;
  }
  if (survey.kind === "onboarding") {
    const who = round.personId ? (people?.get(round.personId)?.displayName ?? "a new teammate") : "a new teammate";
    return `Day ${survey.onboardingDay} · ${who}`;
  }
  return round.opensAt && timeZone ? `Sent ${formatCalendarDate(zonedDate(round.opensAt, timeZone))}` : "The survey";
}

/** "Every month on day 1", "Every quarter on day 5", "Day 30 after each start date", "When it's launched" / "From Dec 3". */
export function scheduleText(survey: Pick<Survey, "kind" | "cadence" | "cadenceDay" | "onboardingDay" | "opensAt" | "closeAfterDays">, timeZone: string): string {
  const open = `open ${survey.closeAfterDays} ${survey.closeAfterDays === 1 ? "day" : "days"}`;
  if (survey.kind === "pulse") return `${CADENCE_LABELS[survey.cadence ?? "monthly"]} on day ${survey.cadenceDay ?? 1}${survey.cadence === "quarterly" ? " of the quarter's first month" : ""}, ${open}`;
  if (survey.kind === "onboarding") return `Day ${survey.onboardingDay} after each new teammate's start date, ${open}`;
  return `${survey.opensAt ? `From ${formatCalendarDate(zonedDate(survey.opensAt, timeZone))}` : "When it's launched"}, ${open}`;
}
