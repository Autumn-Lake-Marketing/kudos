/**
 * Pure survey rules: limits, labels, the checks a survey and its answers must pass (the same as
 * kudos_save_survey() / kudos_submit_survey_response() in Postgres, which MemoryStore mirrors),
 * eNPS and averages from the aggregates kudos_survey_results() returns, and the anonymity lock.
 */
import type {
  Person,
  PulseCadence,
  SurveyAnonymity,
  SurveyAnswers,
  SurveyAudience,
  SurveyKind,
  SurveyQuestion,
  SurveyQuestionResult,
  SurveyQuestionType,
  SurveyStatus,
  OnboardingDay,
} from "@/lib/domain/types";

export const MAX_QUESTIONS = 15;
export const MAX_PROMPT = 300;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 10;
export const MAX_OPTION = 75;
export const MAX_TEXT_ANSWER = 2000;
export const MAX_TITLE = 120;
export const MAX_INTRO = 1000;
export const MAX_CATEGORY = 40;
export const MAX_REWARD = 1000;
export const MAX_AUDIENCE = 1000;
/** Anonymous results never unlock with fewer responses than this, whatever Settings says. */
export const MIN_RESPONSES_FLOOR = 3;
export const MAX_MIN_RESPONSES = 1000;
export const MAX_CLOSE_DAYS = 30;
export const ONBOARDING_DAYS: readonly OnboardingDay[] = [7, 30, 60, 90];
export const SURVEY_KINDS: readonly SurveyKind[] = ["custom", "pulse", "onboarding"];
export const QUESTION_TYPES: readonly SurveyQuestionType[] = ["enps", "scale", "single", "multi", "text"];
export const PULSE_CADENCES: readonly PulseCadence[] = ["monthly", "quarterly"];

export const KIND_LABELS: Record<SurveyKind, string> = { custom: "Custom survey", pulse: "Pulse survey", onboarding: "Onboarding check-in" };
export const ANONYMITY_LABELS: Record<SurveyAnonymity, string> = { anonymous: "Anonymous", attributed: "Attributed" };
export const STATUS_LABELS: Record<SurveyStatus, string> = { draft: "Draft", live: "Live", archived: "Archived" };
export const CADENCE_LABELS: Record<PulseCadence, string> = { monthly: "Every month", quarterly: "Every quarter" };
export const AUDIENCE_LABELS: Record<SurveyAudience, string> = { everyone: "Everyone", people: "Picked people" };
export const QUESTION_TYPE_LABELS: Record<SurveyQuestionType, string> = {
  enps: "eNPS (0–10)",
  scale: "Agree scale (1–5)",
  single: "One choice",
  multi: "Several choices",
  text: "Written answer",
};

/** Our own pulse categories (admins can type their own too). */
export const DEFAULT_CATEGORIES: readonly string[] = [
  "Recognition",
  "Growth & learning",
  "Workload & balance",
  "Teamwork",
  "Manager support",
  "Wellbeing",
  "Communication",
];

/** The number range of an enps or scale question. */
export function numberRange(type: SurveyQuestionType): { low: number; high: number } | null {
  if (type === "enps") return { low: 0, high: 10 };
  if (type === "scale") return { low: 1, high: 5 };
  return null;
}

/** The words for each point of the 1–5 scale. */
export const SCALE_LABELS: readonly string[] = ["Strongly disagree", "Disagree", "Neither", "Agree", "Strongly agree"];

/** "0 · Not likely at all" … "10 · Very likely" (the eNPS picker). */
export function enpsOptionLabel(n: number): string {
  if (n === 0) return "0 · Not likely at all";
  if (n === 10) return "10 · Very likely";
  return String(n);
}

/** "1 · Strongly disagree" … "5 · Strongly agree". */
export function scaleOptionLabel(n: number): string {
  return `${n} · ${SCALE_LABELS[n - 1] ?? ""}`;
}

/** Default days a round stays open. */
export function defaultCloseDays(kind: SurveyKind): number {
  return kind === "onboarding" ? 3 : 7;
}

/** A teammate who counts: active, not a guest, not a bot (the only people ever asked). */
export function isCountedTeammate(p: Pick<Person, "isActive" | "isBot"> & { isGuest?: boolean }): boolean {
  return p.isActive && !p.isGuest && !p.isBot;
}

