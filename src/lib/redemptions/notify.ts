/**
 * Slack messages about redemptions:
 *
 * - the requester's DM on every status change ("We got your request" with a Cancel button while
 *   it waits; a declined or cancelled one offers "Redeem another reward");
 * - the admins' message for every new request: a DM to each redemption admin (owners, admins and
 *   super admins in Slack: listRedemptionAdmins()), and the fulfillment channel's notice when one
 *   is set, with Approve / Decline (return points) buttons while it waits. Every one of them is
 *   remembered (redemption_admin_messages) and redrawn with chat.update once someone acts, so all
 *   admins see who handled it and when (refreshAdminMessages()).
 *
 * Failures are collected, not thrown, so a Slack hiccup never undoes a saved redemption.
 * Gift-card codes appear only in the requester's own DM, never in admin messages or logs.
 */
import { trackingText } from "@/lib/premium/queue";
import { isAdminEmail } from "@/lib/auth/allowlist";
import { appLink } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import type { Person, PersonGiving, Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { answersText } from "@/lib/points/amounts";
import { countedRole, hasAdminRole } from "@/lib/points/giving";
import { formatUsd, pointsPhrase } from "@/lib/points/math";
import { isOneStepRedemption, MANUAL_NOTE, redeemsInOneStep } from "@/lib/points/redemptions";
import { clip } from "@/lib/slack/blockkit";
import type { Block, SlackClient } from "@/lib/slack/client";
import { APPROVE_ACTION_ID, CANCEL_ACTION_ID, DECLINE_ACTION_ID, MARK_REDEEMED_ACTION_ID, REDEEM_OPEN_ACTION_ID } from "@/lib/slack/ids";
import { escapeMrkdwn, mention } from "@/lib/slack/mrkdwn";

export interface NotifyDeps {
  store: KudosStore;
  slack: SlackClient;
}

export interface NotifyResult {
  sent: number;
  errors: string[];
}

/** Recorded as the actor when a request is approved on its own (approval modes). */
export const AUTO_APPROVER = "auto-approve";
/** The actor saved when the requester cancels (kudos_cancel_redemption*). */
export const REQUESTER_ACTOR = "requester";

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

/** Slack shows each reader the time in their own zone; the fallback is UTC. */
export function slackDate(at: Date, format = "{date_short_pretty} at {time}"): string {
  const fallback = `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  return `<!date^${Math.floor(at.getTime() / 1000)}^${format}|${fallback}>`;
}

/** A button; `value` is left out when there's nothing to carry (Slack refuses an empty one). */
function button(text: string, actionId: string, value: string | null, style?: "primary" | "danger", confirm?: Block): Block {
  return {
    type: "button",
    text: { type: "plain_text", text, emoji: true },
    action_id: actionId,
    ...(value ? { value } : {}),
    ...(style ? { style } : {}),
    ...(confirm ? { confirm } : {}),
  };
}

function confirmDialog(title: string, text: string, confirm: string, deny: string): Block {
  return {
    title: { type: "plain_text", text: title },
    text: { type: "mrkdwn", text },
    confirm: { type: "plain_text", text: confirm },
    deny: { type: "plain_text", text: deny },
    style: "danger",
  };
}

/** Escaped text cut to a section's 3,000 characters, without leaving half an `&amp;` at the end. */
function sectionText(escaped: string): string {
  return escaped.length <= 3000 ? escaped : clip(escaped, 3000).replace(/&[a-z]{0,4}$/, "");
}

/** "Redeem another reward": opens the Slack redeem modal with nothing picked (no value). */
export function redeemAnotherButton(): Block {
  return button("Redeem another reward", REDEEM_OPEN_ACTION_ID, null, "primary");
}

// ---------------------------------------------------------------------------
// The requester's DMs
// ---------------------------------------------------------------------------

export interface StatusDmOptions {
  /** Add "Cancel request" (while it waits for an admin). */
  cancellable?: boolean;
}

/** The DM a requester gets when their redemption moves to `r.status`. */
export function statusDm(r: Redemption, giftCardCode: string | null, options: StatusDmOptions = {}): { text: string; blocks: Block[] } {
  const item = itemName(r);
  // A custom prize or donation is marked redeemed in one step (no "ordered" message on the way).
  const oneStep = isOneStepRedemption(r);
  const lines: Record<Exclude<RedemptionStatus, "requested">, string> = {
    approved: oneStep
      ? `:white_check_mark: Your request for ${item} was approved. An admin will be in touch to hand it over; your ${pointsPhrase(r.points)} stay on hold until it's redeemed.`
      : `:white_check_mark: Your request for ${item} was approved. Your ${pointsPhrase(r.points)} stay on hold until it's ordered.`,
    declined: `:leftwards_arrow_with_hook: Your request for ${item} was declined. Your ${pointsPhrase(r.points)} are back in your balance.`,
    cancelled: `:leftwards_arrow_with_hook: You cancelled your request for ${item}. Your ${pointsPhrase(r.points)} are back in your balance.`,
    ordered: `:package: ${item} has been ordered. ${pointsPhrase(r.points)} are now spent.`,
    shipped: giftCardCode
      ? `:gift: Your ${item} is ready!`
      : `:truck: ${item} is on its way!`,
    delivered: oneStep ? `:tada: ${item} is redeemed. ${pointsPhrase(r.points)} spent. Enjoy!` : `:tada: ${item} was delivered. Enjoy!`,
  };
  const headline =
    r.status === "requested"
      ? `:inbox_tray: We got your request for ${item}. ${pointsPhrase(r.points)} are on hold while an admin takes a look.`
      : lines[r.status];
  const blocks: Block[] = [{ type: "section", text: { type: "mrkdwn", text: headline } }];

  const answers = answersText(r.answers);
  if (answers && r.status === "requested") blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: escapeMrkdwn(answers) }] });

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
    const tracking = trackingText(r);
    if (tracking) blocks.push({ type: "section", text: { type: "mrkdwn", text: sectionText(`*Tracking:* ${escapeMrkdwn(tracking)}`) } });
    if (r.trackingUrl) blocks.push({ type: "section", text: { type: "mrkdwn", text: `:link: <${r.trackingUrl}|Track your package>` } });
  }
  if (r.status === "declined" && r.adminNote) {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: sectionText(`*Note from the team:* ${escapeMrkdwn(r.adminNote)}`) } });
  }
  if (r.status === "requested" && options.cancellable) {
    blocks.push({
      type: "actions",
      block_id: "requester_actions",
      elements: [
        button(
          "Cancel request",
          CANCEL_ACTION_ID,
          r.id,
          undefined,
          confirmDialog("Cancel this request?", `Your ${pointsPhrase(r.points)} go back to your balance.`, "Cancel request", "Keep it"),
        ),
      ],
    });
  }
  if (r.status === "declined" || r.status === "cancelled") {
    blocks.push({ type: "actions", block_id: "requester_actions", elements: [redeemAnotherButton()] });
  }
  const details = link(appLink(`/redemptions/${r.id}`), "See your request");
  if (details) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: details }] });

  // The notification text (shown in Slack's alerts) never contains the code.
  return { text: headline, blocks };
}

