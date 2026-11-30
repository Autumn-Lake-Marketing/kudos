/**
 * Direct gifts in Slack: the recipient's DM with "Confirm shipping address", the address modal and
 * its submit, and the DMs as it moves (ordered, shipped with tracking, delivered). The submit is
 * accepted only from the person the gift is for (the Slack user, verified by the signature, is
 * matched to the gift's person on the server; the database checks the same).
 */
import { appLink } from "@/lib/config";
import type { DirectGift, Person, ShippingAddress } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { parseShipping, SHIPPING_FIELDS } from "@/lib/points/catalogue";
import { trackingText } from "@/lib/premium/queue";
import { PointsRuleError } from "@/lib/data/store";
import { plainText, slackJson } from "./blockkit";
import type { Block, SlackClient } from "./client";
import type { SlackHandlerDeps } from "./handlers";
import { DIRECT_GIFT_ADDRESS_ACTION_ID, DIRECT_GIFT_ADDRESS_CALLBACK_ID } from "./ids";
import { escapeMrkdwn } from "./mrkdwn";

const INPUT = "value";
const block = (key: string) => `address_${key}`;
const MODAL_TITLE = "Shipping address";

export const ADDRESS_CONFIRMED_TEXT = "Thanks! We'll order it and DM you the tracking when it ships.";
export const NOT_YOUR_GIFT_TEXT = "This gift is for someone else, so you can't confirm its address.";
export const ADDRESS_ALREADY_SET_TEXT = "It's already on its way, so the address can't change here. Ask an admin if it needs to.";

function notice(text: string): Block {
  return { type: "modal", title: plainText(MODAL_TITLE, 24), close: plainText("Close"), blocks: [{ type: "section", text: { type: "mrkdwn", text } }] };
}

function senderText(sender: Pick<Person, "slackUserId" | "displayName"> | null): string {
  if (sender?.slackUserId) return `<@${sender.slackUserId}>`;
  return sender ? escapeMrkdwn(sender.displayName) : "The team";
}

/** The DM a recipient gets when a gift is sent to them (with the button while the address is missing). */
export function directGiftDm(gift: DirectGift, sender: Pick<Person, "slackUserId" | "displayName"> | null): { text: string; blocks: Block[] } {
  const item = `*${escapeMrkdwn(gift.prizeName)}*`;
  const headline = `:gift: ${senderText(sender)} is sending you ${item}. No points needed: it's on us.`;
  const blocks: Block[] = [{ type: "section", text: { type: "mrkdwn", text: headline } }];
  if (gift.note) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `“${escapeMrkdwn(gift.note).slice(0, 400)}”` }] });
  if (gift.status === "awaiting_address") {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: "Where should we ship it? Only you and the admins who send it see your address." } });
    blocks.push({
      type: "actions",
      block_id: "direct_gift_actions",
      elements: [{ type: "button", text: plainText("Confirm shipping address"), action_id: DIRECT_GIFT_ADDRESS_ACTION_ID, value: gift.id, style: "primary" }],
    });
  } else {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "We have your address. We'll DM you the tracking when it ships." }] });
  }
  return { text: `${senderText(sender)} is sending you ${gift.prizeName}`, blocks };
}

/** The DM as it moves along: ordered, shipped (with tracking), delivered. Null for other steps. */
export function directGiftStatusDm(gift: DirectGift): { text: string; blocks: Block[] } | null {
  const item = `*${escapeMrkdwn(gift.prizeName)}*`;
  const lines: Partial<Record<DirectGift["status"], string>> = {
    ordered: `:package: Your gift ${item} has been ordered.`,
    shipped: `:truck: Your gift ${item} is on its way!`,
    delivered: `:tada: Your gift ${item} was delivered. Enjoy!`,
  };
  const headline = lines[gift.status];
  if (!headline) return null;
  const blocks: Block[] = [{ type: "section", text: { type: "mrkdwn", text: headline } }];
  if (gift.status === "shipped") {
    const tracking = trackingText(gift);
    if (tracking) blocks.push({ type: "section", text: { type: "mrkdwn", text: `*Tracking:* ${escapeMrkdwn(tracking)}` } });
    if (gift.trackingUrl) blocks.push({ type: "section", text: { type: "mrkdwn", text: `:link: <${gift.trackingUrl}|Track your package>` } });
  }
  return { text: headline, blocks };
}

