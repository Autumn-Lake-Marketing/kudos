/**
 * MemoryStore mirrors the survey functions (tests and demo mode run on it): anonymity rule 1 in
 * what it stores, once per round, the reward ledger row, the results lock, and the guards.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { PointsRuleError } from "@/lib/data/store";
import type { Person } from "@/lib/domain/types";
import type { SurveyInput } from "@/lib/surveys/rules";

const person = (id: string, over: Partial<Person> = {}): Person => ({
  id, slackUserId: `U${id}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false, ...over,
});
const input = (over: Partial<SurveyInput> = {}): SurveyInput => ({
  kind: "custom", title: "Team check", intro: "", anonymity: "anonymous", audience: "everyone", cadence: null, cadenceDay: null, onboardingDay: null,
  opensAt: null, closeAfterDays: 7, announce: false,
  questions: [
    { type: "enps", prompt: "Recommend?", options: [], required: true, category: null },
    { type: "text", prompt: "Anything else?", options: [], required: false, category: null },
  ],
  ...over,
});

let store: MemoryStore;
let now: Date;
beforeEach(() => {
  now = new Date("2026-12-01T06:00:00Z");
  store = new MemoryStore({ people: ["ann", "ben", "cy", "dee"].map((id) => person(id)).concat([person("guest", { isGuest: true }), person("bot", { isBot: true }), person("gone", { isActive: false })]) });
  store.now = () => now;
});

async function liveRound(over: Partial<SurveyInput> = {}) {
  const id = await store.saveSurvey(null, input(over));
  await store.setSurveyStatus(id, "live");
  const { round } = await store.openSurveyRound({ surveyId: id, roundKey: "once", personId: null, opensAt: now, closesAt: new Date(now.getTime() + 7 * 86_400_000) });
  const survey = (await store.getSurvey(id))!;
  const [enps, text] = survey.questions;
  return { id, round, enps: enps!.id, text: text!.id };
}

describe("MemoryStore surveys", () => {
  it("rule 1: an anonymous response keeps no person and no time; the completion keeps who; the reward says round + points", async () => {
    const { round, enps, text } = await liveRound({ rewardPoints: 30 });
    expect(await store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: { [enps]: 9, [text]: " fine " }, requestKey: "form-key-001" })).toEqual({ submitted: true, rewardPoints: 30 });
    expect(store.surveyResponses).toEqual([{ id: expect.any(String), roundId: round.id, personId: null, submittedAt: null }]);
    expect(store.surveyAnswers.map((a) => a.text ?? a.number)).toEqual([9, "fine"]);
    expect(await store.listSurveyCompletions({ roundIds: [round.id] })).toEqual([{ roundId: round.id, personId: "ann", completedAt: now }]);
    expect(store.ledger).toEqual([expect.objectContaining({ kind: "reward", personId: "ann", amount: 30, source: "survey", sourceId: round.id, reason: null, createdBy: null })]);
  });

  it("once per person per round; points off or no reward: no ledger row", async () => {
    const { round, enps } = await liveRound({ rewardPoints: 10 });
    await store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: { [enps]: 9 }, requestKey: "form-key-001" });
    expect(await store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: { [enps]: 1 }, requestKey: "form-key-002" })).toEqual({ submitted: false, rewardPoints: 0 });
    expect(store.surveyResponses).toHaveLength(1);
    expect(store.ledger).toHaveLength(1);
    store.settings.pointsEnabled = false;
    expect(await store.submitSurveyResponse({ roundId: round.id, personId: "ben", answers: { [enps]: 9 }, requestKey: "form-key-003" })).toEqual({ submitted: true, rewardPoints: 0 });
    expect(store.ledger).toHaveLength(1);
  });

  it("refuses bad answers, guests, bots, people who left, closed rounds and surveys turned off (a PointsRuleError)", async () => {
    const { round, enps, id } = await liveRound();
    await expect(store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: {}, requestKey: "form-key-001" })).rejects.toThrow("Question 1 needs an answer");
    for (const who of ["guest", "bot", "gone"]) {
      await expect(store.submitSurveyResponse({ roundId: round.id, personId: who, answers: { [enps]: 1 }, requestKey: "form-key-001" })).rejects.toThrow("Only teammates can answer surveys");
      await expect(store.inviteToSurveyRound(round.id, who)).rejects.toThrow(/Only teammates/);
    }
    store.settings.surveysEnabled = false;
    await expect(store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: { [enps]: 1 }, requestKey: "form-key-001" })).rejects.toThrow(PointsRuleError);
    store.settings.surveysEnabled = true;
    await store.closeSurveyRound(round.id);
    await expect(store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: { [enps]: 1 }, requestKey: "form-key-001" })).rejects.toThrow("This survey has closed");
    await store.setSurveyStatus(id, "archived");
    await expect(store.saveSurvey(id, input())).rejects.toThrow(/archived/);
  });

  it("rule 2: anonymous results are locked while open and below the minimum; then aggregates, shuffled text, no people", async () => {
    const { round, enps, text } = await liveRound();
    for (const [i, who] of ["ann", "ben", "cy"].entries()) {
      await store.submitSurveyResponse({ roundId: round.id, personId: who, answers: { [enps]: 8 + i, [text]: `note ${who}` }, requestKey: `form-key-00${i}` });
    }
    expect(await store.surveyResults(round.id)).toEqual({ locked: true, reason: "open", anonymity: "anonymous", responses: 3, minResponses: 3, closed: false });
    store.settings.surveyMinResponses = 4;
    // Its time ran out, but it isn't closed yet: still locked (an answer may still be saving).
    now = new Date(now.getTime() + 8 * 86_400_000);
    expect(await store.surveyResults(round.id)).toMatchObject({ locked: true, reason: "open", closed: false });
    await store.closeSurveyRound(round.id);
    expect(await store.surveyResults(round.id)).toMatchObject({ locked: true, reason: "few", closed: true });
    store.settings.surveyMinResponses = 3;
    store.random = () => 0;
    const r = await store.surveyResults(round.id);
    if (r.locked) throw new Error("locked");
    expect(r.people).toBeUndefined();
    expect(r.questions[0]!.distribution).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1]);
    expect(r.questions[1]!.texts).toEqual(["note ben", "note cy", "note ann"]);
  });

  it("attributed: who and when are kept, and results show each person's answers", async () => {
    const { round, enps } = await liveRound({ anonymity: "attributed" });
    await store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: { [enps]: 10 }, requestKey: "form-key-001" });
    expect(store.surveyResponses[0]).toMatchObject({ personId: "ann", submittedAt: now });
    const r = await store.surveyResults(round.id);
    expect(r.locked === false && r.people).toEqual([{ personId: "ann", submittedAt: now, answers: { [enps]: 10 } }]);
  });

  it("locks anonymity once sent, questions after the first answer; onboarding is always attributed", async () => {
    const draft = await store.saveSurvey(null, input());
    await store.saveSurvey(draft, input({ anonymity: "attributed" }));
    expect((await store.getSurvey(draft))!.anonymity).toBe("attributed");
    const { id, round, enps } = await liveRound();
    await expect(store.saveSurvey(id, input({ anonymity: "attributed", questions: undefined }))).rejects.toThrow(/has been sent/);
    await store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: { [enps]: 10 }, requestKey: "form-key-001" });
    // The same questions again are kept, ids and all; changed ones are refused.
    const before = (await store.getSurvey(id))!.questions.map((q) => q.id);
    await store.saveSurvey(id, input({ title: "Same questions" }));
    expect((await store.getSurvey(id))!.questions.map((q) => q.id)).toEqual(before);
    await expect(store.saveSurvey(id, input({ questions: [{ type: "text", prompt: "Changed", options: [], required: false, category: null }] }))).rejects.toThrow(/questions can't change/);
    await store.saveSurvey(id, input({ title: "Renamed", questions: undefined }));
    expect((await store.getSurvey(id))!.title).toBe("Renamed");
    const onb = await store.saveSurvey(null, input({ kind: "onboarding", anonymity: "attributed", onboardingDay: 7 }));
    expect((await store.getSurvey(onb))!.anonymity).toBe("attributed");
  });
});