/** Postgres char_length(): characters (code points), not UTF-16 units. */
const chars = (text: string) => [...text].length;

// ---------------------------------------------------------------------------
// Saving a survey
// ---------------------------------------------------------------------------

export interface SurveyQuestionInput {
  type: SurveyQuestionType;
  prompt: string;
  options: string[];
  required: boolean;
  category: string | null;
}

export interface SurveyInput {
  /** New surveys only (it never changes). */
  kind: SurveyKind;
  title: string;
  intro: string;
  anonymity: SurveyAnonymity;
  audience: SurveyAudience;
  /** audience "people": who. Left out = keep the saved people. */
  audienceIds?: string[];
  /** Left out = keep the saved reward (an admin who isn't a super admin never sends it). */
  rewardPoints?: number;
  cadence: PulseCadence | null;
  cadenceDay: number | null;
  onboardingDay: OnboardingDay | null;
  opensAt: Date | null;
  closeAfterDays: number;
  announce: boolean;
  /** Left out = keep the saved questions (once someone answered, they can't change). */
  questions?: SurveyQuestionInput[];
  /** Admin email (new surveys). */
  actor?: string;
}

/** The questions' problem (the same words as kudos_save_survey()), or null. */
export function questionsProblem(questions: readonly SurveyQuestionInput[]): string | null {
  if (questions.length > MAX_QUESTIONS) return `A survey has at most ${MAX_QUESTIONS} questions`;
  let enps = 0;
  for (const [i, q] of questions.entries()) {
    const n = i + 1;
    if (!QUESTION_TYPES.includes(q.type)) return `Question ${n}: pick a question type`;
    const prompt = q.prompt.trim();
    if (chars(prompt) < 1 || chars(prompt) > MAX_PROMPT) return `Question ${n}: write the question (up to ${MAX_PROMPT} characters)`;
    if (q.type === "enps" && (enps += 1) > 1) return "A survey has at most one eNPS question";
    if (q.type === "single" || q.type === "multi") {
      if (q.options.length < MIN_OPTIONS || q.options.length > MAX_OPTIONS) return `Question ${n}: give ${MIN_OPTIONS} to ${MAX_OPTIONS} choices`;
      const trimmed = q.options.map((o) => o.trim());
      if (trimmed.some((o) => chars(o) < 1 || chars(o) > MAX_OPTION) || new Set(trimmed).size !== trimmed.length) {
        return `Question ${n}: each choice is 1 to ${MAX_OPTION} characters, and no two are the same`;
      }
    } else if (q.options.length > 0) {
      return `Question ${n}: only choice questions have choices`;
    }
    if (q.category !== null && (chars(q.category.trim()) < 1 || chars(q.category.trim()) > MAX_CATEGORY)) {
      return `Question ${n}: a category is 1 to ${MAX_CATEGORY} characters`;
    }
  }
  return null;
}

/** The survey's problem (the same rules as kudos_save_survey()), or null. */
export function surveyProblem(input: SurveyInput): string | null {
  if (!SURVEY_KINDS.includes(input.kind)) return "Pick a survey type: custom, pulse or onboarding";
  const title = input.title.trim();
  if (chars(title) < 1 || chars(title) > MAX_TITLE) return `Give the survey a title (up to ${MAX_TITLE} characters)`;
  if (chars(input.intro) > MAX_INTRO) return `Keep the introduction to ${MAX_INTRO.toLocaleString("en-US")} characters`;
  if (input.kind === "onboarding" && input.anonymity !== "attributed") return "Onboarding check-ins are always attributed";
  if (input.rewardPoints !== undefined && (!Number.isInteger(input.rewardPoints) || input.rewardPoints < 0 || input.rewardPoints > MAX_REWARD)) {
    return `The reward is a whole number of points from 0 to ${MAX_REWARD.toLocaleString("en-US")}`;
  }
  if (input.kind === "pulse") {
    if (!input.cadence || !PULSE_CADENCES.includes(input.cadence)) return "Pick how often the pulse survey goes out";
    if (!Number.isInteger(input.cadenceDay) || input.cadenceDay! < 1 || input.cadenceDay! > 28) return "Pick a day of the month from 1 to 28";
  }
  if (input.kind === "onboarding" && !ONBOARDING_DAYS.includes(input.onboardingDay as OnboardingDay)) return "Pick the check-in day: 7, 30, 60 or 90";
  if (!Number.isInteger(input.closeAfterDays) || input.closeAfterDays < 1 || input.closeAfterDays > MAX_CLOSE_DAYS) {
    return `A round stays open 1 to ${MAX_CLOSE_DAYS} days`;
  }
  if (input.audience === "people" && input.audienceIds && input.audienceIds.length > MAX_AUDIENCE) return `Pick at most ${MAX_AUDIENCE.toLocaleString("en-US")} people`;
  return input.questions ? questionsProblem(input.questions) : null;
}

