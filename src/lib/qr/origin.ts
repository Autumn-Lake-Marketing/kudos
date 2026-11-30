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
