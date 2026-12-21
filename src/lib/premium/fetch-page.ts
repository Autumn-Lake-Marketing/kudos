/**
 * Fetches one product page for the daily price check: a plain GET that says who it is, with a time
 * limit, a size cap and a few redirects at most. Buy links are typed by admins, so every address
 * (each redirect too) must be a public https site: never an IP address, a local name, or a name that
 * points inside a private network. A store that refuses isn't tried again or worked around.
 */
import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const PAGE_TIMEOUT_MS = 8_000;
/** Enough for any store's <head> and product data; the rest of a bigger page is left. */
export const PAGE_MAX_BYTES = 3 * 1024 * 1024;
export const PAGE_MAX_REDIRECTS = 4;
export const PRICE_CHECK_USER_AGENT = "KudosPriceCheck/1.0 (one automated price check a day)";

export type PageResult = { ok: true; html: string; url: string } | { ok: false; reason: string };

export interface FetchPageDeps {
  fetchImpl?: typeof fetch;
  /** Every address a host name points at. */
  resolve?: (host: string) => Promise<string[]>;
  timeoutMs?: number;
  maxBytes?: number;
}

const resolveHost = async (host: string) => (await lookup(host, { all: true })).map((a) => a.address);

/** Loopback, private, link-local, shared, multicast and reserved ranges (IPv4, IPv6 and IPv4 inside IPv6). */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const ip = mapped ?? address;
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split(".").map(Number) as [number, number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113)
    );
  }
  // Global IPv6 unicast is 2000::/3; 2001:db8::/32 is for examples. Everything else isn't a store.
  return isIP(ip) !== 6 || !/^[23][0-9a-f]{0,3}:/i.test(ip) || /^2001:0?db8:/i.test(ip);
}

/** Why this address can't be fetched, or null. */
async function addressProblem(url: URL, resolve: (host: string) => Promise<string[]>): Promise<string | null> {
  const host = url.hostname.toLowerCase();
  const bad = "The buy link isn't a public web address.";
  if (url.protocol !== "https:" || url.username || url.password || url.port) return bad;
  if (host.startsWith("[") || isIP(host) !== 0 || !host.includes(".") || /\.(local|localhost|internal|home|lan|test|invalid)\.?$/.test(host)) return bad;
  const addresses = await resolve(host);
  return addresses.length === 0 || addresses.some(isPrivateAddress) ? bad : null;
}

function statusReason(status: number): string {
  if (status === 404 || status === 410) return `The page is gone (HTTP ${status}): the link may be old, or the item discontinued.`;
  if (status === 401 || status === 403 || status === 429 || status === 503) return `The store blocked the check (HTTP ${status}).`;
  return `The store answered with an error (HTTP ${status}).`;
}

/** The body as text, up to `max` bytes. */
async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks).subarray(0, max));
}

export async function fetchProductPage(link: string, deps: FetchPageDeps = {}): Promise<PageResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const resolve = deps.resolve ?? resolveHost;
  // One limit for the whole visit, redirects and body included.
  const signal = AbortSignal.timeout(deps.timeoutMs ?? PAGE_TIMEOUT_MS);
  try {
    let url = new URL(link);
    for (let hop = 0; hop <= PAGE_MAX_REDIRECTS; hop++) {
      const problem = await addressProblem(url, resolve);
      if (problem) return { ok: false, reason: problem };
      const res = await fetchImpl(url, {
        redirect: "manual",
        cache: "no-store",
        signal,
        headers: { "User-Agent": PRICE_CHECK_USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined);
        const location = res.headers.get("location");
        if (!location) return { ok: false, reason: statusReason(res.status) };
        url = new URL(location, url);
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, reason: statusReason(res.status) };
      }
      const type = res.headers.get("content-type");
      if (type && !/html/i.test(type)) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, reason: "The buy link isn't a web page." };
      }
      return { ok: true, html: await readCapped(res, deps.maxBytes ?? PAGE_MAX_BYTES), url: url.toString() };
    }
    return { ok: false, reason: "The store kept redirecting the check." };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "The store took too long to answer." : "The store couldn't be reached." };
  }
}
