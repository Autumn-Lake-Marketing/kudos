/**
 * Claims in Slack (step 7): "Submit a claim" (Loading, then the form or why not; Block Kit guard),
 * the submit (once per view id; evidence rules; refusals), the reviewers' DMs (owners and admins,
 * never the claimant) with Approve / Reject, one review per claim (a second click is told who got
 * there first; members can't), the claimant's DM (points only with points on), the completion post,
 * and the App Home's Challenges list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { ChallengeInput } from "@/lib/challenges/rules";
import type { Person } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { refreshClaimMessages } from "@/lib/challenges/claims";
import { LINK_BLOCK, NOTE_BLOCK, REJECTED_TEXT } from "@/lib/slack/challenges";
import { REJECT_REASON_BLOCK } from "@/lib/slack/claim-messages";
import { handleEvent, handleInteraction } from "@/lib/slack/handlers";
import { CHALLENGE_CLAIM_ACTION_ID, CHALLENGE_CLAIM_CALLBACK_ID, CLAIM_APPROVE_ACTION_ID, CLAIM_REJECT_ACTION_ID, CLAIM_REJECT_CALLBACK_ID } from "@/lib/slack/ids";
import { KUDOS_CHANNEL, setup } from "../slack/fixtures";

let ctx: ReturnType<typeof setup>;
let people: Map<string, Person>;
const id = (slackId: string) => people.get(slackId)!.id;
let views = 5000;

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
  ctx = setup();
  ctx.slack.users.push({ id: "U0OWNER", profile: { email: PLACEHOLDER_OWNER_EMAILS[0]!, display_name: "Owner" } });
  people = await ensurePeople(ctx.deps, ["U0GIVER", "U0ALICE", "U0BOB", "U0CARA", "U0OWNER"]);
  await ctx.store.setRole(id("U0CARA"), "admin");
});
afterEach(() => vi.unstubAllEnvs());

const base = (over: Partial<ChallengeInput> = {}): ChallengeInput => ({
  title: "Step challenge", description: "Walk 10k steps", points: 30, evidence: "optional", evidencePrompt: "A screenshot", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 1, announce: true, postCompletions: false, ...over,
});
async function live(over: Partial<ChallengeInput> = {}) {
  const cid = await ctx.store.saveChallenge(null, base(over));
  await ctx.store.setChallengeStatus(cid, "live");
  return cid;
}
async function openModal(slackId: string, challengeId: string) {
  await handleInteraction(ctx.deps, { type: "block_actions", user: { id: slackId }, trigger_id: `trig-${slackId}`, channel: { id: KUDOS_CHANNEL }, actions: [{ action_id: CHALLENGE_CLAIM_ACTION_ID, value: challengeId }] } as never);
  await ctx.flush();
  return ctx.slack.updatedViews.at(-1)!.view as Record<string, unknown>;
}
function submit(slackId: string, challengeId: string, values: { note?: string; url?: string | null } = {}, viewId = `V0CLAIM${(views += 1)}`) {
  return handleInteraction(ctx.deps, {
    type: "view_submission",
    user: { id: slackId },
    view: { id: viewId, callback_id: CHALLENGE_CLAIM_CALLBACK_ID, private_metadata: challengeId, state: { values: { [NOTE_BLOCK]: { value: { value: values.note ?? "Did it every day" } }, [LINK_BLOCK]: { value: { value: values.url ?? null } } } } },
  } as never);
}
const click = (slackId: string, actionId: string, claimId: string) =>
  handleInteraction(ctx.deps, { type: "block_actions", user: { id: slackId }, trigger_id: `trig-${slackId}`, response_url: `https://hooks.slack.com/actions/T0/${slackId}`, actions: [{ action_id: actionId, value: claimId }] } as never);
const reject = (slackId: string, claimId: string, reason: string) =>
  handleInteraction(ctx.deps, { type: "view_submission", user: { id: slackId }, view: { id: `V0REJ${(views += 1)}`, callback_id: CLAIM_REJECT_CALLBACK_ID, private_metadata: claimId, state: { values: { [REJECT_REASON_BLOCK]: { value: { value: reason } } } } } } as never);
const dmsTo = (slackId: string) => ctx.slack.posted.filter((p) => p.channel === slackId);

describe("Submit a claim", () => {
  it("opens Loading at once, then the form with the note and the evidence link (the Block Kit guard passes)", async () => {
    const cid = await live();
    const view = await openModal("U0ALICE", cid);
    expect(JSON.stringify(ctx.slack.openedViews[0]!.view)).toContain("Loading the challenge");
    expect(view).toMatchObject({ callback_id: CHALLENGE_CLAIM_CALLBACK_ID, private_metadata: cid });
    const text = JSON.stringify(view);
    expect(text).toContain("Step challenge");
    expect(text).toContain("Evidence link: A screenshot");
    expect(text).toContain("30 points when approved");
    expect(text).toContain("https://kudos-staging.example.com/challenges/");
  });

  it("says why not: not in the audience, already claimed, not started, ended", async () => {
    const g = await ctx.store.saveGroup(null, { name: "Walkers", memberIds: [id("U0BOB")] });
    const grouped = await live({ title: "Walkers only", audience: "groups", groupIds: [g] });
    expect(JSON.stringify(await openModal("U0ALICE", grouped))).toContain("isn't there anymore, or isn't open to you");
    const later = await live({ title: "Later", startsAt: new Date(Date.now() + 86_400_000) });
    expect(JSON.stringify(await openModal("U0ALICE", later))).toContain("hasn't started yet");
    const once = await live({ title: "Once" });
    await submit("U0ALICE", once);
    expect(JSON.stringify(await openModal("U0ALICE", once))).toContain("You've already claimed this challenge");
    await ctx.store.setChallengeStatus(once, "ended");
    expect(JSON.stringify(await openModal("U0BOB", once))).toContain("This challenge has ended");
  });

  it("sends the claim once per form and DMs each reviewer (owners and admins, never the claimant) with Approve / Reject", async () => {
    const cid = await live();
    const res = (await (await submit("U0ALICE", cid, { url: "https://example.com/steps.png" }, "V0CLAIMONCE1")).json()) as { view: unknown };
    expect(JSON.stringify(res.view)).toContain("Claim sent!");
    await ctx.flush();
    const claims = await ctx.store.listChallengeClaims();
    expect(claims).toMatchObject([{ personId: id("U0ALICE"), note: "Did it every day", evidenceUrl: "https://example.com/steps.png", status: "submitted" }]);
    expect(dmsTo("U0CARA")).toHaveLength(1);
    expect(dmsTo("U0OWNER")).toHaveLength(1);
    expect(dmsTo("U0ALICE")).toHaveLength(0);
    const dm = JSON.stringify(dmsTo("U0CARA")[0]!.blocks);
    expect(dm).toContain(`"action_id":"${CLAIM_APPROVE_ACTION_ID}","value":"${claims[0]!.id}"`);
    expect(dm).toContain(CLAIM_REJECT_ACTION_ID);
    expect(dm).toContain("https://example.com/steps.png");
    expect(dm).toContain("https://kudos-staging.example.com/admin/recognition/claims/");
    expect(await ctx.store.listClaimAdminMessages(claims[0]!.id)).toHaveLength(2);
    const again = (await (await submit("U0ALICE", cid, { url: "https://example.com/steps.png" }, "V0CLAIMONCE1")).json()) as { view: unknown };
    await ctx.flush();
    expect(JSON.stringify(again.view)).toContain("already sent");
    expect(await ctx.store.listChallengeClaims()).toHaveLength(1);
    expect(dmsTo("U0CARA")).toHaveLength(1);
  });

  it("a claimant who is an admin isn't asked to review their own claim", async () => {
    const cid = await live();
    await submit("U0CARA", cid);
    await ctx.flush();
    expect(dmsTo("U0CARA")).toHaveLength(0);
    expect(dmsTo("U0OWNER")).toHaveLength(1);
  });

  it("evidence: required needs a link (files are site-only); http links are refused; no link field when it takes none", async () => {
    const cid = await live({ evidence: "required", maxClaimsPerPerson: 3 });
    const errorsOf = async (res: Response) => ((await res.json()) as { errors: Record<string, string> }).errors;
    expect(await errorsOf(await submit("U0ALICE", cid))).toEqual({ [LINK_BLOCK]: "This challenge needs evidence: add a link or a file." });
    expect(await errorsOf(await submit("U0ALICE", cid, { url: "http://example.com/x" }))).toEqual({ [LINK_BLOCK]: "The link starts with https:// (up to 500 characters)." });
    const none = await live({ title: "No proof", evidence: "none" });
    expect(JSON.stringify(await openModal("U0ALICE", none))).not.toContain(LINK_BLOCK);
  });
});

describe("reviewing from Slack", () => {
  async function claimed(over: Partial<ChallengeInput> = {}) {
    const cid = await live(over);
    await submit("U0ALICE", cid);
    await ctx.flush();
    return (await ctx.store.listChallengeClaims())[0]!.id;
  }

  it("Approve: one reward, the claimant's DM with the points, every reviewer DM redrawn; a second click is told who got there first", async () => {
    const x = await claimed({ postCompletions: true });
    expect((await click("U0CARA", CLAIM_APPROVE_ACTION_ID, x)).status).toBe(200);
    await ctx.flush();
    expect(ctx.store.ledger.filter((e) => e.source === "challenge")).toMatchObject([{ personId: id("U0ALICE"), amount: 30, sourceId: x }]);
    const dm = dmsTo("U0ALICE").at(-1)!;
    expect(dm.text).toContain("Your claim for the Step challenge challenge was approved");
    expect(JSON.stringify(dm.blocks)).toContain("*+30 points* added to your balance");
    expect(ctx.slack.posted.find((p) => p.channel === KUDOS_CHANNEL)?.text).toContain("<@U0ALICE> completed the Step challenge challenge");
    const redrawn = ctx.slack.updatedMessages.filter((m) => m.channel === "U0CARA" || m.channel === "U0OWNER");
    expect(redrawn.length).toBeGreaterThanOrEqual(2);
    for (const m of redrawn) {
      expect(JSON.stringify(m.blocks)).not.toContain(CLAIM_APPROVE_ACTION_ID);
      expect(JSON.stringify(m.blocks)).toContain("Approved* by <@U0CARA>");
    }
    await click("U0OWNER", CLAIM_APPROVE_ACTION_ID, x);
    await ctx.flush();
    expect(ctx.slack.responses.at(-1)!.message.text).toBe("Already approved by <@U0CARA>. Nothing changed.");
    expect(ctx.store.ledger.filter((e) => e.source === "challenge")).toHaveLength(1);
  });

  it("members can't approve; Reject asks why (required), pays nothing and DMs the reason", async () => {
    const x = await claimed();
    await click("U0BOB", CLAIM_APPROVE_ACTION_ID, x);
    await ctx.flush();
    expect(ctx.slack.responses.at(-1)!.message.text).toBe("Only Kudos admins can review claims.");
    expect((await ctx.store.getChallengeClaim(x))!.status).toBe("submitted");
    await click("U0CARA", CLAIM_REJECT_ACTION_ID, x);
    expect(ctx.slack.openedViews.at(-1)!.view).toMatchObject({ callback_id: CLAIM_REJECT_CALLBACK_ID, private_metadata: x });
    expect(((await (await reject("U0CARA", x, " ")).json()) as { errors: Record<string, string> }).errors).toEqual({ [REJECT_REASON_BLOCK]: "Say why it wasn't approved." });
    expect(JSON.stringify(await (await reject("U0BOB", x, "Nope")).json())).toContain("Only Kudos admins can review claims.");
    const done = JSON.stringify(await (await reject("U0CARA", x, "The screenshot has no date")).json());
    expect(done).toContain("Rejected. They'll get a DM with your reason.");
    await ctx.flush();
    expect(JSON.stringify(dmsTo("U0ALICE").at(-1)!.blocks)).toContain("*Why:* The screenshot has no date");
    expect(ctx.store.ledger).toEqual([]);
    expect(JSON.stringify(await (await reject("U0OWNER", x, "Also no")).json())).toContain("Already rejected by <@U0CARA>");
  });

  it("points turned off after an approval: the reviewers' DMs are redrawn without points words", async () => {
    const x = await claimed();
    await click("U0CARA", CLAIM_APPROVE_ACTION_ID, x);
    await ctx.flush();
    expect(JSON.stringify(ctx.slack.updatedMessages.at(-1)!.blocks)).toContain("30 points added");
    ctx.store.settings.pointsEnabled = false;
    await refreshClaimMessages(ctx.deps, x);
    const last = ctx.slack.updatedMessages.at(-1)!;
    expect(`${last.text} ${JSON.stringify(last.blocks)}`).not.toMatch(/points/i);
  });

  it("Reject past the reply budget: the modal closes, the reviewer gets the result as a DM, the claimant theirs", async () => {
    const x = await claimed();
    ctx.deps.replyBudgetMs = 20;
    const review = ctx.store.reviewChallengeClaim.bind(ctx.store);
    vi.spyOn(ctx.store, "reviewChallengeClaim").mockImplementation(async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return review(input);
    });
    const res = await reject("U0CARA", x, "No date on it");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    await ctx.flush();
    await ctx.flush();
    expect(dmsTo("U0CARA").at(-1)!.text).toBe(REJECTED_TEXT);
    expect(JSON.stringify(dmsTo("U0ALICE").at(-1)!.blocks)).toContain("*Why:* No date on it");
    expect((await ctx.store.getChallengeClaim(x))!.status).toBe("rejected");
  });

  it("points off: no points words in the modal, the reviewers' DM or the claimant's DM; nothing in the ledger", async () => {
    ctx.store.settings.pointsEnabled = false;
    const cid = await live();
    expect(JSON.stringify(await openModal("U0ALICE", cid))).not.toMatch(/points/i);
    await submit("U0ALICE", cid);
    await ctx.flush();
    const x = (await ctx.store.listChallengeClaims())[0]!.id;
    await click("U0CARA", CLAIM_APPROVE_ACTION_ID, x);
    await ctx.flush();
    expect(JSON.stringify(ctx.slack.posted)).not.toMatch(/points/i);
    expect(JSON.stringify(ctx.slack.updatedMessages)).not.toMatch(/points/i);
    expect(ctx.store.ledger).toEqual([]);
  });
});

describe("the App Home's Challenges", () => {
  it("lists the live challenges they can claim now, each with Submit a claim; nothing when there are none", async () => {
    const homeFor = async (slackId: string) => {
      await handleEvent(ctx.deps, { type: "event_callback", event_id: `Ev-${Math.random()}`, event: { type: "app_home_opened", user: slackId, tab: "home" } });
      await ctx.flush();
      return JSON.stringify(ctx.slack.publishedHomes.at(-1)!.view);
    };
    expect(await homeFor("U0ALICE")).not.toContain("Challenges");
    const cid = await live();
    const g = await ctx.store.saveGroup(null, { name: "Walkers", memberIds: [id("U0BOB")] });
    await live({ title: "Walkers only", audience: "groups", groupIds: [g] });
    const home = await homeFor("U0ALICE");
    expect(home).toContain("*Challenges* :dart:");
    expect(home).toContain(`"action_id":"${CHALLENGE_CLAIM_ACTION_ID}","value":"${cid}"`);
    expect(home).not.toContain("Walkers only");
    expect(await homeFor("U0BOB")).toContain("Walkers only");
    await submit("U0ALICE", cid);
    await ctx.flush();
    expect(await homeFor("U0ALICE")).not.toContain("Step challenge");
  });
});
