/**
 * The site's fallback (step 8): Feedback lists surveys to answer and the ones answered (never the
 * answers), "coming soon" is gone, `/feedback/surveys/[roundId]` shows the same questions only to
 * someone it was sent to, and the form saves through the same function (who answers comes from the
 * sign-in, never the form; a repeat changes nothing; the Slack DM turns into "Done").
 */
import { randomUUID } from "node:crypto";
import { renderHtml } from "../render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { runSurveys } from "@/lib/surveys/deliver";
import { answerField } from "@/lib/surveys/form";
import type { SurveyInput } from "@/lib/surveys/rules";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, slack: null as unknown as FakeSlackClient, deferred: [] as (() => Promise<void>)[] }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: FeedbackPage } = await import("@/app/feedback/page");
const { default: AnswerPage } = await import("@/app/feedback/surveys/[roundId]/page");
const { submitSurveyAction } = await import("@/app/feedback/surveys/actions");

const SECRET = "a private thought about the team";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const input = (over: Partial<SurveyInput> = {}): SurveyInput => ({
  kind: "custom", title: "Office check", intro: "Two minutes.", anonymity: "anonymous", audience: "people", cadence: null, cadenceDay: null, onboardingDay: null, opensAt: null,
  closeAfterDays: 7, announce: false, rewardPoints: 15,
  questions: [
    { type: "enps", prompt: "Recommend?", options: [], required: true, category: null },
    { type: "scale", prompt: "Noticed?", options: [], required: true, category: null },
    { type: "single", prompt: "Office days?", options: ["One", "Two"], required: true, category: null },
    { type: "multi", prompt: "What helps?", options: ["Quiet", "Snacks", "Plants"], required: false, category: null },
    { type: "text", prompt: "Anything else?", options: [], required: false, category: null },
  ],
  ...over,
});
const html = async (page: Promise<React.ReactNode>) => await renderHtml(page);

let roundId: string;
let q: Record<string, string>;
let logs: unknown[][];

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.store.people = ctx.store.people.map((p) => (p.email === MAYA ? { ...p, slackUserId: "U0MAYA" } : p));
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.user = as(MAYA);
  const id = await ctx.store.saveSurvey(null, input({ audienceIds: [person(MAYA).id] }));
  await ctx.store.setSurveyStatus(id, "live");
  await runSurveys({ store: ctx.store, slack: ctx.slack }, { now: new Date(), timeZone: "Asia/Hebron", surveyId: id });
  roundId = ctx.store.surveyRounds[0]!.id;
  q = Object.fromEntries((await ctx.store.getSurvey(id))!.questions.map((x) => [x.type, x.id]));
  logs = [];
  for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logs.push(args));
});
afterEach(() => {
  vi.restoreAllMocks();
  expect(JSON.stringify(logs)).not.toContain(SECRET);
});

function answers(over: Record<string, string | string[]> = {}) {
  const fd = new FormData();
  const fields: Record<string, string | string[]> = {
    requestKey: randomUUID(),
    roundId,
    questionIds: Object.values(q),
    [answerField(q.enps!)]: "8",
    [answerField(q.scale!)]: "4",
    [answerField(q.single!)]: "1",
    [answerField(q.multi!)]: ["0", "2"],
    [answerField(q.text!)]: SECRET,
    ...over,
  };
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return fd;
}
async function send(fd: FormData) {
  try {
    return { result: await submitSurveyAction(null, fd), redirect: null };
  } catch (error) {
    const m = /^REDIRECT:(.*)$/.exec((error as Error).message);
    if (!m) throw error;
    return { result: null, redirect: m[1]! };
  }
}

describe("Feedback", () => {
  it("lists surveys to answer (no more \"coming soon\"), and nothing while surveys are off", async () => {
    const page = await html(FeedbackPage({ searchParams: Promise.resolve({}) }));
    expect(page).not.toContain("coming soon");
    expect(page).toContain("<h2>Surveys</h2>");
    expect(page).toContain(`href="/feedback/surveys/${roundId}"`);
    expect(page).toContain("+15 points when you finish");
    ctx.store.settings.pointsEnabled = false;
    expect(await html(FeedbackPage({ searchParams: Promise.resolve({}) }))).not.toMatch(/points when you finish/);
    ctx.store.settings.surveysEnabled = false;
    expect(await html(FeedbackPage({ searchParams: Promise.resolve({}) }))).not.toContain("<h2>Surveys</h2>");
  });

  it("someone it wasn't sent to sees no survey, and its page is a 404 for them", async () => {
    ctx.user = as(NOA);
    expect(await html(FeedbackPage({ searchParams: Promise.resolve({}) }))).toContain("No surveys to answer right now");
    await expect(AnswerPage({ params: Promise.resolve({ roundId }) })).rejects.toThrow("NOT_FOUND");
  });
});

