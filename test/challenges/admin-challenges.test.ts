/**
 * Admin > Recognition > Challenges (step 6): every admin creates and runs challenges; points only
 * by super admins and owners (the field, the action and the database); local dates (the end day is
 * included); groups; Go live posts the announcement with "Submit a claim" (Block Kit guard), End
 * and Archive redraw it without the button; members are refused.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { parseChallengeForm, challengeDatesText } from "@/lib/challenges/form";
import { MemoryStore } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { CHALLENGE_CLAIM_ACTION_ID } from "@/lib/slack/ids";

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

const { default: ChallengesPage } = await import("@/app/admin/recognition/challenges/page");
const { default: NewChallengePage } = await import("@/app/admin/recognition/challenges/new/page");
const { default: ChallengePage } = await import("@/app/admin/recognition/challenges/[id]/page");
const { saveChallengeAction, setChallengeStatusAction } = await import("@/app/admin/recognition/challenges/actions");

const DANIEL = "daniel.levi@example.com"; // admin
const MAYA = "maya.cohen@example.com"; // super admin
const NOA = "noa.shapiro@example.com";
const TZ = "Asia/Hebron";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return fd;
};
const challengeForm = (extra: Record<string, string | string[]> = {}) =>
  form({ title: "Step challenge", description: "Walk 10k steps a day", evidence: "optional", evidencePrompt: "A screenshot", audience: "everyone", startDate: "", endDate: "", maxClaimsPerPerson: "1", announce: "on", ...extra });
const page = (id: string) => ChallengePage({ params: Promise.resolve({ id }) });
async function create(fields: FormData): Promise<string> {
  try {
    const result = await saveChallengeAction(null, fields);
    throw new Error(`no redirect: ${JSON.stringify(result)}`);
  } catch (error) {
    const m = /^REDIRECT:\/admin\/recognition\/challenges\/(.+)\?saved=1$/.exec((error as Error).message);
    if (!m) throw error;
    return m[1]!;
  }
}
const runAfter = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
  await giveRole(DANIEL, "admin");
  await giveRole(MAYA, "super_admin");
  ctx.user = as(DANIEL);
});

describe("creating and editing", () => {
  it("an admin creates a draft without points (no points field); a super admin sees and sets points", async () => {
    expect(await html(NewChallengePage())).not.toMatch(/name="points"/);
    const id = await create(challengeForm());
    expect(await ctx.store.getChallenge(id)).toMatchObject({ title: "Step challenge", status: "draft", points: 0, evidence: "optional", evidencePrompt: "A screenshot", createdBy: DANIEL });
    await expect(saveChallengeAction(null, challengeForm({ id, points: "40" }))).rejects.toThrow(/not_super_admin/);
    ctx.user = as(MAYA);
    expect(await html(page(id))).toMatch(/name="points"/);
    expect(await saveChallengeAction(null, challengeForm({ id, points: "40" }))).toEqual({ ok: true, message: "Saved." });
    // An admin's later edit keeps the points.
    ctx.user = as(DANIEL);
    expect(await saveChallengeAction(null, challengeForm({ id, title: "Steps" }))).toEqual({ ok: true, message: "Saved." });
    expect(await ctx.store.getChallenge(id)).toMatchObject({ title: "Steps", points: 40 });
  });

  it("dates are local days (the end day included); groups; bad input refused", async () => {
    const g = await ctx.store.saveGroup(null, { name: "Walkers", memberIds: [person(NOA).id] });
    const id = await create(challengeForm({ startDate: "2026-12-01", endDate: "2026-12-31", audience: "groups", groupIds: [g] }));
    const c = (await ctx.store.getChallenge(id))!;
    expect(c.startsAt!.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(c.endsAt!.toISOString()).toBe("2026-12-31T22:00:00.000Z");
    expect(challengeDatesText(c, TZ)).toBe("Dec 1 – Dec 31");
    expect(c.groupIds).toEqual([g]);
    expect(await saveChallengeAction(null, challengeForm({ id, startDate: "2026-12-10", endDate: "2026-12-09" }))).toEqual({ ok: false, message: "The end date can't be before the start date." });
    expect(await saveChallengeAction(null, challengeForm({ id, audience: "groups" }))).toEqual({ ok: false, message: "Pick at least one group, or make it for everyone." });
    expect(await saveChallengeAction(null, challengeForm({ id, maxClaimsPerPerson: "0" }))).toMatchObject({ ok: false });
    expect(parseChallengeForm({ title: "x", description: "", points: "5", evidence: "none", evidencePrompt: "ignored", audience: "everyone", groupIds: [], startDate: "", endDate: "2027-02-30", maxClaimsPerPerson: "1", announce: false, postCompletions: false }, { groups: [], canSetPoints: false, timeZone: TZ })).toEqual({ ok: false, message: "The end date isn't a date." });
  });

  it("members can't see or change challenges", async () => {
    ctx.user = as(NOA);
    await expect(ChallengesPage()).rejects.toThrow("REDIRECT:/not-allowed");
    await expect(saveChallengeAction(null, challengeForm())).rejects.toThrow(/Admin access required/);
    await expect(setChallengeStatusAction(null, form({ id: "x", status: "live" }))).rejects.toThrow(/Admin access required/);
  });
});

describe("going live, ending and archiving", () => {
  it("Go live posts the announcement with Submit a claim (points words only with points on); End redraws it without the button", async () => {
    ctx.user = as(MAYA);
    const id = await create(challengeForm({ points: "30", endDate: "2027-01-31" }));
    expect(await setChallengeStatusAction(null, form({ id, status: "live" }))).toMatchObject({ ok: true, message: expect.stringMatching(/^It's live\./) });
    await runAfter();
    const post = ctx.slack.posted.find((p) => p.channel === "C0KUDOS")!;
    const json = JSON.stringify(post.blocks);
    expect(post.text).toBe(":dart: New challenge: Step challenge");
    expect(json).toContain("Walk 10k steps a day");
    expect(json).toContain(`"action_id":"${CHALLENGE_CLAIM_ACTION_ID}","value":"${id}"`);
    expect(json).toContain("30 points when approved");
    expect(json).toContain("Evidence optional: A screenshot");
    expect(json).toContain("https://kudos-staging.example.com/challenges/");
    expect(await ctx.store.getChallenge(id)).toMatchObject({ status: "live", slackChannelId: "C0KUDOS", slackMessageTs: post.ts });
    // Live again changes nothing and posts nothing.
    expect(await setChallengeStatusAction(null, form({ id, status: "live" }))).toEqual({ ok: true, message: "Already live." });
    await runAfter();
    expect(ctx.slack.posted).toHaveLength(1);
    expect(await setChallengeStatusAction(null, form({ id, status: "ended" }))).toMatchObject({ ok: true });
    await runAfter();
    const ended = ctx.slack.updatedMessages.at(-1)!;
    expect(ended.ts).toBe(post.ts);
    expect(JSON.stringify(ended.blocks)).not.toContain(CHALLENGE_CLAIM_ACTION_ID);
    expect(JSON.stringify(ended.blocks)).toContain("This challenge has ended");
    // Its groups may change or be deleted later, so an ended post says nothing about who it was for.
    expect(JSON.stringify(ended.blocks)).not.toContain("For everyone");
    expect(await setChallengeStatusAction(null, form({ id, status: "live" }))).toEqual({ ok: false, message: "A challenge that's ended can't become live." });
  });

  it("editing an announced challenge redraws its post with the new details", async () => {
    const id = await create(challengeForm({ endDate: "2027-01-31" }));
    await setChallengeStatusAction(null, form({ id, status: "live" }));
    await runAfter();
    const post = ctx.slack.posted.find((p) => p.channel === "C0KUDOS")!;
    expect(await saveChallengeAction(null, challengeForm({ id, endDate: "2027-02-28", evidence: "required" }))).toEqual({ ok: true, message: "Saved." });
    await runAfter();
    const redrawn = ctx.slack.updatedMessages.at(-1)!;
    expect(redrawn.ts).toBe(post.ts);
    expect(JSON.stringify(redrawn.blocks)).toContain("Feb 28");
    expect(JSON.stringify(redrawn.blocks)).toContain("Evidence required");
  });

  it("points off: the announcement has no points words; a challenge that doesn't announce posts nothing", async () => {
    ctx.user = as(MAYA);
    const id = await create(challengeForm({ points: "30" }));
    ctx.store.settings.pointsEnabled = false;
    await setChallengeStatusAction(null, form({ id, status: "live" }));
    await runAfter();
    expect(JSON.stringify(ctx.slack.posted)).not.toMatch(/points/i);
    const quiet = await create(challengeForm({ title: "Quiet one", announce: "" }));
    await setChallengeStatusAction(null, form({ id: quiet, status: "live" }));
    await runAfter();
    expect(ctx.slack.posted).toHaveLength(1);
  });

  it("the pages list challenges with claims and show the status buttons", async () => {
    const id = await create(challengeForm());
    expect(await html(page(id))).toContain("Go live");
    await ctx.store.setChallengeStatus(id, "live");
    await ctx.store.submitChallengeClaim({ challengeId: id, personId: person(NOA).id, note: "Done", evidenceUrl: null, evidencePath: null, evidenceName: null, requestKey: "admin-claim-0001" });
    const list = await html(ChallengesPage());
    expect(list).toContain("Step challenge");
    expect(list).toContain("1 waiting");
    const detail = await html(page(id));
    expect(detail).toContain("End now");
    expect(detail).toContain("Noa Shapiro");
    expect(await setChallengeStatusAction(null, form({ id, status: "archived" }))).toEqual({ ok: true, message: "Archived." });
    expect(await html(ChallengesPage())).toContain("Archived challenges (1)");
  });
});
