/**
 * Slack messages about redemptions:
 *
 * - the requester's DM on every status change ("We got your request" with a Cancel button while
 *   it waits; a declined or cancelled one offers "Redeem another reward");
 * - the message for every new request to everyone who handles requests (owners, admins, super
 *   admins and rewards managers: listRequestHandlers()), except the requester and anyone who turned
 *   that channel off (Admin → Overview → Request notifications): a Slack DM, and an email when
 *   email is set up (src/lib/email); plus the fulfillment channel's notice when one is set. The Slack
 *   ones have Approve / Decline (return points) while it waits and an "Open the request" link
 *   button. Every Slack one is remembered (redemption_admin_messages) and redrawn with chat.update
 *   once someone acts, so everyone sees who handled it and when (refreshAdminMessages()). The
 *   hourly reminder (reminders.ts) sends the same, once per request and stage.
 *
 * Failures are collected, not thrown, so a Slack hiccup never undoes a saved redemption.
 * Gift-card codes appear only in the requester's own DM, never in admin messages or logs.
 */
import { trackingText } from "@/lib/premium/queue";
import { isOwner, ownersFrom, type OwnerEmails } from "@/lib/auth/allowlist";
import { appLink } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import type { NotificationPrefs, Person, PersonGiving, Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { isSendableAddress, type Mailer } from "@/lib/email/mailer";
import { requestEmail } from "@/lib/email/request-email";
import { answersText } from "@/lib/points/amounts";
import { countedRole, hasAdminRole } from "@/lib/points/giving";
import { formatUsd, pointsPhrase } from "@/lib/points/math";
import { isOneStepRedemption, MANUAL_NOTE, redeemsInOneStep } from "@/lib/points/redemptions";
import { clip } from "@/lib/slack/blockkit";
import type { Block, SlackClient } from "@/lib/slack/client";
import { APPROVE_ACTION_ID, CANCEL_ACTION_ID, DECLINE_ACTION_ID, HOME_LINK_ACTION_ID, MARK_REDEEMED_ACTION_ID, REDEEM_OPEN_ACTION_ID } from "@/lib/slack/ids";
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
 * (not a guest or a bot) who is an owner (an email in admin_allowlist: `owners`, read with
 * ownersFrom() / getOwnerEmails()) or whose counted role is admin or super admin and who has an
 * email (as roleForEmail() / is_admin() need for the site).
 */
export function isRedemptionAdmin(
  person: Pick<Person, "isActive" | "isBot" | "isGuest" | "email"> | null | undefined,
  giving: Pick<PersonGiving, "role"> | null | undefined,
  owners: OwnerEmails,
): boolean {
  if (!person || !person.isActive || person.isBot || person.isGuest) return false;
  if (isOwner(owners, person.email)) return true;
  return Boolean(person.email?.trim()) && hasAdminRole(countedRole(person, giving));
}

/** Everyone who gets request DMs: redemption admins linked to Slack. */
export async function listRedemptionAdmins(store: KudosStore): Promise<Person[]> {
  const [people, giving, owners] = await Promise.all([store.listPeople(), store.listPersonGiving(), ownersFrom(store)]);
  const byPerson = new Map(giving.map((g) => [g.personId, g]));
  return people.filter((p) => p.slackUserId && isRedemptionAdmin(p, byPerson.get(p.id), owners));
}

/** The redemption admin a (verified) Slack user id belongs to, or null for anyone else. */
export async function redemptionAdminBySlackId(store: KudosStore, slackUserId: string): Promise<Person | null> {
  if (!slackUserId) return null;
  const person = (await store.getPeopleBySlackIds([slackUserId]))[0];
  if (!person) return null;
  const [giving, owners] = await Promise.all([store.getPersonGiving(person.id), ownersFrom(store)]);
  return isRedemptionAdmin(person, giving, owners) ? person : null;
}

/**
 * Whether someone handles reward requests (gets their notifications and may approve, decline or
 * mark one redeemed from Slack): a redemption admin, or an active teammate (not a guest or a bot)
 * with an email whose counted role is rewards manager (as is_rewards_manager() needs for the site).
 * Only for requests: challenge claims, QR notes and the low balance alert stay with
 * isRedemptionAdmin().
 */
export function isRequestHandler(
  person: Pick<Person, "isActive" | "isBot" | "isGuest" | "email"> | null | undefined,
  giving: Pick<PersonGiving, "role"> | null | undefined,
  owners: OwnerEmails,
): boolean {
  if (isRedemptionAdmin(person, giving, owners)) return true;
  if (!person || !person.isActive || person.isBot || person.isGuest) return false;
  return Boolean(person.email?.trim()) && countedRole(person, giving) === "rewards_manager";
}

/** Everyone who handles requests (Slack-linked or not: email reaches people Slack doesn't). */
export async function listRequestHandlers(store: KudosStore): Promise<Person[]> {
  const [people, giving, owners] = await Promise.all([store.listPeople(), store.listPersonGiving(), ownersFrom(store)]);
  const byPerson = new Map(giving.map((g) => [g.personId, g]));
  return people.filter((p) => isRequestHandler(p, byPerson.get(p.id), owners));
}

/** The request handler a (verified) Slack user id belongs to, or null for anyone else. */
export async function requestHandlerBySlackId(store: KudosStore, slackUserId: string): Promise<Person | null> {
  if (!slackUserId) return null;
  const person = (await store.getPeopleBySlackIds([slackUserId]))[0];
  if (!person) return null;
  const [giving, owners] = await Promise.all([store.getPersonGiving(person.id), ownersFrom(store)]);
  return isRequestHandler(person, giving, owners) ? person : null;
}

export interface RequestRecipients {
  /** Slack DMs: Slack-linked handlers who left Slack on. */
  slack: Person[];
  /** Emails: handlers with a sendable email who left email on. */
  email: Person[];
}

/**
 * Who hears about a request (pure): the request's handlers minus its requester, then per channel
 * minus whoever turned it off (no saved settings = both on).
 */
export function requestRecipients(handlers: readonly Person[], prefs: ReadonlyMap<string, Pick<NotificationPrefs, "requestSlack" | "requestEmail">>, requesterId: string): RequestRecipients {
  const others = handlers.filter((p) => p.id !== requesterId);
  return {
    slack: others.filter((p) => p.slackUserId && prefs.get(p.id)?.requestSlack !== false),
    email: others.filter((p) => isSendableAddress(p.email?.trim()) && prefs.get(p.id)?.requestEmail !== false),
  };
}

/** Saved notification settings by person; a failed read is "everyone on" (a notice too many beats none). */
async function prefsByPerson(store: KudosStore, errors: string[]): Promise<Map<string, NotificationPrefs>> {
  try {
    return new Map((await store.listNotificationPrefs()).map((p) => [p.personId, p]));
  } catch (error) {
    errors.push(`notification settings: ${error instanceof Error ? error.name : typeof error}`);
    return new Map();
  }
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
  /** A reminder: the hours it has waited (a line above the summary). */
  reminderHours?: number | null;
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
  const reminder =
    typeof ctx.reminderHours === "number" && ctx.reminderHours > 0 ? `:alarm_clock: *Reminder:* this request has waited more than ${ctx.reminderHours} hours and still needs action.` : null;
  const blocks: Block[] = [
    ...(reminder ? [{ type: "section", text: { type: "mrkdwn", text: reminder } }] : []),
    { type: "section", text: { type: "mrkdwn", text: headline } },
  ];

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
  const elements: Block[] = [];
  // A reminder isn't remembered or redrawn (the first DM is), so it carries no buttons that could go
  // stale: only "Open the request".
  if (!reminder && r.status === "requested") {
    elements.push(
      button("Approve", APPROVE_ACTION_ID, r.id, "primary"),
      button(
        "Decline (return points)",
        DECLINE_ACTION_ID,
        r.id,
        "danger",
        confirmDialog("Decline this request?", `The ${pointsPhrase(r.points)} go back to them${r.stockReserved ? " and the item goes back in stock" : ""}.`, "Decline", "Not yet"),
      ),
    );
  } else if (!reminder && r.status === "approved" && oneStep && r.provider === "manual") {
    elements.push(button("Mark redeemed", MARK_REDEEMED_ACTION_ID, r.id, "primary"));
  }
  // "Open the request": a link button (Slack opens the page; the click is only acknowledged).
  const request = appLink(`/admin/redemptions/${r.id}`);
  if (request) elements.push({ type: "button", text: { type: "plain_text", text: "Open the request", emoji: true }, action_id: `${HOME_LINK_ACTION_ID}_request`, url: request });
  if (elements.length > 0) blocks.push({ type: "actions", block_id: "admin_actions", elements });
  if (!request) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "Review it in Kudos admin → Requests" }] });

  const plainStatus = status.length > 0 ? ` ${status[0]!.replace(/<!date\^[^|]*\|([^>]*)>/g, "$1")}` : "";
  return { text: `${reminder ? "Reminder: " : ""}${headline}${plainStatus}`.replace(/\*/g, ""), blocks };
}

