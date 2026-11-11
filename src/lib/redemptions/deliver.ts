/**
 * Gift cards bought through Tremendous deliver themselves. Once the reward link is saved (the
 * redemption is "shipped"), Kudos DMs it to the requester right away and, as soon as Slack takes
 * the message, marks the redemption delivered (no second DM, nothing for an admin to click). If it
 * can't be sent (Slack isn't set up, they aren't linked to Slack, Slack refused it), it stays
 * shipped and the queue offers "Send the link" again.
 *
 * Sending is claimed in the database first (claim_redemption_link_dm()), so two clicks, or a
 * click and auto-approve, can't both DM it.
 *
 * Pasted codes (Tremendous off) and physical prizes keep the manual shipped / delivered steps.
 */
import type { KudosStore } from "@/lib/data/store";
import type { Redemption } from "@/lib/domain/types";
import { fulfil } from "@/lib/fulfillment/fulfil";
import type { Env } from "@/lib/fulfillment/provider";
import { providerEnv } from "@/lib/fulfillment/registry";
import type { SlackClient } from "@/lib/slack/client";
import { notifyRequester } from "./notify";

export interface DeliveryResult {
  redemption: Redemption;
  /** The DM with the link went out. */
  sent: boolean;
  /** Why it wasn't sent or finished, in words safe to show an admin (never the link). */
  problem: string | null;
  /** Someone else is sending it right now (or just did). */
  busy?: boolean;
}

export const LINK_BUSY_PROBLEM = "it's already being sent (another click got there first); refresh in a moment";

/** A Tremendous gift card whose link is saved but not yet confirmed sent. */
export function awaitsLinkDelivery(r: Pick<Redemption, "status" | "provider" | "providerStatus">): boolean {
  return r.status === "shipped" && r.provider === "tremendous" && r.providerStatus === "placed";
}

/** Why the link can't be DMed, judging from what's set up (null = it should go through). */
export function linkDeliveryBlocker(slackConnected: boolean, requester: { slackUserId: string | null } | undefined): string | null {
  if (!slackConnected) return "Slack isn't connected (SLACK_BOT_TOKEN isn't set), so Kudos can't DM it";
  if (!requester?.slackUserId) return "they aren't linked to Slack, so Kudos can't DM it";
  return null;
}

/** DM the saved link and mark it delivered once it's sent. Does nothing for any other redemption. */
export async function deliverGiftCardLink(
  deps: { store: KudosStore; slack: SlackClient | null },
  r: Redemption,
  actor: string,
  env: Env = providerEnv(),
): Promise<DeliveryResult> {
  if (!awaitsLinkDelivery(r)) return { redemption: r, sent: false, problem: null };
  const requester = (await deps.store.listPeople()).find((p) => p.id === r.personId);
  const blocker = linkDeliveryBlocker(deps.slack !== null, requester);
  if (blocker || !deps.slack) return { redemption: r, sent: false, problem: blocker };

  if (!(await deps.store.claimLinkDm(r.id))) {
    return { redemption: (await deps.store.getRedemption(r.id)) ?? r, sent: false, problem: LINK_BUSY_PROBLEM, busy: true };
  }
  const result = await notifyRequester({ store: deps.store, slack: deps.slack }, r);
  if (result.sent === 0) {
    // Slack's own error text (never the link, which is only in the message blocks).
    if (result.errors.length > 0) console.error("gift card link DM errors", r.id, result.errors);
    await deps.store.releaseLinkDm(r.id).catch((error: unknown) => console.error("couldn't release the link DM claim", r.id, error instanceof Error ? error.name : typeof error));
    return { redemption: r, sent: false, problem: "Slack didn't take the message" };
  }
  try {
    const delivered = await fulfil(deps.store, { redemptionId: r.id, to: "delivered", actor, note: null, trackingUrl: null, giftCardCode: null, providerRef: null }, env);
    return { redemption: delivered, sent: true, problem: null };
  } catch (error) {
    // The claim stays, so it isn't sent again for a while; the queue says it was sent.
    console.error("couldn't mark the gift card delivered", r.id, error instanceof Error ? error.name : typeof error);
    return { redemption: (await deps.store.getRedemption(r.id)) ?? r, sent: true, problem: "Kudos couldn't mark it delivered; use “Mark delivered”" };
  }
}
