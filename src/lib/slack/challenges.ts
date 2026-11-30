/**
 * Challenges in Slack (no new scopes or commands; file evidence is site-only):
 *
 * - "Submit a claim" (the announcement, or the App Home's Challenges list; value = the challenge
 *   id) opens a Loading modal at once, then the form: a note and, when the challenge takes
 *   evidence, a link (required when evidence is required; the site takes files). Who may claim is
 *   checked for whoever clicked (a counted teammate in the audience, inside the dates, under the
 *   limit) and again by kudos_submit_challenge_claim() on submit, whose key is the view id. Past
 *   the reply budget the modal closes and the result arrives as a DM. A new claim DMs the
 *   reviewers after Slack is answered.
 * - Approve on a reviewer's DM is acked at once and handled after (defer()); Reject opens a modal
 *   for the reason (the trigger lasts 3 seconds, so it opens before anything is read) and is
 *   reviewed on its submit. Who clicked is the verified Slack user, checked as a reviewer before
 *   any write; the database's row lock decides between two clicks, and the loser is told who got
 *   there first.
 */
import { appLink, appTimezone } from "@/lib/config";
import { PointsRuleError } from "@/lib/data/store";
import type { Challenge } from "@/lib/domain/types";
import { afterClaimReview, decideClaim, memberChallenges, notifyReviewers, reviewClaim, type ReviewOutcome } from "@/lib/challenges/claims";
import { alreadyReviewedText, challengePointsLine, claimProblem, claimRefusalText, MAX_CLAIM_NOTE, MAX_EVIDENCE_URL, reviewProblem } from "@/lib/challenges/rules";
import { redemptionAdminBySlackId } from "@/lib/redemptions/notify";
import { clip, plainText, slackJson } from "./blockkit";
import { challengeFacts } from "./challenge-messages";
import { claimStatusLine, rejectModal, REJECT_REASON_BLOCK } from "./claim-messages";
import type { Block } from "./client";
import { answerInTime, type SlackHandlerDeps } from "./handlers";
import { teammate } from "./home";
import { CHALLENGE_CLAIM_CALLBACK_ID, CLAIM_APPROVE_ACTION_ID, CLAIM_REJECT_ACTION_ID } from "./ids";
import { escapeMrkdwn, mention } from "./mrkdwn";

export const NOTE_BLOCK = "claim_note";
export const LINK_BLOCK = "claim_link";

export const CLAIM_OUTSIDER_TEXT = "Challenges are for teammates in this workspace.";
export const CLAIM_FAILED_TEXT = "Sorry, your claim couldn't be sent. Please try again.";
export const CLAIM_GONE_TEXT = "That challenge isn't there anymore, or isn't open to you.";
export const CLAIM_SENT_TEXT = ":white_check_mark: Claim sent! An admin will review it, and you'll get a DM with the result.";
export const CLAIM_REPEAT_TEXT = "That claim was already sent, so nothing changed.";
export const ONLY_REVIEWERS_TEXT = "Only Kudos admins can review claims.";
const LOADING_TEXT = ":hourglass_flowing_sand: Loading the challenge…";
const TITLE = "Submit a claim";

const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text: clip(text, 3000) } });

export function claimNotice(text: string, title = TITLE): Block {
  return { type: "modal", title: plainText(title, 24), close: plainText("Close", 24), blocks: [section(text)] };
}

