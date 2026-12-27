/**
 * Direct gifts in Slack: the recipient's DM with "Confirm shipping address", the address modal and its
 * review step, with the checkout's fields, checks and saved address. (The DMs as it moves are
 * sendOrderDm()'s, src/lib/redemptions/order-dm.ts.) A submit is
 * accepted only from the person the gift is for (the Slack user, verified by the signature, is
 * matched to the gift's person on the server; the database checks the same).
 */
import { appLink } from "@/lib/config";
import {
  ADDRESS_TYPE_LABELS,
  addressLines,
  DELIVERY_LABELS,
  DELIVERY_MAX,
  deliveryInput,
  detailsOf,
  emptyDelivery,
  FORMAT_ONLY_TEXT,
  formatPhone,
  instructionsText,
  readDeliveryInput,
  sameDelivery,
  unitText,
  type DeliveryField,
  type DeliveryInput,
} from "@/lib/address/delivery";
import { lastShipping } from "@/lib/address/last-order";
import { confirmDelivery, personReviewer, reviewDelivery, type DeliveryReview } from "@/lib/address/review";
import { US_STATES } from "@/lib/address/zip";
import type { AddressType, DeliveryDetails, DirectGift, Person } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { PointsRuleError } from "@/lib/data/store";
import { plainText, slackJson } from "./blockkit";
import type { Block, SlackClient } from "./client";
import type { SlackHandlerDeps } from "./handlers";
import { DIRECT_GIFT_ADDRESS_ACTION_ID, DIRECT_GIFT_ADDRESS_CALLBACK_ID, DIRECT_GIFT_REVIEW_CALLBACK_ID } from "./ids";
import { escapeMrkdwn } from "./mrkdwn";

const INPUT = "value";
const block = (key: string) => `address_${key}`;
const MODAL_TITLE = "Shipping address";
const SLACK_GOOGLE_TIMEOUT_MS = 1_400;

export const ADDRESS_CONFIRMED_TEXT = "Thanks! We'll order it and DM you the tracking when it ships.";
export const NOT_YOUR_GIFT_TEXT = "This gift is for someone else, so you can't confirm its address.";
export const ADDRESS_ALREADY_SET_TEXT = "Someone is already ordering it or it's on its way, so the address can't change here. Ask an admin if it needs to.";

function notice(text: string): Block {
  return { type: "modal", title: plainText(MODAL_TITLE, 24), close: plainText("Close"), blocks: [{ type: "section", text: { type: "mrkdwn", text } }] };
}

/** A notice that ends it: closing it closes the address step under it too. */
const done = (text: string): Block => ({ ...notice(text), clear_on_close: true });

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

type Element = Record<string, unknown>;
const option = (text: string, value: string) => ({ text: plainText(text, 75), value });

/** The address modal, filled in from what we have (`prefill`). Checked on submit, then reviewed in a second step. */
export function addressModal(giftId: string, prizeName: string, prefill: DeliveryInput): Block {
  const input = (f: DeliveryField, element: Element, options: { optional?: boolean; hint?: string } = {}): Block => ({
    type: "input",
    block_id: block(f),
    optional: options.optional ?? false,
    label: plainText(DELIVERY_LABELS[f].replace(/ \(optional\)$/, ""), 2000),
    element: { action_id: INPUT, ...element },
    ...(options.hint ? { hint: plainText(options.hint, 2000) } : {}),
  });
  const text = (f: keyof typeof DELIVERY_MAX, options: { optional?: boolean; hint?: string } = {}) =>
    input(f, { type: "plain_text_input", max_length: DELIVERY_MAX[f], ...(prefill[f] ? { initial_value: prefill[f].slice(0, DELIVERY_MAX[f]) } : {}) }, options);
  const pick = (f: "region" | "addressType", choices: { text: string; value: string }[]) => {
    const chosen = choices.find((c) => c.value === prefill[f]);
    return input(f, {
      type: "static_select",
      placeholder: plainText("Pick one", 150),
      options: choices.map((c) => option(c.text, c.value)),
      ...(chosen ? { initial_option: option(chosen.text, chosen.value) } : {}),
    });
  };
  const noUnit = option(DELIVERY_LABELS.noUnit, "on");
  return {
    type: "modal",
    callback_id: DIRECT_GIFT_ADDRESS_CALLBACK_ID,
    private_metadata: JSON.stringify({ giftId }),
    title: plainText(MODAL_TITLE, 24),
    submit: plainText("Review address"),
    close: plainText("Cancel"),
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `Where should we ship *${escapeMrkdwn(prizeName)}*? Gifts ship to United States addresses.` } },
      text("name"),
      text("phone"),
      text("line1"),
      text("line2", { optional: true }),
      input("noUnit", { type: "checkboxes", options: [noUnit], ...(prefill.noUnit ? { initial_options: [noUnit] } : {}) }, { optional: true }),
      text("city"),
      pick("region", US_STATES.map((s) => ({ text: s.name, value: s.code }))),
      text("postalCode", { hint: "12345 or 12345-6789" }),
      pick("addressType", (Object.keys(ADDRESS_TYPE_LABELS) as AddressType[]).map((t) => ({ text: ADDRESS_TYPE_LABELS[t], value: t }))),
      text("businessHours", { optional: true, hint: "Needed for a business, like Mon–Fri 9–5." }),
      text("leaveAt", { hint: "Front door, mailroom, with the doorman…" }),
      text("gateCode", { optional: true }),
    ],
  };
}

