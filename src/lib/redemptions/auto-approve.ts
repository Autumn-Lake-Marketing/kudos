/**
 * Approval modes (Admin > Settings, super admins): "auto_notify" and "auto_silent" approve a new
 * request on its own. A gift card is then ordered from Tremendous straight away, through exactly
 * the steps an admin would take (approved → ordered → shipped → delivered once the link is DMed);
 * the redemptions_vendor_guard trigger and the status machine apply as usual, and the request
 * still shows in the admin queue as a record. With Tremendous ordering off a gift card never
 * auto-approves: it waits for an admin, as in manual mode, and admins are told why. Other prizes
 * are approved and wait for "Mark redeemed".
 *
 * The rules live in approvals.ts (approvalPlan(), autoApproveRequest()); this keeps the older names.
 */
import type { KudosStore } from "@/lib/data/store";
import type { Prize, Redemption, Settings } from "@/lib/domain/types";
import type { Env } from "@/lib/fulfillment/provider";
import { providerEnv } from "@/lib/fulfillment/registry";
import type { SlackClient } from "@/lib/slack/client";
import { approvalPlan, AUTO_APPROVE_OFF_REASON, autoApproveRequest } from "./approvals";

export { AUTO_APPROVER } from "./notify";
export { AUTO_APPROVE_OFF_REASON } from "./approvals";

export type AutoApproval = { on: true } | { on: false; reason: string | null };

/** Whether a new request for `prize` is approved on its own, or why not (null = manual mode). */
export function autoApproval(settings: Pick<Settings, "redemptionApprovalMode">, prize: Pick<Prize, "type">, env: Env = providerEnv()): AutoApproval {
  const plan = approvalPlan(settings, prize, env);
  if (plan.auto) return { on: true };
  return { on: false, reason: plan.note === AUTO_APPROVE_OFF_REASON ? AUTO_APPROVE_OFF_REASON : null };
}

/**
 * Approve and order a just-requested gift card. A Tremendous failure is recorded on the
 * redemption by fulfil() and leaves it approved (hold kept) for an admin to retry or decline. Runs
 * once per redemption: a request no longer waiting (a second run, or one an admin handled) is
 * returned as it is.
 */
export async function autoApproveGiftCard(deps: { store: KudosStore; slack: SlackClient | null }, requested: Redemption, env: Env = providerEnv()): Promise<Redemption> {
  return autoApproveRequest(deps, requested, env);
}
