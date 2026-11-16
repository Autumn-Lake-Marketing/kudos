/**
 * How a redemption gets fulfilled. Manual is the default: an admin places the order themselves
 * and pastes the result (order reference, tracking link, gift-card code). Gift cards can instead
 * be bought through Tremendous (sandbox unless KUDOS_TREMENDOUS_BASE_URL says otherwise) when
 * KUDOS_TREMENDOUS_ENABLED is "1"; with it off, that adapter makes no HTTP calls. The Printful
 * adapter for apparel is a stub that stays dark: off unless its flag is "1", and even then it
 * makes no HTTP calls and places no orders.
 */
import type { FulfillmentProviderId, Person, Prize, Redemption } from "@/lib/domain/types";

export interface FulfillmentOrder {
  redemption: Redemption;
  prize: Prize;
  person: Person;
}

/** What placing (or re-checking) an order produced. */
export interface PlacedOrder {
  /** The vendor's order id, or the admin's reference (manual). */
  providerRef: string | null;
  /** The vendor accepted it but hasn't completed it yet (waiting for approval or payment). */
  pending?: boolean;
  /** The vendor's own words for where it is (e.g. PENDING APPROVAL), for the admin. */
  vendorStatus?: string | null;
  /** Gift cards the vendor delivers to us: the reward link or code. Never logged. */
  giftCardCode?: string | null;
  /** Something the admin should know about a completed order (e.g. its link couldn't be fetched yet). */
  note?: string | null;
}

export interface FulfillmentProvider {
  readonly id: FulfillmentProviderId;
  readonly label: string;
  /** The vendor places the order itself (nothing for the admin to paste). Manual: false. */
  readonly automatic: boolean;
  /** Whether its env flag is on. Manual is always on. */
  isEnabled(): boolean;
  /** Place the order. Manual: the admin already did; returns their order reference. */
  placeOrder(order: FulfillmentOrder, input: { providerRef: string | null }): Promise<PlacedOrder>;
  /** Re-read a vendor order that was pending or interrupted. Never buys anything. */
  checkOrder?(order: FulfillmentOrder): Promise<PlacedOrder>;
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

/**
 * A vendor adapter can't be used as set up (missing env settings, or a prize amount not mapped
 * to a vendor product). Raised before any HTTP call, so nothing was ordered.
 */
export class ProviderConfigError extends Error {
  constructor(
    readonly provider: FulfillmentProviderId,
    message: string,
  ) {
    super(message);
    this.name = "ProviderConfigError";
  }
}

/**
 * A vendor call didn't produce a usable order (an HTTP error, a timeout, or an order the vendor
 * marked failed or canceled). The message is safe to show an admin; providerRef is the vendor's
 * order id when one exists. `uncertain` means the order may still exist at the vendor (a timeout,
 * a network error, a 5xx), so it has to be checked before anyone declines or re-orders by hand.
 * `nothingNew` means the answer taught us nothing, so the saved attempt should stay as it is.
 */
export class ProviderOrderError extends Error {
  constructor(
    readonly provider: FulfillmentProviderId,
    message: string,
    readonly providerRef: string | null = null,
    readonly uncertain: boolean = false,
    readonly nothingNew: boolean = false,
  ) {
    super(message);
    this.name = "ProviderOrderError";
  }
}

/**
 * The vendor's final word on an order: a successful lookup says it ended failed or canceled.
 * Only this may turn an order
 * that was pending at the vendor into a failure, which unlocks a decline (points back); any other
 * error while checking a pending order leaves it pending (the gift card may still go out).
 */
export class ProviderOrderFinalError extends ProviderOrderError {
  constructor(provider: FulfillmentProviderId, message: string, providerRef: string | null = null) {
    super(provider, message, providerRef, false, false);
    this.name = "ProviderOrderFinalError";
  }
}

/**
 * The vendor has no order for this request with the current account (looked up by the
 * redemption id, once it can't still be on its way). Uncertain: the order may exist in another
 * account or environment, so it stays pending (no decline, no refund). Sending it again is safe:
 * the vendor keys orders by the redemption id, so it never buys twice in one account.
 */
export class ProviderOrderNotFoundError extends ProviderOrderError {
  constructor(provider: FulfillmentProviderId, message: string) {
    // Nothing new: the saved attempt and its time stay (so the in-flight wait isn't restarted).
    super(provider, message, null, true, true);
    this.name = "ProviderOrderNotFoundError";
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