/** DM the requester about their redemption's current status (no-op if they have no Slack id). */
export async function notifyRequester(deps: NotifyDeps, r: Redemption, options: StatusDmOptions = {}): Promise<NotifyResult> {
  const result: NotifyResult = { sent: 0, errors: [] };
  const person = await deps.store.getPerson(r.personId);
  if (!person?.slackUserId) return result;
  try {
    // Send the code once: when it's shipped, or on delivery if it skipped the shipped step.
    const sendsCode = r.status === "shipped" || (r.status === "delivered" && !r.shippedAt);
    const code = sendsCode ? await deps.store.getGiftCardCode(r.id) : null;
    await deps.slack.postMessage({ channel: person.slackUserId, ...statusDm(r, code, options) });
    result.sent += 1;
  } catch (error) {
    result.errors.push(`dm ${person.slackUserId}: ${errorText(error)}`);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Who handles requests
// ---------------------------------------------------------------------------

/**
 * Whether someone may approve, decline or mark a request redeemed from Slack: an active teammate
 * (not a guest or a bot) who is an owner (allowlisted email) or whose counted role is admin or
 * super admin and who has an email (as roleForEmail() / is_admin() need for the site).
 */
export function isRedemptionAdmin(
  person: Pick<Person, "isActive" | "isBot" | "isGuest" | "email"> | null | undefined,
  giving: Pick<PersonGiving, "role"> | null | undefined,
): boolean {
  if (!person || !person.isActive || person.isBot || person.isGuest) return false;
  if (isAdminEmail(person.email)) return true;
  return Boolean(person.email?.trim()) && hasAdminRole(countedRole(person, giving));
}

/** Everyone who gets request DMs: redemption admins linked to Slack. */
export async function listRedemptionAdmins(store: KudosStore): Promise<Person[]> {
  const [people, giving] = await Promise.all([store.listPeople(), store.listPersonGiving()]);
  const byPerson = new Map(giving.map((g) => [g.personId, g]));
  return people.filter((p) => p.slackUserId && isRedemptionAdmin(p, byPerson.get(p.id)));
}

/** The redemption admin a (verified) Slack user id belongs to, or null for anyone else. */
export async function redemptionAdminBySlackId(store: KudosStore, slackUserId: string): Promise<Person | null> {
  if (!slackUserId) return null;
  const person = (await store.getPeopleBySlackIds([slackUserId]))[0];
  if (!person) return null;
  return isRedemptionAdmin(person, await store.getPersonGiving(person.id)) ? person : null;
}

// ---------------------------------------------------------------------------
// The admins' message about a request
// ---------------------------------------------------------------------------

export interface AdminMessageContext {
  requester: Pick<Person, "slackUserId" | "displayName"> | null;
  /** Who approved, declined or cancelled it (for "by @X"). */
  decider?: Pick<Person, "slackUserId" | "displayName"> | null;
  prize?: Pick<Prize, "type"> | null;
  /** How approval modes handled it (e.g. why it wasn't approved automatically). */
  note?: string | null;
  /** The Tremendous funding balance in dollars (gift cards, Tremendous on); null = left out. */
  balanceUsd?: number | null;
}

/** "by @X", "automatically", "by the requester", or "" when nobody is recorded. */
export function deciderText(r: Pick<Redemption, "decidedBy">, decider: Pick<Person, "slackUserId" | "displayName"> | null | undefined): string {
  if (r.decidedBy === AUTO_APPROVER || r.decidedBy?.startsWith("auto-approve")) return "automatically";
  if (r.decidedBy === REQUESTER_ACTOR) return "by the requester";
  if (decider) return `by ${mention(decider)}`;
  if (r.decidedBy) return `by ${escapeMrkdwn(r.decidedBy)}`;
  return "";
}

const by = (who: string) => (who ? ` ${who}` : "");

/** Where it stands once it's no longer waiting, for the admins' message. Null while requested. */
export function adminStatusLines(r: Redemption, ctx: Pick<AdminMessageContext, "decider" | "prize">): string[] {
  const who = deciderText(r, ctx.decider);
  if (r.status === "requested") return [];
  if (r.status === "declined") {
    // Declined after it was approved (e.g. a failed order): whoever is recorded approved it.
    const declined = `*Declined*${r.approvedAt ? "" : by(who)}${r.declinedAt ? ` · ${slackDate(r.declinedAt)}` : ""}`;
    return [`:leftwards_arrow_with_hook: ${declined}. The points went back to them.`];
  }
  if (r.status === "cancelled") {
    return [`:leftwards_arrow_with_hook: *Cancelled by the requester*${r.cancelledAt ? ` · ${slackDate(r.cancelledAt)}` : ""}. The points went back to them.`];
  }
  const lines = [`:white_check_mark: *Approved*${by(who)}${r.approvedAt ? ` · ${slackDate(r.approvedAt)}` : ""}`];
  const vendor = r.provider === "tremendous" ? "Tremendous" : null;
  const oneStep = ctx.prize ? redeemsInOneStep(ctx.prize.type) : isOneStepRedemption(r);
  if (r.status === "approved") {
    if (vendor && r.providerStatus === "failed") lines.push(`:warning: The ${vendor} order didn't go through: ${escapeMrkdwn(r.providerMessage ?? "see the request")}`);
    else if (vendor && r.providerStatus === "pending") lines.push(`:hourglass_flowing_sand: Waiting in ${vendor}. Nothing is spent until it's done.`);
    else if (!vendor || r.providerStatus === null) lines.push(oneStep ? `${MANUAL_NOTE} Use *Mark redeemed* once it's handed over.` : `${MANUAL_NOTE} Order it from the request's page.`);
  } else if (r.status === "ordered") {
    lines.push(":package: Ordered. The points are spent.");
  } else if (r.status === "shipped") {
    lines.push(r.provider === "tremendous" ? ":gift: Gift card link saved; sending it to them." : ":truck: On its way.");
  } else if (r.status === "delivered") {
    lines.push(oneStep ? ":tada: Redeemed." : r.provider === "tremendous" ? ":tada: Gift card sent to them." : ":tada: Delivered.");
  }
  return lines;
}

/**
 * The admins' message about a request: who asked, for what and how many points, their answers,
 * city and country for shipping only, the gift card balance, and Approve / Decline (return
 * points) while it waits (or Mark redeemed once a hand-over prize is approved). Once it's handled,
 * a line says who did it and when.
 */
export function adminRequestMessage(r: Redemption, ctx: AdminMessageContext): { text: string; blocks: Block[] } {
  const who = ctx.requester ? mention(ctx.requester) : "someone";
  const headline = `:inbox_tray: *New prize request* from ${who}: ${itemName(r)} for ${pointsPhrase(r.points)}.`;
  const blocks: Block[] = [{ type: "section", text: { type: "mrkdwn", text: headline } }];

  const details: string[] = [];
  const answers = answersText(r.answers);
  if (answers) details.push(escapeMrkdwn(answers));
  if (r.shipping) details.push(`Ships to ${escapeMrkdwn(r.shipping.city)}, ${escapeMrkdwn(r.shipping.country)}`);
  if (typeof ctx.balanceUsd === "number" && Number.isFinite(ctx.balanceUsd)) details.push(`Gift card balance: ${formatUsd(ctx.balanceUsd)}`);
  if (details.length > 0) blocks.push({ type: "section", text: { type: "mrkdwn", text: details.join("\n") } });
  if (ctx.note) blocks.push({ type: "section", text: { type: "mrkdwn", text: sectionText(escapeMrkdwn(ctx.note)) } });

  const status = adminStatusLines(r, ctx);
  if (status.length > 0) blocks.push({ type: "section", block_id: "status", text: { type: "mrkdwn", text: status.join("\n") } });

  const oneStep = ctx.prize ? redeemsInOneStep(ctx.prize.type) : isOneStepRedemption(r);
  if (r.status === "requested") {
    blocks.push({
      type: "actions",
      block_id: "admin_actions",
      elements: [
        button("Approve", APPROVE_ACTION_ID, r.id, "primary"),
        button(
          "Decline (return points)",
          DECLINE_ACTION_ID,
          r.id,
          "danger",
          confirmDialog("Decline this request?", `The ${pointsPhrase(r.points)} go back to them${r.stockReserved ? " and the item goes back in stock" : ""}.`, "Decline", "Not yet"),
        ),
      ],
    });
  } else if (r.status === "approved" && oneStep && r.provider === "manual") {
    blocks.push({ type: "actions", block_id: "admin_actions", elements: [button("Mark redeemed", MARK_REDEEMED_ACTION_ID, r.id, "primary")] });
  }

  const request = link(appLink(`/admin/redemptions/${r.id}`), "Open the request");
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: request ?? "Review it in Kudos admin → Redemptions" }] });

  const plainStatus = status.length > 0 ? ` ${status[0]!.replace(/<!date\^[^|]*\|([^>]*)>/g, "$1")}` : "";
  return { text: `${headline}${plainStatus}`.replace(/\*/g, ""), blocks };
}

