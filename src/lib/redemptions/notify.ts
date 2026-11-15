/**
 * Slack messages about redemptions: a DM to the requester on every status change, and a notice
 * to admins (the configured channel, or a DM to each admin) for every new request. Failures are
 * collected, not thrown, so a Slack hiccup never undoes a saved redemption.
 *
 * Gift-card codes appear only in the requester's own DM, never in admin notices or logs.
 */
import { isAdminEmail } from "@/lib/auth/allowlist";
import { appLink } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import type { Person, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { pointsPhrase } from "@/lib/points/math";
import { isOneStepRedemption } from "@/lib/points/redemptions";
import type { Block, SlackClient } from "@/lib/slack/client";
import { escapeMrkdwn, mention } from "@/lib/slack/mrkdwn";

export interface NotifyDeps {
  store: KudosStore;
  slack: SlackClient;
}

export interface NotifyResult {
  sent: number;
  errors: string[];
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** "*Coffee gift card* ($25)" */
export function itemName(r: Pick<Redemption, "prizeName" | "optionLabel">): string {
  return `*${escapeMrkdwn(r.prizeName)}*${r.optionLabel ? ` (${escapeMrkdwn(r.optionLabel)})` : ""}`;
}

function link(url: string | null, label: string): string | null {
  return url ? `<${url}|${label}>` : null;
}

/** A gift card delivered as a redemption link (Tremendous) rather than a code to type in. */
export function isGiftCardLink(code: string): boolean {
  return /^https:\/\/[^\s<>|]+$/.test(code);
}

/** The DM a requester gets when their redemption moves to `r.status`. */
export function statusDm(r: Redemption, giftCardCode: string | null): { text: string; blocks: Block[] } {
  const item = itemName(r);
  // A custom prize or donation is marked redeemed in one step (no "ordered" message on the way).
  const oneStep = isOneStepRedemption(r);
  const lines: Record<Exclude<RedemptionStatus, "requested">, string> = {
    approved: `:white_check_mark: Your request for ${item} was approved. Your ${pointsPhrase(r.points)} stay on hold until it's ${oneStep ? "redeemed" : "ordered"}.`,
    declined: `:leftwards_arrow_with_hook: Your request for ${item} was declined. Your ${pointsPhrase(r.points)} are back in your balance.`,
    ordered: `:package: ${item} has been ordered. ${pointsPhrase(r.points)} are now spent.`,
    shipped: giftCardCode
      ? `:gift: Your ${item} is ready!`
      : `:truck: ${item} is on its way!`,
    delivered: oneStep ? `:tada: ${item} is redeemed. ${pointsPhrase(r.points)} spent. Enjoy!` : `:tada: ${item} was delivered. Enjoy!`,
  };
  const headline = r.status === "requested" ? `:inbox_tray: We got your request for ${item}.` : lines[r.status];
  const blocks: Block[] = [{ type: "section", text: { type: "mrkdwn", text: headline } }];

  if (r.status === "shipped" || r.status === "delivered") {
    if (giftCardCode) {
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text: isGiftCardLink(giftCardCode)
            ? `*Your gift card:* <${giftCardCode}|Open your gift card>\nKeep this link private; it works like cash.`
            : `*Your gift card code:* \`${escapeMrkdwn(giftCardCode)}\`\nKeep it private; it works like cash.`,
        },
      });
    }
    if (r.trackingUrl) blocks.push({ type: "section", text: { type: "mrkdwn", text: `:link: <${r.trackingUrl}|Track your package>` } });
  }
  if (r.status === "declined" && r.adminNote) {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `*Note from the team:* ${escapeMrkdwn(r.adminNote)}` } });
  }
  const details = link(appLink(`/redemptions/${r.id}`), "See your request");
  if (details) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: details }] });

  // The notification text (shown in Slack's alerts) never contains the code.
  return { text: headline, blocks };
}

/**
 * What admins see for a new request (no address details beyond city and country). `note` says
 * how auto-approve handled it, if it's on.
 */
export function newRequestNotice(r: Redemption, requester: Person, note: string | null = null): { text: string; blocks: Block[] } {
  const headline = `:inbox_tray: *New prize request* from ${mention(requester)}: ${itemName(r)} for ${pointsPhrase(r.points)}.`;
  const blocks: Block[] = [{ type: "section", text: { type: "mrkdwn", text: headline } }];
  if (note) blocks.push({ type: "section", text: { type: "mrkdwn", text: escapeMrkdwn(note) } });
  const context: string[] = [];
  if (r.shipping) context.push(`Ships to ${escapeMrkdwn(r.shipping.city)}, ${escapeMrkdwn(r.shipping.country)}`);
  const queue = link(appLink("/admin/redemptions"), "Open the fulfillment queue");
  context.push(queue ?? "Review it in Kudos admin → Redemptions");
  blocks.push({ type: "context", elements: context.map((text) => ({ type: "mrkdwn", text })) });
  return { text: headline.replace(/\*/g, ""), blocks };
}

/** DM the requester about their redemption's current status (no-op if they have no Slack id). */
export async function notifyRequester(deps: NotifyDeps, r: Redemption): Promise<NotifyResult> {
  const result: NotifyResult = { sent: 0, errors: [] };
  const person = (await deps.store.listPeople()).find((p) => p.id === r.personId);
  if (!person?.slackUserId) return result;
  try {
    // Send the code once: when it's shipped, or on delivery if it skipped the shipped step.
    const sendsCode = r.status === "shipped" || (r.status === "delivered" && !r.shippedAt);
    const code = sendsCode ? await deps.store.getGiftCardCode(r.id) : null;
    await deps.slack.postMessage({ channel: person.slackUserId, ...statusDm(r, code) });
    result.sent += 1;
  } catch (error) {
    result.errors.push(`dm ${person.slackUserId}: ${errorText(error)}`);
  }
  return result;
}

/** Tell admins about a new request: the fulfillment channel if set, otherwise a DM to each admin in Slack. */
export async function notifyAdminsOfRequest(deps: NotifyDeps, r: Redemption, note: string | null = null): Promise<NotifyResult> {
  const result: NotifyResult = { sent: 0, errors: [] };
  const [settings, people] = await Promise.all([deps.store.getSettings(), deps.store.listPeople()]);
  const requester = people.find((p) => p.id === r.personId);
  if (!requester) return { ...result, errors: ["requester not found"] };
  const message = newRequestNotice(r, requester, note);
  const targets = settings.fulfillmentChannelId
    ? [settings.fulfillmentChannelId]
    : people.filter((p) => p.isActive && p.slackUserId && isAdminEmail(p.email)).map((p) => p.slackUserId!);
  if (targets.length === 0) result.errors.push("no fulfillment channel set and no admin is linked to Slack");
  for (const channel of targets) {
    try {
      await deps.slack.postMessage({ channel, ...message });
      result.sent += 1;
    } catch (error) {
      result.errors.push(`post ${channel}: ${errorText(error)}`);
    }
  }
  return result;
}
