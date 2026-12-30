/**
 * Surveys in Slack (step 7): "Start survey" opens the modal (every question type passes the Block
 * Kit guard, which throws in tests), who may answer is checked per click, the submit saves through
 * the store once (a repeat changes nothing), the DM turns into "Done, thanks" (+ points with a
 * reward and points on), the App Home lists surveys to answer, `/kudos-help` has one survey line,
 * and (anonymity rule 4) no answer ever reaches a log, even when saving fails.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardMessage, guardView } from "@/lib/slack/blockkit";
import type { Block } from "@/lib/slack/client";
import { handleInteraction, handleSlashCommand, helpText } from "@/lib/slack/handlers";
import { homeView } from "@/lib/slack/home";
import { HELP_COMMAND, SURVEY_MODAL_CALLBACK_ID, SURVEY_START_ACTION_ID } from "@/lib/slack/ids";
import { surveyAnnouncement, surveyDoneMessage, surveyInviteMessage, surveyReminderMessage } from "@/lib/slack/survey-messages";
import { surveyModal, SURVEY_ALREADY_TEXT, SURVEY_CLOSED_TEXT, SURVEY_NOT_FOR_YOU_TEXT, SURVEY_OFF_TEXT, SURVEY_OUTSIDER_TEXT } from "@/lib/slack/surveys";
import { ensurePeople } from "@/lib/people/sync";
import { runSurveys } from "@/lib/surveys/deliver";
import type { SurveyInput, SurveyQuestionInput } from "@/lib/surveys/rules";
import { commandParams, setup } from "../slack/fixtures";

const SECRET = "my-secret-answer-about-the-boss";
const ALL_TYPES: SurveyQuestionInput[] = [
  { type: "enps", prompt: "Recommend?", options: [], required: true, category: null },
  { type: "scale", prompt: "I feel noticed.", options: [], required: true, category: "Recognition" },
  { type: "single", prompt: "Office days?", options: ["One", "Two", "Three"], required: false, category: null },
  { type: "multi", prompt: "What helps?", options: ["Quiet", "Snacks", "Plants"], required: false, category: null },
  { type: "text", prompt: "Anything else?", options: [], required: false, category: null },
];
const input = (over: Partial<SurveyInput> = {}): SurveyInput => ({
  kind: "custom", title: "Office check", intro: "Two minutes.", anonymity: "anonymous", audience: "everyone", cadence: null, cadenceDay: null, onboardingDay: null, opensAt: null,
  closeAfterDays: 7, announce: false, questions: ALL_TYPES, ...over,
});

let ctx: ReturnType<typeof setup>;
let ids: Record<string, string>;

async function launch(over: Partial<SurveyInput> = {}) {
  const id = await ctx.store.saveSurvey(null, input(over));
  await ctx.store.setSurveyStatus(id, "live");
  await runSurveys(ctx.deps, { now: new Date(), timeZone: "Asia/Hebron", surveyId: id });
  const survey = (await ctx.store.getSurvey(id))!;
  ids = Object.fromEntries(survey.questions.map((q) => [q.type, q.id]));
  return { id, round: ctx.store.surveyRounds.find((r) => r.surveyId === id)! };
}
/** "Start survey", then the deferred work (the loading modal is replaced after Slack is answered). */
const click = async (userId: string, roundId: string, extra: Record<string, unknown> = {}) => {
  const res = await handleInteraction(ctx.deps, { type: "block_actions", user: { id: userId }, trigger_id: `trig-${userId}`, actions: [{ action_id: SURVEY_START_ACTION_ID, value: roundId }], ...extra });
  await ctx.flush();
  return res;
};
type View = { callback_id?: string; private_metadata?: string; blocks: { type: string; block_id?: string; text?: { text: string }; element?: { type: string; options?: unknown[] } }[] };
/** What the last opened modal shows now (the loading modal, or what it was updated to). */
const opened = () => {
  const open = ctx.slack.openedViews.at(-1)!;
  return (ctx.slack.updatedViews.filter((u) => u.viewId === open.viewId).at(-1)?.view ?? open.view) as View;
};
type Values = Record<string, Record<string, unknown>>;
function values(over: Values = {}): Values {
  return {
    [`q_${ids.enps}`]: { value: { type: "static_select", selected_option: { value: "9" } } },
    [`q_${ids.scale}`]: { value: { type: "radio_buttons", selected_option: { value: "4" } } },
    [`q_${ids.single}`]: { value: { type: "radio_buttons", selected_option: { value: "1" } } },
    [`q_${ids.multi}`]: { value: { type: "checkboxes", selected_options: [{ value: "2" }, { value: "0" }] } },
    [`q_${ids.text}`]: { value: { type: "plain_text_input", value: `  ${SECRET}  ` } },
    ...over,
  };
}
/** The question ids a modal built now would carry. */
const questionIdsOf = (roundId: string) => {
  const round = ctx.store.surveyRounds.find((r) => r.id === roundId)!;
  return [...ctx.store.surveys.find((s) => s.id === round.surveyId)!.questions].sort((a, b) => a.position - b.position).map((q) => q.id);
};
const submit = (userId: string, roundId: string, state: Values = values(), viewId = `V${Math.random().toString(36).slice(2, 10).toUpperCase()}`, questionIds: string[] = questionIdsOf(roundId)) =>
  handleInteraction(ctx.deps, {
    type: "view_submission",
    user: { id: userId },
    view: { id: viewId, callback_id: SURVEY_MODAL_CALLBACK_ID, private_metadata: JSON.stringify({ roundId, questionIds }), state: { values: state } } as never,
  });

