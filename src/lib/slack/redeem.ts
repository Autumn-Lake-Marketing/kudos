/**
 * Redeeming a prize from Slack: "Redeem" on /kudos-prizes (and "Redeem another reward" on a
 * declined or cancelled request's DM) opens a modal:
 *
 *   pick a prize → its amount (any-amount gift cards: typed, with the range as a hint), amount
 *   (fixed amounts), or questions (a size or colour) → Review: problems shown inline
 *   (response_action: errors) → a confirm view ("You'll spend N points, M left") → Place request.
 *
 * Placing it goes through the same checkout as the site (placeRedemption() →
 * kudos_request_redemption(): stock, balance, range, answers and price checked in one locked
 * transaction). The confirm view carries a one-time key, so submitting it twice makes one
 * request. Who's redeeming is the verified payload's user id, never anything in the view. Things
 * that ship to an address (apparel) are redeemed on the site, which asks for it.
 */
import { randomUUID } from "node:crypto";
import { appLink, appTimezone } from "@/lib/config";
import { PointsRuleError } from "@/lib/data/store";
import type { Person, Prize, RedemptionAnswer, RedemptionApprovalMode } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import {
  amountHint,
  amountInputValue,
  amountLabel,
  amountOverBalance,
  amountProblem,
  amountRange,
  answersText,
  checkAnswers,
  maxClaim,
  maxClaimHint,
  parseAmount,
  pointsForAmount,
  questionsOf,
  shortOfMinText,
} from "@/lib/points/amounts";
import { activeDenominations, formatDenomination, isInStock, isVisibleInShop, minCost, requiresShipping } from "@/lib/points/catalogue";
import { pointsPhrase } from "@/lib/points/math";
import { pointsSnapshot } from "@/lib/points/service";
import { approvalPlan, handleNewRequest } from "@/lib/redemptions/approvals";
import { clip, plainText, slackJson } from "./blockkit";
import type { Block } from "./client";
import type { SlackHandlerDeps } from "./handlers";
import { REDEEM_CONFIRM_CALLBACK_ID, REDEEM_MODAL_CALLBACK_ID } from "./ids";
import { escapeMrkdwn } from "./mrkdwn";
import { OUTSIDER_POINTS_TEXT, POINTS_OFF_TEXT } from "./shop";

const plain = (text: string) => plainText(text, 150);
/** A select option: `name · suffix`, the name shortened with "…" so it fits Slack's 75. */
const option = (name: string, value: string, suffix = "") => {
  const room = 75 - suffix.length;
  return { text: plainText((name.length > room ? `${clip(name, room - 1)}…` : name) + suffix, 75), value };
};
/** Slack shows at most 100 options in a select. */
const MAX_OPTIONS = 100;

export const PRIZE_BLOCK = "redeem_prize";
export const PRIZE_SELECT = "redeem_prize_select";
/**
 * A prize's own fields carry its id in their block ids: Slack keeps what was typed in a block it
 * sees again, so switching prizes must not carry one prize's answer over to another's question.
 */
export const AMOUNT_BLOCK = (prizeId: string) => `redeem_amount:${prizeId}`;
export const DENOMINATION_BLOCK = (prizeId: string) => `redeem_denomination:${prizeId}`;
export const ANSWER_BLOCK = (prizeId: string, i: number) => `redeem_answer_${i}:${prizeId}`;
const INPUT = "value";

/** Shown instead of the form for things that ship to an address. */
export const SHIPS_ON_SITE_TEXT = "This one ships to an address, so redeem it on the Kudos site.";

/** What the redeemer can pick in Slack: in the shop, in stock, not shipped. */
export function redeemablePrizes(prizes: readonly Prize[]): Prize[] {
  return prizes.filter((p) => isVisibleInShop(p) && isInStock(p) && !requiresShipping(p));
}

interface ModalContext {
  /** How requests are approved (the confirm step says what happens next). */
  approvalMode: RedemptionApprovalMode;
  prizes: Prize[];
  /** Points they can spend now. */
  available: number;
  dollarsPerPoint: number;
}

function costText(prize: Prize, dollarsPerPoint: number): string {
  const range = amountRange(prize);
  if (range) return `${amountLabel(range.minCents)}–${amountLabel(range.maxCents)}`;
  const cost = minCost(prize, dollarsPerPoint) ?? 0;
  return `${prize.type === "gift_card" && activeDenominations(prize).length > 1 ? "from " : ""}${pointsPhrase(cost)}`;
}