describe("the answer page and its form", () => {
  it("shows the questions with the anonymity line and the reward", async () => {
    const page = await html(AnswerPage({ params: Promise.resolve({ roundId }) }));
    expect(page).toContain("<h1>Office check</h1>");
    expect(page).toContain("Your answers are anonymous. Admins see totals only, after the survey closes, when at least 3 people have answered.");
    expect(page).toContain("+15 points when you finish");
    for (const id of Object.values(q)) {
      expect(page).toContain(`name="${answerField(id)}"`);
      expect(page).toContain(`name="questionIds" value="${id}"`);
    }
    expect(page).toContain('name="requestKey"');
  });

  it("saves once from the sign-in (a person id in the form is ignored), anonymously, with the reward; the DM says Done", async () => {
    const fd = answers({ personId: person(NOA).id });
    expect((await send(fd)).redirect).toBe("/feedback?survey=done&points=15#surveys");
    expect(ctx.store.surveyCompletions.map((c) => c.personId)).toEqual([person(MAYA).id]);
    expect(ctx.store.surveyResponses).toEqual([{ id: expect.any(String), roundId, personId: null, submittedAt: null }]);
    expect(ctx.store.ledger.filter((e) => e.kind === "reward")).toEqual([expect.objectContaining({ personId: person(MAYA).id, amount: 15 })]);
    for (const task of ctx.deferred) await task();
    expect(ctx.slack.updatedMessages.map((m) => m.text)).toEqual(["Done, thanks for answering Office check. 15 points added to your balance."]);
    expect(await html(FeedbackPage({ searchParams: Promise.resolve({ survey: "done", points: "15" }) }))).toContain("Thanks! Your answers are in. 15 points added to your balance.");
    const page = await html(FeedbackPage({ searchParams: Promise.resolve({}) }));
    expect(page).toContain("Surveys you answered (1)");
    expect(page).not.toContain(SECRET);
    expect(await html(AnswerPage({ params: Promise.resolve({ roundId }) }))).toContain("You answered this survey on");
    // Again (another tab): nothing changes.
    expect((await send(answers())).redirect).toBe("/feedback?survey=already#surveys");
    expect(ctx.store.surveyResponses).toHaveLength(1);
  });

  it("names the question for a missing or bad answer, never the answer; signed-out and stale forms are refused", async () => {
    expect((await send(answers({ [answerField(q.single!)]: "" }))).result).toEqual({ ok: false, message: "Question 3 needs an answer." });
    expect((await send(answers({ [answerField(q.enps!)]: "eleven" }))).result).toEqual({ ok: false, message: "Question 1: pick a number from 0 to 10." });
    expect((await send(answers({ requestKey: "x" }))).result).toEqual({ ok: false, message: "This form is out of date. Reload the page and try again." });
    // A page opened before the questions were edited (other ids) is refused, never saved without its answers.
    expect((await send(answers({ questionIds: ["q-old-1", "q-old-2"] }))).result).toEqual({ ok: false, message: "This survey changed since you opened it. Reload the page to answer." });
    ctx.user = null;
    expect((await send(answers())).result).toEqual({ ok: false, message: "Please sign in to answer surveys." });
    ctx.user = as(NOA);
    expect((await send(answers())).result).toEqual({ ok: false, message: "This survey isn't for you." });
    expect(ctx.store.surveyCompletions).toHaveLength(0);
  });

  it("a closed round says so", async () => {
    await ctx.store.closeSurveyRound(roundId);
    expect(await html(AnswerPage({ params: Promise.resolve({ roundId }) }))).toContain("This survey has closed");
    expect((await send(answers())).result).toEqual({ ok: false, message: "This survey has closed." });
  });
});
