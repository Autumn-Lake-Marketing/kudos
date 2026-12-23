/**
 * Dark stub for a later vendor integration (Printful). It holds no keys, makes no HTTP calls and
 * places no orders: with the flag off every call throws ProviderDisabledError, and with it on
 * every call throws ProviderNotImplementedError. A later phase replaces the method bodies (see
 * README). Gift cards have a real adapter now: ./tremendous/provider.ts.
 */
import { ProviderDisabledError, ProviderNotImplementedError, type Env, type FulfillmentOrder, type FulfillmentProvider } from "./provider";

abstract class StubProvider implements FulfillmentProvider {
  abstract readonly id: "printful";
  abstract readonly label: string;
  /** A stub never places orders: it takes the plain path and refuses before anything is recorded. */
  readonly automatic = false;
  /** Env flag that would turn the adapter on. */
  abstract readonly flag: string;
  /** Env names a real integration would need (presence only is reported; values are never read out). */
  abstract readonly settings: readonly string[];

  constructor(protected readonly env: Env) {}

  isEnabled() {
    return this.env[this.flag] === "1";
  }

  /** Which of the needed settings are present, for the admin status panel. */
  configured(): Record<string, boolean> {
    return Object.fromEntries(this.settings.map((name) => [name, Boolean(this.env[name])]));
  }

  protected refuse(): never {
    if (!this.isEnabled()) throw new ProviderDisabledError(this.id, this.flag);
    throw new ProviderNotImplementedError(this.id);
  }

  async placeOrder(_order: FulfillmentOrder, _input: { providerRef: string | null }): Promise<{ providerRef: string | null }> {
    return this.refuse();
  }

  async markShipped(_order: FulfillmentOrder, _input: { trackingUrl: string | null }): Promise<{ trackingUrl: string | null }> {
    return this.refuse();
  }

  async issueGiftCardCode(_order: FulfillmentOrder, _input: { code: string | null }): Promise<{ code: string }> {
    return this.refuse();
  }

  async markDelivered(_order: FulfillmentOrder): Promise<void> {
    return this.refuse();
  }
}

/** Print-on-demand apparel (Printful). */
export class PrintfulProvider extends StubProvider {
  readonly id = "printful" as const;
  readonly label = "Printful apparel (stub)";
  readonly flag = "KUDOS_PRINTFUL_ENABLED";
  readonly settings = ["KUDOS_PRINTFUL_API_KEY", "KUDOS_PRINTFUL_STORE_ID"] as const;
}