// ---------------------------------------------------------------------------
// Answering
// ---------------------------------------------------------------------------

export type AnswerCheck = { ok: true; answers: SurveyAnswers } | { ok: false; questionId: string | null; message: string };

export const SURVEY_CHANGED_TEXT = "This survey changed since you opened it. Open it again";

const blank = (v: unknown) =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/**
 * Checks answers against the questions, the way kudos_submit_survey_response() does (same order:
 * unknown question ids first, then each question; same words: the question's number, never the
 * answer), and returns them cleaned up: text
 * trimmed, choices in the question's order, unanswered optional questions left out.
 */
export function checkSurveyAnswers(questions: readonly SurveyQuestion[], answers: Readonly<Record<string, unknown>>): AnswerCheck {
  // A form opened before the questions changed sends ids that no longer exist: say so first.
  const known = new Set(questions.map((q) => q.id));
  if (Object.keys(answers).some((id) => !known.has(id))) return { ok: false, questionId: null, message: SURVEY_CHANGED_TEXT };
  const out: SurveyAnswers = {};
  const sorted = [...questions].sort((a, b) => a.position - b.position);
  for (const q of sorted) {
    const n = q.position + 1;
    const v = Object.hasOwn(answers, q.id) ? answers[q.id] : undefined;
    const fail = (message: string): AnswerCheck => ({ ok: false, questionId: q.id, message });
    if (blank(v)) {
      if (q.required) return fail(`Question ${n} needs an answer`);
      continue;
    }
    const range = numberRange(q.type);
    if (range) {
      if (typeof v !== "number" || !Number.isInteger(v) || v < range.low || v > range.high) {
        return fail(`Question ${n}: pick a number from ${range.low} to ${range.high}`);
      }
      out[q.id] = v;
    } else if (q.type === "single") {
      if (typeof v !== "string" || !q.options.includes(v)) return fail(`Question ${n}: pick one of the choices`);
      out[q.id] = v;
    } else if (q.type === "multi") {
      if (!Array.isArray(v) || v.some((c) => typeof c !== "string" || !q.options.includes(c)) || new Set(v).size !== v.length) {
        return fail(`Question ${n}: pick from the choices`);
      }
      out[q.id] = q.options.filter((o) => (v as string[]).includes(o));
    } else {
      if (typeof v !== "string") return fail(`Question ${n}: write your answer as text`);
      const text = v.trim();
      if (chars(text) > MAX_TEXT_ANSWER) return fail(`Question ${n}: keep it to ${MAX_TEXT_ANSWER.toLocaleString("en-US")} characters`);
      out[q.id] = text;
    }
  }
  return { ok: true, answers: out };
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

/** Round half away from zero (as Postgres round() does), so -2.5 is -3 and 2.5 is 3. */
export function roundHalfAway(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n));
}

export interface Enps {
  /** % promoters (9–10) − % detractors (0–6), a whole number from −100 to 100; null with no answers. */
  score: number | null;
  promoters: number;
  passives: number;
  detractors: number;
  total: number;
}

/** eNPS from an enps question's distribution (counts for 0..10). */
export function enpsOf(distribution: readonly number[]): Enps {
  let promoters = 0;
  let passives = 0;
  let detractors = 0;
  distribution.forEach((count, value) => {
    if (value >= 9) promoters += count;
    else if (value >= 7) passives += count;
    else detractors += count;
  });
  const total = promoters + passives + detractors;
  return { score: total === 0 ? null : roundHalfAway((100 * (promoters - detractors)) / total), promoters, passives, detractors, total };
}