let logs: unknown[][];
beforeEach(async () => {
  ctx = setup();
  ctx.store.settings.surveyMinResponses = 3;
  await ensurePeople(ctx.deps, ["U0GIVER", "U0ALICE", "U0BOB", "U0CARA"]);
  logs = [];
  for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logs.push(args));
});
afterEach(() => {
  vi.restoreAllMocks();
  // Rule 4: no answer ever reaches a log.
  expect(JSON.stringify(logs)).not.toContain(SECRET);
});

describe("Block Kit", () => {
  it("the modal with every question type, a 15-question modal, the DM, the reminder, the channel post and the done DM all pass the guard", () => {
    const survey = { title: "A survey title much longer than 24 characters", intro: "Intro <b>", anonymity: "anonymous" as const, rewardPoints: 25, questions: ALL_TYPES.map((q, i) => ({ ...q, id: `q${i}`, surveyId: "s", position: i })) };
    const modal = surveyModal(survey, "round-1", { minResponses: 3, pointsEnabled: true });
    expect(() => guardView(modal, "test")).not.toThrow();
    const types = (modal.blocks as { element?: { type: string; options?: unknown[] } }[]).flatMap((b) => (b.element ? [b.element.type] : []));
    expect(types).toEqual(["static_select", "radio_buttons", "radio_buttons", "checkboxes", "plain_text_input"]);
    expect((modal.blocks as { element?: { type: string; options?: unknown[] } }[]).find((b) => b.element?.type === "static_select")!.element!.options).toHaveLength(11);
    expect(modal.title).toEqual({ type: "plain_text", text: "Survey", emoji: true });
    expect(JSON.parse(modal.private_metadata as string)).toEqual({ roundId: "round-1", questionIds: ["q0", "q1", "q2", "q3", "q4"] });
    const big = surveyModal({ ...survey, questions: Array.from({ length: 15 }, (_, i) => ({ id: `q${i}`, surveyId: "s", position: i, type: "single" as const, prompt: "x".repeat(300), options: Array.from({ length: 10 }, (__, k) => `${"o".repeat(70)}${k}`), required: true, category: null })) }, "r", { minResponses: 3, pointsEnabled: true });
    expect(() => guardView(big, "test")).not.toThrow();
    expect((big.blocks as Block[]).length).toBeLessThan(100);
    const round = { id: "round-1", closesAt: new Date("2026-12-08T06:00:00Z") };
    const opts = { timeZone: "Asia/Hebron", minResponses: 3, pointsEnabled: true };
    for (const m of [surveyInviteMessage("U1", survey, round, opts), surveyReminderMessage("U1", survey, round, opts), surveyAnnouncement("C1", survey, round, opts), surveyDoneMessage("D1", survey, 25)]) {
      expect(() => guardMessage(m, "test")).not.toThrow();
    }
    expect(JSON.stringify(surveyInviteMessage("U1", survey, round, opts))).toContain("Intro &lt;b&gt;");
    // Points off: no reward words anywhere.
    const off = { ...opts, pointsEnabled: false };
    for (const m of [surveyInviteMessage("U1", survey, round, off), surveyReminderMessage("U1", survey, round, off), surveyAnnouncement("C1", survey, round, off)]) expect(JSON.stringify(m)).not.toMatch(/point/i);
    expect(JSON.stringify(surveyModal(survey, "r", { minResponses: 3, pointsEnabled: false }))).not.toMatch(/point/i);
  });
});

