import { describe, expect, it } from "vitest";
import type { SurveyQuestion } from "@/lib/domain/types";
import { answerField, parseQuestionsJson, parseSurveyForm, readAnswers, readForm } from "@/lib/surveys/form";
import { checkSurveyAnswers } from "@/lib/surveys/rules";

const fd = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return readForm(f);
};

describe("the builder form", () => {
  it("reads the questions JSON, dropping empty choices and choices on non-choice questions", () => {
    expect(parseQuestionsJson('[{"type":"single","prompt":"Q","options":[" A ","","B"],"required":false,"category":" Team "},{"type":"text","prompt":"T","options":["x"]}]')).toEqual({
      ok: true,
      questions: [
        { type: "single", prompt: "Q", options: ["A", "B"], required: false, category: "Team" },
        { type: "text", prompt: "T", options: [], required: true, category: null },
      ],
    });
    expect(parseQuestionsJson("{}").ok).toBe(false);
    expect(parseQuestionsJson('[{"type":"nps","prompt":"x"}]').ok).toBe(false);
  });

  it("reads the reward only when the field is there (a regular admin's form never has it)", () => {
    const base = { kind: "custom", title: "T", questions: "[]" };
    const without = parseSurveyForm(fd(base), { kind: null, timeZone: "Asia/Hebron", questionsLocked: false });
    expect(without.ok && without.input.rewardPoints).toBeUndefined();
    const withIt = parseSurveyForm(fd({ ...base, rewardPoints: "30" }), { kind: null, timeZone: "Asia/Hebron", questionsLocked: false });
    expect(withIt.ok && withIt.input.rewardPoints).toBe(30);
    const empty = parseSurveyForm(fd({ ...base, rewardPoints: "" }), { kind: null, timeZone: "Asia/Hebron", questionsLocked: false });
    expect(empty.ok && empty.input.rewardPoints).toBe(0);
  });

  it("leaves the questions out once they're locked, and keeps the saved kind", () => {
    const parsed = parseSurveyForm(fd({ kind: "custom", title: "T", questions: "garbage" }), { kind: "pulse", timeZone: "Asia/Hebron", questionsLocked: true });
    expect(parsed.ok).toBe(false);
    const ok = parseSurveyForm(fd({ title: "T", cadence: "quarterly", cadenceDay: "5", questions: "garbage" }), { kind: "pulse", timeZone: "Asia/Hebron", questionsLocked: true });
    expect(ok).toMatchObject({ ok: true, input: { kind: "pulse", cadence: "quarterly", cadenceDay: 5 } });
    expect(ok.ok && "questions" in ok.input).toBe(false);
  });
});

describe("the answer forms", () => {
  const qs: SurveyQuestion[] = [
    { id: "e", surveyId: "s", position: 0, type: "enps", prompt: "E", options: [], required: true, category: null },
    { id: "one", surveyId: "s", position: 1, type: "single", prompt: "O", options: ["Red", "Blue"], required: true, category: null },
    { id: "many", surveyId: "s", position: 2, type: "multi", prompt: "M", options: ["A", "B", "C"], required: false, category: null },
    { id: "t", surveyId: "s", position: 3, type: "text", prompt: "T", options: [], required: false, category: null },
  ];
  it("turns indexes back into choices and numbers into numbers", () => {
    const values: Record<string, string[]> = { [answerField("e")]: ["7"], [answerField("one")]: ["1"], [answerField("many")]: ["2", "0"], [answerField("t")]: [" ok "] };
    const answers = readAnswers(qs, (n) => values[n] ?? []);
    expect(answers).toEqual({ e: 7, one: "Blue", many: ["C", "A"], t: " ok " });
    expect(checkSurveyAnswers(qs, answers)).toEqual({ ok: true, answers: { e: 7, one: "Blue", many: ["A", "C"], t: "ok" } });
  });

  it("passes a bad value on, so the check names the question", () => {
    const answers = readAnswers(qs, (n) => ({ [answerField("e")]: ["abc"], [answerField("one")]: ["9"] })[n] ?? []);
    expect(checkSurveyAnswers(qs, answers)).toMatchObject({ ok: false, message: "Question 1: pick a number from 0 to 10" });
    expect(checkSurveyAnswers(qs, { ...answers, e: 5 })).toMatchObject({ ok: false, message: "Question 2: pick one of the choices" });
  });
});
