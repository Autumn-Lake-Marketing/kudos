/**
 * Where a teammate's last order was sent, to fill in a form for someone with no saved address: their
 * newest shipped request, or a direct gift whose address they confirmed themselves. An address an admin
 * typed for a gift is never shown to them here. `store` is the service role: match the person first.
 */
import type { KudosStore } from "@/lib/data/store";
import type { ShippingAddress } from "@/lib/domain/types";

export async function lastShipping(store: Pick<KudosStore, "listRedemptions" | "listDirectGifts">, personId: string): Promise<ShippingAddress | null> {
  const [redemptions, gifts] = await Promise.all([store.listRedemptions({ personId }), store.listDirectGifts({ personId })]);
  const sent = [
    ...redemptions.map((r) => ({ at: r.requestedAt, shipping: r.shipping })),
    // An admin's address is confirmed the moment the gift is made; the recipient's, later.
    ...gifts.flatMap((g) => (g.addressConfirmedAt && g.addressConfirmedAt > g.createdAt ? [{ at: g.addressConfirmedAt, shipping: g.shipping }] : [])),
  ].filter((o) => o.shipping);
  return sent.sort((a, b) => b.at.getTime() - a.at.getTime())[0]?.shipping ?? null;
}