/** The fields for one prize: an amount, a listed amount, its questions, or just its cost. */
function prizeFields(prize: Prize, ctx: ModalContext): Block[] {
  const blocks: Block[] = [];
  if (prize.description) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: escapeMrkdwn(clip(prize.description, 280)) }] });
  const range = amountRange(prize);
  if (range) {
    // The most they can claim with their points, prefilled; too few points for the card's
    // minimum: no amount box, just how many more they need (Review says so again).
    const claim = maxClaim(range, ctx.available, ctx.dollarsPerPoint);
    if (claim && !claim.ok) {
      blocks.push({ type: "section", text: { type: "mrkdwn", text: `*${shortOfMinText(claim.pointsNeeded)}*` } });
    } else {
      blocks.push({
        type: "input",
        block_id: AMOUNT_BLOCK(prize.id),
        label: plain("Amount (USD)"),
        hint: plain(claim ? maxClaimHint(range, claim) : `${amountHint(range, ctx.dollarsPerPoint)} You'll see the points before it's placed.`),
        element: {
          type: "plain_text_input",
          action_id: INPUT,
          placeholder: plain(`e.g. ${amountLabel(Math.min(Math.max(2000, range.minCents), range.maxCents))}`),
          ...(claim ? { initial_value: amountInputValue(claim.maxCents) } : {}),
        },
      });
    }
  } else if (prize.type === "gift_card") {
    const options = activeDenominations(prize).slice(0, MAX_OPTIONS).map((d) => option(`${formatDenomination(d.valueCents)} · ${pointsPhrase(d.pointCost)}`, d.id));
    blocks.push({ type: "input", block_id: DENOMINATION_BLOCK(prize.id), label: plain("Amount"), element: { type: "static_select", action_id: INPUT, placeholder: plain("Pick an amount"), options } });
  } else {
    const left = prize.stock !== null ? ` · ${prize.stock} left` : "";
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `*${pointsPhrase(prize.pointCost ?? 0)}*${left}` } });
  }
  questionsOf(prize).forEach((q, i) => {
    const element =
      q.choices.length > 0
        ? { type: "static_select", action_id: INPUT, placeholder: plain("Pick one"), options: q.choices.slice(0, MAX_OPTIONS).map((c) => option(c, c)) }
        : { type: "plain_text_input", action_id: INPUT, max_length: 200 };
    blocks.push({ type: "input", block_id: ANSWER_BLOCK(prize.id, i), label: plain(q.label), optional: !q.required, element });
  });
  return blocks;
}

export const NOTHING_TO_REDEEM_TEXT = "Nothing you can redeem in Slack right now.";

function shopContext(text: string): Block {
  const shop = appLink("/prizes");
  return { type: "context", elements: [{ type: "mrkdwn", text: `${shop ? `<${shop}|The prize shop>` : "The prize shop on the Kudos site"} ${text}` }] };
}

/** Nothing to pick (none in stock, or all of them ship): a short note and the shop link, no select. */
export function nothingToRedeemModal(): Block {
  return {
    type: "modal",
    callback_id: REDEEM_MODAL_CALLBACK_ID,
    title: plain("Redeem a reward"),
    close: plain("Close"),
    blocks: [{ type: "section", text: { type: "mrkdwn", text: NOTHING_TO_REDEEM_TEXT } }, shopContext("has everything, including things we ship.")],
  };
}

/**
 * The 100 a select can hold, in the admins' order. With more (the full gift card catalog), every
 * other prize is kept and gift cards fill the rest, so hundreds of synced cards at the end of the
 * list can't push out what admins added after them; the rest are on the website.
 */
function firstOptions(prizes: readonly Prize[], limit = MAX_OPTIONS): Prize[] {
  if (prizes.length <= limit) return [...prizes];
  const kept = new Set([...prizes.filter((p) => p.type !== "gift_card"), ...prizes.filter((p) => p.type === "gift_card")].slice(0, limit));
  return prizes.filter((p) => kept.has(p));
}

/**
 * The redeem modal, with `selected` (a prize id) picked, or none yet. Slack's select holds 100
 * options (firstOptions()), with a picked prize past them moved to the top.
 */
