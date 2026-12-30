"use server";

import { revalidatePath } from "next/cache";
import type { DeliveryResult, ReviewResult } from "@/components/address/DeliveryForm";
import type { DeliveryInput } from "@/lib/address/delivery";
import { reviewMine, signedInTeammate, submittedDelivery } from "@/lib/address/mine";
import { personReviewer } from "@/lib/address/review";
import { getPointsWriter } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";

/** The review step for the signed-in teammate's own address. */
export async function reviewMyAddressAction(input: DeliveryInput): Promise<ReviewResult> {
  return reviewMine(input);
}

/**
 * Saves the signed-in teammate's own address, exactly as they reviewed it. Whose it is comes from the
 * sign-in, never the form; orders already placed keep the details they were placed with.
 */
export async function saveMyAddressAction(_prev: DeliveryResult, formData: FormData): Promise<DeliveryResult> {
  const who = await signedInTeammate();
  if (!who.ok) return who;
  try {
    const writer = await getPointsWriter();
    const reviewed = await submittedDelivery(writer, personReviewer(who.me.id), formData);
    if (!reviewed.ok) return reviewed.result;
    await writer.saveMyAddress({ personId: who.me.id, delivery: reviewed.delivery });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("save own address failed", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Sorry, that couldn't be saved. Please try again." };
  }
  revalidatePath("/me/settings");
  return { ok: true, message: "Address saved." };
}
