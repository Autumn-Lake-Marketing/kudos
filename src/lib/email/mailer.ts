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
export const EMAIL_TIMEOUT_MS = 10_000;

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

export class ResendMailer implements Mailer {
  readonly mode = "send" as const;
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  async send(message: EmailMessage): Promise<void> {
    if (!isSendableAddress(message.to)) throw new Error("email: not a sendable address");
    const res = await this.fetchImpl(`${RESEND_API_URL}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey.slice(0, 256) } : {}),
      },
      body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, html: message.html, text: message.text }),
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    });
    // The status only: Resend's error body could echo what was sent.
    if (!res.ok) throw new Error(`email: Resend answered ${res.status}`);
  }
}

/**
 * The mailer the settings ask for, or null (no email): mode "send" with a key and a sender, or
 * "log". `fetchImpl` is for tests (they always mock it).
 */
export function mailerFromEnv(env: EmailEnv = process.env, fetchImpl?: typeof fetch): Mailer | null {
  const mode = emailMode(env);
  if (mode === "log") return new LogMailer();
  if (mode !== "send") return null;
  const key = env.RESEND_API_KEY?.trim();
  const from = env.KUDOS_EMAIL_FROM?.trim();
  if (!key || !from || !validSender(from)) {
    console.warn("Email is set to send, but RESEND_API_KEY or KUDOS_EMAIL_FROM is missing or not valid: no email is sent.");
    return null;
  }
  return new ResendMailer(key, from, fetchImpl);
}
