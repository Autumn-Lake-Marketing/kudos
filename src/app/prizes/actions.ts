"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import type { CheckoutResult } from "@/components/shop/CheckoutForm";
import { getSessionUser } from "@/lib/auth/session";
import { getNotificationSlack, getPointsWriter, getUserStore } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import type { ShippingAddress } from "@/lib/domain/types";
import { findOption, parseShipping, requiresShipping, SHIPPING_FIELDS } from "@/lib/points/catalogue";
import { balanceOf, checkRedeem } from "@/lib/points/math";
import { autoApproval, autoApproveGiftCard } from "@/lib/redemptions/auto-approve";
import { notifyAdminsOfRequest } from "@/lib/redemptions/notify";

const text = (formData: FormData, name: string) => formData.get(name)?.toString() ?? "";

/** The checkout page's one-time key (a UUID; the database accepts 16-64 letters, digits, dashes). */
const REQUEST_KEY = /^[A-Za-z0-9-]{16,64}$/;

/**
 * Checkout: the signed-in teammate asks for a prize. Who is redeeming always comes from the
 * session, never from the form. The Postgres function re-checks everything (balance, option,
 * stock) in one transaction; this only gives friendlier errors first.
 */
export async function requestRedemptionAction(_prev: CheckoutResult, formData: FormData): Promise<CheckoutResult> {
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
  const refuse = async (message: string): Promise<CheckoutResult> => {
    const placed = await placedAlready();
    if (placed) redirect(`/redemptions/${placed.id}?placed=1`);
    return { ok: false, message };
  };

  const prize = await store.getPrize(text(formData, "prizeId"));
  if (!prize || !prize.isPublished || prize.isArchived) return { ok: false, message: "That prize isn't available anymore." };
  const option = findOption(prize, text(formData, "optionId") || null);
  if (!option) return { ok: false, message: prize.type === "gift_card" ? "Pick an amount first." : "Pick a size and color first." };
  if (option.stock !== null && option.stock <= 0) return refuse("Sorry, that one just ran out of stock.");

  let shipping: ShippingAddress | null = null;
  if (requiresShipping(prize)) {
    const parsed = parseShipping(Object.fromEntries(SHIPPING_FIELDS.map((f) => [f.key, text(formData, f.key)])));
    if (!parsed.ok) return { ok: false, message: parsed.message };
    shipping = parsed.address;
  }

  const balance = balanceOf(await store.listLedger({ personId: me.id }), me.id);
  const check = checkRedeem({ pointsEnabled: config.pointsEnabled, available: balance.available, cost: option.pointCost });
  if (!check.ok) return refuse(check.message);

  const writer = await getPointsWriter();
  let redemptionId: string;
  let repeat = false;
  try {
    const { redemption, created } = await writer.placeRedemption({
      personId: me.id,
      prizeId: prize.id,
      denominationId: option.kind === "denomination" ? option.id : null,
      variantId: option.kind === "variant" ? option.id : null,
      shipping,
      requestKey,
    });
    redemptionId = redemption.id;
    // A repeat of the same checkout: the first call already notified the admins and, if it was
    // on, started auto-approve. Only a new redemption does either, so each runs once.
    repeat = !created;
    const slack = getNotificationSlack();
    // Auto-approve gift cards (Settings): ordered from Tremendous right after the response, or,
    // with Tremendous off, left for an admin as before (and the notice says why).
    const auto = repeat ? ({ on: false, reason: null } as const) : autoApproval(await writer.getSettings(), prize);
    const note = auto.on ? "Auto-approved: Kudos is ordering it from Tremendous and will send them the link." : auto.reason;
    if (!repeat && (slack || auto.on)) {
      after(async () => {
        if (slack) {
          const result = await notifyAdminsOfRequest({ store: writer, slack }, redemption, note);
          if (result.errors.length > 0) console.error("new request notice errors", redemption.id, result.errors);
        }
        if (auto.on) {
          try {
            await autoApproveGiftCard({ store: writer, slack }, redemption);
          } catch (error) {
            console.error("auto-approve failed", redemption.id, error instanceof Error ? error.name : typeof error);
          }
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
    revalidatePath("/redemptions");
  }
  redirect(`/redemptions/${redemptionId}?placed=1`);
}
