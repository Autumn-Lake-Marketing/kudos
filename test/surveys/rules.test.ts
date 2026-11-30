import { describe, expect, it } from "vitest";
import type { SurveyQuestion, SurveyQuestionResult } from "@/lib/domain/types";
import {
  anonymityNotice,
  categoryAverages,
  checkSurveyAnswers,
  enpsOf,
  lockText,
  meanOf,
  questionsProblem,
  resultsLock,
  rewardLine,
  roundClosed,
  roundHalfAway,
  shuffled,
  surveyProblem,
  SURVEY_CHANGED_TEXT,
  type SurveyInput,
  type SurveyQuestionInput,
} from "@/lib/surveys/rules";

const q = (id: string, position: number, type: SurveyQuestion["type"], extra: Partial<SurveyQuestion> = {}): SurveyQuestion => ({
  id,
  surveyId: "s1",
  position,
  type,
  prompt: `Question ${id}`,
  options: type === "single" || type === "multi" ? ["Red", "Green", "Blue"] : [],
  required: true,
  category: null,
  ...extra,
});
const QUESTIONS = [q("e", 0, "enps"), q("s", 1, "scale"), q("one", 2, "single"), q("many", 3, "multi", { required: false }), q("t", 4, "text", { required: false })];
const ok = { e: 8, s: 3, one: "Green" };

const input = (over: Partial<SurveyInput> = {}): SurveyInput => ({
  kind: "custom",
  title: "Team check",
  intro: "",
  anonymity: "anonymous",
  audience: "everyone",
  cadence: null,
  cadenceDay: null,
  onboardingDay: null,
  opensAt: null,
  closeAfterDays: 7,
  announce: false,
  questions: [],
  ...over,
});
const qi = (type: SurveyQuestionInput["type"], extra: Partial<SurveyQuestionInput> = {}): SurveyQuestionInput => ({ type, prompt: "Something?", options: [], required: true, category: null, ...extra });

describe("answer checks (mirror kudos_submit_survey_response())", () => {
  it("passes good answers and cleans them up: text trimmed, choices in the question's order, blanks left out", () => {
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, many: ["Blue", "Red"], t: "  hi  " })).toEqual({ ok: true, answers: { ...ok, many: ["Red", "Blue"], t: "hi" } });
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, many: [], t: "   " })).toEqual({ ok: true, answers: ok });
  });

  it("required questions need an answer", () => {
    expect(checkSurveyAnswers(QUESTIONS, { s: 3, one: "Red" })).toEqual({ ok: false, questionId: "e", message: "Question 1 needs an answer" });
    expect(checkSurveyAnswers(QUESTIONS, { e: 0, s: 3, one: "" })).toMatchObject({ ok: false, message: "Question 3 needs an answer" });
  });

  it("numbers stay in range and whole: eNPS 0-10, scale 1-5", () => {
    for (const bad of [-1, 11, 7.5, "7", NaN]) expect(checkSurveyAnswers(QUESTIONS, { ...ok, e: bad })).toMatchObject({ ok: false, message: "Question 1: pick a number from 0 to 10" });
    for (const bad of [0, 6]) expect(checkSurveyAnswers(QUESTIONS, { ...ok, s: bad })).toMatchObject({ ok: false, message: "Question 2: pick a number from 1 to 5" });
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, e: 0 }).ok).toBe(true);
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, e: 10, s: 5 }).ok).toBe(true);
  });

  it("choices must be the question's own options, without repeats", () => {
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, one: "Purple" })).toMatchObject({ ok: false, message: "Question 3: pick one of the choices" });
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, one: ["Red"] })).toMatchObject({ ok: false, message: "Question 3: pick one of the choices" });
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, many: ["Red", "Red"] })).toMatchObject({ ok: false, message: "Question 4: pick from the choices" });
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, many: ["Purple"] })).toMatchObject({ ok: false, message: "Question 4: pick from the choices" });
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, many: "Red" })).toMatchObject({ ok: false, message: "Question 4: pick from the choices" });
  });

  it("text is up to 2,000 characters (emoji count once), and an unknown question means the survey changed", () => {
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, t: "😀".repeat(2000) }).ok).toBe(true);
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, t: "x".repeat(2001) })).toMatchObject({ ok: false, message: "Question 5: keep it to 2,000 characters" });
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, t: 5 })).toMatchObject({ ok: false, message: "Question 5: write your answer as text" });
    expect(checkSurveyAnswers(QUESTIONS, { ...ok, gone: 1 })).toEqual({ ok: false, questionId: null, message: SURVEY_CHANGED_TEXT });
    // Unknown ids are reported first, before a missing required answer.
    expect(checkSurveyAnswers(QUESTIONS, { gone: null })).toEqual({ ok: false, questionId: null, message: SURVEY_CHANGED_TEXT });
  });

  it("never puts an answer in a message", () => {
    const secret = "my manager is the problem";
    for (const answers of [{ ...ok, one: secret }, { ...ok, many: [secret] }, { ...ok, t: secret.repeat(100) }, { ...ok, e: secret }]) {
      const result = checkSurveyAnswers(QUESTIONS, answers);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain("manager");
    }
  });
});

