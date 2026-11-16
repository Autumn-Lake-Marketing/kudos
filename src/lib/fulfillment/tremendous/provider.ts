/**
 * Gift cards bought through Tremendous. Off unless KUDOS_TREMENDOUS_ENABLED is "1": then every
 * method refuses with ProviderDisabledError before any HTTP call, exactly like the old stub, and
 * gift cards are fulfilled by hand. On, it talks to the sandbox unless KUDOS_TREMENDOUS_BASE_URL
 * points somewhere else.
 *
 * An order is one reward with LINK delivery and external_id = the redemption id, so a retry
 * (after a timeout, a 5xx, or a double click) gets the same order back instead of a second one.
 * The reward link comes back to Kudos, which saves it like a gift-card code and DMs it to the
 * requester; Tremendous never emails anyone.
 */
import { formatDenomination } from "@/lib/points/catalogue";
import {
  ProviderConfigError,
  ProviderDisabledError,
  ProviderOrderError,
  ProviderOrderFinalError,
  ProviderOrderNotFoundError,
  type Env,
  type FulfillmentOrder,
  type FulfillmentProvider,
  type PlacedOrder,
} from "../provider";
import { TremendousApiError, TremendousClient, type FetchLike, type TremendousOrder, type TremendousProduct } from "./client";
import { isSandbox, TREMENDOUS_FLAG, TREMENDOUS_ID, tremendousConfig, tremendousEnabled } from "./config";

/** Order states where Tremendous accepted the order but hasn't delivered the reward yet. */
const WAITING = new Set(["OPEN", "PENDING APPROVAL", "PENDING INTERNAL PAYMENT APPROVAL", "PENDING SETTLEMENT"]);
const DEAD = new Set(["FAILED", "CANCELED"]);

/** Kudos gift-card amounts are in US dollars. */
const CURRENCY = "USD";

/**
 * How long after sending an order a "no such order" answer still isn't proof that nothing was
 * bought (the first request may still be on its way). Longer than the client timeout.
 */
export const IN_FLIGHT_MS = 2 * 60_000;

export interface ProductMatch {
  id: string;
  name: string;
  category: string | null;
  /** USD range Tremendous sells it in, when it says. */
  min: number | null;
  max: number | null;
}

export interface TremendousBalance {
  fundingSourceId: string;
  method: string;
  /** Available funds, in `currency` (the list endpoint's figure can lag a little). */
  amount: number | null;
  currency: string;
}

/**
 * Turns anything the client threw into a ProviderOrderError with an admin-safe message. Timeouts,
 * network errors, 5xx and unreadable answers are uncertain: the order may exist anyway.
 */
function vendorError(error: unknown, providerRef: string | null = null): ProviderOrderError {
  if (error instanceof ProviderOrderError) return error;
  if (error instanceof TremendousApiError) {
    const uncertain = error.kind !== "http" || (error.status !== null && error.status >= 500);
    return new ProviderOrderError("tremendous", error.message, providerRef, uncertain);
  }
  return new ProviderOrderError("tremendous", "Something unexpected went wrong talking to Tremendous. Retrying is safe: it reuses the same order.", providerRef, true);
}

export class TremendousGiftCardProvider implements FulfillmentProvider {
  readonly id = "tremendous" as const;
  readonly automatic = true;
  readonly flag = TREMENDOUS_FLAG;
  /** Env names it needs (presence only is reported; values are never read out). */
  readonly settings = ["KUDOS_TREMENDOUS_API_KEY", "KUDOS_TREMENDOUS_FUNDING_SOURCE_ID", "KUDOS_TREMENDOUS_BASE_URL"] as const;

  constructor(
    private readonly env: Env,
    private readonly fetchImpl?: FetchLike,
  ) {}

  get label() {
    return isSandbox(this.env) ? "Tremendous gift cards (sandbox)" : "Tremendous gift cards (live account)";
  }

  isEnabled() {
    return tremendousEnabled(this.env);
  }

  /** Which settings are present, for the admin status panel. The base URL is optional (empty = sandbox). */
  configured(): Record<string, boolean> {
    return Object.fromEntries(this.settings.map((name) => [name, Boolean(this.env[name]?.trim())]));
  }

  /** The client, or a clear refusal before any HTTP call (flag off, or settings missing). */
  private client(ordering = true): TremendousClient {
    if (!this.isEnabled()) throw new ProviderDisabledError(this.id, this.flag);
    const config = tremendousConfig(this.env);
    if (!config.ok) {
      throw new ProviderConfigError(this.id, `Tremendous is turned on but not set up: ${config.problems.join("; ")}.${ordering ? " Nothing was ordered." : ""}`);
    }
    return new TremendousClient(config.config, this.fetchImpl);
  }