/** The address modal (prefilled with what they gave last time, if anything). */
export function addressModal(giftId: string, prizeName: string, prefill: ShippingAddress | null): Block {
  return {
    type: "modal",
    callback_id: DIRECT_GIFT_ADDRESS_CALLBACK_ID,
    private_metadata: JSON.stringify({ giftId }),
    title: plainText(MODAL_TITLE, 24),
    submit: plainText("Confirm address"),
    close: plainText("Cancel"),
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `Where should we ship *${escapeMrkdwn(prizeName)}*?` } },
      ...SHIPPING_FIELDS.map((f) => {
        const initial = prefill?.[f.key] ?? null;
        return {
          type: "input",
          block_id: block(f.key),
          optional: !f.required,
          label: plainText(f.label.replace(/ \(optional\)$/, ""), 2000),
          element: {
            type: "plain_text_input",
            action_id: INPUT,
            max_length: f.max,
            ...(initial ? { initial_value: initial } : {}),
          },
        };
      }),
    ],
  };
}

export interface AddressView {
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, { value?: string | null }>> };
}

export function readAddressView(view: AddressView): { giftId: string | null; input: Partial<Record<keyof ShippingAddress, string>> } {
  let giftId: string | null = null;
  try {
    const meta = JSON.parse(view.private_metadata || "") as { giftId?: unknown };
    giftId = typeof meta.giftId === "string" && meta.giftId.length <= 64 ? meta.giftId : null;
  } catch {
    giftId = null;
  }
  const input = Object.fromEntries(SHIPPING_FIELDS.map((f) => [f.key, view.state?.values?.[block(f.key)]?.[INPUT]?.value ?? ""]));
  return { giftId, input };
}

/** "Confirm shipping address": opens the modal now (the trigger id lasts 3 seconds). */
export async function openDirectGiftAddress(deps: SlackHandlerDeps, input: { slackUserId: string; triggerId: string; giftId: string }): Promise<unknown> {
  if (!input.triggerId) return;
  const [me, gift] = await Promise.all([ensurePeople(deps, [input.slackUserId]).then((m) => m.get(input.slackUserId)), deps.store.getDirectGift(input.giftId)]);
  if (!gift || !me?.id || gift.personId !== me.id) return deps.slack.openView(input.triggerId, notice(NOT_YOUR_GIFT_TEXT));
  if (gift.status !== "awaiting_address" && gift.status !== "to_order") return deps.slack.openView(input.triggerId, notice(ADDRESS_ALREADY_SET_TEXT));
  return deps.slack.openView(input.triggerId, addressModal(gift.id, gift.prizeName, gift.shipping));
}

/** The modal's submit: checked like the checkout's address, then saved for the gift's own person only. */
export async function submitDirectGiftAddress(deps: SlackHandlerDeps, slackUserId: string, view: AddressView): Promise<Response> {
  const { giftId, input } = readAddressView(view);
  const parsed = parseShipping(input);
  if (!parsed.ok) {
    const field = /phone/i.test(parsed.message)
      ? SHIPPING_FIELDS.find((f) => f.key === "phone")!
      : (SHIPPING_FIELDS.find((f) => parsed.message.startsWith(f.label.replace(/ \(.*\)$/, ""))) ?? SHIPPING_FIELDS[0]);
    return Response.json({ response_action: "errors", errors: { [block(field.key)]: parsed.message } });
  }
  const me = (await ensurePeople(deps, [slackUserId])).get(slackUserId);
  if (!giftId || !me?.id) return slackJson({ response_action: "update", view: notice(NOT_YOUR_GIFT_TEXT) });
  try {
    const done = await deps.store.confirmDirectGiftAddress({ giftId, personId: me.id, shipping: parsed.address });
    return slackJson({ response_action: "update", view: notice(done.confirmed ? ADDRESS_CONFIRMED_TEXT : ADDRESS_ALREADY_SET_TEXT) });
  } catch (error) {
    if (error instanceof PointsRuleError) return slackJson({ response_action: "update", view: notice(escapeMrkdwn(error.message)) });
    throw error;
  }
}

/** DM the recipient (no-op without a Slack id). Errors are the caller's to log. */
export async function dmDirectGift(slack: SlackClient, recipient: Pick<Person, "slackUserId"> | null, message: { text: string; blocks: Block[] } | null): Promise<boolean> {
  if (!message || !recipient?.slackUserId) return false;
  await slack.postMessage({ channel: recipient.slackUserId, ...message });
  return true;
}

/** Where admins see it (for links in admin messages). */
export const directGiftsLink = () => appLink("/admin/rewards/direct-gifts");
