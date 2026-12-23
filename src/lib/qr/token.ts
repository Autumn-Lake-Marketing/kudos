/** QR code tokens (pure): 32 random bytes, base64url (43 characters), only ever shown in the URL. */
import { randomBytes } from "node:crypto";

export const QR_TOKEN = /^[A-Za-z0-9_-]{43,128}$/;

export function newQrToken(): string {
  return randomBytes(32).toString("base64url");
}

/** A token that could be one of ours (anything else is answered with the generic page, no lookup). */
export function isQrToken(value: unknown): value is string {
  return typeof value === "string" && QR_TOKEN.test(value);
}

/** The public page's path for a token. */
export function qrPath(token: string): string {
  return `/q/${token}`;
}
