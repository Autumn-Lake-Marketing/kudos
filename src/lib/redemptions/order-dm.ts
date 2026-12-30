/**
 * The recipient's Slack DM when something we ship moves: ordered, shipped (with the tracking) and
 * delivered, each with the order's status link, which they can forward. For requests and direct gifts
 * alike. At most one per order and stage: the stage itself makes it due (in the same transaction) and
 * claimOrderDm() takes it before sending, so a double click, a stale tab or a second admin sends nothing.
 * A failure is saved with the order (which stays as it is), and an admin can send that DM again, also
 * after the order moved on.
 *
 * Never in a DM: the address or delivery instructions, the store's order number, what it cost, points.
 */
import { appLink } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import type { DirectGift, OrderDmStage, OrderKind, Redemption } from "@/lib/domain/types";
import { orderStatusUrl } from "@/lib/premium/status-link";
import { trackingText } from "@/lib/premium/queue";
import { trackingLink, trackingLinkLabel } from "@/lib/premium/tracking";
import { SlackApiError, type Block, type SlackClient } from "@/lib/slack/client";
import { escapeMrkdwn } from "@/lib/slack/mrkdwn";

export const SLACK_DM_TIMEOUT_MS = 8_000;

export const STATUS_LINK_NOTE = "Anyone with this link can see the status, so you can forward it.";

type Order = (Pick<Redemption, "prizeName" | "trackingUrl" | "trackingNumber" | "trackingCarrier"> & { optionLabel?: string | null });

/** The message for a stage. */
export function orderDm(order: Order, stage: OrderDmStage, links: { status: string | null; request: string | null }): { text: string; blocks: Block[] } {
  const item = `*${escapeMrkdwn(order.prizeName)}*${order.optionLabel ? ` (${escapeMrkdwn(order.optionLabel)})` : ""}`;
  const headline = {
    ordered: `:package: Your ${item} has been ordered.`,
    shipped: `:truck: Your ${item} is on its way!`,
    delivered: `:tada: Your ${item} was delivered. Enjoy!`,
  }[stage];
  const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text } });
  const context = (text: string): Block => ({ type: "context", elements: [{ type: "mrkdwn", text }] });
  const blocks: Block[] = [section(headline)];
  if (stage === "shipped") {
    const tracking = trackingText(order);
    const url = trackingLink(order);
    if (tracking) blocks.push(section(`*Tracking:* ${escapeMrkdwn(tracking)}`));
    if (url) blocks.push(section(`:link: <${url}|${trackingLinkLabel(order)}>`));
  }
  if (links.status) blocks.push(section(`:mag: <${links.status}|See where it is>`), context(STATUS_LINK_NOTE));
  if (links.request) blocks.push(context(`<${links.request}|See your request>`));
  return { text: headline, blocks };
}

export type OrderDmResult =
  | { status: "sent" }
  /** Already sent, being sent, or (not a retry) failed before: nothing went out now. */
  | { status: "skipped" }
  /** `problem`: words safe to show an admin. */
  | { status: "failed"; problem: string };

class SlackTimeoutError extends Error {}

async function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new SlackTimeoutError()), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Why it didn't go out, without Slack's or anyone's private words. */
function problemOf(error: unknown): string {
  if (error instanceof SlackApiError) return `Slack refused it (${error.code}).`;
  return "Slack didn't answer, so it may or may not have gone out. Check with them before you send it again.";
}

/** Sends a stage's DM once. The order was already saved: nothing here undoes it, and nothing throws. */
export async function sendOrderDm(
  deps: { store: KudosStore; slack: SlackClient | null },
  order: { kind: OrderKind; row: Redemption | DirectGift },
  stage: OrderDmStage,
  options: { retry?: boolean; timeoutMs?: number } = {},
): Promise<OrderDmResult> {
  const { store, slack } = deps;
  const { kind, row } = order;
  let attempt: string | null = null;
  let posted = false;
  try {
    attempt = await store.claimOrderDm({ kind, id: row.id, stage, retry: options.retry ?? false });
    if (!attempt) return { status: "skipped" };
    const fail = async (problem: string): Promise<OrderDmResult> => {
      await store.finishOrderDm(attempt!, problem);
      return { status: "failed", problem };
    };
    if (!slack) return await fail("Slack isn't connected.");
    const person = await store.getPerson(row.personId);
    if (!person?.slackUserId) return await fail("They aren't linked to Slack.");
    const status = await orderStatusUrl(store, { kind, id: row.id });
    const message = orderDm(row, stage, { status, request: kind === "request" ? appLink(`/redemptions/${row.id}`) : null });
    try {
      await inTime(slack.postMessage({ channel: person.slackUserId, ...message }), options.timeoutMs ?? SLACK_DM_TIMEOUT_MS);
    } catch (error) {
      return await fail(problemOf(error));
    }
    posted = true;
    await store.finishOrderDm(attempt, null);
    return { status: "sent" };
  } catch (error) {
    // The database, not Slack. The error's name only: its text could hold a link.
    console.error("order DM failed", row.id, stage, error instanceof Error ? error.name : typeof error);
    // It went out and only the record failed: it's never called failed, or someone would send it twice.
    const problem = "Kudos couldn't send it.";
    if (attempt) await store.finishOrderDm(attempt, posted ? null : problem).catch(() => {});
    return posted ? { status: "sent" } : { status: "failed", problem };
  }
}

/** What to tell the admin who moved the order. */
export function orderDmText(result: OrderDmResult): string {
  if (result.status === "sent") return " They got a Slack DM with the status link.";
  return result.status === "failed" ? ` The Slack DM didn't go out: ${result.problem} You can send it again from the order.` : "";
}
