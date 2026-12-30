/**
 * Fetches one product page for the daily price check: a plain GET that says who it is, with a time
 * limit, a size cap and a few redirects at most. Buy links are typed by admins, so every address
 * (each redirect too) must be a public https site: never an IP address, a local name, or a name that
 * points inside a private network. That last check is the connection's own DNS lookup, so the address
 * checked is the address connected to. A store that refuses isn't tried again or worked around, and
 * Amazon is never requested at all.
 */
import "server-only";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { AMAZON_REDIRECT_REASON, isAmazonHost } from "./amazon";

export const PAGE_TIMEOUT_MS = 8_000;
/** Enough for any store's <head> and product data; the rest of a bigger page is left. */
export const PAGE_MAX_BYTES = 3 * 1024 * 1024;
export const PAGE_MAX_REDIRECTS = 4;
export const PRICE_CHECK_USER_AGENT = "KudosPriceCheck/1.0 (one automated price check a day)";

export type PageResult = { ok: true; html: string; url: string } | { ok: false; reason: string };

type Get = (url: URL, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

export interface FetchPageDeps {
  /** Tests: one GET, no redirects followed (default: getWith(publicLookup())). */
  fetchImpl?: Get;
  /** Every address a host name points at. */
  resolve?: (host: string) => Promise<string[]>;
  timeoutMs?: number;
  maxBytes?: number;
}

const resolveHost = async (host: string) => (await lookup(host, { all: true })).map((a) => a.address);

const NOT_PUBLIC = "The buy link isn't a public web address.";
class PrivateAddressError extends Error {}
/** A status a Response can't have: some stores answer bots with 999. */
class OddStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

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
  // Global IPv6 unicast is 2000::/3, minus the ranges that carry an IPv4 address inside (6to4 2002::/16,
  // Teredo 2001::/32) and the one for examples (2001:db8::/32). Everything else isn't a store.
  return isIP(ip) !== 6 || !/^[23][0-9a-f]{3}:/i.test(ip) || /^2002:/i.test(ip) || /^2001:(?:0{0,4}:|0?db8:)/i.test(ip);
}

/** The connection's DNS lookup: refuses a name with any address that isn't public, before connecting. */
export function publicLookup(resolve: (host: string) => Promise<string[]>): LookupFunction {
  return (host, options, callback) => {
    resolve(host).then(
      (addresses) => {
        if (addresses.length === 0 || addresses.some(isPrivateAddress)) return callback(new PrivateAddressError(NOT_PUBLIC), "", 0);
        const found = addresses.map((address) => ({ address, family: isIP(address) }));
        if (options.all) callback(null, found);
        else callback(null, found[0]!.address, found[0]!.family);
      },
      (error: NodeJS.ErrnoException) => callback(error, "", 0),
    );
  };
}

/** One GET that finds the address with `lookup` (publicLookup()). Redirects aren't followed. `send`: tests use plain http. */
export function getWith(lookup: LookupFunction, send: typeof request = request): Get {
  return (url, { signal, headers }) =>
    new Promise((done, fail) => {
      // A connection of its own (agent: false), but not announced as one: told "Connection: close", some
      // stores drop it in the middle of the page.
      const req = send(url, { signal, headers: { ...headers, "Accept-Encoding": "identity", Connection: "keep-alive" }, lookup, agent: false }, (res) => {
        try {
          const kept = new Headers();
          for (const name of ["location", "content-type"] as const) if (res.headers[name]) kept.set(name, res.headers[name]);
          const status = res.statusCode ?? 502;
          if (status < 200 || status > 599) throw new OddStatusError(status);
          const empty = status === 204 || status === 205 || status === 304;
          if (empty) res.resume();
          done(new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, headers: kept }));
        } catch (error) {
          // Thrown from this callback it would crash the run.
          res.destroy();
          fail(error);
        }
      });
      req.on("error", fail);
      req.end();
    });
}

/** Whether the address itself (before any lookup) is a public https site's. */
function isPublicUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  return !host.startsWith("[") && isIP(host) === 0 && host.includes(".") && !/\.(local|localhost|internal|home|lan|test|invalid)\.?$/.test(host);
}

function statusReason(status: number): string {
  if (status === 404 || status === 410) return `The page is gone (HTTP ${status}): the link may be old, or the item discontinued.`;
  if (status === 401 || status === 403 || status === 429 || status === 503 || status > 599) return `The store blocked the check (HTTP ${status}).`;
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
  const get = deps.fetchImpl ?? getWith(publicLookup(deps.resolve ?? resolveHost));
  // One limit for the whole visit, redirects and body included.
  const signal = AbortSignal.timeout(deps.timeoutMs ?? PAGE_TIMEOUT_MS);
  try {
    let url = new URL(link);
    for (let hop = 0; hop <= PAGE_MAX_REDIRECTS; hop++) {
      if (!isPublicUrl(url)) return { ok: false, reason: NOT_PUBLIC };
      // Never Amazon, on the link itself or any redirect: checked before connecting.
      if (isAmazonHost(url.hostname)) return { ok: false, reason: AMAZON_REDIRECT_REASON };
      const res = await get(url, {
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
    if (error instanceof PrivateAddressError) return { ok: false, reason: NOT_PUBLIC };
    if (error instanceof OddStatusError) return { ok: false, reason: statusReason(error.status) };
    return { ok: false, reason: signal.aborted ? "The store took too long to answer." : "The store couldn't be reached." };
  }
}
