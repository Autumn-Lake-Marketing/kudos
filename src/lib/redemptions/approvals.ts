/**
 * Approving, declining, redeeming and cancelling prize requests, from Slack buttons and the site,
 * and what happens to a new request (approval modes).
 *
 * The database decides who wins: kudos_act_on_redemption() locks the request and only moves one
 * that's still waiting, so of two admins clicking at once one acts and the other is told who got
 * there first (no second refund, no second order). The caller's identity is checked before any
 * write: a Slack click's user id (the route verified Slack's signature) must belong to a
 * redemption admin; a cancel must come from the requester (the database checks that too).
 *
 * After every change the admins' messages are redrawn (refreshAdminMessages()) and the requester
 * gets a DM. Slack failures are logged (Slack's own error text, never a gift card link or vendor
 * body) and never undo the change.
 */
import { PointsRuleError, type KudosStore } from "@/lib/data/store";
import type { Person, Prize, Redemption, Settings } from "@/lib/domain/types";
import { fulfil } from "@/lib/fulfillment/fulfil";
import type { Env } from "@/lib/fulfillment/provider";
import { providerEnv, providerFor } from "@/lib/fulfillment/registry";
import { redeemsInOneStep } from "@/lib/points/redemptions";
import { mailerFromEnv, type Mailer } from "@/lib/email/mailer";
import type { SlackClient } from "@/lib/slack/client";
import { checkLowBalance, fundingBalance } from "./balance";
import { deliverGiftCardLink } from "./deliver";
import { AUTO_APPROVER, notifyRequester, notifyRequestHandlers, refreshAdminMessages } from "./notify";

export { AUTO_APPROVER } from "./notify";

export interface ApprovalDeps {
  store: KudosStore;
  /** Null when Slack isn't set up (nothing is sent; the change still happens). */
  slack: SlackClient | null;
  /** Request emails; missing = from the environment (mailerFromEnv(): off unless set up), null = none. */
  mailer?: Mailer | null;
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : typeof error);

function logErrors(what: string, id: string, errors: string[]) {
  if (errors.length > 0) console.error(what, id, errors);
}

// ---------------------------------------------------------------------------
// Approval modes
// ---------------------------------------------------------------------------

export const AUTO_APPROVE_OFF_REASON = "Requests are approved automatically, but Tremendous ordering is off, so gift cards wait for manual approval.";
export const AUTO_GIFT_CARD_NOTE = "Approved automatically: Kudos is ordering it from Tremendous and will send them the link.";
export const AUTO_MANUAL_NOTE = "Approved automatically. This needs to be done manually: use Mark redeemed once it's handed over.";
/** Apparel: approved, then ordered and shipped by hand (it can't be "marked redeemed"). */
export const AUTO_SHIP_NOTE = "Approved automatically. This needs to be done manually: order and ship it from Rewards → Order queue.";

export interface ApprovalPlan {
  /** Approve it right away (no admin decision). */
  auto: boolean;
  /** buttons: the admins' DM with Approve / Decline. info: a DM saying it was approved. none: no DM. */
  adminMessage: "buttons" | "info" | "none";
  /** A line for the admins' message (why it waits, or that it was approved). */
  note: string | null;
}

/**
 * How a new request is handled, from the approval mode (Admin > Settings, super admins):
 * manual waits for an admin; auto_notify approves it and tells the admins; auto_silent approves it
 * without a DM. A gift card is approved on its own only while Tremendous ordering is on (otherwise
 * it waits for an admin and their DM says why); any other prize is approved and waits for Mark
 * redeemed (or the usual order / ship steps for apparel).
 */
export function approvalPlan(settings: Pick<Settings, "redemptionApprovalMode">, prize: Pick<Prize, "type">, env: Env = providerEnv()): ApprovalPlan {
  const mode = settings.redemptionApprovalMode;
  if (mode !== "auto_notify" && mode !== "auto_silent") return { auto: false, adminMessage: "buttons", note: null };
  if (prize.type === "gift_card" && providerFor(prize, env).id !== "tremendous") {
    return { auto: false, adminMessage: "buttons", note: AUTO_APPROVE_OFF_REASON };
  }
  return {
    auto: true,
    adminMessage: mode === "auto_notify" ? "info" : "none",
    note: prize.type === "gift_card" ? AUTO_GIFT_CARD_NOTE : redeemsInOneStep(prize.type) ? AUTO_MANUAL_NOTE : AUTO_SHIP_NOTE,
  };
}

// ---------------------------------------------------------------------------
// After an approval
// ---------------------------------------------------------------------------

/**
 * Order an approved gift card from Tremendous, through the usual steps: ordered (one spend; the
 * order's external_id is the redemption id, so it's never bought twice) → shipped (link saved) →
 * delivered once the link is DMed. A Tremendous failure is saved on the redemption by fulfil() and
 * leaves it approved (hold kept) for an admin to retry or decline. Then the balance is checked
 * against the low-balance alert.
 */
