/**
 * The Tremendous funding balance: shown on gift card request DMs, and checked against the low
 * balance threshold (Admin > Settings, super admins) after each gift card order and in the daily
 * cron. When it drops below the threshold every redemption admin gets one DM; it doesn't repeat
 * until the balance is back at or above the threshold (kudos_low_balance_check() decides, under a
 * lock, so two readings at once can't both alert). Nothing happens while Tremendous is off.
 *
 * Vendor error bodies are never logged; a balance that can't be read is simply left out.
 */
import type { KudosStore, LowBalanceCheck } from "@/lib/data/store";
import type { Env } from "@/lib/fulfillment/provider";
import { providerEnv } from "@/lib/fulfillment/registry";
import { TremendousGiftCardProvider } from "@/lib/fulfillment/tremendous/provider";
import { formatUsd } from "@/lib/points/math";
import type { SlackClient } from "@/lib/slack/client";
import { appLink } from "@/lib/config";
import { listRedemptionAdmins, type NotifyResult } from "./notify";

/** Whether Tremendous ordering is on (KUDOS_TREMENDOUS_ENABLED and its settings). */
export function tremendousLive(env: Env = providerEnv()): boolean {
  return new TremendousGiftCardProvider(env).isEnabled();
}

/** The funding source's available dollars, or null (Tremendous off, or the read failed). */
export async function fundingBalance(env: Env = providerEnv()): Promise<number | null> {
  if (!tremendousLive(env)) return null;
  try {
    const balance = await new TremendousGiftCardProvider(env).balance();
    return typeof balance.amount === "number" && Number.isFinite(balance.amount) ? balance.amount : null;
  } catch (error) {
    console.error("couldn't read the Tremendous balance", error instanceof Error ? error.name : typeof error);
    return null;
  }
}

/** The DM admins get when the balance drops below the threshold (our own words). */
export function lowBalanceMessage(balance: number, threshold: number): { text: string } & { blocks: Record<string, unknown>[] } {
  const settings = appLink("/admin/settings");
  const text = `:warning: The Tremendous balance for gift cards is down to ${formatUsd(balance)}, below the ${formatUsd(threshold)} alert you set. Add funds in Tremendous so gift cards keep going out.`;
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text } },
      { type: "context", elements: [{ type: "mrkdwn", text: settings ? `<${settings}|Change the alert in Kudos settings>` : "Change the alert in Kudos admin → Settings" }] },
    ],
  };
}

export interface LowBalanceResult extends NotifyResult {
  check: LowBalanceCheck | "tremendous-off" | "unread";
}

/**
 * Read the balance and record it. Exactly one call per drop below the threshold DMs the redemption
 * admins; later readings below it don't, and one back at or above it re-arms the alert.
 */
export async function checkLowBalance(
  deps: { store: KudosStore; slack: SlackClient | null },
  env: Env = providerEnv(),
  read: (env: Env) => Promise<number | null> = fundingBalance,
): Promise<LowBalanceResult> {
  const result: LowBalanceResult = { sent: 0, errors: [], check: "tremendous-off" };
  if (!tremendousLive(env)) return result;
  const settings = await deps.store.getSettings();
  // No threshold: nothing to read (the database clears any old alert when it's next checked).
  if (settings.lowBalanceThreshold === null) return { ...result, check: "off" };
  // Without Slack nobody could be told, so the reading isn't recorded (the next one can alert).
  if (!deps.slack) return { ...result, check: "unread", errors: ["Slack isn't connected"] };
  const balance = await read(env);
  if (balance === null) return { ...result, check: "unread" };
  // Who to tell is read before the alert is claimed, so a failure here claims nothing.
  const admins = await listRedemptionAdmins(deps.store);
  // The claim comes back from the same locked statement that wrote it (no second read).
  const { check, claimedAt } = await deps.store.checkLowBalance(balance);
  result.check = check;
  if (result.check !== "alert") return result;
  const message = lowBalanceMessage(balance, settings.lowBalanceThreshold);
  try {
    for (const admin of admins) {
      try {
        await deps.slack.postMessage({ channel: admin.slackUserId!, ...message });
        result.sent += 1;
      } catch (error) {
        result.errors.push(`dm ${admin.slackUserId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } finally {
    // Nobody was told (no admin in Slack, every DM failed, or it broke off): give back this claim,
    // and only this one, so the next check tries again without wiping a newer alert.
    if (result.sent === 0 && claimedAt) await deps.store.releaseLowBalanceAlert(claimedAt);
  }
  return result;
}
