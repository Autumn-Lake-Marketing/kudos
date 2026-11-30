import "server-only";
import { headers } from "next/headers";

/**
 * This request's own origin (https://host), for links when NEXT_PUBLIC_SITE_URL isn't set. Null
 * outside a request or with a host that doesn't look like one.
 */
export async function requestOrigin(): Promise<string | null> {
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (!host || !/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return null;
    const proto = h.get("x-forwarded-proto") === "http" || host.startsWith("localhost") ? "http" : "https";
    return `${proto}://${host}`;
  } catch {
    return null;
  }
}

/**
 * Same-origin check for the public POSTs: the browser's Origin header must be this site (the
 * request's own host, or NEXT_PUBLIC_SITE_URL). A missing Origin is refused (every browser sends
 * one on a POST from a page).
 */
export function isSameOrigin(origin: string | null, allowed: readonly (string | null)[]): boolean {
  if (!origin || origin === "null") return false;
  let o: string;
  try {
    o = new URL(origin).origin;
  } catch {
    return false;
  }
  return allowed.some((a) => {
    if (!a) return false;
    try {
      return new URL(a).origin === o;
    } catch {
      return false;
    }
  });
}

/** The origins a POST to us may come from: this request's own host, and NEXT_PUBLIC_SITE_URL. */
export function allowedOrigins(h: Pick<Headers, "get">, site: string | null): string[] {
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const out: string[] = [];
  if (host && /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) {
    const forwarded = h.get("x-forwarded-proto");
    const proto = forwarded === "http" || forwarded === "https" ? forwarded : /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https";
    out.push(`${proto}://${host}`);
  }
  if (site) out.push(site);
  return out;
}
