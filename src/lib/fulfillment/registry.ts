import type { Prize, Redemption } from "@/lib/domain/types";
import { ManualProvider } from "./manual";
import type { Env, FulfillmentProvider } from "./provider";
import { PrintfulProvider } from "./stubs";
import { TremendousGiftCardProvider } from "./tremendous/provider";

/** The env flags and settings the vendor adapters look at (so they're documented in one place). */
export function providerEnv(): Env {
  return {
    KUDOS_TREMENDOUS_ENABLED: process.env.KUDOS_TREMENDOUS_ENABLED,
    KUDOS_TREMENDOUS_API_KEY: process.env.KUDOS_TREMENDOUS_API_KEY,
    KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: process.env.KUDOS_TREMENDOUS_FUNDING_SOURCE_ID,
    KUDOS_TREMENDOUS_BASE_URL: process.env.KUDOS_TREMENDOUS_BASE_URL,
    KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST: process.env.KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST,
    KUDOS_PRINTFUL_ENABLED: process.env.KUDOS_PRINTFUL_ENABLED,
    KUDOS_PRINTFUL_API_KEY: process.env.KUDOS_PRINTFUL_API_KEY,
    KUDOS_PRINTFUL_STORE_ID: process.env.KUDOS_PRINTFUL_STORE_ID,
  };
}

let warnedPrintful = false;

/**
 * Who fulfills a prize: manual, unless Tremendous is on for gift cards. Apparel always stays
 * manual: the Printful adapter is a stub that can't place orders, so routing to it would only
 * leave requests stuck. KUDOS_PRINTFUL_ENABLED=1 is ignored (and said so once in the log) until a
 * real adapter exists. With every flag off (the default) no vendor adapter is reached.
 */
export function providerFor(prize: Pick<Prize, "type">, env: Env = providerEnv()): FulfillmentProvider {
  if (prize.type === "gift_card") {
    const tremendous = new TremendousGiftCardProvider(env);
    if (tremendous.isEnabled()) return tremendous;
  }
  if (prize.type === "apparel" && new PrintfulProvider(env).isEnabled() && !warnedPrintful) {
    warnedPrintful = true;
    console.warn("KUDOS_PRINTFUL_ENABLED is set, but the Printful adapter is a stub that places no orders, so apparel stays manual. The flag is ignored.");
  }
  return new ManualProvider();
}

/**
 * Who handles the next step of this redemption. The prize type and flags decide (providerFor),
 * except for a gift card that's already ordered: it stays with whoever placed the order,
 * Tremendous only if Tremendous actually completed it and is still turned on; one ordered by
 * hand (or with Tremendous switched off since) carries on by hand.
 */
export function providerForRedemption(
  prize: Pick<Prize, "type">,
  redemption: Pick<Redemption, "status" | "provider" | "providerStatus">,
  env: Env = providerEnv(),
): FulfillmentProvider {
  if (prize.type !== "gift_card" || redemption.status === "requested" || redemption.status === "approved") return providerFor(prize, env);
  if (redemption.provider === "tremendous" && redemption.providerStatus === "placed") {
    const tremendous = new TremendousGiftCardProvider(env);
    if (tremendous.isEnabled()) return tremendous;
  }
  return new ManualProvider();
}

export interface ProviderStatus {
  id: string;
  label: string;
  enabled: boolean;
  configured: Record<string, boolean>;
}

/** For the admin Settings page: what's on, and which settings are present (never their values). */
export function providerStatuses(env: Env = providerEnv()): ProviderStatus[] {
  const manual = new ManualProvider();
  return [
    { id: manual.id, label: manual.label, enabled: true, configured: {} },
    ...[new TremendousGiftCardProvider(env), new PrintfulProvider(env)].map((p) => ({
      id: p.id,
      label: p.label,
      enabled: p.isEnabled(),
      configured: p.configured(),
    })),
  ];
}