describe("Start survey", () => {
  it("opens a loading modal before reading anything, then fills it in after Slack is answered", async () => {
    const { round } = await launch();
    const reads = vi.spyOn(ctx.store, "getSurveyRound");
    const opens = vi.spyOn(ctx.slack, "openView");
    expect((await handleInteraction(ctx.deps, { type: "block_actions", user: { id: "U0ALICE" }, trigger_id: "trig-1", actions: [{ action_id: SURVEY_START_ACTION_ID, value: round.id }] })).status).toBe(200);
    expect(JSON.stringify(ctx.slack.openedViews.at(-1)!.view)).toContain("Loading the survey");
    await ctx.flush();
    // views.open went out before anything was read (the trigger id lasts 3 seconds).
    expect(opens.mock.invocationCallOrder[0]!).toBeLessThan(reads.mock.invocationCallOrder[0]!);
    expect(opened().callback_id).toBe(SURVEY_MODAL_CALLBACK_ID);
  });

  it("opens the modal for someone it's for (ids only in the metadata: the round and its questions)", async () => {
    const { round } = await launch();
    expect(ctx.slack.posted.filter((p) => p.channel === "U0ALICE")).toHaveLength(1);
    expect((await click("U0ALICE", round.id)).status).toBe(200);
    expect(opened().callback_id).toBe(SURVEY_MODAL_CALLBACK_ID);
    expect(JSON.parse(opened().private_metadata!)).toEqual({ roundId: round.id, questionIds: questionIdsOf(round.id) });
    expect(JSON.stringify(opened())).toContain("Your answers are anonymous.");
  });

  it("explains instead for someone it isn't for, a guest, a closed round, an answered one, and with surveys off", async () => {
    const alice = ctx.store.people.find((p) => p.slackUserId === "U0ALICE")!;
    const { round } = await launch({ audience: "people", audienceIds: [alice.id] });
    await click("U0BOB", round.id, { channel: { id: "C0SURVEY" } });
    expect(JSON.stringify(opened())).toContain(SURVEY_NOT_FOR_YOU_TEXT);
    await click("U0ROBOT", round.id);
    expect(JSON.stringify(opened())).toContain(SURVEY_OUTSIDER_TEXT);
    await submit("U0ALICE", round.id);
    await ctx.flush();
    await click("U0ALICE", round.id);
    expect(JSON.stringify(opened())).toContain(SURVEY_ALREADY_TEXT);
    ctx.store.settings.surveysEnabled = false;
    await click("U0ALICE", round.id);
    expect(JSON.stringify(opened())).toContain(SURVEY_OFF_TEXT);
    ctx.store.settings.surveysEnabled = true;
    await ctx.store.closeSurveyRound(round.id);
    await click("U0ALICE", round.id);
    expect(JSON.stringify(opened())).toContain(SURVEY_CLOSED_TEXT);
  });
});