  /**
   * The product and face value to buy: the snapshot taken when it was requested (review F13), so
   * re-mapping the amount afterwards can't change what this request gets. A request made before
   * the amount was mapped (or before snapshots existed) uses the amount's current mapping.
   */
  private denomination(order: FulfillmentOrder): { productId: string; valueCents: number } {
    const r = order.redemption;
    const denom = order.prize.denominations.find((d) => d.id === r.denominationId);
    if (!denom && !r.valueCents) throw new ProviderConfigError(this.id, "This request has no gift card amount, so it can't be ordered from Tremendous. Nothing was ordered.");
    const valueCents = r.valueCents ?? denom!.valueCents;
    const productId = r.tremendousProductId ?? denom?.tremendousProductId ?? null;
    if (!productId || !TREMENDOUS_ID.test(productId)) {
      throw new ProviderConfigError(
        this.id,
        `The ${formatDenomination(valueCents)} amount of “${order.prize.name}” isn't linked to a Tremendous product yet. Pick its gift card from the catalog on the prize's edit page, then retry. Nothing was ordered.`,
      );
    }
    return { productId, valueCents };
  }

  /**
   * What an order means for Kudos: done (with its link when we can get it), still waiting, or
   * failed. A completed order is never reported as a failure: the gift card was bought, so it
   * must be marked ordered even if fetching its link fails (the admin sends the link later).
   */
  private async outcome(client: TremendousClient, order: TremendousOrder): Promise<PlacedOrder> {
    if (order.status === "EXECUTED") {
      const reward = order.rewards?.[0];
      if (!reward?.id) {
        return { providerRef: order.id, giftCardCode: null, vendorStatus: order.status, note: `Tremendous completed order ${order.id} but sent no reward with it. Check it in Tremendous.` };
      }
      let link = reward.delivery?.link ?? null;
      let note: string | null = null;
      if (!link) {
        try {
          link = await client.generateRewardLink(reward.id);
        } catch (error) {
          note = `Couldn't get the gift card link yet: ${vendorError(error).message} Use “Send the link” to try again.`;
        }
      }
      return { providerRef: order.id, giftCardCode: link, vendorStatus: order.status, note };
    }
    if (DEAD.has(order.status)) {
      // Tremendous answers every later request with the same external_id with this same order,
      // so it can't be re-sent for this redemption.
      throw new ProviderOrderFinalError(
        this.id,
        `Tremendous marked order ${order.id} as ${order.status.toLowerCase()}, so no gift card was delivered. Tremendous won't take a second order for the same request: decline it (the points go back) so they can request it again, or turn Tremendous off and buy it by hand.`,
        order.id,
      );
    }
    // Waiting for approval or payment in Tremendous (or a state we don't know yet): not spent.
    return { providerRef: order.id, pending: true, vendorStatus: WAITING.has(order.status) ? order.status : `status ${order.status}` };
  }

  /**
   * Buys the gift card. A repeat for the same redemption gets the same Tremendous order back
   * (even if the product mapping changed in between), so it never buys twice.
   */
  async placeOrder(order: FulfillmentOrder, _input: { providerRef: string | null }): Promise<PlacedOrder> {
    const client = this.client();
    const denom = this.denomination(order);
    let placed: TremendousOrder;
    try {
      placed = (
        await client.createOrder({
          externalId: order.redemption.id,
          productId: denom.productId,
          denomination: denom.valueCents / 100,
          currencyCode: CURRENCY,
          recipient: { name: order.person.realName ?? order.person.displayName, email: order.person.email },
        })
      ).order;
    } catch (error) {
      throw vendorError(error);
    }
    return this.outcome(client, placed);
  }

