"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import type { DeliveryResult, ReviewResult } from "@/components/address/DeliveryForm";
import type { DeliveryInput } from "@/lib/address/delivery";
import { reviewMine, signedInTeammate, submittedDelivery } from "@/lib/address/mine";
import { personReviewer } from "@/lib/address/review";
import { getSessionUser } from "@/lib/auth/session";
import type { ActionResult } from "@/app/admin/actions";
import { cancelOwnRedemption, getNotificationSlack, getPointsWriter, getUserStore } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import type { ConfirmedDelivery } from "@/lib/domain/types";
import { amountOverBalance, amountProblem, amountRange, checkAnswers, isAnyAmount, parseAmount, pointsForAmount, questionsOf } from "@/lib/points/amounts";
import { findOption, isVisibleInShop, requiresShipping } from "@/lib/points/catalogue";
import { balanceOf, checkRedeem } from "@/lib/points/math";
import { orderStatusUrl } from "@/lib/premium/status-link";
import { afterCancel, CANCEL_NOT_YOURS_TEXT, handleNewRequest, notCancelledText } from "@/lib/redemptions/approvals";

const text = (formData: FormData, name: string) => formData.get(name)?.toString() ?? "";

/** The checkout page's one-time key (a UUID; the database accepts 16-64 letters, digits, dashes). */
const REQUEST_KEY = /^[A-Za-z0-9-]{16,64}$/;
/** An order's id (a uuid; "mem-…" in demo mode). */
const ORDER_ID = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|mem-[\w-]+)$/i;

/** The review step of a checkout: checks the address (nothing is ordered, held or saved). */
export async function reviewDeliveryAction(input: DeliveryInput): Promise<ReviewResult> {
  return reviewMine(input);
}

/**
 * Checkout: the signed-in teammate asks for a prize. Who is redeeming always comes from the
 * session, never from the form. The Postgres function re-checks everything (balance, option,
 * stock) in one transaction; this only gives friendlier errors first.
 */
export async function requestRedemptionAction(_prev: DeliveryResult, formData: FormData): Promise<DeliveryResult> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified) return { ok: false, message: "Please sign in to redeem prizes." };
  // One checkout page, one redemption: a repeat of this key returns the first one (the database
  // enforces it, so a double click or a resubmit can't make two).
  const requestKey = text(formData, "requestKey");
  if (!REQUEST_KEY.test(requestKey)) return { ok: false, message: "This checkout page is out of date. Reload it and try again." };

  const store = await getUserStore();
  const [me, config] = await Promise.all([store.getPersonByEmail(user.email), store.getPointsConfig()]);
  if (!me?.isActive) return { ok: false, message: "We couldn't match your sign-in to a teammate in the directory." };
  if (!config.pointsEnabled) return { ok: false, message: "Points are turned off, so the prize shop is closed." };
  // Sent again after it went through (e.g. a resubmit before the page was interactive): show it,
  // before the checks below would say its own hold left too few points.
  const placedAlready = async () => (await store.listRedemptions({ personId: me.id, limit: 20 })).find((r) => r.requestKey === requestKey);
  const previous = await placedAlready();
  if (previous) redirect(`/redemptions/${previous.id}?placed=1`);
  /** A refusal from the checks below, unless the same checkout went through meanwhile (two submits at once). */
  const refuse = async (message: string): Promise<DeliveryResult> => {
    const placed = await placedAlready();
    if (placed) redirect(`/redemptions/${placed.id}?placed=1`);
    return { ok: false, message };
  };

  const prize = await store.getPrize(text(formData, "prizeId"));
  if (!prize || !isVisibleInShop(prize)) return { ok: false, message: prize?.stockHidden ? "That gift is out of stock right now." : "That prize isn't available anymore." };
  // Any-amount gift cards: the typed amount, priced here only for a friendlier message (the
  // database prices it again; nothing the browser says it costs is used).
  let amountCents: number | null = null;
  let cost: number;
  let option: ReturnType<typeof findOption> = null;
  if (isAnyAmount(prize)) {
    amountCents = parseAmount(text(formData, "amount"));
    const { dollarsPerPoint } = config;
    const problem = amountProblem(prize, amountCents, dollarsPerPoint);
    if (problem) return { ok: false, message: `${problem}.` };
    cost = pointsForAmount(amountCents!, dollarsPerPoint)!;
  } else {
    option = findOption(prize, text(formData, "optionId") || null);
    if (!option) return { ok: false, message: prize.type === "gift_card" ? "Pick an amount first." : "Pick a size and color first." };
    if (option.stock !== null && option.stock <= 0) return refuse("Sorry, that one just ran out of stock.");
    cost = option.pointCost;
  }
  const answers = checkAnswers(
    questionsOf(prize),
    questionsOf(prize).map((q, i) => ({ label: q.label, value: text(formData, `answer.${i}`) })),
  );
  if (!answers.ok) return { ok: false, message: `${answers.message}.` };

  const writer = await getPointsWriter();
  let shipping: ConfirmedDelivery | null = null;
  if (requiresShipping(prize)) {
    // Exactly the details they reviewed, checked again; nothing is held or saved otherwise.
    const reviewed = await submittedDelivery(writer, personReviewer(me.id), formData);
    if (!reviewed.ok) return reviewed.result;
    shipping = reviewed.delivery;
  }

  const balance = balanceOf(await store.listLedger({ personId: me.id }), me.id);
  // Any amount over what their points cover: name the most they can claim (re-checked here, never
  // trusted from the page; the database checks the balance again when it's placed).
  const range = amountRange(prize);
  const over = range && amountCents !== null ? amountOverBalance(range, amountCents, balance.available, config.dollarsPerPoint) : null;
  if (over) return refuse(over);
  const check = checkRedeem({ pointsEnabled: config.pointsEnabled, available: balance.available, cost });
  if (!check.ok) return refuse(check.message);

  let redemptionId: string;
  let repeat = false;
  try {
    const { redemption, created } = await writer.placeRedemption({
      personId: me.id,
      prizeId: prize.id,
      denominationId: option?.kind === "denomination" ? option.id : null,
      variantId: option?.kind === "variant" ? option.id : null,
      shipping,
      requestKey,
      saveAddress: text(formData, "saveAddress") === "on",
      amount: amountCents === null ? null : amountCents / 100,
      answers: answers.answers,
    });
    redemptionId = redemption.id;
    // A repeat of the same checkout: the first call already sent the DMs and, in an automatic
    // approval mode, approved it. Only a new redemption does either, so each runs once.
    repeat = !created;
    if (!repeat) {
      const slack = getNotificationSlack();
      // After the response: the requester's DM, the approval mode, and the admins' DMs.
      after(async () => {
        try {
          await handleNewRequest({ store: writer, slack }, redemption, prize);
        } catch (error) {
          console.error("new request follow-up failed", redemption.id, error instanceof Error ? error.name : typeof error);
        }
      });
    }
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("redemption request failed", error instanceof Error ? error.message : error);
    return { ok: false, message: "Something went wrong placing your request. Please try again." };
  }

  if (!repeat) {
    revalidatePath("/prizes");
    revalidatePath("/rewards");
    revalidatePath("/redemptions");
  }
  redirect(`/redemptions/${redemptionId}?placed=1`);
}