/** The first message admins get for a new request (kept for the older name). */
export function newRequestNotice(r: Redemption, requester: Person, note: string | null = null): { text: string; blocks: Block[] } {
  return adminRequestMessage(r, { requester, note });
}

export interface PostToAdminsOptions {
  note?: string | null;
  balanceUsd?: number | null;
}

/**
 * Tell the admins about a request: a DM to each redemption admin in Slack and, when set, the
 * fulfillment channel. Every message posted is remembered so refreshAdminMessages() can update it.
 */
export async function notifyAdminsOfRequest(deps: NotifyDeps, r: Redemption, noteOrOptions: string | null | PostToAdminsOptions = null): Promise<NotifyResult> {
  const options: PostToAdminsOptions = typeof noteOrOptions === "string" || noteOrOptions === null ? { note: noteOrOptions } : noteOrOptions;
  const result: NotifyResult = { sent: 0, errors: [] };
  const [settings, requester, admins, prize] = await Promise.all([
    deps.store.getSettings(),
    deps.store.getPerson(r.personId),
    listRedemptionAdmins(deps.store),
    deps.store.getPrize(r.prizeId),
  ]);
  if (!requester) return { ...result, errors: ["requester not found"] };
  const message = adminRequestMessage(r, { requester, prize, note: options.note ?? null, balanceUsd: options.balanceUsd ?? null });
  const targets = [...admins.map((p) => p.slackUserId!), ...(settings.fulfillmentChannelId ? [settings.fulfillmentChannelId] : [])];
  if (targets.length === 0) result.errors.push("no fulfillment channel set and no admin is linked to Slack");
  for (const channel of [...new Set(targets)]) {
    try {
      const posted = await deps.slack.postMessage({ channel, ...message });
      result.sent += 1;
      try {
        await deps.store.saveAdminMessage({ redemptionId: r.id, channel: posted.channel, ts: posted.ts });
      } catch (error) {
        result.errors.push(`remember ${channel}: ${errorText(error)}`);
      }
    } catch (error) {
      result.errors.push(`post ${channel}: ${errorText(error)}`);
    }
  }
  // Someone may have acted while these were going out (an earlier admin's DM was already live):
  // redraw them all as it is now, so no message keeps buttons for a request that's been handled.
  const now = await deps.store.getRedemption(r.id);
  if (now && now.status !== r.status) {
    const refreshed = await refreshAdminMessages(deps, r.id);
    result.errors.push(...refreshed.errors);
  }
  return result;
}