/** The claim form for one challenge. */
export function claimModal(challenge: Challenge, opts: { pointsEnabled: boolean; groupNames: string[] }): Block {
  const blocks: Block[] = [section(`*${escapeMrkdwn(challenge.title)}*${challenge.description.trim() ? `\n${escapeMrkdwn(clip(challenge.description.trim(), 1500))}` : ""}`)];
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: clip(challengeFacts({ challenge, groupNames: opts.groupNames, pointsEnabled: opts.pointsEnabled, timeZone: appTimezone() }).join("\n"), 3000) }] });
  blocks.push({
    type: "input",
    block_id: NOTE_BLOCK,
    optional: true,
    label: plainText("A note for the admin", 2000),
    element: { type: "plain_text_input", action_id: "value", multiline: true, max_length: MAX_CLAIM_NOTE, placeholder: plainText("What did you do?", 150) },
  });
  if (challenge.evidence !== "none") {
    const site = appLink(`/challenges/${challenge.id}`);
    blocks.push({
      type: "input",
      block_id: LINK_BLOCK,
      optional: challenge.evidence === "optional",
      label: plainText(challenge.evidencePrompt ? `Evidence link: ${challenge.evidencePrompt}` : "Link to your evidence", 2000),
      element: { type: "url_text_input", action_id: "value", placeholder: plainText("https://…", 150) },
    });
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `Want to attach a file instead? ${site ? `<${site}|Claim it on the Kudos site>` : "Claim it on the Kudos site"}.` }] });
  }
  return {
    type: "modal",
    callback_id: CHALLENGE_CLAIM_CALLBACK_ID,
    private_metadata: challenge.id,
    title: plainText(TITLE, 24),
    submit: plainText("Send claim", 24),
    close: plainText("Cancel", 24),
    blocks,
  };
}

/** "Submit a claim": a Loading modal now; the form (or why not) once Slack has been answered. */
export async function openClaimModal(deps: SlackHandlerDeps, input: { slackUserId: string; triggerId: string; challengeId: string }): Promise<void> {
  if (!input.triggerId) return;
  const viewId = await deps.slack.openView(input.triggerId, claimNotice(LOADING_TEXT));
  if (!viewId) return;
  deps.defer(async () => {
    let view: Block;
    try {
      view = await claimView(deps, input.slackUserId, input.challengeId);
    } catch (error) {
      console.error("claim modal failed", error instanceof Error ? error.name : typeof error);
      view = claimNotice(CLAIM_FAILED_TEXT);
    }
    await deps.slack.updateView({ viewId, view });
  });
}

async function claimView(deps: SlackHandlerDeps, slackUserId: string, challengeId: string): Promise<Block> {
  const me = await teammate(deps, slackUserId);
  if (!me) return claimNotice(CLAIM_OUTSIDER_TEXT);
  const [mine, settings, groups] = await Promise.all([memberChallenges(deps.store, me.id, new Date()), deps.store.getSettings(), deps.store.listGroups()]);
  const found = mine.find((m) => m.challenge.id === challengeId);
  if (!found) return claimNotice(CLAIM_GONE_TEXT);
  if (found.refusal) return claimNotice(`${claimRefusalText(found.refusal, found.challenge.maxClaimsPerPerson)}.`);
  const names = groups.filter((g) => found.challenge.groupIds.includes(g.id)).map((g) => g.name);
  return claimModal(found.challenge, { pointsEnabled: settings.pointsEnabled, groupNames: names });
}

type StateValue = { value?: string | null };
export interface ClaimModalView {
  id?: string;
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, StateValue>> };
}

const errors = (block: string, text: string) => Response.json({ response_action: "errors", errors: { [block]: text } });
type Outcome = { ok: true; text: string; claim: Parameters<typeof notifyReviewers>[1] | null } | { ok: false; block: string; error: string } | { ok: false; notice: string };

