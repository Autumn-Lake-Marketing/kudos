/**
 * "Auto-approve gift cards" (Admin > Settings). A gift-card request skips the admin's review and
 * is ordered from Tremendous straight away, through exactly the steps an admin would take:
 * approved (hold kept) → ordered (one spend; the Tremendous order's external_id is the redemption
 * id, so it's never bought twice) → shipped (link saved) → delivered once the link is DMed. The
 * redemptions_vendor_guard trigger and the status machine apply as usual, and the request still
 * shows in the admin queue as a record.
 *
 * With Tremendous ordering off it never tries to order: the request waits for manual approval,
 * as before, and admins are told why. Other prize types always wait for an admin.
 */
import { PointsRuleError, type KudosStore } from "@/lib/data/store";
import type { Prize, Redemption, Settings } from "@/lib/domain/types";
import { fulfil } from "@/lib/fulfillment/fulfil";
import type { Env } from "@/lib/fulfillment/provider";
import { providerEnv, providerFor } from "@/lib/fulfillment/registry";
import type { SlackClient } from "@/lib/slack/client";
import { deliverGiftCardLink } from "./deliver";
import { notifyRequester } from "./notify";

/** Recorded as the actor on the approval and the spend. */
export const AUTO_APPROVER = "auto-approve (gift cards)";

export const AUTO_APPROVE_OFF_REASON = "Auto-approve is on, but Tremendous ordering is off, so gift cards wait for manual approval.";

export type AutoApproval = { on: true } | { on: false; reason: string | null };

/** Whether a new request for `prize` is approved and ordered on its own, or why not. */
export function autoApproval(settings: Pick<Settings, "giftCardApproval">, prize: Pick<Prize, "type">, env: Env = providerEnv()): AutoApproval {
  if (prize.type !== "gift_card" || settings.giftCardApproval !== "auto") return { on: false, reason: null };
  if (providerFor(prize, env).id !== "tremendous") return { on: false, reason: AUTO_APPROVE_OFF_REASON };
  return { on: true };
}

/**
 * Approve and order a just-requested gift card. A Tremendous failure is recorded on the
 * redemption by fulfil() and leaves it approved (hold kept) for an admin to retry or decline.
 */
export async function autoApproveGiftCard(deps: { store: KudosStore; slack: SlackClient | null }, requested: Redemption, env: Env = providerEnv()): Promise<Redemption> {
  // Runs once per redemption: only a request still waiting is approved (a second run, or one an
  // admin already handled, changes nothing). The status machine refuses approving twice anyway.
  const current = await deps.store.getRedemption(requested.id);
  if (!current || current.status !== "requested") return current ?? requested;
  let r: Redemption;
  try {
    r = await deps.store.transitionRedemption({ redemptionId: requested.id, to: "approved", actor: AUTO_APPROVER });
  } catch (error) {
    // Another run (or an admin) moved it first: that one carries on, this one stops.
    if (error instanceof PointsRuleError) return (await deps.store.getRedemption(requested.id)) ?? requested;
    throw error;
  }
  try {
    r = await fulfil(deps.store, { redemptionId: r.id, to: "ordered", actor: AUTO_APPROVER, note: null, trackingUrl: null, giftCardCode: null, providerRef: null }, env);
  } catch (error) {
    // Admin-safe and already saved on the redemption; never log vendor bodies.
    console.error("auto-approve: the Tremendous order didn't complete", r.id, error instanceof Error ? error.name : typeof error);
    r = (await deps.store.getRedemption(r.id)) ?? r;
  }
  if (r.status === "shipped") return (await deliverGiftCardLink(deps, r, AUTO_APPROVER, env)).redemption;
  // Waiting at Tremendous, failed, or the link isn't in yet: one DM saying where it stands.
  if (deps.slack) {
    const result = await notifyRequester({ store: deps.store, slack: deps.slack }, r);
    if (result.errors.length > 0) console.error("auto-approve DM errors", r.id, result.errors);
  }
  return r;
}
