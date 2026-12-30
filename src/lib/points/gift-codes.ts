/**
 * Gift-card codes and reward links at rest: AES-256-GCM with a server-only key, so a database
 * or service-role leak doesn't hand out cash-equivalent codes. Stored as
 * `enc:v1:<iv>:<ciphertext>:<tag>` (base64url). Older rows saved as plain text still read.
 *
 * KUDOS_GIFT_CODE_KEY: 32 random bytes, base64 (`openssl rand -base64 32`). Unset: codes are
 * saved as plain text as before, with one warning in the log. KUDOS_GIFT_CODE_PREVIOUS_KEY:
 * optional, read-only, for rotating keys (see the README). A code that can't be read with
 * either key fails closed: nothing is shown or sent, and admins get a clear notice.
 *
 * Codes are never logged: no message here includes a code or its ciphertext.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const GIFT_CODE_PREFIX = "enc:v1:";

type Env = Readonly<Record<string, string | undefined>>;

/** A key setting is there but isn't 32 bytes of base64. Nothing is saved with it. */
export class GiftCodeKeyError extends Error {
  constructor(name: string) {
    super(`${name} must be 32 random bytes, base64-encoded (e.g. openssl rand -base64 32).`);
    this.name = "GiftCodeKeyError";
  }
}

/** A saved code couldn't be read (wrong or missing key). The message is safe to show an admin. */
export class GiftCodeUnreadableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GiftCodeUnreadableError";
  }
}

function parseKey(name: string, env: Env): Buffer | null {
  const raw = env[name]?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== raw.replace(/=+$/, "")) throw new GiftCodeKeyError(name);
  return key;
}

export interface GiftCodeKeys {
  /** Encrypts new codes (and reads them). */
  current: Buffer | null;
  /** Reads codes saved before a rotation. */
  previous: Buffer | null;
}

export function giftCodeKeys(env: Env = process.env): GiftCodeKeys {
  return { current: parseKey("KUDOS_GIFT_CODE_KEY", env), previous: parseKey("KUDOS_GIFT_CODE_PREVIOUS_KEY", env) };
}

let warned = false;

/** What gets stored for a code: encrypted with the current key, or as typed when there's none. */
export function sealGiftCode(code: string, keys: GiftCodeKeys = giftCodeKeys()): string {
  if (!keys.current) {
    if (!warned) {
      warned = true;
      console.warn("KUDOS_GIFT_CODE_KEY isn't set, so gift card codes are saved unencrypted. See the README to turn encryption on.");
    }
    return code;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys.current, iv);
  const ciphertext = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${GIFT_CODE_PREFIX}${iv.toString("base64url")}:${ciphertext.toString("base64url")}:${tag.toString("base64url")}`;
}

function tryOpen(stored: string, key: Buffer): string | null {
  const [iv, ciphertext, tag] = stored.slice(GIFT_CODE_PREFIX.length).split(":");
  if (!iv || !ciphertext || !tag) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** The code as typed. Plain text (saved before encryption) reads as is; throws GiftCodeUnreadableError otherwise. */
export function openGiftCode(stored: string, given?: GiftCodeKeys): string {
  if (!stored.startsWith(GIFT_CODE_PREFIX)) return stored;
  let keys: GiftCodeKeys;
  try {
    keys = given ?? giftCodeKeys();
  } catch (error) {
    // A malformed key setting: fail closed with the same kind of notice, never a crash.
    if (error instanceof GiftCodeKeyError) throw new GiftCodeUnreadableError(`This gift card code can't be read: ${error.message}`);
    throw error;
  }
  if (!keys.current && !keys.previous) {
    throw new GiftCodeUnreadableError("This gift card code is encrypted, but KUDOS_GIFT_CODE_KEY isn't set, so it can't be shown or sent. Set the key it was saved with.");
  }
  for (const key of [keys.current, keys.previous]) {
    const code = key ? tryOpen(stored, key) : null;
    if (code !== null) return code;
  }
  throw new GiftCodeUnreadableError(
    "This gift card code can't be read with the current KUDOS_GIFT_CODE_KEY (or KUDOS_GIFT_CODE_PREVIOUS_KEY), so it isn't shown or sent. Check the keys (see the README).",
  );
}