/**
 * Redraw every admin message about a request as it is now (buttons gone once it's handled, who
 * did it and when). Failures are collected; the database change already happened and stays.
 */
export async function refreshAdminMessages(deps: NotifyDeps, redemptionId: string): Promise<NotifyResult> {
  const result: NotifyResult = { sent: 0, errors: [] };
  const messages = await deps.store.listAdminMessages(redemptionId);
  if (messages.length === 0) return result;
  const r = await deps.store.getRedemption(redemptionId);
  if (!r) return { ...result, errors: ["redemption not found"] };
  const [requester, prize] = await Promise.all([deps.store.getPerson(r.personId), deps.store.getPrize(r.prizeId)]);
  const deciders = new Map<string, Person | null>();
  const deciderOf = async (x: Redemption) => {
    if (!x.decidedByPersonId) return null;
    if (!deciders.has(x.decidedByPersonId)) deciders.set(x.decidedByPersonId, await deps.store.getPerson(x.decidedByPersonId));
    return deciders.get(x.decidedByPersonId) ?? null;
  };
  for (const m of messages) {
    try {
      // Read right before each update, and again after it: if the request moved on while this
      // update was in flight (another redraw may have finished first), draw it again, until what's
      // shown matches the request. A slower redraw never leaves an older state showing (e.g.
      // "approved" after "gift card sent"). The cap only guards against a request that keeps
      // changing; it settles in a handful of steps.
      let drawn = "";
      for (let attempt = 0; attempt < 10; attempt++) {
        const now = (await deps.store.getRedemption(redemptionId)) ?? r;
        const message = adminRequestMessage(now, { requester, decider: await deciderOf(now), prize });
        const key = JSON.stringify(message.blocks);
        if (key === drawn) break;
        await deps.slack.updateMessage({ channel: m.channel, ts: m.ts, ...message });
        drawn = key;
      }
      result.sent += 1;
    } catch (error) {
      result.errors.push(`update ${m.channel}: ${errorText(error)}`);
    }
  }
  return result;
}