type FieldState = { value?: string | null; selected_option?: { value?: string } | null; selected_options?: { value?: string }[] | null };
export interface AddressView {
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, FieldState>> };
}
export type ReviewView = AddressView;

export function readAddressView(view: AddressView): { giftId: string | null; input: DeliveryInput } {
  const field = (f: DeliveryField): string => {
    const state = view.state?.values?.[block(f)]?.[INPUT];
    return state?.value ?? state?.selected_option?.value ?? state?.selected_options?.[0]?.value ?? "";
  };
  return { giftId: readMeta(view).giftId, input: readDeliveryInput(field) };
}

/**
 * The review step's own data: which gift, which review, and the details it showed (so "Confirm" sends
 * exactly those; they're checked against the review's record again). Only ever in the person's own modal.
 */
interface ReviewMeta {
  giftId: string | null;
  checkId?: string;
  entered?: DeliveryInput;
  suggested?: DeliveryInput | null;
}

function readMeta(view: AddressView): ReviewMeta {
  try {
    const meta = JSON.parse(view.private_metadata || "") as Record<string, unknown>;
    const id = (v: unknown) => (typeof v === "string" && v.length <= 64 ? v : null);
    // `base`: what a field left out means (the suggested version carries only what differs).
    const details = (v: unknown, base: DeliveryInput | null) => {
      if (typeof v !== "object" || v === null) return null;
      const sent = v as Record<string, unknown>;
      return readDeliveryInput((f) => (typeof sent[f] === "string" ? sent[f] : base?.[f]));
    };
    const entered = details(meta.entered, null);
    return {
      giftId: id(meta.giftId),
      checkId: id(meta.checkId) ?? undefined,
      ...(entered ? { entered, suggested: details(meta.suggested, entered) } : {}),
    };
  } catch {
    return { giftId: null };
  }
}

/** "Confirm shipping address": opens the modal now (the trigger id lasts 3 seconds). */
export async function openDirectGiftAddress(deps: SlackHandlerDeps, input: { slackUserId: string; triggerId: string; giftId: string }): Promise<unknown> {
  if (!input.triggerId) return;
  const [me, gift, claims] = await Promise.all([
    ensurePeople(deps, [input.slackUserId]).then((m) => m.get(input.slackUserId)),
    deps.store.getDirectGift(input.giftId),
    deps.store.listOrderClaims({ redemptionIds: [], directGiftIds: [input.giftId] }),
  ]);
  if (!gift || !me?.id || gift.personId !== me.id) return deps.slack.openView(input.triggerId, notice(NOT_YOUR_GIFT_TEXT));
  if ((gift.status !== "awaiting_address" && gift.status !== "to_order") || claims.length > 0) return deps.slack.openView(input.triggerId, notice(ADDRESS_ALREADY_SET_TEXT));
  // What this gift has, else their own saved address, else their last order's.
  const [saved, last] = gift.shipping ? [null, null] : await Promise.all([deps.store.getSavedAddress(me.id), lastShipping(deps.store, me.id)]);
  const known = gift.shipping ?? saved?.delivery ?? last;
  return deps.slack.openView(input.triggerId, addressModal(gift.id, gift.prizeName, known ? deliveryInput(known) : emptyDelivery(me.realName ?? me.displayName)));
}

const summary = (d: DeliveryDetails, instructions: boolean) =>
  escapeMrkdwn([`*${d.name}*`, ...addressLines(d), formatPhone(d.phone), ...(instructions ? ["", ...(d.line2 ? [] : [unitText(d)]), instructionsText(d)] : [])].join("\n"));