/** The first message admins get for a new request (kept for the older name). */
export function newRequestNotice(r: Redemption, requester: Person, note: string | null = null): { text: string; blocks: Block[] } {
  return adminRequestMessage(r, { requester, note });
}

export interface PostToAdminsOptions {
  note?: string | null;
  balanceUsd?: number | null;
  /** A reminder (reminders.ts): the hours it has waited. */
  reminderHours?: number | null;
}

/** Slack (may be missing: email still goes) and the mailer (null or missing: no email). */
export interface RequestNoticeDeps {
  store: KudosStore;
  slack: SlackClient | null;
  mailer?: Mailer | null;
}

export interface RequestNoticeResult extends NotifyResult {
  /** Emails accepted by the mailer (log mode counts too). */
  emailed: number;
}

/**
 * Tell everyone who handles requests about one (a new request, or a reminder): a Slack DM to each
 * handler who's linked to Slack and left Slack on, the fulfillment channel when set (new requests
 * only), and an email to each who left email on (when there's a mailer). Never the requester.
 * Every Slack message posted is remembered so refreshAdminMessages() can update it. Failures are
 * collected (ids and error names), never thrown.
 */
export async function notifyRequestHandlers(deps: RequestNoticeDeps, r: Redemption, options: PostToAdminsOptions = {}): Promise<RequestNoticeResult> {
  const result: RequestNoticeResult = { sent: 0, emailed: 0, errors: [] };
  const [settings, requester, handlers, prize] = await Promise.all([
    deps.store.getSettings(),
    deps.store.getPerson(r.personId),
    listRequestHandlers(deps.store),
    deps.store.getPrize(r.prizeId),
  ]);
  if (!requester) return { ...result, errors: ["requester not found"] };
  const recipients = requestRecipients(handlers, await prefsByPerson(deps.store, result.errors), r.personId);
  const reminderHours = options.reminderHours ?? null;

  if (deps.slack) {
    const message = adminRequestMessage(r, { requester, prize, note: options.note ?? null, balanceUsd: options.balanceUsd ?? null, reminderHours });
    const channel = !reminderHours && settings.fulfillmentChannelId ? [settings.fulfillmentChannelId] : [];
    const targets = [...new Set([...recipients.slack.map((p) => p.slackUserId!), ...channel])];
    if (targets.length === 0 && !reminderHours) result.errors.push("no fulfillment channel set and nobody who handles requests gets Slack DMs");
    for (const target of targets) {
      try {
        const posted = await deps.slack.postMessage({ channel: target, ...message });
        result.sent += 1;
        // A reminder has no buttons to keep current, so only the first message is remembered.
        if (reminderHours) continue;
        try {
          await deps.store.saveAdminMessage({ redemptionId: r.id, channel: posted.channel, ts: posted.ts });
        } catch (error) {
          result.errors.push(`remember ${target}: ${errorText(error)}`);
        }
      } catch (error) {
        result.errors.push(`post ${target}: ${errorText(error)}`);
      }
    }
  }

  if (deps.mailer) {
    const email = requestEmail(r, { requester, reminderHours, note: options.note ?? null });
    const kind = reminderHours ? `reminder-${r.status}` : "new";
    const mailer = deps.mailer;
    // Together, so a slow mail service costs one timeout, not one per person (the mailer spaces the
    // requests to Resend's rate limit and retries a 429 once).
    const sent = await Promise.allSettled(
      recipients.email.map((person) => mailer.send({ ...email, to: person.email!.trim(), idempotencyKey: `kudos-request-${kind}-${r.id}-${person.id}` })),
    );
    sent.forEach((outcome, i) => {
      if (outcome.status === "fulfilled") result.emailed += 1;
      // The person's id only: never the address.
      else result.errors.push(`email ${recipients.email[i]!.id}: ${outcome.reason instanceof Error ? outcome.reason.message : typeof outcome.reason}`);
    });
  }

  // Someone may have acted while these were going out (an earlier admin's DM was already live):
  // redraw them all as it is now, so no message keeps buttons for a request that's been handled.
  if (deps.slack) {
    const now = await deps.store.getRedemption(r.id);
    if (now && now.status !== r.status) {
      const refreshed = await refreshAdminMessages({ store: deps.store, slack: deps.slack }, r.id);
      result.errors.push(...refreshed.errors);
    }
  }
  return result;
}

/**
 * Tell the request handlers about a new request in Slack (and by email with a mailer); see
 * notifyRequestHandlers(). Kept for the older name and signature.
 */
export async function notifyAdminsOfRequest(
  deps: NotifyDeps & { mailer?: Mailer | null },
  r: Redemption,
  noteOrOptions: string | null | PostToAdminsOptions = null,
): Promise<NotifyResult> {
  const options: PostToAdminsOptions = typeof noteOrOptions === "string" || noteOrOptions === null ? { note: noteOrOptions } : noteOrOptions;
  const { sent, errors } = await notifyRequestHandlers(deps, r, options);
  return { sent, errors };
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