export function redeemModal(ctx: ModalContext, selected: string | null): Block {
  if (ctx.prizes.length === 0) return nothingToRedeemModal();
  const prize = ctx.prizes.find((p) => p.id === selected) ?? null;
  const first = firstOptions(ctx.prizes);
  // A picked prize past them goes on top; the room comes from the gift cards, as above.
  const choices = prize && !first.includes(prize) ? [prize, ...firstOptions(ctx.prizes.filter((p) => p !== prize), MAX_OPTIONS - 1)] : first;
  const optionOf = (p: Prize) => option(p.name, p.id, ` · ${costText(p, ctx.dollarsPerPoint)}`);
  const blocks: Block[] = [
    { type: "section", text: { type: "mrkdwn", text: `You have *${pointsPhrase(ctx.available)}* to spend.` } },
    {
      type: "input",
      block_id: PRIZE_BLOCK,
      // Picking a prize redraws the modal with its fields.
      dispatch_action: true,
      label: plain("Reward"),
      element: {
        type: "static_select",
        action_id: PRIZE_SELECT,
        placeholder: plain("Pick a reward"),
        options: choices.map(optionOf),
        ...(prize ? { initial_option: optionOf(prize) } : {}),
      },
    },
  ];
  if (prize) blocks.push(...prizeFields(prize, ctx));
  blocks.push(shopContext("has everything, including things we ship."));
  return {
    type: "modal",
    callback_id: REDEEM_MODAL_CALLBACK_ID,
    title: plain("Redeem a reward"),
    submit: plain("Review"),
    close: plain("Cancel"),
    private_metadata: JSON.stringify({ prizeId: prize?.id ?? null }),
    blocks,
  };
}

/** A short modal with one message (points off, nothing to redeem, a problem placing it). */
export function noticeModal(title: string, text: string): Block {
  return { type: "modal", title: plain(title), close: plain("Close"), blocks: [{ type: "section", text: { type: "mrkdwn", text } }] };
}

type Me = { ok: true; person: Person; ctx: ModalContext } | { ok: false; text: string };

/** Who's redeeming (the verified Slack user) and what they can spend, or why they can't. */
async function whoIsRedeeming(deps: SlackHandlerDeps, slackUserId: string): Promise<Me> {
  const settings = await deps.store.getSettings();
  if (!settings.pointsEnabled) return { ok: false, text: POINTS_OFF_TEXT };
  const me = (await ensurePeople(deps, [slackUserId])).get(slackUserId);
  if (!me?.id || me.isGuest || !me.isActive) return { ok: false, text: OUTSIDER_POINTS_TEXT };
  const [{ balance }, prizes] = await Promise.all([pointsSnapshot(deps.store, me.id, new Date(), appTimezone(), settings), deps.store.listPrizes()]);
  return { ok: true, person: me, ctx: { prizes: redeemablePrizes(prizes), available: balance.available, dollarsPerPoint: settings.dollarsPerPoint, approvalMode: settings.redemptionApprovalMode } };
}

/** Open the redeem modal (the trigger id only lasts 3 seconds, so this runs before Slack is answered). */
export async function openRedeemModal(deps: SlackHandlerDeps, input: { slackUserId: string; triggerId: string; prizeId: string | null }): Promise<unknown> {
  if (!input.triggerId) return;
  const me = await whoIsRedeeming(deps, input.slackUserId);
  if (!me.ok) return deps.slack.openView(input.triggerId, noticeModal("Redeem a reward", me.text));
  const picked = input.prizeId && me.ctx.prizes.some((p) => p.id === input.prizeId) ? input.prizeId : null;
  await deps.slack.openView(input.triggerId, redeemModal(me.ctx, picked));
}

interface RedeemView {
  id?: string;
  hash?: string;
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, { selected_option?: { value?: string } | null; value?: string | null }>> };
}

const stateValue = (view: RedeemView, block: string, action = INPUT): string => {
  const answer = view.state?.values?.[block]?.[action];
  return (answer?.selected_option?.value ?? answer?.value ?? "").trim();
};

/** A prize picked in the modal: redraw it with that prize's fields (after Slack is answered). */
export async function redrawRedeemModal(deps: SlackHandlerDeps, slackUserId: string, view: RedeemView): Promise<void> {
  if (!view.id) return;
  const me = await whoIsRedeeming(deps, slackUserId);
  // No prizes left: redeemModal() says so (no empty select).
  const next = !me.ok ? noticeModal("Redeem a reward", me.text) : redeemModal(me.ctx, stateValue(view, PRIZE_BLOCK, PRIZE_SELECT) || null);
  try {
    await deps.slack.updateView({ viewId: view.id, hash: view.hash, view: next });
  } catch (error) {
    // The modal changed meanwhile (another pick): that redraw wins.
    if ((error as { code?: string }).code === "hash_conflict") return;
    throw error;
  }
}

