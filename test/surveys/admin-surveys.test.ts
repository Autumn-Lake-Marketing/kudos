/**
 * Admin → Surveys (step 4): the sidebar item, the list, the new-survey picker and builder (starter
 * questions, schedule, audience, preview), the reward field for super admins and owners only
 * (hidden for admins and with points off; the save refuses an admin who sends it), launch, close
 * now and archive, and the questions locking once someone answered.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { adminNav, memberNav } from "@/lib/nav/sidebar";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { ONBOARDING_STARTERS, PULSE_STARTERS } from "@/lib/surveys/starter";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  deferred: [] as (() => Promise<void>)[],
}));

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

const { default: SurveysPage } = await import("@/app/admin/surveys/page");
const { default: NewSurveyPage } = await import("@/app/admin/surveys/new/page");
const { default: SurveyPage } = await import("@/app/admin/surveys/[id]/page");
const actions = await import("@/app/admin/surveys/actions");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const DANIEL = "daniel.levi@example.com";
const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return fd;
};
const QUESTIONS = JSON.stringify([
  { type: "enps", prompt: "Recommend us?", options: [], required: true, category: null },
  { type: "scale", prompt: "I feel noticed.", options: [], required: true, category: "Recognition" },
]);
const pulseForm = (extra: Record<string, string | string[]> = {}) =>
  form({ kind: "pulse", title: "Monthly pulse", intro: "", anonymity: "anonymous", audience: "everyone", cadence: "monthly", cadenceDay: "1", closeAfterDays: "7", questions: QUESTIONS, ...extra });

async function create(fields: FormData): Promise<string> {
  try {
    const result = await actions.saveSurveyAction(null, fields);
    throw new Error(`no redirect: ${JSON.stringify(result)}`);
  } catch (error) {
    const m = /^REDIRECT:\/admin\/surveys\/(.+)\?saved=1$/.exec((error as Error).message);
    if (!m) throw error;
    return m[1]!;
  }
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  await giveRole(DANIEL, "admin");
  await giveRole(MAYA, "super_admin");
  ctx.user = as(DANIEL);
});

describe("the sidebar", () => {
  it("admins (regular and super) get Recognition → Surveys (its own Feedback group until the admin layout build); members never", () => {
    for (const access of ["admin", "super_admin", "owner"] as const) {
      const group = adminNav(access).find((g) => g.label === "Recognition");
      expect(group?.items).toContainEqual({ href: "/admin/surveys", label: "Surveys" });
    }
    expect(memberNav({ pointsEnabled: true }).some((i) => i.href.startsWith("/admin"))).toBe(false);
  });
});

describe("pages", () => {
  it("the list and the new-survey picker show the three kinds; members are sent away", async () => {
    const list = await html(SurveysPage());
    expect(list).toContain("<h1>Surveys</h1>");
    expect(list).toContain("No surveys yet");
    const picker = await html(NewSurveyPage({ searchParams: Promise.resolve({}) }));
    for (const words of ["Custom survey", "Pulse survey", "Onboarding check-in", "kind=onboarding&amp;day=30", "kind=pulse"]) expect(picker).toContain(words);
    ctx.user = as(NOA);
    await expect(SurveysPage()).rejects.toThrow(/REDIRECT:\/not-allowed/);
    await expect(NewSurveyPage({ searchParams: Promise.resolve({ kind: "pulse" }) })).rejects.toThrow(/REDIRECT:\/not-allowed/);
  });

  it("a pulse starts from a ready-made set (eNPS + one per category) with the starter questions to add more", async () => {
    const page = await html(NewSurveyPage({ searchParams: Promise.resolve({ kind: "pulse" }) }));
    expect(page).toContain('name="cadence"');
    expect(page).toContain('name="cadenceDay"');
    expect(page).toContain("Starter questions");
    expect(page).toContain("suggest this team to a friend");
    expect(page).toContain("Questions (9 of 15)");
    // Onboarding: the day picked, attributed, no anonymity choice, no audience, no channel post.
    const onb = await html(NewSurveyPage({ searchParams: Promise.resolve({ kind: "onboarding", day: "30" }) }));
    expect(onb).toContain('<option value="30" selected="">Day 30</option>');
    expect(onb).toContain("Your answers are shared with Kudos admins.");
    expect(onb).toContain('<input type="hidden" name="anonymity" value="attributed"/>');
    expect(onb).not.toContain('name="audience"');
    expect(onb).not.toContain('name="announce"');
    expect(onb).toContain("My role is what I expected");
  });

  it("the reward field is for super admins and owners only, and only while points are on", async () => {
    const page = () => html(NewSurveyPage({ searchParams: Promise.resolve({ kind: "custom" }) }));
    expect(await page()).not.toContain('name="rewardPoints"');
    ctx.user = as(MAYA);
    expect(await page()).toContain('name="rewardPoints"');
    ctx.user = OWNER;
    expect(await page()).toContain('name="rewardPoints"');
    ctx.store.settings.pointsEnabled = false;
    expect(await page()).not.toContain('name="rewardPoints"');
    expect(await page()).not.toMatch(/reward/i);
  });
});

describe("saving", () => {
  it("a regular admin creates and edits a survey (draft) without a reward", async () => {
    const id = await create(pulseForm());
    const s = (await ctx.store.getSurvey(id))!;
    expect(s).toMatchObject({ kind: "pulse", status: "draft", title: "Monthly pulse", cadence: "monthly", cadenceDay: 1, rewardPoints: 0, createdBy: DANIEL });
    expect(s.questions.map((q) => q.type)).toEqual(["enps", "scale"]);
    expect(await actions.saveSurveyAction(null, pulseForm({ id, title: "Renamed" }))).toEqual({ ok: true, message: "Saved." });
    expect((await ctx.store.getSurvey(id))!.title).toBe("Renamed");
  });

  it("only super admins and owners set the reward: a regular admin who sends it is refused and nothing changes", async () => {
    await expect(actions.saveSurveyAction(null, pulseForm({ rewardPoints: "25" }))).rejects.toThrow(/not_super_admin/);
    expect(ctx.store.surveys).toHaveLength(0);
    ctx.user = as(MAYA);
    const id = await create(pulseForm({ rewardPoints: "25" }));
    expect((await ctx.store.getSurvey(id))!.rewardPoints).toBe(25);
    ctx.user = as(DANIEL);
    await expect(actions.saveSurveyAction(null, pulseForm({ id, rewardPoints: "500" }))).rejects.toThrow(/not_super_admin/);
    // Their own save (no reward field) keeps the reward.
    await actions.saveSurveyAction(null, pulseForm({ id, title: "Kept" }));
    expect((await ctx.store.getSurvey(id))!).toMatchObject({ title: "Kept", rewardPoints: 25 });
    ctx.user = OWNER;
    expect((await actions.saveSurveyAction(null, pulseForm({ id, rewardPoints: "1001" })))!.message).toMatch(/0 to 1,000/);
  });

  it("checks the questions (15 at most, one eNPS) and the schedule, and keeps onboarding attributed", async () => {
    const many = JSON.stringify(Array.from({ length: 16 }, () => ({ type: "text", prompt: "Why?", options: [], required: false, category: null })));
    expect(await actions.saveSurveyAction(null, pulseForm({ questions: many }))).toEqual({ ok: false, message: "A survey has at most 15 questions." });
    const twoEnps = JSON.stringify([{ type: "enps", prompt: "a" }, { type: "enps", prompt: "b" }]);
    expect(await actions.saveSurveyAction(null, pulseForm({ questions: twoEnps }))).toEqual({ ok: false, message: "A survey has at most one eNPS question." });
    expect((await actions.saveSurveyAction(null, pulseForm({ cadenceDay: "31" })))!.message).toMatch(/1 to 28/);
    expect((await actions.saveSurveyAction(null, pulseForm({ questions: "not json" })))!.message).toMatch(/couldn't be read/);
    const id = await create(form({ kind: "onboarding", title: "First month", onboardingDay: "30", anonymity: "anonymous", closeAfterDays: "3", questions: QUESTIONS }));
    expect((await ctx.store.getSurvey(id))!).toMatchObject({ anonymity: "attributed", onboardingDay: 30, closeAfterDays: 3, audience: "everyone" });
    const custom = await create(form({ kind: "custom", title: "Office move", anonymity: "attributed", audience: "people", audienceIds: [person(NOA).id], opensOn: "2026-12-14", closeAfterDays: "5", questions: QUESTIONS }));
    const c = (await ctx.store.getSurvey(custom))!;
    expect(c.audienceIds).toEqual([person(NOA).id]);
    expect(c.opensAt!.toISOString()).toBe("2026-12-13T22:00:00.000Z");
    expect((await actions.saveSurveyAction(null, form({ kind: "custom", title: "x", audience: "people", questions: QUESTIONS })))!.message).toMatch(/Pick at least one person/);
  });

  it("members, signed-out people and lookalikes can't save, launch, close or archive", async () => {
    for (const user of [as(NOA), null, as("daniel.levi@admin.example.com")]) {
      ctx.user = user;
      await expect(actions.saveSurveyAction(null, pulseForm())).rejects.toThrow();
      await expect(actions.launchSurveyAction(null, form({ id: "x" }))).rejects.toThrow();
      await expect(actions.archiveSurveyAction(null, form({ id: "x" }))).rejects.toThrow();
      await expect(actions.closeSurveyRoundAction(null, form({ roundId: "x" }))).rejects.toThrow();
    }
    expect(ctx.store.surveys).toHaveLength(0);
  });
});

describe("launch, close now, archive and the lock", () => {
  it("launches a draft, closes a round now, archives (open rounds close), and locks the questions once answered", async () => {
    const id = await create(pulseForm());
    expect(await actions.launchSurveyAction(null, form({ id }))).toEqual({ ok: true, message: expect.stringMatching(/^Launched/) });
    expect(await actions.launchSurveyAction(null, form({ id }))).toEqual({ ok: true, message: "It's already live." });
    const now = new Date();
    const { round } = await ctx.store.openSurveyRound({ surveyId: id, roundKey: "2026-12", personId: null, opensAt: now, closesAt: new Date(now.getTime() + 86_400_000) });
    const s = (await ctx.store.getSurvey(id))!;
    await ctx.store.submitSurveyResponse({ roundId: round.id, personId: person(NOA).id, answers: { [s.questions[0]!.id]: 9, [s.questions[1]!.id]: 4 }, requestKey: "form-key-noa" });
    const page = await html(SurveyPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("the questions are locked");
    expect(page).toContain("It has been sent, so this can&#x27;t change");
    expect(page).not.toContain('name="questions"');
    expect(page).toContain("1 of 1");
    // Anonymous: counts, never names, and the help text says the ledger lists who finished.
    expect(page).toContain("the ledger (Admin → Points) lists who finished");
    expect(page).not.toContain(person(NOA).displayName);
    // A save after that keeps the questions.
    expect(await actions.saveSurveyAction(null, pulseForm({ id, title: "Later" }))).toEqual({ ok: true, message: "Saved." });
    expect((await ctx.store.getSurvey(id))!.questions.map((q) => q.id)).toEqual(s.questions.map((q) => q.id));
    expect(await actions.closeSurveyRoundAction(null, form({ roundId: round.id, surveyId: id }))).toEqual({ ok: true, message: "Closed." });
    expect(await actions.closeSurveyRoundAction(null, form({ roundId: round.id, surveyId: id }))).toEqual({ ok: true, message: "It was already closed." });
    expect(await actions.archiveSurveyAction(null, form({ id }))).toEqual({ ok: true, message: "Archived." });
    expect((await actions.saveSurveyAction(null, pulseForm({ id })))!.message).toMatch(/archived/);
    const list = await html(SurveysPage());
    expect(list).toContain("Archived");
    expect(list).toContain("1 of 1");
  });

  it("a launch sends right away after the response (after()): the round opens and everyone on Slack gets the DM", async () => {
    const id = await create(form({ kind: "custom", title: "Office move", anonymity: "anonymous", audience: "everyone", closeAfterDays: "7", questions: QUESTIONS }));
    expect(ctx.deferred).toHaveLength(0);
    expect(await actions.launchSurveyAction(null, form({ id }))).toEqual({ ok: true, message: "Launched. It's being sent now (reload in a moment to see the round)." });
    expect(ctx.store.surveyRounds).toHaveLength(0);
    for (const task of ctx.deferred) await task();
    expect(ctx.store.surveyRounds.map((r) => [r.surveyId, r.roundKey])).toEqual([[id, "once"]]);
    const onSlack = ctx.store.people.filter((p) => p.isActive && !p.isBot && !p.isGuest && p.slackUserId);
    expect(ctx.slack.posted.filter((m) => m.text === "A short survey for you: Office move")).toHaveLength(onSlack.length);
    expect(ctx.store.settings.lastSurveysDate).toBeNull();
  });

  it("launching needs a question", async () => {
    const id = await create(pulseForm({ questions: "[]" }));
    expect(await actions.launchSurveyAction(null, form({ id }))).toEqual({ ok: false, message: "Add at least one question before launching." });
  });
});

describe("starter questions", () => {
  it("are ours: every kind of question, our categories, no vendor names", () => {
    const all = [...PULSE_STARTERS, ...ONBOARDING_STARTERS];
    expect(new Set(all.map((s) => s.question.type))).toEqual(new Set(["enps", "scale", "single", "multi", "text"]));
    expect(new Set(ONBOARDING_STARTERS.map((s) => s.group))).toEqual(new Set(["Day 7", "Day 30", "Day 60", "Day 90"]));
    expect(JSON.stringify(all)).not.toMatch(/matter|officevibe|culture amp|lattice|15five/i);
    expect(new Set(all.map((s) => s.key)).size).toBe(all.length);
  });
});
