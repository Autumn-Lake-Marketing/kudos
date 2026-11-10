/**
 * How a redemption gets fulfilled. Phase 2 is manual: an admin places the order themselves and
 * pastes the result (order reference, tracking link, gift-card code). The vendor adapters
 * (Tremendous for gift cards, Printful for apparel) are stubs that stay dark: off unless their
 * env flag is "1", and even then they make no HTTP calls and place no orders.
 */
import type { FulfillmentProviderId, Person, Prize, Redemption } from "@/lib/domain/types";

export interface FulfillmentOrder {
  redemption: Redemption;
  prize: Prize;
  person: Person;
}

export interface FulfillmentProvider {
  readonly id: FulfillmentProviderId;
  readonly label: string;
  /** Whether its env flag is on. Manual is always on. */
  isEnabled(): boolean;
  /** Place the order. Manual: the admin already did; returns their order reference. */
  placeOrder(order: FulfillmentOrder, input: { providerRef: string | null }): Promise<{ providerRef: string | null }>;
  /** Shipping details for a physical item. Manual: the tracking link the admin pasted. */
  markShipped(order: FulfillmentOrder, input: { trackingUrl: string | null }): Promise<{ trackingUrl: string | null }>;
  /** The code for a gift card. Manual: the code the admin pasted. */
  issueGiftCardCode(order: FulfillmentOrder, input: { code: string | null }): Promise<{ code: string }>;
  markDelivered(order: FulfillmentOrder): Promise<void>;
}

/** A vendor adapter was called while its env flag is off. Nothing was ordered. */
export class ProviderDisabledError extends Error {
  constructor(
    readonly provider: FulfillmentProviderId,
    readonly flag: string,
  ) {
    super(`The ${provider} provider is turned off (${flag} is not "1"), so nothing was ordered. Fulfill this one manually.`);
    this.name = "ProviderDisabledError";
  }
}

/** A vendor adapter is only a stub in this phase. Nothing was ordered. */
export class ProviderNotImplementedError extends Error {
  constructor(readonly provider: FulfillmentProviderId) {
    super(
      `The ${provider} provider is a stub in this phase: no order was placed and no money moved. Turn off its flag and fulfill this one manually (see the README).`,
    );
    this.name = "ProviderNotImplementedError";
  }
}

export type Env = Readonly<Record<string, string | undefined>>;
