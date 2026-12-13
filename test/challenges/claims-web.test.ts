/**
 * Claims on the site (step 7): `/challenges` (only what's open to you), `/challenges/[id]` (404 for
 * one you can't see), the claim form with a file (type from the bytes, size, uploaded under your own
 * folder; removed again when the claim is refused), withdraw, and Admin > Recognition > Challenge
 * claims (the queue, the claim page with a short-lived file link, Approve / Reject with one review
 * per claim, your own claim left to another admin, members refused).
 */
import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { runChallenges } from "@/lib/challenges/cron";
import type { ChallengeInput } from "@/lib/challenges/rules";
import { MemoryStore } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, slack: null as unknown as FakeSlackClient, deferred: [] as (() => Promise<void>)[] }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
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

const { default: ChallengesPage } = await import("@/app/challenges/page");
const { default: ChallengePage } = await import("@/app/challenges/[id]/page");
const { submitClaimAction, withdrawClaimAction } = await import("@/app/challenges/actions");
const { default: ClaimsQueue } = await import("@/app/admin/recognition/claims/page");
const { default: ClaimPage } = await import("@/app/admin/recognition/claims/[id]/page");
const { reviewClaimAction } = await import("@/app/admin/recognition/claims/actions");

const OWNER = ADMIN_EMAILS[0]!;
const DANIEL = "daniel.levi@example.com"; // admin
const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
const form = (fields: Record<string, string | Blob>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v as never);
  return fd;
};
const base = (over: Partial<ChallengeInput> = {}): ChallengeInput => ({
  title: "Training cert", description: "Finish the course", points: 25, evidence: "required", evidencePrompt: "The certificate", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 1, announce: false, postCompletions: false, ...over,
});
async function live(over: Partial<ChallengeInput> = {}) {
  const id = await ctx.store.saveChallenge(null, base(over));
  await ctx.store.setChallengeStatus(id, "live");
  return id;
}
const runAfter = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  for (const p of ctx.store.people) p.slackUserId = `U${p.id.slice(-4)}`;
  await giveRole(DANIEL, "admin");
  ctx.user = as(NOA);
});

