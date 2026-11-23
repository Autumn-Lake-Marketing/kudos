/** `/kudos-balance` and `/kudos-prizes` (or `/kudos balance` / `/kudos prizes`): what you can give, what you can spend, and the shop. */
import { appLink, appTimezone } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import type { Prize } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { isInStock, minCost, requiresShipping } from "@/lib/points/catalogue";
import { periodPhrase, UNLIMITED_GIVING_TEXT } from "@/lib/points/giving";
import { pointsPhrase } from "@/lib/points/math";
import { pointsSnapshot } from "@/lib/points/service";
import { formatCalendarDate } from "@/lib/time/zoned";
import { clip, plainText } from "./blockkit";
import type { Block, SlackClient } from "./client";
import { REDEEM_OPEN_ACTION_ID, SLASH_COMMAND } from "./ids";
import { escapeMrkdwn } from "./mrkdwn";

export const PRIZES_LISTED = 5;

export const OUTSIDER_POINTS_TEXT = "Points and prizes are for teammates in this workspace, so guests and people from other organizations don't have a balance here.";

export const POINTS_OFF_TEXT = `Points and prizes are turned off right now. You can still give kudos with \`${SLASH_COMMAND} @teammate your message\`.`;

function shopLine(): string {
  const shop = appLink("/prizes");
  return shop ? `:shopping_bags: <${shop}|Open the prize shop>` : ":shopping_bags: Browse prizes on the Kudos site (Prizes).";
}

export async function pointsReply(
  deps: { store: KudosStore; slack: SlackClient },
  slackUserId: string,
  kind: "balance" | "prizes",
  now: Date = new Date(),
): Promise<string> {
  return (await pointsReplyParts(deps, slackUserId, kind, now)).text;
}

/**
 * `/kudos-prizes` with buttons: the same text, then "Redeem" for the prizes it lists that can be
 * redeemed in Slack (not things that ship) and "Redeem a reward", which open the redeem modal.
 */
export async function prizesReply(deps: { store: KudosStore; slack: SlackClient }, slackUserId: string, now: Date = new Date()): Promise<{ text: string; blocks?: Block[] }> {
  const { text, listed } = await pointsReplyParts(deps, slackUserId, "prizes", now);
  const buttons = redeemButtons(listed.filter((p) => !requiresShipping(p)));
  if (buttons.length === 0) return { text };
  return { text, blocks: [{ type: "section", text: { type: "mrkdwn", text: clip(text, 3000) } }, ...buttons] };
}

async function pointsReplyParts(
  deps: { store: KudosStore; slack: SlackClient },
  slackUserId: string,
  kind: "balance" | "prizes",
  now: Date,
): Promise<{ text: string; listed: Prize[] }> {
  const none = (text: string) => ({ text, listed: [] });
  const settings = await deps.store.getSettings();
  if (!settings.pointsEnabled) return none(POINTS_OFF_TEXT);
  const me = (await ensurePeople(deps, [slackUserId])).get(slackUserId);
  if (!me) return none("We couldn't find your Slack profile. Please try again.");
  // A guest or someone from another organization (never saved, or saved as a guest).
  if (!me.id || me.isGuest) return none(OUTSIDER_POINTS_TEXT);
  const listed: Prize[] = [];

  const { allowance, balance, received } = await pointsSnapshot(deps.store, me.id, now, appTimezone(), settings);
  const lines = ["*Your points* :gem:"];
  // Giving off for them: no giving line at all (they can still earn and spend).
  if (allowance?.unlimited) {
    lines.push(`• *${UNLIMITED_GIVING_TEXT}*`);
  } else if (allowance) {
    const reset = allowance.resetsOn ? `resets on ${formatCalendarDate(allowance.resetsOn)}` : "an admin resets it";
    lines.push(`• *${allowance.remaining} of ${allowance.allowance}* points left to give ${periodPhrase(allowance.period)} (${reset})`);
  }
  lines.push(`• *${pointsPhrase(balance.available)}* to spend${balance.held > 0 ? ` (plus ${balance.held} on hold for requests in progress)` : ""}`);
  lines.push(`• *${pointsPhrase(received)}* received all time${received > 0 ? " :tada:" : ""}`);

  if (kind === "prizes") {
    const prizes = (await deps.store.listPrizes()).filter(isInStock);
    // In the admins' order (Admin > Prizes drag and drop), as in the shop and the redeem dropdown.
    const priced = prizes.map((p) => ({ prize: p, cost: minCost(p, settings.dollarsPerPoint) ?? 0 }));
    const affordable = priced.filter((p) => p.cost <= balance.available);
    lines.push("");
    if (priced.length === 0) {
      lines.push("There are no prizes in the shop yet.");
    } else if (affordable.length === 0) {
      const cheapest = priced.reduce((low, p) => (p.cost < low.cost ? p : low));
      lines.push(`Nothing within reach yet. The closest is *${escapeMrkdwn(cheapest.prize.name)}* at ${pointsPhrase(cheapest.cost)}.`);
    } else {
      lines.push("*You can redeem:*");
      for (const { prize, cost } of affordable.slice(0, PRIZES_LISTED)) {
        const from = prize.type === "gift_card" || prize.variants.length > 0 ? "from " : "";
        lines.push(`• ${escapeMrkdwn(prize.name)} · ${from}${pointsPhrase(cost)}`);
        listed.push(prize);
      }
      const more = priced.length - Math.min(affordable.length, PRIZES_LISTED);
      if (more > 0) lines.push(`…and ${more} more in the shop.`);
    }
  }

  lines.push("", shopLine());
  return { text: lines.join("\n"), listed };
}

/** "Redeem: <name>", the name shortened with "…" so the button text stays within Slack's 75. */
function redeemLabel(name: string): string {
  const prefix = "Redeem: ";
  const room = 75 - prefix.length;
  return prefix + (name.length > room ? `${clip(name, room - 1)}…` : name);
}

/**
 * "Redeem" buttons for /kudos-prizes (one per listed prize, plus "Redeem a reward"). A prize's
 * button carries its id; "Redeem a reward" carries no value at all (Slack refuses an empty one,
 * and that refused the whole reply: `invalid_command_response`), which means nothing picked.
 */
export function redeemButtons(prizes: readonly Prize[]): Block[] {
  if (prizes.length === 0) return [];
  return [
    {
      type: "actions",
      block_id: "redeem_buttons",
      elements: [
        ...prizes.slice(0, 4).map((p) => ({ type: "button", text: plainText(redeemLabel(p.name)), action_id: `${REDEEM_OPEN_ACTION_ID}:${p.id}`, value: p.id })),
        { type: "button", text: plainText("Redeem a reward"), action_id: REDEEM_OPEN_ACTION_ID, style: "primary" },
      ],
    },
  ];
}

/** Whether an action id is one of the "Redeem" buttons. */
export function isRedeemOpen(actionId: string | undefined): boolean {
  return actionId === REDEEM_OPEN_ACTION_ID || Boolean(actionId?.startsWith(`${REDEEM_OPEN_ACTION_ID}:`));
}

/** The prize a "Redeem" button preselects, or null ("Redeem a reward", "Redeem another reward"). */
export function redeemButtonPrizeId(value: string | undefined | null): string | null {
  const id = (value ?? "").trim();
  return id ? id : null;
}

