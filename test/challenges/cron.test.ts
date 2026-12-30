/**
 * The daily challenges run (step 8): ends live challenges past their end date and redraws their
 * announcements (no button); posts an announcement that didn't go out; once per local day (the run
 * marker; given back when the run fails); award budgets need nothing; the route needs the cron
 * secret.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceChallenge } from "@/lib/challenges/announce";
import { runChallenges } from "@/lib/challenges/cron";
import type { ChallengeInput } from "@/lib/challenges/rules";
import { MemoryStore } from "@/lib/data/memory-store";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { CHALLENGE_CLAIM_ACTION_ID } from "@/lib/slack/ids";

const TZ = "Asia/Hebron";
let store: MemoryStore;
let slack: FakeSlackClient;
let now: Date;
const base = (over: Partial<ChallengeInput> = {}): ChallengeInput => ({
  title: "Steps", description: "", points: 0, evidence: "none", evidencePrompt: "", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 1, announce: true, postCompletions: false, ...over,
});

beforeEach(() => {
  now = new Date("2026-12-31T21:30:00Z"); // Dec 31, 23:30 in Hebron
  store = new MemoryStore();
  store.settings.kudosChannelId = "C0KUDOS";
  store.now = () => now;
  slack = new FakeSlackClient();
});
afterEach(() => vi.restoreAllMocks());

async function live(over: Partial<ChallengeInput> = {}) {
  const id = await store.saveChallenge(null, base(over));
  await store.setChallengeStatus(id, "live");
  return id;
}

describe("runChallenges()", () => {
  it("ends challenges past their end date and redraws their announcements without the button; leaves the rest", async () => {
    const ending = await live({ endsAt: new Date("2026-12-31T22:00:00Z") });
    const open = await live({ title: "Open", endsAt: null });
    // Posted at go-live (the run posts what's missing too).
    expect(await runChallenges({ store, slack }, { now, timeZone: TZ })).toMatchObject({ status: "ran", ended: [], announced: 2 });
    expect(slack.posted).toHaveLength(2);
    now = new Date("2026-12-31T22:00:00Z"); // Jan 1, 00:00: the end has come
    const run = await runChallenges({ store, slack }, { now, timeZone: TZ });
    expect(run).toMatchObject({ status: "ran", ended: [ending], announced: 0, errors: [] });
    expect((await store.getChallenge(ending))!.status).toBe("ended");
    expect((await store.getChallenge(open))!.status).toBe("live");
    const redrawn = slack.updatedMessages.at(-1)!;
    expect(redrawn.ts).toBe((await store.getChallenge(ending))!.slackMessageTs);
    expect(JSON.stringify(redrawn.blocks)).not.toContain(CHALLENGE_CLAIM_ACTION_ID);
    expect(store.settings.lastChallengesDate).toBe("2027-01-01");
  });

  it("a redraw that failed (or an admin's End / Archive whose redraw failed) is done by a later run, for a week", async () => {
    const ending = await live({ endsAt: new Date("2026-12-31T22:00:00Z") });
    const archived = await live({ title: "Archived" });
    await runChallenges({ store, slack }, { now, timeZone: TZ });
    now = new Date("2026-12-31T22:00:00Z");
    slack.failUpdatesTo.add("C0KUDOS");
    expect((await runChallenges({ store, slack }, { now, timeZone: TZ })).errors).toHaveLength(1);
    await store.setChallengeStatus(archived, "archived");
    slack.failUpdatesTo.clear();
    now = new Date("2027-01-01T22:30:00Z");
    expect((await runChallenges({ store, slack }, { now, timeZone: TZ })).errors).toEqual([]);
    const redrawn = new Set(slack.updatedMessages.map((m) => m.ts));
    expect(redrawn.has((await store.getChallenge(ending))!.slackMessageTs!)).toBe(true);
    expect(redrawn.has((await store.getChallenge(archived))!.slackMessageTs!)).toBe(true);
    // A week later they're left alone.
    const count = slack.updatedMessages.length;
    now = new Date("2027-01-10T22:30:00Z");
    await runChallenges({ store, slack }, { now, timeZone: TZ });
    expect(slack.updatedMessages.length).toBe(count);
  });

  it("an announcement posted while the challenge was being archived is redrawn at once; a second post never replaces the first's ts", async () => {
    const id = await live();
    const post = slack.postMessage.bind(slack);
    vi.spyOn(slack, "postMessage").mockImplementationOnce(async (message) => {
      const posted = await post(message);
      await store.setChallengeStatus(id, "archived");
      return posted;
    });
    expect(await announceChallenge({ store, slack }, id)).toEqual({ posted: true, error: null });
    expect(JSON.stringify(slack.updatedMessages.at(-1)!.blocks)).not.toContain(CHALLENGE_CLAIM_ACTION_ID);
    const first = (await store.getChallenge(id))!.slackMessageTs;
    expect(await store.setChallengeMessage(id, "C0KUDOS", "1700000000.999999")).toBe(false);
    expect((await store.getChallenge(id))!.slackMessageTs).toBe(first);
  });

  it("a post that loses to one saved first is deleted (no second copy with a live button)", async () => {
    const id = await live({ title: "Twice" });
    const post = slack.postMessage.bind(slack);
    vi.spyOn(slack, "postMessage").mockImplementationOnce(async (message) => {
      const posted = await post(message);
      await store.setChallengeMessage(id, "C0KUDOS", "1700000000.888888");
      return posted;
    });
    expect(await announceChallenge({ store, slack }, id)).toEqual({ posted: false, error: null });
    expect(slack.deletedMessages).toHaveLength(1);
    expect(slack.posted).toEqual([]);
    expect((await store.getChallenge(id))!.slackMessageTs).toBe("1700000000.888888");
  });

  it("DMs the reviewers about a waiting claim nobody was told about (older than 10 minutes), once", async () => {
    store.people.push(
      { id: "rev", slackUserId: "U0REV", email: "rev@example.com", displayName: "Rev", realName: null, avatarUrl: null, title: null, isActive: true, isBot: false },
      { id: "ann", slackUserId: "U0ANN", email: "ann@example.com", displayName: "Ann", realName: null, avatarUrl: null, title: null, isActive: true, isBot: false },
    );
    store.giving.set("rev", { personId: "rev", canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
    const id = await live({ announce: false, maxClaimsPerPerson: 5 });
    const claim = (k: string) => store.submitChallengeClaim({ challengeId: id, personId: "ann", note: "", evidenceUrl: null, evidencePath: null, evidenceName: null, requestKey: k });
    const untold = (await claim("cron-claim-00001")).claim;
    const told = (await claim("cron-claim-00002")).claim;
    await store.saveClaimAdminMessage({ claimId: told.id, channel: "D0REV", ts: "1700000000.000001" });
    // A claim from a minute ago may still have its DMs on the way.
    now = new Date(now.getTime() + 11 * 60_000);
    const fresh = (await claim("cron-claim-00003")).claim;
    expect(await runChallenges({ store, slack }, { now, timeZone: TZ })).toMatchObject({ reviewersTold: 1, errors: [] });
    expect(slack.posted.filter((p) => p.channel === "U0REV")).toHaveLength(1);
    expect(await store.listClaimAdminMessages(untold.id)).toHaveLength(1);
    expect(await store.listClaimAdminMessages(fresh.id)).toEqual([]);
    // Later, the newer one is told too; nobody is told twice.
    now = new Date(now.getTime() + 20 * 60_000);
    expect(await runChallenges({ store, slack }, { now, timeZone: TZ, force: true })).toMatchObject({ reviewersTold: 1 });
    expect(await runChallenges({ store, slack }, { now, timeZone: TZ, force: true })).toMatchObject({ reviewersTold: 0 });
    expect(slack.posted.filter((p) => p.channel === "U0REV")).toHaveLength(2);
  });

  it("once per local day; a failed run gives the day back; force runs anyway", async () => {
    expect((await runChallenges({ store, slack }, { now, timeZone: TZ })).status).toBe("ran");
    expect(await runChallenges({ store, slack }, { now, timeZone: TZ })).toMatchObject({ status: "skipped" });
    now = new Date("2026-12-31T22:30:00Z");
    vi.spyOn(store, "endDueChallenges").mockRejectedValueOnce(new Error("database down"));
    await expect(runChallenges({ store, slack }, { now, timeZone: TZ })).rejects.toThrow("database down");
    expect(store.settings.lastChallengesDate).toBe("2026-12-31");
    expect((await runChallenges({ store, slack }, { now, timeZone: TZ })).status).toBe("ran");
    expect((await runChallenges({ store, slack }, { now, timeZone: TZ, force: true })).status).toBe("ran");
  });

  it("without Slack it still ends challenges; a challenge that doesn't announce is never posted", async () => {
    const ending = await live({ endsAt: new Date(now.getTime() + 1000), announce: false });
    now = new Date(now.getTime() + 1000);
    expect(await runChallenges({ store, slack: null }, { now, timeZone: TZ })).toMatchObject({ ended: [ending] });
    await live({ title: "Quiet", announce: false });
    expect(await runChallenges({ store, slack }, { now, timeZone: TZ, force: true })).toMatchObject({ announced: 0 });
    expect(slack.posted).toEqual([]);
  });
});

describe("the route", () => {
  it("needs the cron secret", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-for-tests");
    const { GET } = await import("@/app/api/cron/challenges/route");
    expect((await GET(new Request("https://kudos.example.com/api/cron/challenges"))).status).toBe(401);
    expect((await GET(new Request("https://kudos.example.com/api/cron/challenges", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
    vi.unstubAllEnvs();
  });
});