/** What the confirm view carries (ids and the typed values; the price is worked out again when it's placed). */
interface PlanMetadata {
  prizeId: string;
  denominationId: string | null;
  amountCents: number | null;
  answers: RedemptionAnswer[] | null;
  key: string;
}

type Review = { ok: true; plan: PlanMetadata; prize: Prize; cost: number; available: number; auto: boolean } | { ok: false; errors: Record<string, string> } | { ok: false; notice: string };

/** Check the modal's answers like the checkout does (the database checks them again when it's placed). */
async function review(deps: SlackHandlerDeps, slackUserId: string, view: RedeemView): Promise<Review> {
  const me = await whoIsRedeeming(deps, slackUserId);
  if (!me.ok) return { ok: false, notice: me.text };
  const prizeId = stateValue(view, PRIZE_BLOCK, PRIZE_SELECT);
  const prize = me.ctx.prizes.find((p) => p.id === prizeId);
  if (!prize) return { ok: false, errors: { [PRIZE_BLOCK]: "Pick a reward that's still available." } };
  const shown = (JSON.parse(view.private_metadata || "{}") as { prizeId?: string | null }).prizeId ?? null;
  // Its fields aren't showing yet (the redraw hadn't happened): ask again with them.
  if (shown !== prize.id) return { ok: false, errors: { [PRIZE_BLOCK]: "Fill in the details for this reward below, then review." } };

  let cost: number;
  let denominationId: string | null = null;
  let amountCents: number | null = null;
  const range = amountRange(prize);
  if (range) {
    // Too few points for the card's minimum: the form shows no amount box, so say it on the reward.
    const claim = maxClaim(range, me.ctx.available, me.ctx.dollarsPerPoint);
    if (claim && !claim.ok) return { ok: false, errors: { [PRIZE_BLOCK]: shortOfMinText(claim.pointsNeeded) } };
    amountCents = parseAmount(stateValue(view, AMOUNT_BLOCK(prize.id)));
    const problem = amountProblem(prize, amountCents, me.ctx.dollarsPerPoint);
    if (problem) return { ok: false, errors: { [AMOUNT_BLOCK(prize.id)]: `${problem}.` } };
    // Over what their points cover: name the max on the amount box.
    const over = amountOverBalance(range, amountCents!, me.ctx.available, me.ctx.dollarsPerPoint);
    if (over) return { ok: false, errors: { [AMOUNT_BLOCK(prize.id)]: over } };
    cost = pointsForAmount(amountCents!, me.ctx.dollarsPerPoint)!;
  } else if (prize.type === "gift_card") {
    const denom = activeDenominations(prize).find((d) => d.id === stateValue(view, DENOMINATION_BLOCK(prize.id)));
    if (!denom) return { ok: false, errors: { [DENOMINATION_BLOCK(prize.id)]: "Pick one of the amounts." } };
    denominationId = denom.id;
    cost = denom.pointCost;
  } else {
    cost = prize.pointCost ?? 0;
  }
  const questions = questionsOf(prize);
  const answers = checkAnswers(
    questions,
    questions.map((q, i) => ({ label: q.label, value: stateValue(view, ANSWER_BLOCK(prize.id, i)) })),
  );
  if (!answers.ok) {
    const i = questions.findIndex((q) => q.label === answers.label);
    return { ok: false, errors: { [i >= 0 ? ANSWER_BLOCK(prize.id, i) : PRIZE_BLOCK]: `${answers.message}.` } };
  }
  if (cost > me.ctx.available) {
    const block = range ? AMOUNT_BLOCK(prize.id) : prize.type === "gift_card" ? DENOMINATION_BLOCK(prize.id) : PRIZE_BLOCK;
    return { ok: false, errors: { [block]: `That's ${pointsPhrase(cost)}; you have ${pointsPhrase(me.ctx.available)}.` } };
  }
  return { ok: true, prize, cost, available: me.ctx.available, auto: approvalPlan({ redemptionApprovalMode: me.ctx.approvalMode }, prize).auto, plan: { prizeId: prize.id, denominationId, amountCents, answers: answers.answers, key: randomUUID() } };
}