describe("submitting", () => {
  it("saves once, anonymously; the DM becomes Done (+ points), the App Home is refreshed", async () => {
    const { round } = await launch({ rewardPoints: 25 });
    const res = (await (await submit("U0ALICE", round.id, values(), "V0ALICEFORM")).json()) as { response_action: string; view: Block };
    expect(res.response_action).toBe("update");
    expect(JSON.stringify(res.view)).toContain("Thanks! Your answers to *Office check* are in.");
    expect(JSON.stringify(res.view)).toContain("25 points added to your balance.");
    expect(JSON.stringify(res)).not.toContain(SECRET);
    await ctx.flush();
    const alice = ctx.store.people.find((p) => p.slackUserId === "U0ALICE")!;
    expect(ctx.store.surveyResponses).toEqual([{ id: expect.any(String), roundId: round.id, personId: null, submittedAt: null }]);
    expect(ctx.store.surveyAnswers.find((a) => a.questionId === ids.text)!.text).toBe(SECRET);
    expect(ctx.store.surveyAnswers.find((a) => a.questionId === ids.multi)!.choices).toEqual(["Quiet", "Plants"]);
    expect(ctx.store.ledger.filter((e) => e.kind === "reward")).toEqual([expect.objectContaining({ personId: alice.id, amount: 25, sourceId: round.id })]);
    const invite = ctx.store.surveyInvites.find((i) => i.personId === alice.id)!;
    const done = ctx.slack.updatedMessages.find((m) => m.ts === invite.dmTs)!;
    expect(done.text).toBe("Done, thanks for answering Office check. 25 points added to your balance.");
    expect(ctx.slack.publishedHomes.at(-1)!.userId).toBe("U0ALICE");
    // A second submit (Slack retrying, or the same form again) changes nothing.
    const again = (await (await submit("U0ALICE", round.id, values(), "V0ALICEFORM")).json()) as { view: Block };
    expect(JSON.stringify(again.view)).toContain(SURVEY_ALREADY_TEXT);
    expect(ctx.store.surveyResponses).toHaveLength(1);
    expect(ctx.store.ledger.filter((e) => e.kind === "reward")).toHaveLength(1);
    expect(ctx.store.slackEvents.size).toBe(0);
  });

  it("a modal opened before the questions were edited is refused, never saved without its answers (even all optional)", async () => {
    const id = await ctx.store.saveSurvey(null, input({ questions: ALL_TYPES.map((q) => ({ ...q, required: false })) }));
    await ctx.store.setSurveyStatus(id, "live");
    await runSurveys(ctx.deps, { now: new Date(), timeZone: "Asia/Hebron", surveyId: id });
    const round = ctx.store.surveyRounds.find((r) => r.surveyId === id)!;
    const stale = questionIdsOf(round.id);
    const staleIds = Object.fromEntries((await ctx.store.getSurvey(id))!.questions.map((q) => [q.type, q.id]));
    // An admin edits the questions before anyone answered (new ids).
    await ctx.store.saveSurvey(id, input({ questions: ALL_TYPES.map((q) => ({ ...q, required: false, prompt: `${q.prompt} (edited)` })) }));
    ids = staleIds;
    const res = (await (await submit("U0ALICE", round.id, values(), "V0STALEFORM", stale)).json()) as { response_action: string; view: Block };
    expect(res.response_action).toBe("update");
    expect(JSON.stringify(res.view)).toContain("This survey changed since you opened it. Open it again to answer.");
    expect(ctx.store.surveyCompletions).toHaveLength(0);
    // The database refuses it too (the same form, answers keyed by the old ids, sent straight to the store).
    const alice = ctx.store.people.find((p) => p.slackUserId === "U0ALICE")!;
    await expect(ctx.store.submitSurveyResponse({ roundId: round.id, personId: alice.id, answers: Object.fromEntries(stale.map((q) => [q, null])), requestKey: "form-key-stale" })).rejects.toThrow(/survey changed/);
  });

  it("a late answer from someone without an invite DM (the channel post) gets a Done DM", async () => {
    const { round } = await launch({ rewardPoints: 3 });
    const alice = ctx.store.people.find((p) => p.slackUserId === "U0ALICE")!;
    ctx.store.surveyInvites = ctx.store.surveyInvites.filter((i) => i.personId !== alice.id);
    ctx.deps.replyBudgetMs = 20;
    const settings = ctx.store.getSettings.bind(ctx.store);
    vi.spyOn(ctx.store, "getSettings").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return settings();
    });
    const posts = ctx.slack.posted.length;
    expect((await submit("U0ALICE", round.id)).status).toBe(200);
    await ctx.flush();
    expect(ctx.slack.posted.slice(posts).map((m) => [m.channel, m.text])).toEqual([["U0ALICE", "Done, thanks for answering Office check. 3 points added to your balance."]]);
  });

  it("required and bad answers come back as errors on the question's block, naming the question, never the answer", async () => {
    const { round } = await launch();
    const missing = (await (await submit("U0ALICE", round.id, values({ [`q_${ids.enps}`]: { value: { selected_option: null } } }))).json()) as { response_action: string; errors: Record<string, string> };
    expect(missing).toEqual({ response_action: "errors", errors: { [`q_${ids.enps}`]: "Question 1 needs an answer" } });
    const long = (await (await submit("U0ALICE", round.id, values({ [`q_${ids.text}`]: { value: { value: SECRET.repeat(70) } } }))).json()) as { errors: Record<string, string> };
    expect(long.errors).toEqual({ [`q_${ids.text}`]: "Question 5: keep it to 2,000 characters" });
    const forged = (await (await submit("U0ALICE", round.id, values({ [`q_${ids.single}`]: { value: { selected_option: { value: "7" } } } }))).json()) as { errors: Record<string, string> };
    expect(forged.errors).toEqual({ [`q_${ids.single}`]: "Question 3: pick one of the choices" });
    expect(ctx.store.surveyCompletions).toHaveLength(0);
  });

  it("onboarding check-ins say plainly they're shared with admins, and keep who answered", async () => {
    const alice = ctx.store.people.find((p) => p.slackUserId === "U0ALICE")!;
    const id = await ctx.store.saveSurvey(null, input({ kind: "onboarding", anonymity: "attributed", onboardingDay: 7, questions: ALL_TYPES.slice(0, 2) }));
    await ctx.store.setSurveyStatus(id, "live");
    const now = new Date();
    const { round } = await ctx.store.openSurveyRound({ surveyId: id, roundKey: `p:${alice.id}:d7`, personId: alice.id, opensAt: now, closesAt: new Date(now.getTime() + 3 * 86_400_000) });
    ids = Object.fromEntries((await ctx.store.getSurvey(id))!.questions.map((q) => [q.type, q.id]));
    await click("U0ALICE", round.id);
    expect(JSON.stringify(opened())).toContain("Your answers are shared with Kudos admins.");
    await click("U0BOB", round.id);
    expect(JSON.stringify(opened())).toContain(SURVEY_NOT_FOR_YOU_TEXT);
    await submit("U0ALICE", round.id, { [`q_${ids.enps}`]: { value: { selected_option: { value: "10" } } }, [`q_${ids.scale}`]: { value: { selected_option: { value: "5" } } } });
    expect(ctx.store.surveyResponses[0]).toMatchObject({ personId: alice.id });
  });

  it("answers Slack within the reply budget even when a read is slow; the result follows (Done DM)", async () => {
    const { round } = await launch({ rewardPoints: 5 });
    ctx.deps.replyBudgetMs = 50;
    const settings = ctx.store.getSettings.bind(ctx.store);
    vi.spyOn(ctx.store, "getSettings").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return settings();
    });
    const started = Date.now();
    const res = await submit("U0ALICE", round.id);
    expect(Date.now() - started).toBeLessThan(250);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    await ctx.flush();
    expect(ctx.store.surveyCompletions).toHaveLength(1);
    expect(ctx.slack.updatedMessages.at(-1)!.text).toBe("Done, thanks for answering Office check. 5 points added to your balance.");
  });

  it("a late answer that turns out to be invalid is told by DM (naming the question, never the answer)", async () => {
    const { round } = await launch();
    ctx.deps.replyBudgetMs = 50;
    const settings = ctx.store.getSettings.bind(ctx.store);
    vi.spyOn(ctx.store, "getSettings").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return settings();
    });
    const res = await submit("U0ALICE", round.id, values({ [`q_${ids.enps}`]: { value: { selected_option: null } } }));
    expect(res.status).toBe(200);
    await ctx.flush();
    const dm = ctx.slack.posted.filter((m) => m.channel === "U0ALICE").at(-1)!;
    expect(dm.text).toBe("Your survey answers weren't saved: Question 1 needs an answer. Open the survey again to answer.");
    expect(ctx.store.surveyCompletions).toHaveLength(0);
  });

  it("rule 4: a save that fails logs ids only, and the person just hears it didn't work", async () => {
    const { round } = await launch();
    vi.spyOn(ctx.store, "submitSurveyResponse").mockRejectedValue(new Error(`database said: ${SECRET}`));
    const res = (await (await submit("U0ALICE", round.id)).json()) as { view: Block };
    expect(JSON.stringify(res)).toContain("couldn't be saved");
    expect(logs.some((args) => args.includes("survey submit failed"))).toBe(true);
  });
});

