/**
 * `/kudos` on its own, with points on: a different screen for what the person can do. Someone who
 * can give points (effectiveGiving(), not "is an admin") gets their totals with Give Kudos, Redeem
 * prizes and My points; everyone else gets their points and the prizes they can redeem. Both are
 * ephemeral messages, because the Redeem buttons live on one. A button only says what was asked
 * for: every click reads the person, their points and the settings again.
 */
import type { Settings } from "@/lib/domain/types";
import type { PointsSnapshot } from "@/lib/points/service";
import { plainText } from "./blockkit";
import type { Block } from "./client";
import type { SlackHandlerDeps } from "./handlers";
import { GIVE_KUDOS_ACTION_ID, HELP_SUBCOMMAND, HUB_POINTS_ACTION_ID, HUB_PRIZES_ACTION_ID, SLASH_COMMAND } from "./ids";
import { givingLines, pointsFor, pointsReply, pointsText, prizesReply, spendLine, withRedeemButtons } from "./shop";

interface Reply {
  text: string;
  blocks?: Block[];
}

/** How to give kudos (without points for most) and where the rest is, under both screens. */
export const PLAIN_KUDOS_HINT = `Give kudos with \`${SLASH_COMMAND} @teammate your message\`. Type \`${HELP_SUBCOMMAND}\` for everything you can do.`;

const hint = (): Block => ({ type: "context", elements: [{ type: "mrkdwn", text: PLAIN_KUDOS_HINT }] });

/** The hub for someone who can give points: what's left to give, what they can spend, and three buttons. */
export function hubReply(points: Pick<PointsSnapshot, "allowance" | "balance">): Reply {
  const text = ["*Your points* :gem:", ...givingLines(points.allowance), spendLine(points.balance)].join("\n");
  return {
    text: `${text}\n\n${PLAIN_KUDOS_HINT}`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text } },
      {
        type: "actions",
        block_id: "kudos_hub",
        elements: [
          { type: "button", text: plainText("Give Kudos"), action_id: GIVE_KUDOS_ACTION_ID, style: "primary" },
          { type: "button", text: plainText("Redeem prizes"), action_id: HUB_PRIZES_ACTION_ID },
          { type: "button", text: plainText("My points"), action_id: HUB_POINTS_ACTION_ID },
        ],
      },
      hint(),
    ],
  };
}

/** What `/kudos` on its own answers while points are on (with points off it opens the form). */
export async function plainKudosReply(deps: SlackHandlerDeps, slackUserId: string, settings: Settings, now: Date = new Date()): Promise<Reply> {
  const found = await pointsFor(deps, slackUserId, now, settings);
  if (!found.ok) return { text: found.text };
  if (found.points.giving.canGive) return hubReply(found.points);
  const { text, listed } = await pointsText(deps.store, settings, found.points, "prizes");
  const list = withRedeemButtons(text, listed);
  return { text: `${text}\n\n${PLAIN_KUDOS_HINT}`, blocks: [...(list.blocks ?? [{ type: "section", text: { type: "mrkdwn", text } }]), hint()] };
}

/**
 * "Redeem prizes" and "My points" on the hub: answered at once, then the same reply as `/kudos
 * prizes` / `/kudos balance` for whoever clicked, under the hub (which stays). Null = not one of
 * these buttons.
 */
export function handleHubButton(
  deps: SlackHandlerDeps,
  payload: { user?: { id: string }; response_url?: string; actions?: { action_id?: string }[] },
): Response | null {
  const actionId = payload.actions?.[0]?.action_id;
  if (actionId !== HUB_PRIZES_ACTION_ID && actionId !== HUB_POINTS_ACTION_ID) return null;
  const userId = payload.user?.id;
  const responseUrl = payload.response_url;
  if (userId && responseUrl) {
    const reply = (message: Reply) => deps.slack.respond(responseUrl, { ...message, response_type: "ephemeral", replace_original: false });
    deps.defer(async () => {
      try {
        await reply(actionId === HUB_PRIZES_ACTION_ID ? await prizesReply(deps, userId) : { text: await pointsReply(deps, userId, "balance") });
      } catch (error) {
        console.error("hub button failed", actionId, error instanceof Error ? error.message : typeof error);
        await reply({ text: "Sorry, something went wrong. Please try again." });
      }
    });
  }
  return new Response(null, { status: 200 });
}