/** "You'll spend N points, M left", then Place request. */
export function confirmView(prize: Prize, plan: PlanMetadata, cost: number, available: number, auto = false): Block {
  const what = plan.amountCents !== null ? `a ${amountLabel(plan.amountCents)} ${escapeMrkdwn(prize.name)}` : `*${escapeMrkdwn(prize.name)}*`;
  const denom = plan.denominationId ? prize.denominations.find((d) => d.id === plan.denominationId) : null;
  const lines = [`You'll spend *${pointsPhrase(cost)}* on ${what}${denom ? ` (${formatDenomination(denom.valueCents)})` : ""}, and have *${pointsPhrase(available - cost)}* left.`];
  const answers = answersText(plan.answers);
  if (answers) lines.push(escapeMrkdwn(answers));
  lines.push(
    auto
      ? "It's approved as soon as it's placed; you'll get a Slack DM at each step."
      : "An admin takes a look next; you'll get a Slack DM at each step, and you can cancel it until it's approved.",
  );
  return {
    type: "modal",
    callback_id: REDEEM_CONFIRM_CALLBACK_ID,
    title: plain("Review your request"),
    submit: plain("Place request"),
    close: plain("Cancel"),
    private_metadata: JSON.stringify(plan),
    blocks: [{ type: "section", text: { type: "mrkdwn", text: lines.join("\n\n") } }],
  };
}

/** Review submitted: problems inline, or the confirm view. */
export async function submitRedeemModal(deps: SlackHandlerDeps, slackUserId: string, view: RedeemView): Promise<Response> {
  const checked = await review(deps, slackUserId, view);
  if (!checked.ok && "errors" in checked) return Response.json({ response_action: "errors", errors: checked.errors });
  if (!checked.ok) return slackJson({ response_action: "update", view: noticeModal("Redeem a reward", checked.notice) });
  return slackJson({ response_action: "update", view: confirmView(checked.prize, checked.plan, checked.cost, checked.available, checked.auto) });
}

function readPlan(view: RedeemView): PlanMetadata | null {
  try {
    const p = JSON.parse(view.private_metadata || "") as Partial<PlanMetadata>;
    if (typeof p.prizeId !== "string" || typeof p.key !== "string" || !/^[A-Za-z0-9-]{16,64}$/.test(p.key)) return null;
    const answers = Array.isArray(p.answers)
      ? p.answers.filter((a): a is RedemptionAnswer => typeof a?.label === "string" && typeof a?.value === "string")
      : null;
    return {
      prizeId: p.prizeId,
      denominationId: typeof p.denominationId === "string" ? p.denominationId : null,
      amountCents: Number.isSafeInteger(p.amountCents) ? p.amountCents! : null,
      answers: answers && answers.length > 0 ? answers : null,
      key: p.key,
    };
  } catch {
    return null;
  }
}

/** Place request: the checkout (one per confirm view), then the DMs and approval mode after Slack is answered. */
export async function placeFromSlack(deps: SlackHandlerDeps, slackUserId: string, view: RedeemView): Promise<Response> {
  const plan = readPlan(view);
  const done = (title: string, text: string) => slackJson({ response_action: "update", view: noticeModal(title, text) });
  if (!plan) return done("Redeem a reward", "This form is out of date. Open it again from `/kudos-prizes`.");
  const me = await whoIsRedeeming(deps, slackUserId);
  if (!me.ok) return done("Redeem a reward", me.text);
  const prize = await deps.store.getPrize(plan.prizeId);
  if (!prize || requiresShipping(prize)) return done("Redeem a reward", prize ? SHIPS_ON_SITE_TEXT : "That reward isn't available anymore.");
  try {
    const placed = await deps.store.placeRedemption({
      personId: me.person.id,
      prizeId: prize.id,
      denominationId: plan.denominationId,
      variantId: null,
      shipping: null,
      requestKey: plan.key,
      amount: plan.amountCents === null ? null : plan.amountCents / 100,
      answers: plan.answers,
    });
    // Only a new request sends the DMs (a repeat of the same confirm view changes nothing).
    if (placed.created) deps.defer(async () => void (await handleNewRequest({ store: deps.store, slack: deps.slack }, placed.redemption, prize)));
    return done("Request placed", `:tada: Your request for *${escapeMrkdwn(placed.redemption.prizeName)}*${placed.redemption.optionLabel ? ` (${escapeMrkdwn(placed.redemption.optionLabel)})` : ""} is in. ${pointsPhrase(placed.redemption.points)} are set aside for it; we'll DM you as it moves along.`);
  } catch (error) {
    if (error instanceof PointsRuleError) return done("Couldn't place it", `${escapeMrkdwn(error.message.replace(/\.$/, ""))}.`);
    throw error;
  }
}