/** The second step: exactly what will be saved, Google's version when it differs, and the saved address. */
export function reviewModal(giftId: string, review: DeliveryReview, saved: DeliveryDetails | null): Block {
  const { entered, suggested, enteredStatus } = review;
  const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text: text.slice(0, 3000) } });
  const blocks: Block[] = [];
  const mustConfirm = enteredStatus === "unconfirmed";
  if (enteredStatus === "format_only") blocks.push(section(`:information_source: ${FORMAT_ONLY_TEXT}. Check every line: we can't tell if this street address exists.`));
  blocks.push(section(summary(entered, true)));
  if (suggested) {
    blocks.push({ type: "divider" }, section(`*Suggested address*\n${summary(suggested, false)}`), {
      type: "input",
      block_id: "review_pick",
      label: plainText("Which address should we use?"),
      element: {
        type: "radio_buttons",
        action_id: INPUT,
        options: [option("The suggested address", "suggested"), option("The address I typed", "entered")],
        initial_option: option("The suggested address", "suggested"),
      },
    });
  }
  if (mustConfirm) {
    blocks.push(
      section(
        review.missingUnit
          ? ":warning: This building seems to have apartments or units. Go back and add yours, or say the address is right as it is."
          : ":warning: The address you typed couldn't be confirmed. Go back and fix it, or say that it's right.",
      ),
      {
        type: "input",
        block_id: "review_mine",
        optional: suggested !== null,
        label: plainText("Your address"),
        element: { type: "checkboxes", action_id: INPUT, options: [option("The address I typed is right. Use it as it is.", "on")] },
      },
    );
  }
  if (enteredStatus !== "format_only") blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "Google Maps" }] });
  if (!saved) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "We'll save these details to your Kudos account for your next gift." }] });
  else if (!sameDelivery(entered, saved) || (suggested && !sameDelivery(suggested, saved))) {
    blocks.push({
      type: "input",
      block_id: "review_save",
      optional: true,
      label: plainText("Saved address"),
      element: { type: "checkboxes", action_id: INPUT, options: [option("Update my saved address with these details", "on")] },
    });
  }
  const typed = deliveryInput(entered);
  const theirs = suggested ? deliveryInput(suggested) : null;
  return {
    type: "modal",
    callback_id: DIRECT_GIFT_REVIEW_CALLBACK_ID,
    // Google's version as only what differs, so both fit in Slack's 3,000 characters.
    private_metadata: JSON.stringify({
      giftId,
      checkId: review.checkId,
      entered: typed,
      ...(theirs ? { suggested: Object.fromEntries(Object.entries(theirs).filter(([f, v]) => typed[f as DeliveryField] !== v)) } : {}),
    }),
    title: plainText("Review the address", 24),
    submit: plainText("Confirm address"),
    close: plainText("Back"),
    blocks,
  };
}

/** The modal's submit: checked like the checkout's address (bad fields say why), then shown for review. Nothing is saved yet. */
export async function submitDirectGiftAddress(deps: SlackHandlerDeps, slackUserId: string, view: AddressView): Promise<Response> {
  const { giftId, input } = readAddressView(view);
  const [me, gift] = await Promise.all([ensurePeople(deps, [slackUserId]).then((m) => m.get(slackUserId)), giftId ? deps.store.getDirectGift(giftId) : Promise.resolve(null)]);
  if (!giftId || !me?.id || gift?.personId !== me.id) return slackJson({ response_action: "update", view: notice(NOT_YOUR_GIFT_TEXT) });
  // Slack waits 3 seconds for the whole answer, so Google gets less time here than on the site.
  const [reviewed, saved] = await Promise.all([
    reviewDelivery(deps.store, personReviewer(me.id), input, { timeoutMs: SLACK_GOOGLE_TIMEOUT_MS }),
    deps.store.getSavedAddress(me.id),
  ]);
  if (!reviewed.ok) {
    return Response.json({ response_action: "errors", errors: Object.fromEntries(Object.entries(reviewed.errors).map(([f, message]) => [block(f), message])) });
  }
  const next = reviewModal(giftId, reviewed.review, saved ? detailsOf(saved.delivery) : null);
  if ((next.private_metadata as string).length > 3000) return Response.json({ response_action: "errors", errors: { [block("leaveAt")]: "These details are too long for Slack. Shorten them a little." } });
  return slackJson({ response_action: "push", view: next });
}

/** The review's submit: saves exactly what it showed, for the gift's own person only. */
export async function confirmDirectGiftAddress(deps: SlackHandlerDeps, slackUserId: string, view: ReviewView): Promise<Response> {
  const meta = readMeta(view);
  const value = (id: string) => {
    const state = view.state?.values?.[id]?.[INPUT];
    return state?.selected_option?.value ?? state?.selected_options?.[0]?.value ?? null;
  };
  const me = (await ensurePeople(deps, [slackUserId])).get(slackUserId);
  if (!meta.giftId || !meta.checkId || !meta.entered || !me?.id) return slackJson({ response_action: "update", view: done(NOT_YOUR_GIFT_TEXT) });
  const input = value("review_pick") === "suggested" && meta.suggested ? meta.suggested : meta.entered;
  try {
    const confirmed = await confirmDelivery(deps.store, personReviewer(me.id), meta.checkId, input);
    if (!confirmed.ok) return slackJson({ response_action: "update", view: notice(escapeMrkdwn(confirmed.message)) });
    if (confirmed.delivery.validation === "unconfirmed" && value("review_mine") !== "on") {
      return Response.json({ response_action: "errors", errors: { review_mine: "Tick that your address is right, or go back and change it." } });
    }
    const saved = await deps.store.confirmGiftDelivery({ giftId: meta.giftId, personId: me.id, delivery: confirmed.delivery, saveAddress: value("review_save") === "on" });
    return slackJson({ response_action: "update", view: done(saved.confirmed ? ADDRESS_CONFIRMED_TEXT : ADDRESS_ALREADY_SET_TEXT) });
  } catch (error) {
    if (error instanceof PointsRuleError) return slackJson({ response_action: "update", view: done(escapeMrkdwn(error.message)) });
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
