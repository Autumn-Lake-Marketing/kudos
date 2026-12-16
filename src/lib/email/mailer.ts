/**
 * Kudos's email: a small mailer over Resend's HTTPS API (no library), used only for reward request
 * notifications today. Off unless KUDOS_EMAIL_MODE=send AND both RESEND_API_KEY and
 * KUDOS_EMAIL_FROM are set (a sender on a domain verified in Resend); "log" logs that an email would
 * go (its request and person ids only, never addresses, subjects or content) and sends nothing. Anything else
 * (unset, "off", a typo) = no email at all and no HTTP. Slack notifications never depend on it, and
 * a failed email never undoes anything. The key is never logged or shown.
 */

export type EmailMode = "off" | "log" | "send";

/** KUDOS_EMAIL_MODE, RESEND_API_KEY and KUDOS_EMAIL_FROM (process.env by default). */
export type EmailEnv = Readonly<Record<string, string | undefined>>;

export interface EmailMessage {
  /** One recipient per message (nobody sees anyone else's address). */
  to: string;
  subject: string;
  html: string;
  text: string;
  /** The same key never sends twice (Resend's Idempotency-Key, kept 24 hours). */
  idempotencyKey?: string;
}

export interface Mailer {
  /** "log": nothing is sent. */
  readonly mode: Exclude<EmailMode, "off">;
  send(message: EmailMessage): Promise<void>;
}

export const RESEND_API_URL = "https://api.resend.com";
/** One email waits at most this long. */
export const EMAIL_TIMEOUT_MS = 8_000;
/** Resend's default rate limit: requests a second for the whole team. Sends are spaced to stay under it. */
export const RESEND_PER_SECOND = 2;
/** A 429 is tried once more after Resend's Retry-After, waiting at most this long. */
export const RETRY_AFTER_MAX_MS = 2_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function emailMode(env: EmailEnv = process.env): EmailMode {
  const mode = env.KUDOS_EMAIL_MODE?.trim().toLowerCase();
  return mode === "send" || mode === "log" ? mode : "off";
}

/** Why email is or isn't going out, for Admin → Overview (never the key). */
export type EmailStatus = "off" | "log" | "missing" | "send";

export function emailStatus(env: EmailEnv = process.env): EmailStatus {
  const mode = emailMode(env);
  if (mode !== "send") return mode;
  return env.RESEND_API_KEY?.trim() && validSender(env.KUDOS_EMAIL_FROM) ? "send" : "missing";
}

export const EMAIL_STATUS_TEXT: Readonly<Record<EmailStatus, string>> = {
  off: "Email isn't turned on for Kudos yet, so only Slack notifications go out.",
  log: "Email is in test mode: nothing is sent yet.",
  missing: "Email is turned on but not fully set up, so none are sent yet.",
  send: "Emails go to the address in your Slack profile.",
};

/** "Kudos <kudos@example.com>" or "kudos@example.com": one address, no line breaks. */
function validSender(from: string | undefined): boolean {
  const value = from?.trim();
  return Boolean(value && value.length <= 200 && !/[\r\n]/.test(value) && /^(?:[^<>]*<)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(value));
}

/** An address we'll send to: one plain address, nothing that could add headers. */
export function isSendableAddress(address: string | null | undefined): address is string {
  return typeof address === "string" && address.length <= 254 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(address);
}

class LogMailer implements Mailer {
  readonly mode = "log" as const;
  async send(message: EmailMessage): Promise<void> {
    // Ids only (the idempotency key names the request and the person by id): never the address,
    // the subject or the body, which carry names and what was asked for.
    console.info(`Email (log mode, not sent): ${message.idempotencyKey ?? "an email"}`);
  }
}

/**
 * Sends through Resend, one recipient per request. Sends made at the same time are spaced to
 * `perSecond` (Resend's team-wide rate limit), and a 429 is tried once more after its Retry-After;
 * the idempotency key makes that retry safe (Resend never sends the same key twice).
 */
export class ResendMailer implements Mailer {
  readonly mode = "send" as const;
  /** When the next request may start (ms since the epoch). */
  private nextStart = 0;

  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
    private readonly perSecond: number = RESEND_PER_SECOND,
  ) {}

  /** Waits for this request's turn: at most `perSecond` starts in any second. */
  private async turn(): Promise<void> {
    const now = Date.now();
    const start = Math.max(now, this.nextStart);
    this.nextStart = start + 1000 / this.perSecond;
    if (start > now) await sleep(start - now);
  }

  private async post(message: EmailMessage): Promise<Response> {
    await this.turn();
    return this.fetchImpl(`${RESEND_API_URL}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey.slice(0, 256) } : {}),
      },
      body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, html: message.html, text: message.text }),
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    });
  }

  async send(message: EmailMessage): Promise<void> {
    if (!isSendableAddress(message.to)) throw new Error("email: not a sendable address");
    let res = await this.post(message);
    if (res.status === 429) {
      // Too many at once (another request's emails, say): once more, after Resend's Retry-After.
      const header = res.headers.get("retry-after");
      const seconds = header === null ? Number.NaN : Number(header);
      await sleep(Math.min(Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 1000, RETRY_AFTER_MAX_MS));
      res = await this.post(message);
    }
    // The status only: Resend's error body could echo what was sent.
    if (!res.ok) throw new Error(`email: Resend answered ${res.status}`);
  }
}

/**
 * The mailer the settings ask for, or null (no email): mode "send" with a key and a sender, or
 * "log". `fetchImpl` is for tests (they always mock it).
 */
export function mailerFromEnv(env: EmailEnv = process.env, fetchImpl?: typeof fetch, perSecond?: number): Mailer | null {
  const mode = emailMode(env);
  if (mode === "log") return new LogMailer();
  if (mode !== "send") return null;
  const key = env.RESEND_API_KEY?.trim();
  const from = env.KUDOS_EMAIL_FROM?.trim();
  if (!key || !from || !validSender(from)) {
    console.warn("Email is set to send, but RESEND_API_KEY or KUDOS_EMAIL_FROM is missing or not valid: no email is sent.");
    return null;
  }
  return new ResendMailer(key, from, fetchImpl, perSecond);
}
