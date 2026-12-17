/**
 * Step 4: the daily celebrations run (opt-outs hide the post, not the points; the optional DM;
 * celebration points once per person, kind and year under retries, none while points are off and
 * none in test mode; Feb 29; a failed post pays nothing and gives the day back) and Admin >
 * Recognition > Celebrations (the upcoming list with opt-outs greyed, settings, points fields for
 * super admins only). An anniversary opt-out never changes what onboarding surveys read.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { runDailyCelebrations } from "@/lib/celebrations/run";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { CelebrationDate, Person } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { dueRounds, startDates } from "@/lib/surveys/schedule";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, slack: null as unknown as FakeSlackClient }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { default: CelebrationsAdminPage } = await import("@/app/admin/recognition/celebrations/page");
const { saveCelebrationSettingsAction } = await import("@/app/admin/recognition/celebrations/actions");

const TZ = "Asia/Hebron";
const DAY = new Date("2026-12-03T05:00:00Z"); // Thursday Dec 3 in Hebron
const person = (id: string, extra: Partial<Person> = {}): Person => ({ id, slackUserId: `U_${id}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false, ...extra });
const bday = (personId: string, month = 12, day = 3): CelebrationDate => ({ personId, kind: "birthday", month, day, year: null });
const anniv = (personId: string, year: number, month = 12, day = 3): CelebrationDate => ({ personId, kind: "work_anniversary", month, day, year });

function deps(dates: CelebrationDate[], settings: Record<string, unknown> = {}) {
  const store = new MemoryStore({ people: [person("ann"), person("ben"), person("cy"), person("guest", { isGuest: true }), person("bot", { isBot: true })], celebrations: dates });
  store.settings = { ...store.settings, kudosChannelId: "C0KUDOS", birthdayPoints: 25, anniversaryPoints: 100, ...settings };
  store.now = () => DAY;
  return { store, slack: new FakeSlackClient() };
}
const channelPosts = (slack: FakeSlackClient) => slack.posted.filter((m) => m.channel === "C0KUDOS");
const dms = (slack: FakeSlackClient) => slack.posted.filter((m) => m.channel.startsWith("U_"));
const rewards = (store: MemoryStore) => store.ledger.filter((e) => e.source === "celebration").map((e) => [e.personId, e.amount]);

describe("the daily run", () => {
  it("leaves out people who turned that post off, guests and bots; still pays the opted-out", async () => {
    const d = deps([bday("ann"), bday("ben"), anniv("cy", 2020), bday("guest"), bday("bot")]);
    d.store.celebrationPrefs = [{ personId: "ben", birthdayPost: false, anniversaryPost: true }];
    const result = await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    expect(result).toMatchObject({ status: "posted", rewarded: 3 });
    expect(channelPosts(d.slack)).toHaveLength(1);
    const text = JSON.stringify(channelPosts(d.slack)[0]);
    expect(text).toContain("<@U_ann>");
    expect(text).toContain("<@U_cy>: *6 years*");
    expect(text).not.toContain("U_ben");
    expect(text).not.toContain("U_guest");
    expect(text).toContain("thread");
    expect(rewards(d.store).sort()).toEqual([["ann", 25], ["ben", 25], ["cy", 100]]);
  });

  it("a day where everyone celebrating opted out posts nothing, keeps the day and pays them once", async () => {
    const d = deps([bday("ben")]);
    d.store.celebrationPrefs = [{ personId: "ben", birthdayPost: false, anniversaryPost: true }];
    expect(await runDailyCelebrations(d, { now: DAY, timeZone: TZ })).toMatchObject({ status: "skipped", rewarded: 1 });
    expect(d.slack.posted).toHaveLength(0);
    expect(d.store.settings.lastCelebrationsDate).toBe("2026-12-03");
    await runDailyCelebrations(d, { now: new Date(DAY.getTime() + 3_600_000), timeZone: TZ });
    expect(rewards(d.store)).toEqual([["ben", 25]]);
  });

  it("a retry never pays twice: the day's marker, and the database guard if the marker was given back", async () => {
    const d = deps([bday("ann"), anniv("ann", 2019)]);
    await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    d.store.settings.lastCelebrationsDate = null; // as if the claim was released after a lost reply
    await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    expect(channelPosts(d.slack)).toHaveLength(2);
    expect(rewards(d.store)).toEqual([["ann", 25], ["ann", 100]]);
  });

  it("points off, or 0 points: no rewards and no points words in the DM", async () => {
    const d = deps([bday("ann")], { pointsEnabled: false, celebrationDmEnabled: true });
    expect(await runDailyCelebrations(d, { now: DAY, timeZone: TZ })).toMatchObject({ status: "posted", dms: 1 });
    expect(rewards(d.store)).toEqual([]);
    expect(JSON.stringify(dms(d.slack))).not.toMatch(/point/i);
    const zero = deps([bday("ann")], { birthdayPoints: 0 });
    await runDailyCelebrations(zero, { now: DAY, timeZone: TZ });
    expect(rewards(zero.store)).toEqual([]);
  });

  it("the DM goes to each person in the post (Block Kit guarded), naming the points just paid; never to the opted-out", async () => {
    const d = deps([bday("ann"), anniv("cy", 2025), bday("ben")], { celebrationDmEnabled: true });
    d.store.celebrationPrefs = [{ personId: "ben", birthdayPost: false, anniversaryPost: true }];
    await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    expect(dms(d.slack).map((m) => m.channel).sort()).toEqual(["U_ann", "U_cy"]);
    expect(dms(d.slack).find((m) => m.channel === "U_ann")!.text).toContain("Happy birthday! The team is celebrating you today");
    expect(dms(d.slack).find((m) => m.channel === "U_ann")!.text).toContain("You got 25 points to celebrate.");
    expect(dms(d.slack).find((m) => m.channel === "U_cy")!.text).toContain("1 year with the team");
    expect(JSON.stringify(dms(d.slack))).not.toMatch(/\b(19|20)\d\d\b/);
  });

  it("the DM is off by default", async () => {
    const d = deps([bday("ann")]);
    await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    expect(dms(d.slack)).toEqual([]);
  });

  it("test mode posts but never pays, never DMs and never touches the marker", async () => {
    const d = deps([bday("ann")], { celebrationDmEnabled: true, celebrationsEnabled: false });
    expect(await runDailyCelebrations(d, { now: DAY, timeZone: TZ, force: true })).toMatchObject({ status: "posted" });
    expect(channelPosts(d.slack)).toHaveLength(1);
    expect(dms(d.slack)).toEqual([]);
    expect(rewards(d.store)).toEqual([]);
    expect(d.store.settings.lastCelebrationsDate).toBeNull();
  });

  it("a failed post pays nothing and gives the day back", async () => {
    const d = deps([bday("ann")]);
    d.slack.postMessage = async () => {
      throw new Error("channel_not_found");
    };
    await expect(runDailyCelebrations(d, { now: DAY, timeZone: TZ })).rejects.toThrow("channel_not_found");
    expect(rewards(d.store)).toEqual([]);
    expect(d.store.settings.lastCelebrationsDate).toBeNull();
  });

  it("Feb 29 birthdays are celebrated (and paid) on Feb 28 in other years", async () => {
    const d = deps([bday("ann", 2, 29)]);
    d.store.now = () => new Date("2027-02-28T05:00:00Z");
    expect((await runDailyCelebrations(d, { now: new Date("2027-02-28T05:00:00Z"), timeZone: TZ })).status).toBe("posted");
    expect(d.store.celebrationRewards.map((r) => [r.personId, r.year])).toEqual([["ann", 2027]]);
  });

  it("a failed reward or DM never undoes the post", async () => {
    const d = deps([bday("ann")], { celebrationDmEnabled: true });
    d.store.grantCelebrationReward = async () => {
      throw new Error("boom");
    };
    const result = await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    expect(result).toMatchObject({ status: "posted", dms: 1, errors: ["reward ann birthday: Error"] });
    expect(d.store.settings.lastCelebrationsDate).toBe("2026-12-03");
  });

  it("if the opt-outs can't be read, nothing is posted or sent and the day is given back (never fails open)", async () => {
    const d = deps([bday("ann"), bday("ben")], { celebrationDmEnabled: true });
    d.store.celebrationPrefs = [{ personId: "ben", birthdayPost: false, anniversaryPost: true }];
    d.store.listCelebrationPrefs = async () => {
      throw new Error("timeout");
    };
    await expect(runDailyCelebrations(d, { now: DAY, timeZone: TZ })).rejects.toThrow("timeout");
    expect(d.slack.posted).toEqual([]);
    expect(rewards(d.store)).toEqual([]);
    expect(d.store.settings.lastCelebrationsDate).toBeNull();
  });

  it("a reward that failed is paid by a later run: the same day's re-run, or the next day's run (never twice)", async () => {
    const d = deps([bday("ann"), anniv("ben", 2020)]);
    const real = d.store.grantCelebrationReward.bind(d.store);
    d.store.grantCelebrationReward = async (input) => {
      if (input.personId === "ann") throw new Error("deadlock");
      return real(input);
    };
    expect(await runDailyCelebrations(d, { now: DAY, timeZone: TZ })).toMatchObject({ status: "posted", rewarded: 1, errors: ["reward ann birthday: Error"] });
    expect(rewards(d.store)).toEqual([["ben", 100]]);
    d.store.grantCelebrationReward = real;
    // A second cron run the same day: no second post, the unpaid reward is paid.
    expect(await runDailyCelebrations(d, { now: new Date(DAY.getTime() + 3_600_000), timeZone: TZ })).toMatchObject({ status: "skipped", rewarded: 1 });
    expect(channelPosts(d.slack)).toHaveLength(1);
    expect(rewards(d.store).sort()).toEqual([["ann", 25], ["ben", 100]]);

    // The next day's run pays what the day before left unpaid (and pays nobody twice).
    const e = deps([bday("cy")]);
    e.store.grantCelebrationReward = async () => {
      throw new Error("deadlock");
    };
    await runDailyCelebrations(e, { now: DAY, timeZone: TZ });
    expect(rewards(e.store)).toEqual([]);
    e.store.grantCelebrationReward = MemoryStore.prototype.grantCelebrationReward.bind(e.store);
    e.store.now = () => new Date(DAY.getTime() + 86_400_000);
    await runDailyCelebrations(e, { now: new Date(DAY.getTime() + 86_400_000), timeZone: TZ });
    await runDailyCelebrations(e, { now: new Date(DAY.getTime() + 2 * 86_400_000), timeZone: TZ });
    expect(rewards(e.store)).toEqual([["cy", 25]]);
  });

  it("an unpaid day isn't forgotten when a later day posts: it's tried again for a week", async () => {
    const d = deps([bday("ann", 12, 3), bday("ben", 12, 4)]);
    const real = MemoryStore.prototype.grantCelebrationReward.bind(d.store);
    d.store.grantCelebrationReward = async (input) => {
      if (input.personId === "ann") throw new Error("deadlock");
      return real(input);
    };
    const at = (days: number) => new Date(DAY.getTime() + days * 86_400_000);
    await runDailyCelebrations(d, { now: at(0), timeZone: TZ }); // Thu: ann's reward fails
    await runDailyCelebrations(d, { now: at(1), timeZone: TZ }); // Fri: ann fails again, ben posted and paid
    expect(rewards(d.store)).toEqual([["ben", 25]]);
    d.store.grantCelebrationReward = real;
    const sat = await runDailyCelebrations(d, { now: at(2), timeZone: TZ }); // Sat: nothing to post, ann paid
    expect(sat).toMatchObject({ status: "skipped", rewarded: 1 });
    expect(rewards(d.store).sort()).toEqual([["ann", 25], ["ben", 25]]);
    await runDailyCelebrations(d, { now: at(3), timeZone: TZ });
    expect(rewards(d.store)).toHaveLength(2);
  });

  it("a run that starts while another is still posting pays nothing for today (only recorded days are owed)", async () => {
    const d = deps([bday("ann")]);
    // Another run holds today's claim and hasn't posted yet.
    d.store.settings.lastCelebrationsDate = "2026-12-03";
    expect(await runDailyCelebrations(d, { now: DAY, timeZone: TZ })).toEqual({ status: "skipped", detail: "Celebrations for 2026-12-03 were already posted." });
    expect(rewards(d.store)).toEqual([]);
  });

  it("what a day owes is frozen when it posts: points turned on or raised later, or a birthday added later, pay nothing for it", async () => {
    const d = deps([bday("ann")], { pointsEnabled: false });
    await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    expect(d.store.celebrationDays).toEqual([{ day: "2026-12-03", due: [], postedAt: expect.any(Date) }]);
    d.store.settings = { ...d.store.settings, pointsEnabled: true, birthdayPoints: 500 };
    await d.store.setCelebration(bday("ben"));
    await runDailyCelebrations(d, { now: new Date(DAY.getTime() + 3_600_000), timeZone: TZ });
    await runDailyCelebrations(d, { now: new Date(DAY.getTime() + 86_400_000), timeZone: TZ });
    expect(rewards(d.store)).toEqual([]);
  });

  it("the day's record is tried again after a hiccup; if it can't be saved, the errors name who's still owed", async () => {
    const d = deps([bday("ann")]);
    const real = MemoryStore.prototype.recordCelebrationDay.bind(d.store);
    let fails = 2;
    d.store.recordCelebrationDay = async (input) => {
      if (fails-- > 0) throw new Error("blip");
      return real(input);
    };
    await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    expect(d.store.celebrationDays.map((x) => x.day)).toEqual(["2026-12-03"]);

    const e = deps([bday("ann"), bday("ben")]);
    e.store.recordCelebrationDay = async () => {
      throw new Error("down");
    };
    const realGrant = MemoryStore.prototype.grantCelebrationReward.bind(e.store);
    e.store.grantCelebrationReward = async (input) => {
      if (input.personId === "ann") throw new Error("down");
      return realGrant(input);
    };
    const result = await runDailyCelebrations(e, { now: DAY, timeZone: TZ });
    expect(result).toMatchObject({ status: "posted", rewarded: 1 });
    expect(result.errors).toContain("record 2026-12-03: Error; unpaid: ann birthday 25");
  });

  it("a reward that went through but answered with an error is retried (\"already\"), never named for a hand adjustment", async () => {
    const d = deps([bday("ann")]);
    d.store.recordCelebrationDay = async () => {
      throw new Error("down");
    };
    const real = MemoryStore.prototype.grantCelebrationReward.bind(d.store);
    let first = true;
    d.store.grantCelebrationReward = async (input) => {
      const r = await real(input);
      if (first) {
        first = false;
        throw new Error("lost reply"); // committed, but the answer never came back
      }
      return r;
    };
    const result = await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    expect(result.errors).toEqual(["record 2026-12-03: Error"]);
    expect(rewards(d.store)).toEqual([["ann", 25]]);
  });

  it("a recorded day is only caught up for a week", async () => {
    const d = deps([bday("ann")]);
    d.store.grantCelebrationReward = async () => {
      throw new Error("deadlock");
    };
    await runDailyCelebrations(d, { now: DAY, timeZone: TZ });
    d.store.grantCelebrationReward = MemoryStore.prototype.grantCelebrationReward.bind(d.store);
    await runDailyCelebrations(d, { now: new Date(DAY.getTime() + 8 * 86_400_000), timeZone: TZ });
    expect(rewards(d.store)).toEqual([]);
  });

  it("a day that never posted (the post failed) isn't paid by the catch-up", async () => {
    const d = deps([bday("ann")]);
    const real = d.slack.postMessage.bind(d.slack);
    d.slack.postMessage = async () => {
      throw new Error("channel_not_found");
    };
    await expect(runDailyCelebrations(d, { now: DAY, timeZone: TZ })).rejects.toThrow();
    d.slack.postMessage = real;
    await runDailyCelebrations(d, { now: new Date(DAY.getTime() + 86_400_000), timeZone: TZ });
    expect(rewards(d.store)).toEqual([]);
  });

  it("an anniversary opt-out hides the post only: onboarding check-ins still read the start date", async () => {
    const d = deps([anniv("ann", 2026, 11, 3)]);
    await d.store.setCelebrationPrefsFor("ann", { anniversaryPost: false });
    const starts = startDates(await d.store.listCelebrations());
    expect(starts.get("ann")).toEqual({ year: 2026, month: 11, day: 3 });
    const due = dueRounds({
      survey: { kind: "onboarding", status: "live", opensAt: null, cadence: null, cadenceDay: null, onboardingDay: 30, launchedAt: new Date("2026-10-01T00:00:00Z") },
      existingKeys: new Set(),
      now: DAY,
      timeZone: TZ,
      starts,
      eligible: new Set(["ann"]),
    });
    expect(due.map((r) => r.personId)).toEqual(["ann"]);
  });
});

describe("Admin > Recognition > Celebrations", () => {
  const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
  const DANIEL = "daniel.levi@example.com";
  const MAYA = "maya.cohen@example.com";
  const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
  const who = (email: string) => ctx.store.people.find((p) => p.email === email)!;
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    return fd;
  };
  const html = async () => renderToStaticMarkup(await CelebrationsAdminPage());

  beforeEach(async () => {
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
    ctx.slack = new FakeSlackClient();
    await ctx.store.setRole(who(DANIEL).id, "admin");
    ctx.user = as(DANIEL);
  });

  it("if the opt-outs can't be read, the list says so instead of calling everyone posted", async () => {
    ctx.store.listCelebrationPrefs = async () => {
      throw new Error("timeout");
    };
    const page = await html();
    expect(page).toContain("Couldn&#x27;t read who turned their posts off");
    expect(page).not.toContain("celebration-list");
  });

  it("lists what's coming up, opted-out people greyed as not posted, never a birth year", async () => {
    const today = new Date();
    const local = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, month: "2-digit", day: "2-digit" }).formatToParts(today);
    const month = Number(local.find((p) => p.type === "month")!.value);
    const day = Number(local.find((p) => p.type === "day")!.value);
    ctx.store.celebrations = [bday(who(MAYA).id, month, day), anniv(who(DANIEL).id, 2019, month, day)];
    await ctx.store.setCelebrationPrefsFor(who(MAYA).id, { birthdayPost: false });
    const page = await html();
    expect(page).toContain("birthday");
    expect(page).toMatch(/not-posted[^>]*>.*?Not posted \(turned off\)/s);
    expect(page).toContain("with the team");
    expect(page).toContain("Run celebrations now");
    expect(page).not.toContain('name="birthdayPoints"');
  });

  it("points fields: owners and super admins only, and only while points are on", async () => {
    ctx.user = OWNER;
    expect(await html()).toContain('name="birthdayPoints"');
    await ctx.store.setRole(who(MAYA).id, "super_admin");
    ctx.user = as(MAYA);
    expect(await html()).toContain('name="anniversaryPoints"');
    ctx.store.settings.pointsEnabled = false;
    expect(await html()).not.toContain('name="birthdayPoints"');
  });

  it("every admin saves the celebration settings; points need a super admin", async () => {
    expect(await saveCelebrationSettingsAction(null, form({ celebrationsEnabled: "on", celebrationsChannelId: "C0PARTY1", celebrationDmEnabled: "on", celebrationUpcomingDays: "14" }))).toEqual({ ok: true, message: "Celebration settings saved." });
    expect(ctx.store.settings).toMatchObject({ celebrationsEnabled: true, celebrationsChannelId: "C0PARTY1", celebrationDmEnabled: true, celebrationUpcomingDays: 14 });
    expect(await saveCelebrationSettingsAction(null, form({ celebrationUpcomingDays: "7", birthdayPoints: "50" }))).toEqual({ ok: false, message: "Only super admins can change celebration points." });
    expect(ctx.store.settings.birthdayPoints).toBe(0);
    expect(await saveCelebrationSettingsAction(null, form({ celebrationUpcomingDays: "31" }))).toMatchObject({ ok: false });
    expect(await saveCelebrationSettingsAction(null, form({ celebrationUpcomingDays: "7", celebrationsChannelId: "general" }))).toMatchObject({ ok: false });
    ctx.user = OWNER;
    expect(await saveCelebrationSettingsAction(null, form({ celebrationUpcomingDays: "7", birthdayPoints: "50", anniversaryPoints: "200" }))).toMatchObject({ ok: true });
    expect(ctx.store.settings).toMatchObject({ birthdayPoints: 50, anniversaryPoints: 200 });
    expect(await saveCelebrationSettingsAction(null, form({ celebrationUpcomingDays: "7", birthdayPoints: "10001", anniversaryPoints: "0" }))).toMatchObject({ ok: false });
  });

  it("members are refused", async () => {
    ctx.user = as("noa.shapiro@example.com");
    await expect(html()).rejects.toThrow(/REDIRECT:\/not-allowed/);
    await expect(saveCelebrationSettingsAction(null, form({ celebrationUpcomingDays: "7" }))).rejects.toThrow();
    expect(ctx.store.settings.celebrationUpcomingDays).toBe(7);
  });
});