describe("survey checks (mirror kudos_save_survey())", () => {
  it("15 questions at most, one eNPS at most", () => {
    expect(questionsProblem(Array.from({ length: 15 }, () => qi("text")))).toBeNull();
    expect(questionsProblem(Array.from({ length: 16 }, () => qi("text")))).toBe("A survey has at most 15 questions");
    expect(questionsProblem([qi("enps"), qi("scale"), qi("enps")])).toBe("A survey has at most one eNPS question");
  });

  it("choice questions take 2-10 distinct choices of 1-75 characters; others none; prompts 1-300", () => {
    expect(questionsProblem([qi("single", { options: ["A"] })])).toBe("Question 1: give 2 to 10 choices");
    expect(questionsProblem([qi("multi", { options: Array.from({ length: 11 }, (_, i) => `o${i}`) })])).toBe("Question 1: give 2 to 10 choices");
    expect(questionsProblem([qi("single", { options: ["A", " A "] })])).toMatch(/no two are the same/);
    expect(questionsProblem([qi("single", { options: ["A", "x".repeat(76)] })])).toMatch(/1 to 75 characters/);
    expect(questionsProblem([qi("text", { options: ["A", "B"] })])).toBe("Question 1: only choice questions have choices");
    expect(questionsProblem([qi("text", { prompt: " " })])).toMatch(/write the question/);
    expect(questionsProblem([qi("text", { prompt: "x".repeat(301) })])).toMatch(/up to 300 characters/);
    expect(questionsProblem([qi("scale", { category: "x".repeat(41) })])).toMatch(/category is 1 to 40/);
  });

  it("titles, reward range, pulse cadence, onboarding day and attributed onboarding", () => {
    expect(surveyProblem(input())).toBeNull();
    expect(surveyProblem(input({ title: "  " }))).toMatch(/title/);
    expect(surveyProblem(input({ rewardPoints: 1001 }))).toMatch(/0 to 1,000/);
    expect(surveyProblem(input({ rewardPoints: 2.5 }))).toMatch(/whole number/);
    expect(surveyProblem(input({ kind: "pulse" }))).toMatch(/how often/);
    expect(surveyProblem(input({ kind: "pulse", cadence: "monthly", cadenceDay: 29 }))).toMatch(/1 to 28/);
    expect(surveyProblem(input({ kind: "pulse", cadence: "quarterly", cadenceDay: 1 }))).toBeNull();
    expect(surveyProblem(input({ kind: "onboarding", anonymity: "attributed", onboardingDay: 45 as never }))).toMatch(/7, 30, 60 or 90/);
    expect(surveyProblem(input({ kind: "onboarding", anonymity: "anonymous", onboardingDay: 30 }))).toBe("Onboarding check-ins are always attributed");
    expect(surveyProblem(input({ closeAfterDays: 31 }))).toMatch(/1 to 30 days/);
  });
});

