/**
 * Reading the Admin → Surveys builder form and the member answer forms (pure, so both are tested
 * without a browser). The builder sends its questions as JSON in one field; the answer forms send
 * one field per question (`q_<question id>`), choices by their index.
 */
import type { OnboardingDay, PulseCadence, SurveyAnonymity, SurveyAnswers, SurveyAudience, SurveyKind, SurveyQuestion, SurveyQuestionType } from "@/lib/domain/types";
import { parseIsoDate, startOfZonedDay } from "@/lib/time/zoned";
import { defaultCloseDays, numberRange, ONBOARDING_DAYS, PULSE_CADENCES, QUESTION_TYPES, SURVEY_KINDS, surveyProblem, type SurveyInput, type SurveyQuestionInput } from "./rules";

export interface FormReader {
  get(name: string): string | null;
  getAll(name: string): string[];
  has(name: string): boolean;
}

/** A FormData as a FormReader (strings only). */
export function readForm(form: FormData): FormReader {
  return {
    get: (name) => {
      const v = form.get(name);
      return typeof v === "string" ? v : null;
    },
    getAll: (name) => form.getAll(name).filter((v): v is string => typeof v === "string"),
    has: (name) => form.has(name),
  };
}

const int = (v: string | null) => (v !== null && /^\s*-?\d+\s*$/.test(v) ? Number(v) : NaN);

/** The builder's questions JSON, or why it can't be read. */
export function parseQuestionsJson(raw: string | null): { ok: true; questions: SurveyQuestionInput[] } | { ok: false; message: string } {
  let data: unknown;
  try {
    data = JSON.parse(raw ?? "");
  } catch {
    return { ok: false, message: "The questions couldn't be read. Reload the page and try again." };
  }
  if (!Array.isArray(data)) return { ok: false, message: "The questions couldn't be read. Reload the page and try again." };
  const questions: SurveyQuestionInput[] = [];
  for (const item of data) {
    const q = item as Record<string, unknown> | null;
    if (!q || typeof q !== "object" || !QUESTION_TYPES.includes(q.type as SurveyQuestionType) || typeof q.prompt !== "string") {
      return { ok: false, message: "The questions couldn't be read. Reload the page and try again." };
    }
    const type = q.type as SurveyQuestionType;
    const options = Array.isArray(q.options) ? q.options.filter((o): o is string => typeof o === "string") : [];
    questions.push({
      type,
      prompt: q.prompt,
      options: type === "single" || type === "multi" ? options.map((o) => o.trim()).filter(Boolean) : [],
      required: q.required !== false,
      category: typeof q.category === "string" && q.category.trim() ? q.category.trim() : null,
    });
  }
  return { ok: true, questions };
}

/**
 * The builder form as a SurveyInput. `kind`: the saved survey's (it never changes), or the one the
 * new-survey form says. Questions are read only while they can still change; the reward only when
 * the form has the field (super admins with points on).
 */