describe("App Home and help", () => {
  it("the App Home lists surveys to answer with Start survey; after answering, or with surveys off, it doesn't", async () => {
    const { round } = await launch();
    await handleInteraction(ctx.deps, { type: "block_actions", user: { id: "U0BOB" }, actions: [] });
    const { homeData } = await import("@/lib/slack/home");
    const data = await homeData(ctx.deps, "U0BOB");
    expect(data.surveys).toEqual([{ roundId: round.id, title: "Office check", closesAt: round.closesAt }]);
    const view = homeView(data);
    expect(JSON.stringify(view)).toContain("Surveys to answer");
    expect(JSON.stringify(view)).toContain(`"action_id":"${SURVEY_START_ACTION_ID}","value":"${round.id}"`);
    await submit("U0BOB", round.id);
    expect((await homeData(ctx.deps, "U0BOB")).surveys).toEqual([]);
    expect(JSON.stringify(homeView(await homeData(ctx.deps, "U0BOB")))).toContain("Nothing to answer right now");
    ctx.store.settings.surveysEnabled = false;
    expect((await homeData(ctx.deps, "U0BOB")).surveys).toBeNull();
    expect(JSON.stringify(homeView(await homeData(ctx.deps, "U0BOB")))).not.toMatch(/survey/i);
  });

  it("/kudos-help has one survey line while surveys are on", async () => {
    const reply = async () => ((await (await handleSlashCommand(ctx.deps, commandParams(HELP_COMMAND, "", "U0ALICE"))).json()) as { text: string }).text;
    expect(await reply()).toContain("*Surveys* :memo:\n• Kudos sends you short surveys in a DM");
    ctx.store.settings.surveysEnabled = false;
    expect(await reply()).not.toMatch(/survey/i);
    expect(helpText({ surveysEnabled: true })).toContain("Start survey");
  });
});