export async function orderApprovedGiftCard(deps: ApprovalDeps, approved: Redemption, actor: string, env: Env = providerEnv()): Promise<Redemption> {
  let r = approved;
  try {
    r = await fulfil(deps.store, { redemptionId: r.id, to: "ordered", actor, note: null, trackingUrl: null, giftCardCode: null, providerRef: null }, env);
  } catch (error) {
    // Admin-safe and already saved on the redemption; never log vendor bodies.
    console.error("the Tremendous order didn't complete", r.id, errorName(error));
    r = (await deps.store.getRedemption(r.id)) ?? r;
  }
  try {
    const low = await checkLowBalance(deps, env);
    logErrors("low balance alert errors", r.id, low.errors);
  } catch (error) {
    console.error("low balance check failed", errorName(error));
  }
  if (r.status === "shipped") return (await deliverGiftCardLink(deps, r, actor, env)).redemption;
  // Waiting at Tremendous, failed, or the link isn't in yet: one DM saying where it stands.
  if (deps.slack) logErrors("redemption DM errors", r.id, (await notifyRequester({ store: deps.store, slack: deps.slack }, r)).errors);
  return r;
}

/**
 * What follows an approval: a gift card is ordered from Tremendous when `order` is set and
 * Tremendous is on; anything else (or a gift card bought by hand) gets the "approved" DM and waits
 * for the admin's next step ("This needs to be done manually").
 */
export async function afterApproval(deps: ApprovalDeps, approved: Redemption, actor: string, options: { order: boolean }, env: Env = providerEnv()): Promise<Redemption> {
  const prize = await deps.store.getPrize(approved.prizeId);
  if (options.order && prize?.type === "gift_card" && providerFor(prize, env).id === "tremendous") {
    return orderApprovedGiftCard(deps, approved, actor, env);
  }
  if (deps.slack) logErrors("redemption DM errors", approved.id, (await notifyRequester({ store: deps.store, slack: deps.slack }, approved)).errors);
  return approved;
}

// ---------------------------------------------------------------------------
// New requests
// ---------------------------------------------------------------------------

/**
 * Everything after a new request is saved (web checkout or the Slack modal; only for a request
 * this call created, never a repeat): the requester's "We got your request" DM (with Cancel while
 * it waits), the approval mode, and the admins' messages.
 */
export async function handleNewRequest(deps: ApprovalDeps, requested: Redemption, prize: Pick<Prize, "type">, env: Env = providerEnv()): Promise<Redemption> {
  const plan = approvalPlan(await deps.store.getSettings(), prize, env);
  const slack = deps.slack;
  // The balance line only goes on an admin message (read once it's posted, so after an order).
  const balance = async () => (prize.type === "gift_card" ? fundingBalance(env) : null);
  // Everyone who handles requests: Slack DMs and, when email is set up, emails (either may be off).
  const mailer = deps.mailer === undefined ? mailerFromEnv() : deps.mailer;
  const tellHandlers = async (r: Redemption, note: string | null) => {
    if (!slack && !mailer) return;
    logErrors("new request notice errors", r.id, (await notifyRequestHandlers({ store: deps.store, slack, mailer }, r, { note, balanceUsd: await balance() })).errors);
  };
  const waitForAdmin = async (r: Redemption, note: string | null) => {
    if (slack) logErrors("request DM errors", r.id, (await notifyRequester({ store: deps.store, slack }, r, { cancellable: true })).errors);
    await tellHandlers(r, note);
  };
  if (!plan.auto) {
    await waitForAdmin(requested, plan.note);
    return requested;
  }
  let r = requested;
  try {
    r = await autoApproveRequest(deps, requested, env);
  } catch (error) {
    console.error("auto-approve failed", requested.id, errorName(error));
    r = (await deps.store.getRedemption(requested.id)) ?? requested;
    // It never got approved: handle it like manual mode, so someone knows it's waiting.
    if (r.status === "requested") {
      await waitForAdmin(r, "It couldn't be approved automatically, so it waits for an admin.");
      return r;
    }
  }
  if (plan.adminMessage === "info") await tellHandlers(r, plan.note);
  return r;
}

/** Approve a request on its own (approval modes), then order it or tell them. A repeat changes nothing. */
export async function autoApproveRequest(deps: ApprovalDeps, requested: Redemption, env: Env = providerEnv()): Promise<Redemption> {
  const done = await deps.store.actOnRedemption({ redemptionId: requested.id, action: "approve", actor: AUTO_APPROVER });
  // Another run (or an admin) moved it first: that one carries on, this one stops.
  if (!done.acted) return done.redemption;
  return afterApproval(deps, done.redemption, AUTO_APPROVER, { order: true }, env);
}

// ---------------------------------------------------------------------------
// An admin approves or declines (Slack buttons)
// ---------------------------------------------------------------------------

