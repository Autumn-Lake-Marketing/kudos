/**
 * One admin step in the fulfillment queue: ask the prize's provider (manual by default), then
 * record the result through the transactional transition_redemption function. If the provider
 * refuses, nothing is recorded: no spend, no status change.
 */
import { PointsRuleError, type KudosStore, type RedemptionTransitionInput } from "@/lib/data/store";
import type { Redemption } from "@/lib/domain/types";
import type { Env } from "./provider";
import { providerEnv, providerFor } from "./registry";

export type FulfilInput = Omit<RedemptionTransitionInput, "note" | "trackingUrl" | "giftCardCode" | "providerRef"> & {
  note: string | null;
  trackingUrl: string | null;
  giftCardCode: string | null;
  providerRef: string | null;
};

export async function fulfil(store: KudosStore, input: FulfilInput, env: Env = providerEnv()): Promise<Redemption> {
  const redemption = await store.getRedemption(input.redemptionId);
  if (!redemption) throw new PointsRuleError("Redemption not found");
  const [prize, person] = await Promise.all([
    store.getPrize(redemption.prizeId),
    store.listPeople().then((people) => people.find((p) => p.id === redemption.personId)),
  ]);
  if (!prize || !person) throw new PointsRuleError("That redemption's prize or person is missing");

  const order = { redemption, prize, person };
  const provider = providerFor(prize, env);
  let { trackingUrl, giftCardCode, providerRef } = input;

  if (input.to === "ordered") {
    providerRef = (await provider.placeOrder(order, { providerRef })).providerRef;
  } else if (input.to === "shipped") {
    if (prize.type === "gift_card") giftCardCode = (await provider.issueGiftCardCode(order, { code: giftCardCode })).code;
    else trackingUrl = (await provider.markShipped(order, { trackingUrl })).trackingUrl;
  } else if (input.to === "delivered") {
    // A gift card is delivered by sending its code, which happens at "shipped".
    if (prize.type === "gift_card" && !redemption.shippedAt) {
      throw new PointsRuleError("Send the gift card code first (Send the code), then mark it delivered");
    }
    giftCardCode = null;
    await provider.markDelivered(order);
  }

  return store.transitionRedemption({ ...input, trackingUrl, giftCardCode, providerRef });
}
