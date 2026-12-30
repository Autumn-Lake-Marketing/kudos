/**
 * MemoryStore mirrors the awards and challenges functions (tests and demo mode run on it): budgets
 * per period, who may give, the reward ledger row (source / source_id), points off, repeat keys,
 * the claim window, audience, evidence and limit, one review per claim, and withdraw.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { PointsRuleError } from "@/lib/data/store";
import type { Person } from "@/lib/domain/types";
import type { AwardInput } from "@/lib/awards/rules";
import type { ChallengeInput } from "@/lib/challenges/rules";
import { balanceOf } from "@/lib/points/math";

const TZ = "Asia/Hebron";
const person = (id: string, over: Partial<Person> = {}): Person => ({
  id, slackUserId: `U${id}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false, ...over,
});
const award = (over: Partial<AwardInput> = {}): AwardInput => ({ name: "Culture Champion", emoji: ":star:", description: "", points: 50, budgetCount: 2, period: "quarterly", active: true, ...over });
const challenge = (over: Partial<ChallengeInput> = {}): ChallengeInput => ({
  title: "Steps", description: "", points: 30, evidence: "none", evidencePrompt: "", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 1, announce: false, postCompletions: false, ...over,
});

let store: MemoryStore;
let now: Date;
let keys = 0;
const key = () => `mem-key-${(keys += 1).toString().padStart(6, "0")}`;
beforeEach(() => {
  now = new Date("2026-12-10T10:00:00Z");
  store = new MemoryStore({
    people: ["ann", "ben", "cy", "head"].map((id) => person(id)).concat([person("guest", { isGuest: true }), person("bot", { isBot: true }), person("gone", { isActive: false })]),
  });
  store.giving.set("head", { personId: "head", canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
  store.now = () => now;
});

const give = (awardId: string, giverId: string, recipientId: string, k = key()) => store.giveAward({ awardId, giverId, recipientId, message: "Thanks for the launch", requestKey: k, timeZone: TZ });

describe("awards (MemoryStore)", () => {
  it("delegated givers and admins give; others, self, guests, bots and people who left are refused", async () => {
    const id = await store.saveAward(null, award({ budgetCount: null, giverIds: ["ann"] }));
    expect((await give(id, "ann", "ben")).given).toBe(true);
    expect((await give(id, "head", "ben")).given).toBe(true);
    await expect(give(id, "cy", "ben")).rejects.toThrow(/can't give the Culture Champion award/);
    await expect(give(id, "ann", "ann")).rejects.toThrow(/yourself/);
    for (const who of ["guest", "bot", "gone"]) {
      await expect(give(id, "head", who)).rejects.toThrow(/active teammates only/);
      await expect(give(id, who, "ben")).rejects.toThrow(/Only teammates can give/);
    }
    await expect(store.saveAward(null, award({ name: "Other", giverIds: ["guest"] }))).rejects.toBeInstanceOf(PointsRuleError);
  });

  it("pays one reward row (source award, source_id = the grant); points off pays nothing; a repeat key writes nothing", async () => {
    const id = await store.saveAward(null, award({ points: 40, budgetCount: 3 }));
    const first = await give(id, "head", "ben", "same-key-0001");
    expect(store.ledger).toMatchObject([{ kind: "reward", personId: "ben", amount: 40, source: "award", sourceId: first.grant.id }]);
    expect(balanceOf(store.ledger, "ben").available).toBe(40);
    expect(await give(id, "head", "ben", "same-key-0001")).toMatchObject({ given: false, budgetLeft: 2, grant: { id: first.grant.id } });
    store.settings.pointsEnabled = false;
    const off = await give(id, "head", "cy");
    expect(off.grant.points).toBe(0);
    expect(store.ledger).toHaveLength(1);
  });

  it("stops at the budget for the period in the time zone; the next quarter starts fresh", async () => {
    const id = await store.saveAward(null, award({ budgetCount: 2 }));
    now = new Date("2026-12-31T21:00:00Z"); // Dec 31, 23:00 in Hebron: still Q4
    expect((await give(id, "head", "ben")).budgetLeft).toBe(1);
    expect((await give(id, "head", "cy")).budgetLeft).toBe(0);
    await expect(give(id, "head", "ann")).rejects.toThrow(/No Culture Champion awards left this quarter/);
    now = new Date("2026-12-31T22:00:00Z"); // Jan 1, 00:00 in Hebron: Q1
    expect((await give(id, "head", "ann")).budgetLeft).toBe(1);
  });

  it("switching a budget to manual starts it then", async () => {
    const id = await store.saveAward(null, award({ budgetCount: 1 }));
    await give(id, "head", "ben");
    await expect(give(id, "head", "cy")).rejects.toThrow(/left this quarter/);
    now = new Date(now.getTime() + 1000);
    await store.saveAward(id, award({ budgetCount: 1, period: "manual" }));
    expect((await store.getAward(id))!.budgetResetAt).toEqual(now);
    now = new Date(now.getTime() + 1000);
    expect((await give(id, "head", "cy")).budgetLeft).toBe(0);
  });

  it("manual budgets reset by hand; archived awards are never given or edited", async () => {
    const id = await store.saveAward(null, award({ budgetCount: 1, period: "manual" }));
    await give(id, "head", "ben");
    await expect(give(id, "head", "cy")).rejects.toThrow(/until it's reset/);
    now = new Date(now.getTime() + 1000);
    await store.setAwardState(id, "reset_budget");
    now = new Date(now.getTime() + 1000);
    expect((await give(id, "head", "cy")).given).toBe(true);
    expect(await store.setAwardState(id, "archive")).toEqual({ changed: true });
    expect(await store.setAwardState(id, "archive")).toEqual({ changed: false });
    await expect(give(id, "head", "ann")).rejects.toThrow(/isn't being given/);
    await expect(store.saveAward(id, award())).rejects.toThrow(/archived/);
    expect(await store.listAwards()).toEqual([]);
    expect(await store.listAwards({ includeArchived: true })).toHaveLength(1);
    // Its name can be used again.
    expect(await store.saveAward(null, award({ budgetCount: 1, period: "manual" }))).toBeTruthy();
  });
});

describe("challenges (MemoryStore)", () => {
  async function live(over: Partial<ChallengeInput> = {}) {
    const id = await store.saveChallenge(null, challenge(over));
    await store.setChallengeStatus(id, "live");
    return id;
  }
  const claim = (challengeId: string, personId: string, over: { url?: string | null; path?: string | null; key?: string } = {}) =>
    store.submitChallengeClaim({ challengeId, personId, note: "Done", evidenceUrl: over.url ?? null, evidencePath: over.path ?? null, evidenceName: over.path ? "proof.png" : null, requestKey: over.key ?? key() });

  it("window, audience, evidence and limit, like the database", async () => {
    const draft = await store.saveChallenge(null, challenge());
    await expect(claim(draft, "ann")).rejects.toThrow(/isn't open for claims/);
    const later = await live({ title: "Later", startsAt: new Date(now.getTime() + 86_400_000) });
    await expect(claim(later, "ann")).rejects.toThrow(/hasn't started/);
    const ending = await live({ title: "Ending", endsAt: new Date(now.getTime() + 1000) });
    now = new Date(now.getTime() + 1000);
    await expect(claim(ending, "ann")).rejects.toThrow(/has ended/);
    expect(await store.endDueChallenges()).toEqual([ending]);
    expect(await store.endDueChallenges()).toEqual([]);

    const g = await store.saveGroup(null, { name: "Walkers", memberIds: ["ann"] });
    const forGroup = await live({ title: "Group", audience: "groups", groupIds: [g] });
    await expect(claim(forGroup, "ben")).rejects.toThrow(/isn't open to you/);
    expect((await claim(forGroup, "ann")).submitted).toBe(true);
    await expect(claim(forGroup, "ann")).rejects.toThrow(/already claimed/);
    await expect(store.deleteGroup(g)).rejects.toThrow(/"Group" is aimed at this group/);
    await store.setChallengeStatus(forGroup, "archived");
    await store.deleteGroup(g);
    expect((await store.getChallenge(forGroup))!.groupIds).toEqual([]);
    expect(await store.listGroups()).toEqual([]);

    const proof = await live({ title: "Proof", evidence: "required", maxClaimsPerPerson: 3 });
    await expect(claim(proof, "ben")).rejects.toThrow(/needs evidence/);
    await expect(claim(proof, "ben", { url: "http://x.example.com" })).rejects.toThrow(/https/);
    await expect(claim(proof, "ben", { path: "claims/ann/0b5f1d3e-7c2a-4c1b-9a6e-1f2d3c4b5a69.png" })).rejects.toThrow(/isn't yours/);
    expect((await claim(proof, "ben", { path: "claims/ben/0b5f1d3e-7c2a-4c1b-9a6e-1f2d3c4b5a69.png" })).claim).toMatchObject({ evidenceName: "proof.png" });
    for (const who of ["guest", "bot", "gone"]) await expect(claim(proof, who, { url: "https://example.com" })).rejects.toThrow(/Only teammates/);
  });

  it("one review per claim: double approve pays once; reject pays nothing; no self-review; members can't review; withdraw", async () => {
    store.giving.set("ann", { personId: "ann", canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "super_admin" });
    const id = await live({ points: 25, maxClaimsPerPerson: 5 });
    const x = (await claim(id, "ben")).claim.id;
    const review = (claimId: string, admin: string, decision: "approve" | "reject", note: string | null = null) =>
      store.reviewChallengeClaim({ claimId, adminPersonId: admin, decision, note, actor: `${admin}@example.com` });
    expect(await review(x, "head", "approve")).toMatchObject({ acted: true, claim: { status: "approved", points: 25 } });
    expect(await review(x, "ann", "approve")).toMatchObject({ acted: false, claim: { reviewedByPersonId: "head" } });
    expect(store.ledger.filter((e) => e.source === "challenge")).toMatchObject([{ personId: "ben", amount: 25, sourceId: x }]);
    const r = (await claim(id, "ben")).claim.id;
    await expect(review(r, "head", "reject")).rejects.toThrow(/Say why/);
    expect(await review(r, "head", "reject", "No proof")).toMatchObject({ acted: true, claim: { status: "rejected", points: 0 } });
    expect(store.ledger).toHaveLength(1);
    const mine = (await claim(id, "head")).claim.id;
    await expect(review(mine, "head", "approve")).rejects.toThrow(/your own claim/);
    await expect(review(mine, "cy", "approve")).rejects.toThrow(/Only Kudos admins/);
    expect(await store.withdrawChallengeClaim({ claimId: mine, personId: "head" })).toMatchObject({ withdrawn: true, claim: { status: "withdrawn" } });
    expect(await store.withdrawChallengeClaim({ claimId: mine, personId: "head" })).toMatchObject({ withdrawn: false });
    await expect(store.withdrawChallengeClaim({ claimId: x, personId: "cy" })).rejects.toThrow(/Only the person who claimed it/);
    store.settings.pointsEnabled = false;
    const off = (await claim(id, "cy")).claim.id;
    expect(await review(off, "head", "approve")).toMatchObject({ acted: true, claim: { points: 0 } });
    expect(store.ledger).toHaveLength(1);
  });

  it("points on a challenge: left out keeps them; only the editor's input changes them", async () => {
    const id = await store.saveChallenge(null, challenge({ points: 40 }));
    const { points: _p, ...rest } = challenge({ title: "Renamed" });
    await store.saveChallenge(id, rest);
    expect(await store.getChallenge(id)).toMatchObject({ title: "Renamed", points: 40 });
  });
});