export function parseSurveyForm(
  form: FormReader,
  options: { kind: SurveyKind | null; timeZone: string; questionsLocked: boolean },
): { ok: true; input: SurveyInput } | { ok: false; message: string } {
  const kind = options.kind ?? (form.get("kind") as SurveyKind | null);
  if (!kind || !SURVEY_KINDS.includes(kind)) return { ok: false, message: "Pick a survey type: custom, pulse or onboarding" };
  const anonymity: SurveyAnonymity = kind === "onboarding" ? "attributed" : form.get("anonymity") === "attributed" ? "attributed" : "anonymous";
  const audience: SurveyAudience = kind !== "onboarding" && form.get("audience") === "people" ? "people" : "everyone";
  const opensOn = (form.get("opensOn") ?? "").trim();
  let opensAt: Date | null = null;
  if (kind === "custom" && opensOn) {
    const date = parseIsoDate(opensOn);
    if (!date) return { ok: false, message: `“${opensOn}” isn't a date.` };
    opensAt = startOfZonedDay(date, options.timeZone);
  }
  const closeRaw = form.get("closeAfterDays");
  const input: SurveyInput = {
    kind,
    title: form.get("title") ?? "",
    intro: (form.get("intro") ?? "").replace(/\r\n/g, "\n").trim(),
    anonymity,
    audience,
    ...(audience === "people" ? { audienceIds: [...new Set(form.getAll("audienceIds").filter(Boolean))] } : {}),
    cadence: kind === "pulse" ? ((PULSE_CADENCES.includes(form.get("cadence") as PulseCadence) ? form.get("cadence") : null) as PulseCadence | null) : null,
    cadenceDay: kind === "pulse" ? int(form.get("cadenceDay")) : null,
    onboardingDay: kind === "onboarding" ? (int(form.get("onboardingDay")) as OnboardingDay) : null,
    opensAt,
    closeAfterDays: closeRaw === null || closeRaw.trim() === "" ? defaultCloseDays(kind) : int(closeRaw),
    announce: kind !== "onboarding" && form.get("announce") === "on",
    ...(form.has("rewardPoints") ? { rewardPoints: (form.get("rewardPoints") ?? "").trim() === "" ? 0 : int(form.get("rewardPoints")) } : {}),
  };
  if (kind === "onboarding" && !ONBOARDING_DAYS.includes(input.onboardingDay as OnboardingDay)) return { ok: false, message: "Pick the check-in day: 7, 30, 60 or 90" };
  if (input.audience === "people" && (input.audienceIds ?? []).length === 0) return { ok: false, message: "Pick at least one person, or send it to everyone." };
  if (!options.questionsLocked) {
    const parsed = parseQuestionsJson(form.get("questions"));
    if (!parsed.ok) return parsed;
    input.questions = parsed.questions;
  }
  const problem = surveyProblem(input);
  return problem ? { ok: false, message: problem } : { ok: true, input };
}

/** The field name of a question in the answer forms. */
export const answerField = (questionId: string) => `q_${questionId}`;

/**
 * A member's answers from a form (the site's, or the Slack modal's values turned into the same
 * shape): numbers for enps / scale, choices by index for single / multi, text as typed. Anything
 * that doesn't fit is passed on as it is, for checkSurveyAnswers() to name the question.
 */
export function readAnswers(questions: readonly SurveyQuestion[], value: (name: string) => string[]): SurveyAnswers {
  const out: SurveyAnswers = {};
  for (const q of questions) {
    const raw = value(answerField(q.id));
    if (raw.length === 0) continue;
    const range = numberRange(q.type);
    if (range) {
      const n = int(raw[0] ?? null);
      if (raw[0]?.trim()) out[q.id] = Number.isNaN(n) ? (raw[0] as string) : n;
    } else if (q.type === "single") {
      const i = int(raw[0] ?? null);
      if (raw[0]?.trim()) out[q.id] = q.options[i] ?? (raw[0] as string);
    } else if (q.type === "multi") {
      const picked = raw.map((r) => q.options[int(r)]).filter((o): o is string => typeof o === "string");
      if (picked.length > 0 || raw.length > 0) out[q.id] = picked.length === raw.length ? picked : raw;
    } else {
      out[q.id] = raw[0] ?? "";
    }
  }
  return out;
}

/** The form shows exactly the survey's current questions (their ids change whenever the questions do). */
export function sameQuestionSet(formIds: readonly string[], questions: readonly Pick<SurveyQuestion, "id">[]): boolean {
  const current = new Set(questions.map((q) => q.id));
  return formIds.length === current.size && new Set(formIds).size === formIds.length && formIds.every((id) => current.has(id));
}

/**
 * The answers to send: every question the form showed, unanswered ones as null. If the questions
 * changed after the form's check, the database sees ids it doesn't know and refuses the answer.
 */
export function formAnswers(formIds: readonly string[], answers: SurveyAnswers): Record<string, SurveyAnswers[string] | null> {
  return { ...Object.fromEntries(formIds.map((id) => [id, null])), ...answers };
}