  /** Re-reads the order (by its Tremendous id, or by the redemption id). Never buys anything. */
  async checkOrder(order: FulfillmentOrder): Promise<PlacedOrder> {
    const client = this.client();
    const r = order.redemption;
    const ref = r.provider === this.id && r.providerRef ? r.providerRef : r.id;
    let found: TremendousOrder;
    try {
      found = await client.getOrder(ref);
    } catch (error) {
      if (error instanceof TremendousApiError && error.status === 404) {
        // Right after sending, the first request may still be on its way: not proof of anything yet.
        const sentAt = r.providerStatus === "pending" && !r.providerRef ? r.providerUpdatedAt : null;
        if (sentAt && Date.now() - sentAt.getTime() < IN_FLIGHT_MS) {
          throw new ProviderOrderError(this.id, "Tremendous doesn't show this order yet; it was sent moments ago. Wait a couple of minutes, then check again.", null, true, true);
        }
        // A Tremendous order id it doesn't know means a different account or base URL, not "never
        // bought": that one stays uncertain.
        if (ref !== r.id) {
          throw new ProviderOrderError(
            this.id,
            `Tremendous doesn't know order ${ref} with this API key. Check the account and KUDOS_TREMENDOUS_BASE_URL before doing anything else.`,
            r.providerRef,
            true,
          );
        }
        // Not proof that nothing was bought (another account or base URL may have it): it stays
        // pending. Sending it again can't buy twice here (same external_id).
        throw new ProviderOrderNotFoundError(
          this.id,
          "Tremendous has no order for this request with this API key. Check the API key and KUDOS_TREMENDOUS_BASE_URL first; if they're the account it was sent to, use “Send to Tremendous again” (it won't buy it twice in the same Tremendous account).",
        );
      }
      throw vendorError(error, r.providerRef);
    }
    return this.outcome(client, found);
  }

  /** The link for an order Tremendous already completed (e.g. if saving it was interrupted). */
  async issueGiftCardCode(order: FulfillmentOrder, _input: { code: string | null }): Promise<{ code: string }> {
    const client = this.client();
    const ref = order.redemption.providerRef;
    if (!ref) throw new ProviderOrderError(this.id, "This request has no Tremendous order to get a link from.");
    let found: TremendousOrder;
    try {
      found = await client.getOrder(ref);
    } catch (error) {
      throw vendorError(error, ref);
    }
    const result = await this.outcome(client, found);
    if (!result.giftCardCode) {
      throw new ProviderOrderError(this.id, result.note ?? `Tremendous order ${ref} isn't complete yet (${result.vendorStatus}). Try again once it is.`, ref);
    }
    return { code: result.giftCardCode };
  }

  async markShipped(_order: FulfillmentOrder, _input: { trackingUrl: string | null }): Promise<{ trackingUrl: string | null }> {
    this.client();
    throw new ProviderOrderError(this.id, "Tremendous gift cards are sent as a link, not shipped.");
  }

  /** Nothing to tell Tremendous: the link was already sent. */
  async markDelivered(_order: FulfillmentOrder): Promise<void> {
    if (!this.isEnabled()) throw new ProviderDisabledError(this.id, this.flag);
  }

  /**
   * Products for the admin's mapping search: an exact product id, or names containing the text.
   * USD products only (Kudos amounts are dollars).
   */
  async searchProducts(query: string, limit = 20): Promise<ProductMatch[]> {
    const client = this.client(false);
    const q = query.trim().toLowerCase();
    if (!q) return [];
    let products: TremendousProduct[];
    try {
      products = await client.listProducts({ currency: CURRENCY });
    } catch (error) {
      throw vendorError(error);
    }
    const byId = products.filter((p) => p.id.toLowerCase() === q);
    const byName = products.filter((p) => p.id.toLowerCase() !== q && p.name.toLowerCase().includes(q));
    return [...byId, ...byName].slice(0, limit).map((p) => {
      const sku = p.skus?.find((s) => !s.currency_code || s.currency_code === CURRENCY);
      return { id: p.id, name: p.name, category: p.category ?? null, min: sku?.min ?? null, max: sku?.max ?? null };
    });
  }

  /** The configured funding source's available balance (one cheap GET). */
  async balance(): Promise<TremendousBalance> {
    const client = this.client(false);
    const wanted = this.env.KUDOS_TREMENDOUS_FUNDING_SOURCE_ID!.trim();
    let sources;
    try {
      sources = await client.listFundingSources();
    } catch (error) {
      throw vendorError(error);
    }
    const source =
      sources.find((s) => s.id === wanted) ?? (/^balance$/i.test(wanted) ? sources.find((s) => s.method === "balance") : undefined);
    if (!source) throw new ProviderOrderError(this.id, "Tremendous doesn't list the funding source in KUDOS_TREMENDOUS_FUNDING_SOURCE_ID for this API key.");
    const meta = source.meta ?? {};
    const amount = typeof meta.available_amount === "number" ? meta.available_amount : typeof meta.available_cents === "number" ? meta.available_cents / 100 : null;
    return { fundingSourceId: source.id, method: source.method, amount, currency: meta.currency_code ?? CURRENCY };
  }
}

/** Whether a gift-card amount fits a product's USD range (unknown range = assume it does). */
export function amountFits(product: Pick<ProductMatch, "min" | "max">, valueCents: number): boolean {
  const dollars = valueCents / 100;
  return (product.min === null || dollars >= product.min) && (product.max === null || dollars <= product.max);
}