/** The claim modal's submit. */
export async function submitClaimModal(deps: SlackHandlerDeps, slackUserId: string, view: ClaimModalView): Promise<Response> {
  const startedAt = Date.now();
  const values = view.state?.values ?? {};
  const note = (values[NOTE_BLOCK]?.value?.value ?? "").trim();
  const url = (values[LINK_BLOCK]?.value?.value ?? "").trim() || null;
  const challengeId = view.private_metadata ?? "";
  if (!challengeId || !view.id) return slackJson({ response_action: "update", view: claimNotice(CLAIM_FAILED_TEXT) });
  if ([...note].length > MAX_CLAIM_NOTE) return errors(NOTE_BLOCK, "Keep the note to 1,000 characters.");
  if (url && [...url].length > MAX_EVIDENCE_URL) return errors(LINK_BLOCK, "The link starts with https:// (up to 500 characters).");
  const requestKey = view.id;

  const work = (async (): Promise<Outcome> => {
    const me = await teammate(deps, slackUserId);
    if (!me) return { ok: false, notice: CLAIM_OUTSIDER_TEXT };
    const challenge = await deps.store.getChallenge(challengeId);
    if (!challenge) return { ok: false, notice: CLAIM_GONE_TEXT };
    const problem = claimProblem(challenge, { note, url, file: false });
    if (problem) return { ok: false, block: /note/i.test(problem) ? NOTE_BLOCK : LINK_BLOCK, error: `${problem}.` };
    try {
      const done = await deps.store.submitChallengeClaim({ challengeId, personId: me.id, note, evidenceUrl: url, evidencePath: null, evidenceName: null, requestKey });
      return { ok: true, text: done.submitted ? CLAIM_SENT_TEXT : CLAIM_REPEAT_TEXT, claim: done.submitted ? done.claim : null };
    } catch (error) {
      if (error instanceof PointsRuleError) {
        const message = `${error.message.replace(/\.$/, "")}.`;
        if (/link|evidence/i.test(error.message) && challenge.evidence !== "none") return { ok: false, block: LINK_BLOCK, error: message };
        if (/note/i.test(error.message)) return { ok: false, block: NOTE_BLOCK, error: message };
        return { ok: false, notice: message };
      }
      throw error;
    }
  })();

  const dm = (text: string) => deps.slack.postMessage({ channel: slackUserId, text }).then(() => undefined);
  const after = (outcome: Outcome) => {
    if (outcome.ok && outcome.claim) {
      const claim = outcome.claim;
      deps.defer(async () => {
        const result = await notifyReviewers(deps, claim);
        if (result.errors.length > 0) console.error("claim notice errors", claim.id, result.errors);
      });
    }
  };
  const answer = await answerInTime(
    deps,
    startedAt,
    work,
    async (outcome) => {
      after(outcome);
      if (outcome.ok) await dm(outcome.text);
      else await dm(`Your claim wasn't sent: ${"error" in outcome ? outcome.error : outcome.notice}`);
    },
    () => dm(CLAIM_FAILED_TEXT),
  );
  if (!answer.inTime) return new Response(null, { status: 200 });
  const outcome = answer.result;
  after(outcome);
  if (outcome.ok) return slackJson({ response_action: "update", view: claimNotice(outcome.text) });
  if ("notice" in outcome) return slackJson({ response_action: "update", view: claimNotice(outcome.notice) });
  return errors(outcome.block, outcome.error);
}

// ---------------------------------------------------------------------------
// Reviewers' buttons
// ---------------------------------------------------------------------------

export interface ClaimButtonPayload {
  user?: { id: string };
  trigger_id?: string;
  response_url?: string;
  actions?: { action_id?: string; value?: string }[];
}

/** "Already approved by @X. Nothing changed." */
function alreadySlackText(claim: Parameters<typeof claimStatusLine>[0], reviewer: Parameters<typeof claimStatusLine>[1]): string {
  return alreadyReviewedText(claim, reviewer ? mention(reviewer) : claim.reviewedBy ? escapeMrkdwn(claim.reviewedBy) : null);
}

/** Approve / Reject on a reviewer's DM. Null = not one of these buttons. */
export async function handleClaimButton(deps: SlackHandlerDeps, payload: ClaimButtonPayload): Promise<Response | null> {
  const action = payload.actions?.[0];
  const actionId = action?.action_id ?? "";
  if (actionId !== CLAIM_APPROVE_ACTION_ID && actionId !== CLAIM_REJECT_ACTION_ID) return null;
  const claimId = (action?.value ?? "").trim();
  const userId = payload.user?.id ?? "";
  if (!claimId || !userId) return new Response(null, { status: 200 });
  // Reject: the reason modal opens now (no reads first; who may reject is checked on its submit).
  if (actionId === CLAIM_REJECT_ACTION_ID) {
    if (payload.trigger_id) await deps.slack.openView(payload.trigger_id, rejectModal(claimId));
    return new Response(null, { status: 200 });
  }
  const responseUrl = payload.response_url ?? "";
  const reply = async (text: string) => {
    if (responseUrl) await deps.slack.respond(responseUrl, { text, response_type: "ephemeral", replace_original: false });
  };
  deps.defer(async () => {
    try {
      const admin = await redemptionAdminBySlackId(deps.store, userId);
      if (!admin) return void (await reply(ONLY_REVIEWERS_TEXT));
      const outcome = await reviewClaim(deps, { claimId, admin, decision: "approve", note: null });
      if (outcome.kind === "already") await reply(alreadySlackText(outcome.claim, outcome.reviewer));
    } catch (error) {
      if (error instanceof PointsRuleError) return void (await reply(`${error.message.replace(/\.$/, "")}.`));
      await reply("Sorry, something went wrong. Please try again, or use the claim's page on the Kudos site.");
      throw error;
    }
  });
  return new Response(null, { status: 200 });
}

