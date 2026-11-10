import type { FulfillmentOrder, FulfillmentProvider } from "./provider";

/** The default (and in Phase 2 the only live) provider: an admin does the ordering by hand. */
export class ManualProvider implements FulfillmentProvider {
  readonly id = "manual" as const;
  readonly label = "Manual (an admin orders it)";

  isEnabled() {
    return true;
  }

  async placeOrder(_order: FulfillmentOrder, input: { providerRef: string | null }) {
    return { providerRef: input.providerRef?.trim() || null };
  }

  async markShipped(_order: FulfillmentOrder, input: { trackingUrl: string | null }) {
    return { trackingUrl: input.trackingUrl?.trim() || null };
  }

  async issueGiftCardCode(_order: FulfillmentOrder, input: { code: string | null }) {
    const code = input.code?.trim();
    if (!code) throw new Error("Paste the gift card code you bought, so we can send it to them.");
    return { code };
  }

  async markDelivered(_order: FulfillmentOrder) {}
}
