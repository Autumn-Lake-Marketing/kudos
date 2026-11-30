/**
 * The QR form's signed token and the client hash (pure; the key comes from the caller).
 *
 * - A form token is issued with the page: `<code id>.<issued at, ms>.<nonce>.<HMAC>`. It must come
 *   back between 3 seconds (a person reads and types; a bot posting at once doesn't) and 2 hours
 *   (a form left open goes stale) after it was issued, for the same code. Its nonce is the
 *   submission's one-time key, so sending the same form twice makes one note.
 * - The client hash is an HMAC of the IP address: rate limits and the spam block count by it, and
 *   it's the only trace of the visitor's network that's stored (never the IP).
 *
 * Both use keys derived from KUDOS_QR_HASH_KEY with a different label each, so one can't stand in
 * for the other.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const FORM_MIN_AGE_MS = 3_000;
export const FORM_MAX_AGE_MS = 2 * 60 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids in tests and demo mode ("mem-…") are fine too: anything without a dot. */
const CODE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const NONCE = /^[A-Za-z0-9_-]{22,64}$/;

function subkey(key: string, label: string): Buffer {
  return createHmac("sha256", key).update(`kudos-qr:${label}`).digest();
}

function sign(key: string, payload: string): string {
  return createHmac("sha256", subkey(key, "form-token")).update(payload).digest("base64url");
}

/** A fresh form token for this code (issued now). */
export function issueFormToken(input: { key: string; codeId: string; now: Date; nonce?: string }): string {
  if (!input.key) throw new Error("issueFormToken: no key");
  if (!CODE_ID.test(input.codeId) && !UUID.test(input.codeId)) throw new Error("issueFormToken: bad code id");
  const nonce = input.nonce ?? randomBytes(18).toString("base64url");
  const payload = `${input.codeId}.${input.now.getTime()}.${nonce}`;
  return `${payload}.${sign(input.key, payload)}`;
}

export type FormTokenCheck = { ok: true; nonce: string } | { ok: false; reason: "invalid" | "too_fast" | "expired" };

/**
 * Checks a token sent back with the form: signed by us, for this code, between 3 seconds and 2
 * hours old. The picker passes `minAgeMs: 0` (a search may come right after the page loads).
 */
export function checkFormToken(token: string, input: { key: string; codeId: string; now: Date; minAgeMs?: number }): FormTokenCheck {
  if (!input.key || typeof token !== "string" || token.length > 300) return { ok: false, reason: "invalid" };
  const parts = token.split(".");
  if (parts.length !== 4) return { ok: false, reason: "invalid" };
  const [codeId, issued, nonce, signature] = parts as [string, string, string, string];
  if (!/^\d{1,15}$/.test(issued) || !NONCE.test(nonce)) return { ok: false, reason: "invalid" };
  const expected = Buffer.from(sign(input.key, `${codeId}.${issued}.${nonce}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "invalid" };
  if (codeId !== input.codeId) return { ok: false, reason: "invalid" };
  const age = input.now.getTime() - Number(issued);
  if (age < (input.minAgeMs ?? FORM_MIN_AGE_MS)) return { ok: false, reason: "too_fast" };
  if (age > FORM_MAX_AGE_MS) return { ok: false, reason: "expired" };
  return { ok: true, nonce };
}

/**
 * The part of an address that names one client: IPv4 as it is, an IPv4-mapped IPv6 address as its
 * IPv4, and any other IPv6 address by its /64 (one subscriber gets a whole /64, so counting single
 * addresses would let one connection rotate past every per-client limit). Anything else: "unknown".
 */
export function clientKey(ip: string): string {
  const v = ip.trim().toLowerCase();
  const mapped = /^(?:::ffff:|0{1,4}(?::0{1,4}){4}:ffff:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  if (mapped) return mapped[1]!;
  // The same written in hex (::ffff:102:304 is 1.2.3.4).
  const mappedHex = /^(?:::ffff:|0{1,4}(?::0{1,4}){4}:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v);
  if (mappedHex) {
    const [hi, lo] = [parseInt(mappedHex[1]!, 16), parseInt(mappedHex[2]!, 16)];
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return v;
  if (!v.includes(":") || v.split("::").length > 2) return "unknown";
  // An embedded IPv4 tail (e.g. 64:ff9b::1.2.3.4) takes two groups; only the first four are kept.
  const plain = v.replace(/\d{1,3}(?:\.\d{1,3}){3}$/, "0:0");
  const [head, tail] = plain.includes("::") ? plain.split("::") : [plain, null];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === null ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return "unknown";
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

function hashFor(subject: string, key: string): string {
  if (!key) throw new Error("clientHash: no key");
  return createHmac("sha256", subkey(key, "client")).update(subject).digest("base64url");
}

/** The client hash of a visitor: HMAC of their address's clientKey() (base64url, 43 characters). Never stores or returns the IP. */
export function clientHash(ip: string, key: string): string {
  return hashFor(`ip:${clientKey(ip)}`, key);
}

/** The client hash of a signed-in teammate (internal codes): their own limits and spam block, not their office network's. */
export function personClientHash(personId: string, key: string): string {
  return hashFor(`person:${personId}`, key);
}

/**
 * The client's IP from the request headers. On Vercel `x-forwarded-for` is set by the platform
 * (its first entry is the client); `x-real-ip` is the fallback. Unknown → "unknown" (one shared
 * bucket, so a client that hides its address shares the limits with every other such client).
 */
export function clientIp(headers: Pick<Headers, "get">): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim() || "";
  return /^[0-9A-Fa-f:.]{2,45}$/.test(ip) ? ip : "unknown";
}
