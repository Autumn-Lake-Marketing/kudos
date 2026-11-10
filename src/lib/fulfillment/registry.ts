import type { Prize } from "@/lib/domain/types";
import { ManualProvider } from "./manual";
import type { Env, FulfillmentProvider } from "./provider";
import { PrintfulProvider, TremendousGiftCardProvider } from "./stubs";

/** The env flags and settings the provider stubs look at (so they're documented in one place). */
export function providerEnv(): Env {
  return {
    KUDOS_TREMENDOUS_ENABLED: process.env.KUDOS_TREMENDOUS_ENABLED,
    KUDOS_TREMENDOUS_API_KEY: process.env.KUDOS_TREMENDOUS_API_KEY,
    KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: process.env.KUDOS_TREMENDOUS_FUNDING_SOURCE_ID,
    KUDOS_PRINTFUL_ENABLED: process.env.KUDOS_PRINTFUL_ENABLED,
    KUDOS_PRINTFUL_API_KEY: process.env.KUDOS_PRINTFUL_API_KEY,
    KUDOS_PRINTFUL_STORE_ID: process.env.KUDOS_PRINTFUL_STORE_ID,
  };
}

/**
 * Who fulfills a prize: manual, unless a vendor adapter's flag is on for that prize type.
 * With every flag off (the default, and the only supported setting in Phase 2) the stubs are
 * never reached.
 */
export function providerFor(prize: Pick<Prize, "type">, env: Env = providerEnv()): FulfillmentProvider {
  if (prize.type === "gift_card") {
    const tremendous = new TremendousGiftCardProvider(env);
    if (tremendous.isEnabled()) return tremendous;
  }
  if (prize.type === "apparel") {
    const printful = new PrintfulProvider(env);
    if (printful.isEnabled()) return printful;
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