export interface RejectModalView {
  id?: string;
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, StateValue>> };
}

/**
 * The reason modal's submit: checked as a reviewer, then reviewed (one review per claim), inside
 * the reply budget. Past it the modal closes and the reviewer gets the result as a DM; the
 * claimant's DM and the redraw always go out after Slack is answered.
 */
export async function submitRejectModal(deps: SlackHandlerDeps, slackUserId: string, view: RejectModalView): Promise<Response> {
  const startedAt = Date.now();
  const claimId = view.private_metadata ?? "";
  const reason = (view.state?.values?.[REJECT_REASON_BLOCK]?.value?.value ?? "").trim();
  const problem = reviewProblem("reject", reason);
  if (problem) return errors(REJECT_REASON_BLOCK, `${problem}.`);
  type Outcome = { kind: "notice"; text: string } | { kind: "error"; text: string } | { kind: "done"; outcome: ReviewOutcome };
  const work = (async (): Promise<Outcome> => {
    const admin = await redemptionAdminBySlackId(deps.store, slackUserId);
    if (!admin) return { kind: "notice", text: ONLY_REVIEWERS_TEXT };
    try {
      return { kind: "done", outcome: await decideClaim(deps.store, { claimId, admin, decision: "reject", note: reason }) };
    } catch (error) {
      if (error instanceof PointsRuleError) return { kind: "error", text: `${error.message.replace(/\.$/, "")}.` };
      throw error;
    }
  })();
  const textOf = (o: Outcome) =>
    o.kind !== "done" ? o.text : o.outcome.kind === "already" ? alreadySlackText(o.outcome.claim, o.outcome.reviewer) : REJECTED_TEXT;
  const answer = await answerInTime(
    deps,
    startedAt,
    work,
    async (o) => {
      if (o.kind === "done") await afterClaimReview(deps, o.outcome);
      await deps.slack.postMessage({ channel: slackUserId, text: textOf(o) });
    },
    () => deps.slack.postMessage({ channel: slackUserId, text: "Sorry, the claim couldn't be rejected. Please try again, or use the claim's page on the Kudos site." }).then(() => undefined),
  );
  if (!answer.inTime) return new Response(null, { status: 200 });
  const o = answer.result;
  if (o.kind === "done") deps.defer(() => afterClaimReview(deps, o.outcome));
  if (o.kind === "error") return errors(REJECT_REASON_BLOCK, o.text);
  return slackJson({ response_action: "update", view: claimNotice(textOf(o), "Reject claim") });
}

export const REJECTED_TEXT = ":leftwards_arrow_with_hook: Rejected. They'll get a DM with your reason.";

/** The App Home's Challenges lines: what's open to them now (at most 5). */
export async function homeChallenges(deps: SlackHandlerDeps, personId: string, now: Date): Promise<{ id: string; title: string; line: string }[]> {
  const [mine, settings] = await Promise.all([memberChallenges(deps.store, personId, now), deps.store.getSettings()]);
  return mine
    .filter((m) => m.refusal === null)
    .slice(0, 5)
    .map((m) => {
      const points = challengePointsLine(m.challenge.points, settings.pointsEnabled);
      const facts = challengeFacts({ challenge: m.challenge, groupNames: [], pointsEnabled: false, timeZone: appTimezone() })[0]!.replace(/^:calendar: /, "");
      return { id: m.challenge.id, title: m.challenge.title, line: [facts, points].filter(Boolean).join(" · ") };
    });
}
