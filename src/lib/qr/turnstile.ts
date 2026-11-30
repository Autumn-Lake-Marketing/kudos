/**
 * Cloudflare Turnstile's server-side check (siteverify). Used on the visitor form when both keys
 * are set (KUDOS_TURNSTILE_SITE_KEY / KUDOS_TURNSTILE_SECRET_KEY). Fails closed: no token, a
 * network error, a timeout or anything but `success: true` is a failure. Tests pass their own fetch.
 */
export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js";
/** The widget's hidden field in the form. */
export const TURNSTILE_FIELD = "cf-turnstile-response";

export async function verifyTurnstile(input: { secret: string; token: string; ip: string | null }, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!input.secret || !input.token || input.token.length > 2048) return false;
  const body = new URLSearchParams({ secret: input.secret, response: input.token });
  if (input.ip && input.ip !== "unknown") body.set("remoteip", input.ip);
  try {
    const res = await fetchImpl(TURNSTILE_VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(5000), redirect: "error", cache: "no-store" });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: unknown };
    return data.success === true;
  } catch {
    return false;
  }
}