describe("members", () => {
  it("/challenges lists only what's open to them; /challenges/[id] is a 404 for one they can't see", async () => {
    const open = await live();
    const g = await ctx.store.saveGroup(null, { name: "Sales", memberIds: [person(MAYA).id] });
    const hidden = await live({ title: "Sales only", audience: "groups", groupIds: [g] });
    await ctx.store.saveChallenge(null, base({ title: "A draft" }));
    const list = await html(ChallengesPage());
    expect(list).toContain("Training cert");
    expect(list).toContain("25 points when approved");
    expect(list).not.toContain("Sales only");
    expect(list).not.toContain("A draft");
    const detail = await html(ChallengePage({ params: Promise.resolve({ id: open }) }));
    expect(detail).toContain("Send claim");
    expect(detail).toContain('name="evidenceFile"');
    await expect(ChallengePage({ params: Promise.resolve({ id: hidden }) })).rejects.toThrow("NOT_FOUND");
    ctx.store.settings.pointsEnabled = false;
    expect(await html(ChallengesPage())).not.toMatch(/points/i);
  });

  it("claims with a file: the type comes from the bytes; it's stored under their own folder; the reviewers are told after", async () => {
    const id = await live();
    const fake = new File([new TextEncoder().encode("<svg onload=alert(1)>")], "cert.png", { type: "image/png" });
    expect(await submitClaimAction(null, form({ requestKey: randomUUID(), challengeId: id, note: "Done", evidenceFile: fake }))).toEqual({ ok: false, message: "Attach a PNG, JPG, WebP or PDF file." });
    expect(await submitClaimAction(null, form({ requestKey: randomUUID(), challengeId: id, note: "Done" }))).toEqual({ ok: false, message: "This challenge needs evidence: add a link or a file." });
    const file = new File([PNG], "my cert.png", { type: "application/octet-stream" });
    expect(await submitClaimAction(null, form({ requestKey: randomUUID(), challengeId: id, note: "Done", evidenceFile: file }))).toMatchObject({ ok: true, message: expect.stringMatching(/^Claim sent!/) });
    const [claim] = await ctx.store.listChallengeClaims();
    expect(claim).toMatchObject({ personId: person(NOA).id, evidenceName: "my cert.png", status: "submitted" });
    expect(claim!.evidencePath).toMatch(new RegExp(`^claims/${person(NOA).id}/[0-9a-f-]{36}\\.png$`));
    expect(ctx.store.evidence.get(claim!.evidencePath!)?.contentType).toBe("image/png");
    await runAfter();
    expect(ctx.slack.posted.map((p) => p.channel).sort()).toEqual([person(DANIEL).slackUserId].sort());
    expect(await html(ChallengePage({ params: Promise.resolve({ id }) }))).toContain("data:image/png;base64,");
  });

  it("an unconfirmed save (the reply was lost) keeps the file; an archived challenge stays in their history", async () => {
    const id = await live();
    const submit = ctx.store.submitChallengeClaim.bind(ctx.store);
    vi.spyOn(ctx.store, "submitChallengeClaim").mockImplementationOnce(async (input) => {
      await submit(input);
      throw new Error("fetch failed");
    });
    const key = randomUUID();
    expect(await submitClaimAction(null, form({ requestKey: key, challengeId: id, evidenceFile: new File([PNG], "cert.png") }))).toEqual({
      ok: false,
      message: "Sorry, we couldn't confirm your claim. Check Your claims before sending it again.",
    });
    const [claim] = await ctx.store.listChallengeClaims();
    expect(ctx.store.evidence.has(claim!.evidencePath!)).toBe(true);
    expect(ctx.deferred).toHaveLength(0);
    // Sent again with the same form: nothing new is saved and the new copy of the file isn't kept.
    expect(await submitClaimAction(null, form({ requestKey: key, challengeId: id, evidenceFile: new File([PNG], "cert.png") }))).toEqual({ ok: true, message: "That claim was already sent, so nothing changed." });
    expect(ctx.store.evidence.size).toBe(1);
    await runAfter();
    expect(ctx.slack.posted).toEqual([]);
    // The reviewers, never told, are DMed by the daily run (once).
    const later = new Date(Date.now() + 11 * 60_000);
    expect(await runChallenges({ store: ctx.store, slack: ctx.slack }, { now: later, timeZone: "Asia/Hebron", force: true })).toMatchObject({ reviewersTold: 1, errors: [] });
    expect(ctx.slack.posted.map((p) => p.channel)).toEqual([person(DANIEL).slackUserId]);
    expect(await runChallenges({ store: ctx.store, slack: ctx.slack }, { now: later, timeZone: "Asia/Hebron", force: true })).toMatchObject({ reviewersTold: 0 });
    expect(ctx.slack.posted).toHaveLength(1);
    await ctx.store.setChallengeStatus(id, "archived");
    expect(await html(ChallengesPage())).toContain("Your claims (1)");
    const page = await html(ChallengePage({ params: Promise.resolve({ id }) }));
    expect(page).toContain("This challenge isn&#x27;t open for claims.");
    expect(page).toContain("data:image/png;base64,");
  });

  it("a refused claim keeps no file; withdraw frees the place", async () => {
    const id = await live();
    await submitClaimAction(null, form({ requestKey: randomUUID(), challengeId: id, evidenceUrl: "https://example.com/cert" }));
    const file = new File([PNG], "again.png");
    expect(await submitClaimAction(null, form({ requestKey: randomUUID(), challengeId: id, evidenceFile: file }))).toEqual({ ok: false, message: "You've already claimed this challenge." });
    expect(ctx.store.evidence.size).toBe(0);
    const [claim] = await ctx.store.listChallengeClaims();
    ctx.user = as(MAYA);
    expect(await withdrawClaimAction(null, form({ claimId: claim!.id }))).toEqual({ ok: false, message: "Only the person who claimed it can withdraw this claim." });
    ctx.user = as(NOA);
    expect(await withdrawClaimAction(null, form({ claimId: claim!.id }))).toEqual({ ok: true, message: "Withdrawn." });
    expect((await submitClaimAction(null, form({ requestKey: randomUUID(), challengeId: id, evidenceFile: file })))?.ok).toBe(true);
  });
});

