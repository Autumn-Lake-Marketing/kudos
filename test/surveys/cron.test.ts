/**
 * The surveys cron and a launch (step 6): rounds open when due (custom, pulse once per period,
 * onboarding Day 7/30/60/90 from the start date in the company timezone, never back-filled),
 * invitees get one DM (guests, bots and people who left never), one reminder per round, rounds
 * close, a re-run changes nothing, surveys off sends nothing, and the route needs the cron secret.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Person } from "@/lib/domain/types";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { SURVEY_START_ACTION_ID } from "@/lib/slack/ids";
import { runSurveys } from "@/lib/surveys/deliver";
import type { SurveyInput } from "@/lib/surveys/rules";

const TZ = "Asia/Hebron";
const DAY = 86_400_000;
const person = (id: string, over: Partial<Person> = {}): Person => ({
  id, slackUserId: `U0${id.toUpperCase()}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false, ...over,
});
const input = (over: Partial<SurveyInput> = {}): SurveyInput => ({
  kind: "custom", title: "Office check", intro: "Two minutes, promise.", anonymity: "anonymous", audience: "everyone", cadence: null, cadenceDay: null, onboardingDay: null, opensAt: null,
  closeAfterDays: 7, announce: false,
  questions: [{ type: "enps", prompt: "Recommend?", options: [], required: true, category: null }],
  ...over,
});

let store: MemoryStore;
let slack: FakeSlackClient;
let now: Date;
const deps = () => ({ store, slack });
const daily = () => runSurveys(deps(), { now, timeZone: TZ });
const dmsTo = (slackId: string) => slack.posted.filter((p) => p.channel === slackId);

beforeEach(() => {
  now = new Date("2026-12-01T06:00:00Z");
  store = new MemoryStore({
    people: [
      person("ann"),
      person("ben"),
      person("cy", { slackUserId: null }),
      person("guest", { isGuest: true }),
      person("bot", { isBot: true }),
      person("gone", { isActive: false }),
    ],
  });
  store.now = () => now;
  store.settings = { ...store.settings, kudosChannelId: "C0KUDOS" };
  slack = new FakeSlackClient();
});

async function live(over: Partial<SurveyInput> = {}) {
  const id = await store.saveSurvey(null, input(over));
  await store.setSurveyStatus(id, "live");
  return id;
}

describe("custom surveys", () => {
  it("open once, invite every counted teammate, DM those on Slack with a Start button; guests, bots and leavers never", async () => {
    const id = await live();
    const r = await daily();
    expect(r).toMatchObject({ status: "ran", opened: 1, invited: 3, dms: 2 });
    const round = store.surveyRounds[0]!;
    expect(round).toMatchObject({ surveyId: id, roundKey: "once", closesAt: new Date(now.getTime() + 7 * DAY) });
    expect(store.surveyInvites.map((i) => i.personId).sort()).toEqual(["ann", "ben", "cy"]);
    const dm = dmsTo("U0ANN")[0]!;
    expect(dm.text).toBe("A short survey for you: Office check");
    expect(JSON.stringify(dm.blocks)).toContain(`"action_id":"${SURVEY_START_ACTION_ID}","value":"${round.id}"`);
    expect(JSON.stringify(dm.blocks)).toContain("Your answers are anonymous. Admins see totals only, after the survey closes, when at least 3 people have answered.");
    expect(store.surveyInvites.find((i) => i.personId === "ann")).toMatchObject({ dmChannel: "U0ANN", dmTs: dm.ts });
    for (const who of ["U0GUEST", "U0BOT", "U0GONE"]) expect(dmsTo(who)).toEqual([]);
  });

  it("a re-run the same day does nothing; the next day nothing new either (idempotent)", async () => {
    await live();
    await daily();
    expect(await daily()).toMatchObject({ status: "skipped" });
    now = new Date(now.getTime() + DAY);
    expect(await daily()).toMatchObject({ status: "ran", opened: 0, invited: 0, dms: 0 });
    expect(slack.posted).toHaveLength(2);
    // Even forced (as if the marker were lost), nothing is sent twice.
    expect(await runSurveys(deps(), { now, timeZone: TZ, force: true })).toMatchObject({ opened: 0, invited: 0, dms: 0 });
  });

  it("waits for its send date; picked people only", async () => {
    await live({ opensAt: new Date("2026-12-03T22:00:00Z"), audience: "people", audienceIds: ["ben"] });
    expect(await daily()).toMatchObject({ opened: 0 });
    now = new Date("2026-12-04T06:00:00Z");
    expect(await daily()).toMatchObject({ opened: 1, invited: 1, dms: 1 });
    expect(dmsTo("U0ANN")).toEqual([]);
  });

  it("one reminder the day before it closes, only to people who haven't answered; then it closes", async () => {
    const id = await live({ rewardPoints: 20 });
    await daily();
    const round = store.surveyRounds[0]!;
    const q = (await store.getSurvey(id))!.questions[0]!.id;
    await store.submitSurveyResponse({ roundId: round.id, personId: "ann", answers: { [q]: 9 }, requestKey: "form-key-ann" });
    now = new Date(now.getTime() + 6 * DAY);
    const r = await daily();
    expect(r.reminded).toBe(1);
    expect(dmsTo("U0BEN").map((m) => m.text)).toEqual(["A short survey for you: Office check", "Reminder: Office check closes soon"]);
    expect(dmsTo("U0ANN")).toHaveLength(1);
    expect(JSON.stringify(dmsTo("U0BEN")[1]!.blocks)).toContain("+20 points when you finish");
    now = new Date(now.getTime() + 2 * 3600_000);
    expect((await runSurveys(deps(), { now, timeZone: TZ, force: true })).reminded).toBe(0);
    now = new Date(now.getTime() + DAY);
    expect(await daily()).toMatchObject({ closed: 1, reminded: 0 });
    expect(store.surveyRounds[0]!.closedAt).not.toBeNull();
  });

  it("a DM that fails keeps its invite without a DM, and a later run sends it (once)", async () => {
    await live();
    slack.failPostsTo.add("U0BEN");
    const first = await daily();
    expect(first.errors).toEqual([`DM ${store.surveyRounds[0]!.id} ben: fake post to U0BEN failed`]);
    expect(store.surveyInvites.find((i) => i.personId === "ben")).toMatchObject({ dmTs: null });
    // A forced re-run minutes later leaves it alone (another run may still be sending it).
    slack.failPostsTo.clear();
    now = new Date(now.getTime() + 5 * 60_000);
    expect(await runSurveys(deps(), { now, timeZone: TZ, force: true })).toMatchObject({ invited: 0, dms: 0 });
    now = new Date(now.getTime() + DAY);
    expect(await daily()).toMatchObject({ invited: 0, dms: 1 });
    expect(dmsTo("U0BEN")).toHaveLength(1);
    expect(store.surveyInvites.find((i) => i.personId === "ben")!.dmTs).not.toBeNull();
    now = new Date(now.getTime() + DAY);
    expect(await daily()).toMatchObject({ dms: 0 });
    expect(dmsTo("U0BEN")).toHaveLength(1);
  });

  it("a run cut off between the invite and its DM: the next run sends the DM", async () => {
    await live();
    const round = (await store.openSurveyRound({ surveyId: store.surveys[0]!.id, roundKey: "once", personId: null, opensAt: now, closesAt: new Date(now.getTime() + 7 * DAY) })).round;
    await store.inviteToSurveyRound(round.id, "ann");
    now = new Date(now.getTime() + DAY);
    await daily();
    expect(dmsTo("U0ANN")).toHaveLength(1);
    expect(dmsTo("U0BEN")).toHaveLength(1);
  });

  it("a 1-day round gets no reminder right after its invite", async () => {
    await live({ closeAfterDays: 1 });
    expect(await daily()).toMatchObject({ dms: 2, reminded: 0 });
    expect(slack.posted.filter((m) => m.text.startsWith("Reminder"))).toEqual([]);
  });

  it("a reminder isn't used up while everyone waiting still has their invite DM to be retried", async () => {
    await live({ closeAfterDays: 3 });
    slack.failPostsTo.add("U0ANN").add("U0BEN");
    await daily();
    expect(store.surveyInvites.every((i) => i.dmTs === null)).toBe(true);
    now = new Date(now.getTime() + 2 * DAY);
    expect(await daily()).toMatchObject({ reminded: 0 });
    expect(store.surveyRounds[0]!.remindedAt).toBeNull();
  });

  it("an invite DM that finally goes out on reminder day isn't followed by a reminder in that same run (others are reminded)", async () => {
    await live({ closeAfterDays: 3 });
    slack.failPostsTo.add("U0BEN");
    await daily();
    slack.failPostsTo.clear();
    now = new Date(now.getTime() + 36 * 3600_000);
    const run = await daily();
    expect(run).toMatchObject({ dms: 1 });
    // Ann (DMed on day 1) is reminded; Ben's invite just went out, so he isn't reminded in this run
    // (Ann was reached, so the round's one reminder is used; the only-person case is the next test).
    expect(dmsTo("U0BEN").map((m) => m.text)).toEqual(["A short survey for you: Office check"]);
    expect(dmsTo("U0ANN").map((m) => m.text)).toEqual(["A short survey for you: Office check", "Reminder: Office check closes soon"]);
  });

  it("if the only person waiting was just DMed, the reminder is kept for a later run", async () => {
    await live({ closeAfterDays: 3, audience: "people", audienceIds: ["ben"] });
    slack.failPostsTo.add("U0BEN");
    await daily();
    slack.failPostsTo.clear();
    now = new Date(now.getTime() + 36 * 3600_000);
    expect(await daily()).toMatchObject({ dms: 1, reminded: 0 });
    expect(store.surveyRounds[0]!.remindedAt).toBeNull();
    now = new Date(now.getTime() + 6 * 3600_000);
    expect(await runSurveys(deps(), { now, timeZone: TZ, force: true })).toMatchObject({ reminded: 1 });
  });

  it("a reminder nobody could get is given back, and the next run sends it", async () => {
    await live({ closeAfterDays: 3 });
    await daily();
    slack.failPostsTo.add("U0ANN").add("U0BEN");
    now = new Date(now.getTime() + 2 * DAY);
    expect(await daily()).toMatchObject({ reminded: 0 });
    expect(store.surveyRounds[0]!.remindedAt).toBeNull();
    slack.failPostsTo.clear();
    now = new Date(now.getTime() + 3 * 3600_000);
    expect(await runSurveys(deps(), { now, timeZone: TZ, force: true })).toMatchObject({ reminded: 2 });
    expect(store.surveyRounds[0]!.remindedAt).not.toBeNull();
  });

  it("the channel post goes out once with the same button when asked for", async () => {
    store.settings.surveysChannelId = "C0SURVEY";
    await live({ announce: true });
    await daily();
    expect(slack.postsTo("C0SURVEY").map((p) => p.text)).toEqual(["New survey: Office check"]);
    expect(JSON.stringify(slack.postsTo("C0SURVEY")[0]!.blocks)).toContain(SURVEY_START_ACTION_ID);
  });
});

describe("pulse surveys", () => {
  it("one round per period: at launch, then on its day each month, never twice", async () => {
    await live({ kind: "pulse", cadence: "monthly", cadenceDay: 5 });
    expect(await daily()).toMatchObject({ opened: 1 });
    expect(store.surveyRounds.map((r) => r.roundKey)).toEqual(["2026-12"]);
    for (let d = 1; d <= 45; d += 1) {
      now = new Date(new Date("2026-12-01T06:00:00Z").getTime() + d * DAY);
      await daily();
    }
    expect(store.surveyRounds.map((r) => r.roundKey).sort()).toEqual(["2026-12", "2027-01"]);
    expect(store.surveyRounds.find((r) => r.roundKey === "2027-01")!.opensAt.toISOString()).toBe("2027-01-05T06:00:00.000Z");
    expect(dmsTo("U0ANN").filter((m) => m.text.startsWith("Reminder")).length).toBe(2);
  });
});

describe("onboarding check-ins", () => {
  it("Day 7/30/60/90 after the start date (local), only for people who started after it went live, one person each", async () => {
    const days = [7, 30, 60, 90] as const;
    for (const d of days) await live({ kind: "onboarding", title: `Day ${d}`, anonymity: "attributed", onboardingDay: d, closeAfterDays: 3 });
    // ann started Dec 3 (after launch on Dec 1); ben on Nov 1 (before): never asked.
    await store.setCelebration({ personId: "ann", kind: "work_anniversary", month: 12, day: 3, year: 2026 });
    await store.setCelebration({ personId: "ben", kind: "work_anniversary", month: 11, day: 1, year: 2026 });
    await store.setCelebration({ personId: "guest", kind: "work_anniversary", month: 12, day: 3, year: 2026 });
    const opened: string[] = [];
    for (let d = 0; d <= 100; d += 1) {
      now = new Date(new Date("2026-12-01T06:00:00Z").getTime() + d * DAY);
      await daily();
      for (const r of store.surveyRounds) if (!opened.includes(r.roundKey)) opened.push(r.roundKey);
    }
    expect(opened).toEqual(["p:ann:d7", "p:ann:d30", "p:ann:d60", "p:ann:d90"]);
    const at = (key: string) => store.surveyRounds.find((r) => r.roundKey === key)!.opensAt.toISOString().slice(0, 10);
    expect([at("p:ann:d7"), at("p:ann:d30"), at("p:ann:d60"), at("p:ann:d90")]).toEqual(["2026-12-10", "2027-01-02", "2027-02-01", "2027-03-03"]);
    expect(new Set(store.surveyInvites.map((i) => i.personId))).toEqual(new Set(["ann"]));
    expect(dmsTo("U0BEN")).toEqual([]);
    expect(store.surveyRounds.every((r) => r.closesAt.getTime() - r.opensAt.getTime() === 3 * DAY)).toBe(true);
    expect(JSON.stringify(dmsTo("U0ANN")[0]!.blocks)).toContain("Your answers are shared with Kudos admins.");
  });

  it("the start date's day turns at local midnight (a run at 22:30 UTC is already the next day in Hebron)", async () => {
    await live({ kind: "onboarding", anonymity: "attributed", onboardingDay: 7, closeAfterDays: 3 });
    await store.setCelebration({ personId: "ann", kind: "work_anniversary", month: 12, day: 3, year: 2026 });
    now = new Date("2026-12-09T21:30:00Z");
    expect((await runSurveys(deps(), { now, timeZone: TZ, force: true })).opened).toBe(0);
    now = new Date("2026-12-09T22:30:00Z");
    expect((await runSurveys(deps(), { now, timeZone: TZ, force: true })).opened).toBe(1);
  });
});

describe("switches and launch", () => {
  it("surveys off: nothing opens or sends", async () => {
    await live();
    store.settings.surveysEnabled = false;
    expect(await daily()).toMatchObject({ status: "skipped", detail: "Surveys are turned off in settings." });
    expect(store.surveyRounds).toEqual([]);
    expect(slack.posted).toEqual([]);
  });

  it("a launch runs for that survey only, right away, without the day's marker, and never closes rounds", async () => {
    const a = await live();
    await live({ title: "Other" });
    const r = await runSurveys(deps(), { now, timeZone: TZ, surveyId: a });
    expect(r).toMatchObject({ opened: 1, dms: 2 });
    expect(store.settings.lastSurveysDate).toBeNull();
    expect(store.surveyRounds.map((x) => x.surveyId)).toEqual([a]);
  });
});

describe("the route", () => {
  const SECRET = "test-cron-secret-not-real";
  beforeEach(() => vi.stubEnv("CRON_SECRET", SECRET));
  afterEach(() => vi.unstubAllEnvs());

  it("refuses without the cron secret", async () => {
    const { GET } = await import("@/app/api/cron/surveys/route");
    expect((await GET(new Request("https://kudos.example.com/api/cron/surveys"))).status).toBe(401);
    expect((await GET(new Request("https://kudos.example.com/api/cron/surveys", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
  });
});