export type DecisionOutcome =
  /** The clicker isn't a redemption admin: nothing changed. */
  | { kind: "refused" }
  /** Someone got there first (or it was cancelled): nothing changed. */
  | { kind: "already"; redemption: Redemption; decider: Person | null }
  | { kind: "done"; redemption: Redemption };

/**
 * Approve or decline from Slack, for someone already identified as handling requests (requestHandlerBySlackId()).
 * Approve: a gift card is ordered from Tremendous when it's on; anything else is approved and
 * waits for the admin to hand it over. Decline: the points (and any stock) go back, and the
 * requester's DM offers "Redeem another reward". Every admin message is redrawn either way.
 */
export async function decideRedemption(
  deps: ApprovalDeps,
  input: { redemptionId: string; action: "approve" | "decline"; admin: Person },
  env: Env = providerEnv(),
): Promise<DecisionOutcome> {
  const actor = input.admin.email?.trim() || input.admin.displayName;
  const done = await deps.store.actOnRedemption({ redemptionId: input.redemptionId, action: input.action, actor, actorPersonId: input.admin.id });
  if (!done.acted) {
    if (deps.slack) logErrors("admin message update errors", input.redemptionId, (await refreshAdminMessages({ store: deps.store, slack: deps.slack }, input.redemptionId)).errors);
    const decider = done.redemption.decidedByPersonId ? await deps.store.getPerson(done.redemption.decidedByPersonId) : null;
    return { kind: "already", redemption: done.redemption, decider };
  }
  let r = done.redemption;
  if (input.action === "approve") {
    r = await afterApproval(deps, r, actor, { order: true }, env);
  } else if (deps.slack) {
    logErrors("redemption DM errors", r.id, (await notifyRequester({ store: deps.store, slack: deps.slack }, r)).errors);
  }
  if (deps.slack) logErrors("admin message update errors", r.id, (await refreshAdminMessages({ store: deps.store, slack: deps.slack }, r.id)).errors);
  return { kind: "done", redemption: (await deps.store.getRedemption(r.id)) ?? r };
}

/** "Mark redeemed" from Slack (custom prizes and donations): one spend, once. */
export async function markRedeemedFromSlack(deps: ApprovalDeps, input: { redemptionId: string; admin: Person }): Promise<{ redeemed: boolean; redemption: Redemption }> {
  const actor = input.admin.email?.trim() || input.admin.displayName;
  const done = await deps.store.redeemRedemption({ redemptionId: input.redemptionId, actor });
  if (done.redeemed && deps.slack) logErrors("redemption DM errors", input.redemptionId, (await notifyRequester({ store: deps.store, slack: deps.slack }, done.redemption)).errors);
  if (deps.slack) logErrors("admin message update errors", input.redemptionId, (await refreshAdminMessages({ store: deps.store, slack: deps.slack }, input.redemptionId)).errors);
  return done;
}

// ---------------------------------------------------------------------------
// The requester cancels
// ---------------------------------------------------------------------------

export const CANCEL_NOT_YOURS_TEXT = "Only the person who asked for it can cancel this request.";

/** Why a cancel changed nothing, for the requester. */
export function notCancelledText(r: Pick<Redemption, "status">): string {
  if (r.status === "cancelled") return "You already cancelled this request.";
  if (r.status === "declined") return "This request was already declined, so your points are back in your balance.";
  return "An admin already approved this request, so it can't be cancelled here. Ask an admin if you need to change it.";
}

/**
 * After a cancel went through: every admin message says "Cancelled by the requester". (The web
 * page and the Slack button tell the requester themselves.)
 */
export async function afterCancel(deps: ApprovalDeps, cancelled: Redemption): Promise<void> {
  if (!deps.slack) return;
  logErrors("admin message update errors", cancelled.id, (await refreshAdminMessages({ store: deps.store, slack: deps.slack }, cancelled.id)).errors);
}

/** The person a verified Slack user id belongs to, for a cancel (null = not in the directory). */
export async function personBySlackId(store: KudosStore, slackUserId: string): Promise<Person | null> {
  if (!slackUserId) return null;
  return (await store.getPeopleBySlackIds([slackUserId]))[0] ?? null;
}

/** Cancel from Slack: the requester's own request only (the database checks it again). */
export async function cancelFromSlack(
  deps: ApprovalDeps,
  input: { redemptionId: string; slackUserId: string },
): Promise<{ kind: "refused" } | { kind: "unchanged"; redemption: Redemption } | { kind: "cancelled"; redemption: Redemption }> {
  const person = await personBySlackId(deps.store, input.slackUserId);
  if (!person) return { kind: "refused" };
  let done;
  try {
    done = await deps.store.cancelRedemptionFor({ redemptionId: input.redemptionId, personId: person.id });
  } catch (error) {
    if (error instanceof PointsRuleError) return { kind: "refused" };
    throw error;
  }
  if (!done.cancelled) return { kind: "unchanged", redemption: done.redemption };
  await afterCancel(deps, done.redemption);
  return { kind: "cancelled", redemption: done.redemption };
}