/** The mean of a distribution whose first entry counts `low` (null with no answers). */
export function meanOf(distribution: readonly number[], low: number): number | null {
  let sum = 0;
  let count = 0;
  distribution.forEach((c, i) => {
    sum += c * (low + i);
    count += c;
  });
  return count === 0 ? null : sum / count;
}

export interface CategoryAverage {
  category: string;
  /** The mean of every 1–5 answer to the category's scale questions. */
  average: number;
  answers: number;
  questions: number;
}

/** Category averages over the scale (1–5) questions, A to Z. Categories with no answers are left out. */
export function categoryAverages(questions: readonly SurveyQuestionResult[]): CategoryAverage[] {
  const by = new Map<string, { sum: number; answers: number; questions: number }>();
  for (const q of questions) {
    if (q.type !== "scale" || !q.category || !q.distribution) continue;
    const row = by.get(q.category) ?? { sum: 0, answers: 0, questions: 0 };
    q.distribution.forEach((c, i) => {
      row.sum += c * (1 + i);
      row.answers += c;
    });
    row.questions += 1;
    by.set(q.category, row);
  }
  return [...by.entries()]
    .filter(([, r]) => r.answers > 0)
    .map(([category, r]) => ({ category, average: r.sum / r.answers, answers: r.answers, questions: r.questions }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

/** A copy in a random order (Fisher–Yates). Text answers are shown like this, never in the order they came in. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * A round's results can be final only once it's been closed (Close now, or the daily run once its
 * time is up), which waits for answers still being saved. Its time running out isn't enough: an
 * answer that started just before closesAt may still be committing (kudos_survey_results()).
 */
export function roundClosed(round: { closedAt: Date | null }): boolean {
  return round.closedAt !== null;
}

/**
 * Whether a round's results are locked (the same rule as kudos_survey_results()): an anonymous
 * round until it's closed AND has at least `minResponses` responses; an attributed one never.
 */
export function resultsLock(input: { anonymity: SurveyAnonymity; closed: boolean; responses: number; minResponses: number }):
  | { locked: false }
  | { locked: true; reason: "open" | "few" } {
  if (input.anonymity !== "anonymous") return { locked: false };
  if (!input.closed) return { locked: true, reason: "open" };
  if (input.responses < Math.max(MIN_RESPONSES_FLOOR, input.minResponses)) return { locked: true, reason: "few" };
  return { locked: false };
}

const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;

/** Why the results are locked, for the admin page. */
export function lockText(reason: "open" | "few", responses: number, minResponses: number): string {
  if (reason === "open") {
    return `Results are locked until this round is closed. This survey is anonymous: totals show once it's closed, and only if at least ${people(minResponses)} answered.`;
  }
  return `Results stay locked: ${people(responses)} answered, and an anonymous survey needs at least ${people(minResponses)} before anyone sees totals.`;
}

/** The line every survey form shows (Slack and the site). */
export function anonymityNotice(anonymity: SurveyAnonymity, minResponses: number): string {
  if (anonymity === "attributed") return "Your answers are shared with Kudos admins.";
  return `Your answers are anonymous. Admins see totals only, after the survey closes, when at least ${Math.max(MIN_RESPONSES_FLOOR, minResponses)} people have answered.`;
}

/** The admin help text on an anonymous survey's page (rule 3: the reward shows who finished, never what they said). */
export const ANONYMOUS_ADMIN_HELP =
  "Anonymous: you see how many people answered, never who said what. Results show after a round closes with enough answers. A reward for finishing is a points ledger entry, so the ledger (Admin → Points) lists who finished, never their answers.";

/** "+25 points when you finish" (null without a reward or with points off). */
export function rewardLine(rewardPoints: number, pointsEnabled: boolean): string | null {
  if (!pointsEnabled || rewardPoints <= 0) return null;
  return `+${rewardPoints.toLocaleString("en-US")} ${rewardPoints === 1 ? "point" : "points"} when you finish`;
}
