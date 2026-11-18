/** `/kudos-balance` and `/kudos-prizes` (or `/kudos balance` / `/kudos prizes`): what you can give, what you can spend, and the shop. */
import { appLink, appTimezone } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import { ensurePeople } from "@/lib/people/sync";
import { isInStock, minCost } from "@/lib/points/catalogue";
import { periodPhrase, UNLIMITED_GIVING_TEXT } from "@/lib/points/giving";
import { pointsPhrase } from "@/lib/points/math";
import { pointsSnapshot } from "@/lib/points/service";
import { formatCalendarDate } from "@/lib/time/zoned";
import type { SlackClient } from "./client";
import { SLASH_COMMAND } from "./ids";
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
  const settings = await deps.store.getSettings();
  if (!settings.pointsEnabled) return POINTS_OFF_TEXT;
  const me = (await ensurePeople(deps, [slackUserId])).get(slackUserId);
  if (!me) return "We couldn't find your Slack profile. Please try again.";
  // A guest or someone from another organization (never saved, or saved as a guest).
  if (!me.id || me.isGuest) return OUTSIDER_POINTS_TEXT;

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
    const priced = prizes.map((p) => ({ prize: p, cost: minCost(p) ?? 0 })).sort((a, b) => a.cost - b.cost);
    const affordable = priced.filter((p) => p.cost <= balance.available);
    lines.push("");
    if (priced.length === 0) {
      lines.push("There are no prizes in the shop yet.");
    } else if (affordable.length === 0) {
      const cheapest = priced[0]!;
      lines.push(`Nothing within reach yet. The closest is *${escapeMrkdwn(cheapest.prize.name)}* at ${pointsPhrase(cheapest.cost)}.`);
    } else {
      lines.push("*You can redeem:*");
      for (const { prize, cost } of affordable.slice(0, PRIZES_LISTED)) {
        const from = prize.type === "gift_card" || prize.variants.length > 0 ? "from " : "";
        lines.push(`• ${escapeMrkdwn(prize.name)} · ${from}${pointsPhrase(cost)}`);
      }
      const more = priced.length - Math.min(affordable.length, PRIZES_LISTED);
      if (more > 0) lines.push(`…and ${more} more in the shop.`);
    }
  }

  lines.push("", shopLine());
  return lines.join("\n");
}
