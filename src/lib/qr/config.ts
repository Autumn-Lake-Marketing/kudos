import "server-only";
import { siteUrl } from "@/lib/config";
import { isDemoMode } from "@/lib/demo";
import { qrPath } from "./token";

/** Only for `next dev` demo mode and the tests: never used when NODE_ENV is production. */
const DEV_ONLY_KEY = "kudos-qr-dev-only-key-not-for-production";

/**
 * KUDOS_QR_HASH_KEY (signs QR forms, hashes client IPs), or null: then every QR page shows the
 * generic "isn't active" page and nothing is accepted. Demo mode and tests use a fixed dev key.
 */
export function qrHashKey(): string | null {
  const key = process.env.KUDOS_QR_HASH_KEY?.trim();
  if (key && key.length >= 16) return key;
  if (isDemoMode() || process.env.NODE_ENV === "test") return DEV_ONLY_KEY;
  return null;
}

/** Cloudflare Turnstile, when both keys are set (the site key goes to the browser; the secret never does). */
export function turnstileKeys(): { siteKey: string; secretKey: string } | null {
  const siteKey = process.env.KUDOS_TURNSTILE_SITE_KEY?.trim();
  const secretKey = process.env.KUDOS_TURNSTILE_SECRET_KEY?.trim();
  return siteKey && secretKey ? { siteKey, secretKey } : null;
}

/** The code's public URL (NEXT_PUBLIC_SITE_URL, else the request's own origin). */
export function qrPublicUrl(token: string, fallbackOrigin?: string | null): string | null {
  const base = siteUrl() ?? fallbackOrigin?.replace(/\/+$/, "") ?? null;
  return base ? `${base}${qrPath(token)}` : null;
}