/**
 * "Cancel request" on the requester's own redemption page, while it still waits for an admin: the
 * held points and any reserved stock go back once (kudos_cancel_redemption_for() through the service
 * role, for the teammate matched from the sign-in here, never an id from the form), and every
 * admin's Slack message about it says it was cancelled.
 */
export async function cancelRedemptionAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified) return { ok: false, message: "Please sign in first." };
  const store = await getUserStore();
  const me = await store.getPersonByEmail(user.email);
  if (!me?.isActive) return { ok: false, message: CANCEL_NOT_YOURS_TEXT };
  const id = text(formData, "id");
  let result;
  try {
    result = await cancelOwnRedemption(id, me.id);
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("cancel failed", error instanceof Error ? error.message : error);
    return { ok: false, message: "Something went wrong cancelling it. Please try again." };
  }
  revalidatePath("/redemptions");
  revalidatePath(`/redemptions/${id}`);
  revalidatePath("/prizes");
  revalidatePath("/rewards");
  revalidatePath("/admin/redemptions");
  if (!result.cancelled) return { ok: false, message: notCancelledText(result.redemption) };
  const slack = getNotificationSlack();
  if (slack) {
    const writer = await getPointsWriter();
    after(async () => {
      try {
        await afterCancel({ store: writer, slack }, result.redemption);
      } catch (error) {
        console.error("admin message update failed", id, error instanceof Error ? error.name : typeof error);
      }
    });
  }
  return { ok: true, message: `Cancelled. ${result.redemption.points.toLocaleString("en-US")} points are back in your balance.` };
}

/**
 * A new status link for the signed-in teammate's own order (their request, or a gift sent to them):
 * the old one stops working. The database checks that the order is theirs.
 */
export async function replaceMyStatusLinkAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const who = await signedInTeammate();
  if (!who.ok) return who;
  const kind = text(formData, "kind") === "direct" ? "direct" : "request";
  const id = text(formData, "id");
  if (!ORDER_ID.test(id)) return { ok: false, message: "That order doesn't exist." };
  try {
    const url = await orderStatusUrl(await getPointsWriter(), { kind, id }, { replace: true, personId: who.me.id });
    if (!url) return { ok: false, message: "This order has no status link to replace." };
  } catch (error) {
    console.error("status link replace failed", id, error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Something went wrong. Please try again." };
  }
  revalidatePath("/redemptions");
  revalidatePath("/rewards/history");
  revalidatePath(`/redemptions/${id}`);
  return { ok: true, message: "Done. The old link doesn't work anymore." };
}