describe("eNPS and averages", () => {
  const dist = (scores: number[]) => Array.from({ length: 11 }, (_, v) => scores.filter((s) => s === v).length);

  it("eNPS = % promoters (9-10) − % detractors (0-6), whole, with the three counts", () => {
    expect(enpsOf(dist([10, 9, 8, 7, 6, 0]))).toEqual({ score: 0, promoters: 2, passives: 2, detractors: 2, total: 6 });
    expect(enpsOf(dist([10, 10, 10]))).toMatchObject({ score: 100 });
    expect(enpsOf(dist([0, 6]))).toMatchObject({ score: -100 });
    expect(enpsOf(dist([9, 9, 7]))).toMatchObject({ score: 67 });
    expect(enpsOf(dist([]))).toEqual({ score: null, promoters: 0, passives: 0, detractors: 0, total: 0 });
    // Rounds half away from zero, like Postgres.
    expect(enpsOf(dist([9, 6, 7, 7, 7, 7, 7, 7]))).toMatchObject({ score: 0 });
    expect(roundHalfAway(-2.5)).toBe(-3);
    expect(roundHalfAway(2.5)).toBe(3);
  });

  it("means from a distribution, and category averages over scale questions only", () => {
    expect(meanOf([1, 0, 0, 0, 1], 1)).toBe(3);
    expect(meanOf([0, 0, 0, 0, 0], 1)).toBeNull();
    const r = (id: string, type: SurveyQuestionResult["type"], category: string | null, distribution?: number[]): SurveyQuestionResult => ({
      id, position: 0, type, prompt: id, category, options: [], answered: 0, ...(distribution ? { distribution } : {}),
    });
    expect(
      categoryAverages([
        r("a", "scale", "Teamwork", [0, 0, 0, 2, 0]),
        r("b", "scale", "Teamwork", [0, 0, 2, 0, 0]),
        r("c", "scale", "Recognition", [1, 0, 0, 0, 1]),
        r("d", "enps", "Recognition", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5]),
        r("e", "scale", null, [5, 0, 0, 0, 0]),
        r("f", "scale", "Wellbeing", [0, 0, 0, 0, 0]),
      ]),
    ).toEqual([
      { category: "Recognition", average: 3, answers: 2, questions: 1 },
      { category: "Teamwork", average: 3.5, answers: 4, questions: 2 },
    ]);
  });

  it("shuffles text answers into a random order (all kept)", () => {
    const items = Array.from({ length: 20 }, (_, i) => `answer ${i}`);
    const seen = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const out = shuffled(items);
      expect([...out].sort()).toEqual([...items].sort());
      seen.add(out.join("|"));
    }
    expect(seen.size).toBeGreaterThan(1);
    expect(shuffled(items, () => 0.999999)).toEqual(items);
  });
});

describe("the anonymity lock (rule 2)", () => {
  it("is closed (results can be final) only once it's been closed, never because its time ran out", () => {
    expect(roundClosed({ closedAt: null })).toBe(false);
    expect(roundClosed({ closedAt: new Date("2026-12-01T00:00:00Z") })).toBe(true);
  });

  it("locks an anonymous round until closed AND at least the minimum (never below 3); attributed never", () => {
    expect(resultsLock({ anonymity: "anonymous", closed: false, responses: 50, minResponses: 3 })).toEqual({ locked: true, reason: "open" });
    expect(resultsLock({ anonymity: "anonymous", closed: true, responses: 2, minResponses: 3 })).toEqual({ locked: true, reason: "few" });
    expect(resultsLock({ anonymity: "anonymous", closed: true, responses: 2, minResponses: 1 })).toEqual({ locked: true, reason: "few" });
    expect(resultsLock({ anonymity: "anonymous", closed: true, responses: 3, minResponses: 3 })).toEqual({ locked: false });
    expect(resultsLock({ anonymity: "attributed", closed: false, responses: 1, minResponses: 3 })).toEqual({ locked: false });
    expect(lockText("open", 4, 5)).toMatch(/locked until this round is closed.*at least 5 people/);
    expect(lockText("few", 1, 3)).toMatch(/1 person answered.*at least 3 people/);
  });

  it("rule 5: the forms say plainly what admins see", () => {
    expect(anonymityNotice("attributed", 3)).toBe("Your answers are shared with Kudos admins.");
    expect(anonymityNotice("anonymous", 5)).toBe("Your answers are anonymous. Admins see totals only, after the survey closes, when at least 5 people have answered.");
    expect(anonymityNotice("anonymous", 1)).toMatch(/at least 3 people/);
  });

  it("a reward line only with a reward and points on", () => {
    expect(rewardLine(25, true)).toBe("+25 points when you finish");
    expect(rewardLine(1, true)).toBe("+1 point when you finish");
    expect(rewardLine(25, false)).toBeNull();
    expect(rewardLine(0, true)).toBeNull();
  });
});
