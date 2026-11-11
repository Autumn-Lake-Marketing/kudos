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
import { autoApproval, autoApprovalNote, autoApproveGiftCard } from "@/lib/redemptions/auto-approve";
import { notifyAdminsOfRequest } from "@/lib/redemptions/notify";

const text = (formData: FormData, name: string) => formData.get(name)?.toString() ?? "";

/**
 * Checkout: the signed-in teammate asks for a prize. Who is redeeming always comes from the
 * session, never from the form. The Postgres function re-checks everything (balance, option,
 * stock) in one transaction; this only gives friendlier errors first.
 */
export async function requestRedemptionAction(_prev: CheckoutResult, formData: FormData): Promise<CheckoutResult> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified) return { ok: false, message: "Please sign in to redeem prizes." };

  const store = await getUserStore();
  const [me, config] = await Promise.all([store.getPersonByEmail(user.email), store.getPointsConfig()]);
  if (!me?.isActive) return { ok: false, message: "We couldn't match your sign-in to a teammate in the directory." };
  if (!config.pointsEnabled) return { ok: false, message: "Points are turned off, so the prize shop is closed." };

  const prize = await store.getPrize(text(formData, "prizeId"));
  if (!prize || !prize.isPublished || prize.isArchived) return { ok: false, message: "That prize isn't available anymore." };
  const option = findOption(prize, text(formData, "optionId") || null);
  if (!option) return { ok: false, message: prize.type === "gift_card" ? "Pick an amount first." : "Pick a size and color first." };
  if (option.stock !== null && option.stock <= 0) return { ok: false, message: "Sorry, that one just ran out of stock." };

  let shipping: ShippingAddress | null = null;
  if (requiresShipping(prize)) {
    const parsed = parseShipping(Object.fromEntries(SHIPPING_FIELDS.map((f) => [f.key, text(formData, f.key)])));
    if (!parsed.ok) return { ok: false, message: parsed.message };
    shipping = parsed.address;
  }

  const balance = balanceOf(await store.listLedger({ personId: me.id }), me.id);
  const check = checkRedeem({ pointsEnabled: config.pointsEnabled, available: balance.available, cost: option.pointCost });
  if (!check.ok) return { ok: false, message: check.message };

  const writer = await getPointsWriter();
  // Read before saving: once the request is saved, nothing here may fail the checkout (a retry
  // would make a second request). If it can't be read, gift cards wait for an admin as usual.
  const approval = await writer.getSettings().then(
    (s) => s.giftCardApproval,
    () => "manual" as const,
  );
  let redemptionId: string;
  try {
    const redemption = await writer.requestRedemption({
      personId: me.id,
      prizeId: prize.id,
      denominationId: option.kind === "denomination" ? option.id : null,
      variantId: option.kind === "variant" ? option.id : null,
      shipping,
    });
    redemptionId = redemption.id;
    const slack = getNotificationSlack();
    // Auto-approve gift cards (Settings): ordered from Tremendous right after the response, or,
    // with Tremendous off, left for an admin as before (and the notice says why). The admins'
    // notice goes out afterwards and says how it went.
    const auto = autoApproval({ giftCardApproval: approval }, prize);
    if (slack || auto.on) {
      after(async () => {
        let note = auto.on ? null : auto.reason;
        if (auto.on) {
          try {
            note = autoApprovalNote(await autoApproveGiftCard({ store: writer, slack }, redemption));
          } catch (error) {
            console.error("auto-approve failed", redemption.id, error instanceof Error ? error.name : typeof error);
            const now = await writer.getRedemption(redemption.id).catch(() => null);
            note =
              now && now.status !== "requested"
                ? "An admin picked this one up before auto-approve could; see the fulfillment queue."
                : "Auto-approve couldn't approve it, so it waits for manual approval.";
          }
        }
        if (slack) {
          const result = await notifyAdminsOfRequest({ store: writer, slack }, redemption, note);
          if (result.errors.length > 0) console.error("new request notice errors", redemption.id, result.errors);
        }
      });
    }
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("redemption request failed", error instanceof Error ? error.message : error);
    return { ok: false, message: "Something went wrong placing your request. Please try again." };
  }

  revalidatePath("/prizes");
  revalidatePath("/redemptions");
  redirect(`/redemptions/${redemptionId}?placed=1`);
}