describe("Admin > Recognition > Challenge claims", () => {
  async function claimed() {
    const id = await live();
    await submitClaimAction(null, form({ requestKey: randomUUID(), challengeId: id, note: "Finished it", evidenceFile: new File([PNG], "cert.png") }));
    ctx.deferred = [];
    return (await ctx.store.listChallengeClaims())[0]!;
  }

  it("the queue and the claim page; Approve pays once; a second review is told who did it", async () => {
    const claim = await claimed();
    ctx.user = as(DANIEL);
    const queue = await html(ClaimsQueue());
    expect(queue).toContain("Noa Shapiro");
    expect(queue).toContain("File");
    const page = await html(ClaimPage({ params: Promise.resolve({ id: claim.id }) }));
    expect(page).toContain("Finished it");
    expect(page).toContain("data:image/png;base64,");
    expect(page).toContain("Approve");
    expect(await reviewClaimAction(null, form({ claimId: claim.id, decision: "approve", note: "" }))).toEqual({ ok: true, message: "Approved. They'll get a DM." });
    await runAfter();
    expect(ctx.store.ledger.filter((e) => e.source === "challenge")).toMatchObject([{ personId: person(NOA).id, amount: 25, sourceId: claim.id }]);
    expect(ctx.slack.posted.find((p) => p.channel === person(NOA).slackUserId)?.text).toMatch(/was approved/);
    ctx.user = { id: "u-owner", email: OWNER, emailVerified: true, signInMethod: "slack" };
    ctx.store.people.push({ ...person(MAYA), id: "owner-person", email: OWNER, slackUserId: "U0OWNER", displayName: "Owner", realName: "Owner Person" });
    expect(await reviewClaimAction(null, form({ claimId: claim.id, decision: "reject", note: "No" }))).toEqual({ ok: false, message: "Already approved by Daniel Levi. Nothing changed." });
    expect(ctx.store.ledger.filter((e) => e.source === "challenge")).toHaveLength(1);
  });

  it("Reject needs a reason and pays nothing; your own claim is left to another admin; members are refused", async () => {
    const claim = await claimed();
    ctx.user = as(DANIEL);
    expect(await reviewClaimAction(null, form({ claimId: claim.id, decision: "reject", note: " " }))).toEqual({ ok: false, message: "Say why it wasn't approved." });
    expect(await reviewClaimAction(null, form({ claimId: claim.id, decision: "reject", note: "Wrong course" }))).toMatchObject({ ok: true });
    expect(ctx.store.ledger.filter((e) => e.kind === "reward")).toEqual([]);
    // Daniel (an admin) claims; his page says another admin reviews it, and the action refuses.
    const id = await live({ title: "Second" });
    await submitClaimAction(null, form({ requestKey: randomUUID(), challengeId: id, evidenceUrl: "https://example.com/x" }));
    const own = (await ctx.store.listChallengeClaims({ personId: person(DANIEL).id }))[0]!;
    expect(await html(ClaimPage({ params: Promise.resolve({ id: own.id }) }))).toContain("This is your own claim, so another admin reviews it.");
    expect(await reviewClaimAction(null, form({ claimId: own.id, decision: "approve", note: "" }))).toEqual({ ok: false, message: "You can't review your own claim. Another admin will." });
    ctx.user = as(MAYA);
    await expect(ClaimsQueue()).rejects.toThrow("REDIRECT:/not-allowed");
    await expect(reviewClaimAction(null, form({ claimId: own.id, decision: "approve", note: "" }))).rejects.toThrow(/Admin access required/);
  });
});
