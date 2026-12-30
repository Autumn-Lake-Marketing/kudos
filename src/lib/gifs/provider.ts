/**
 * Which GIF service is on, if any. Off by default: only KUDOS_GIF_PROVIDER=klipy (with
 * KLIPY_APP_KEY) or =giphy (with GIPHY_API_KEY) turns one on; anything else, or a missing key,
 * means curated GIFs only and no HTTP at all.
 */
import { createHmac } from "node:crypto";
import { GiphyProvider } from "./giphy";
import { KlipyProvider } from "./klipy";
import type { FetchLike, GifEnv, GifProvider, GifServiceName } from "./types";

/** The GIF variables as the server sees them (names only in .env.example). */
export function gifEnv(): GifEnv {
  return {
    KUDOS_GIF_PROVIDER: process.env.KUDOS_GIF_PROVIDER,
    KLIPY_APP_KEY: process.env.KLIPY_APP_KEY,
    GIPHY_API_KEY: process.env.GIPHY_API_KEY,
    KUDOS_GIF_ID_SECRET: process.env.KUDOS_GIF_ID_SECRET,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  };
}

/** The service KUDOS_GIF_PROVIDER names ("off", unset or anything else: none). */
export function chosenService(env: GifEnv): GifServiceName | null {
  const name = env.KUDOS_GIF_PROVIDER?.trim().toLowerCase();
  return name === "klipy" || name === "giphy" ? name : null;
}

function keyFor(name: GifServiceName, env: GifEnv): string | null {
  return (name === "klipy" ? env.KLIPY_APP_KEY : env.GIPHY_API_KEY)?.trim() || null;
}

/** On only when a service is chosen and its key is set (the form shows search only then). */
export function providerEnabled(env: GifEnv): boolean {
  const name = chosenService(env);
  return name !== null && keyFor(name, env) !== null;
}

/** For Settings → GIFs: off, connected, or chosen with no key (never the key itself). */
export type GifServiceStatus = "off" | "connected" | "missing_key";

export function gifServiceStatus(env: GifEnv): GifServiceStatus {
  const name = chosenService(env);
  if (!name) return "off";
  return keyFor(name, env) ? "connected" : "missing_key";
}

export const GIF_SERVICE_STATUS_TEXT: Readonly<Record<GifServiceStatus, string>> = {
  off: "Using your curated GIFs (GIF service off)",
  connected: "GIF service connected",
  missing_key: "GIF service on but no key set: using your curated GIFs",
};

/** The service to search, or null (off, or no key): nothing to call. */
export function gifProvider(env: GifEnv, fetchImpl: FetchLike = fetch as unknown as FetchLike): GifProvider | null {
  const name = chosenService(env);
  const key = name ? keyFor(name, env) : null;
  if (!name || !key) return null;
  return name === "klipy" ? new KlipyProvider(key, fetchImpl) : new GiphyProvider(key, fetchImpl);
}

/**
 * The id a GIF service sees for the giver: an HMAC of their Kudos person id with
 * KUDOS_GIF_ID_SECRET (never a Slack id or an email). No secret: none is sent.
 */
export function gifCustomerId(personId: string | null | undefined, env: GifEnv): string | null {
  const secret = env.KUDOS_GIF_ID_SECRET?.trim();
  if (!secret || !personId) return null;
  return createHmac("sha256", secret).update(`kudos-gif:${personId}`).digest("hex").slice(0, 32);
}