/** Plain words for a status in a reply ("approved", "cancelled by the requester"). */
export function handledText(r: Redemption, decider: Pick<Person, "slackUserId" | "displayName"> | null): string {
  const at = r.status === "declined" ? r.declinedAt : r.status === "cancelled" ? r.cancelledAt : r.approvedAt;
  const word = r.status === "declined" ? "declined" : r.status === "cancelled" ? "cancelled" : "approved";
  // Declined after it was approved: whoever is recorded approved it, so no name.
  const who = r.status === "declined" && r.approvedAt ? "" : deciderText(r, decider);
  return `Already ${word}${by(who)}${at ? ` at ${slackDate(at, "{time} on {date_short}")}` : ""}.`;
}

/** The same for the site: "Already approved by Dana Lee." (names, no Slack markup). */
export function alreadyHandledText(r: Redemption, decider: Pick<Person, "displayName" | "realName"> | null): string {
  const word = r.status === "declined" ? "declined" : r.status === "cancelled" ? "cancelled" : "approved";
  let who = "";
  if (r.status === "declined" && r.approvedAt) who = "";
  else if (r.decidedBy === REQUESTER_ACTOR) who = " by the requester";
  else if (r.decidedBy === AUTO_APPROVER || r.decidedBy?.startsWith("auto-approve")) who = " automatically";
  else if (decider) who = ` by ${decider.realName ?? decider.displayName}`;
  else if (r.decidedBy) who = ` by ${r.decidedBy}`;
  return `Already ${word}${who}.`;
}
