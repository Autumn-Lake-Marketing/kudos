/**
 * What people type into a QR form (pure). Everything from the public page is untrusted: control
 * characters are stripped, lengths and links are capped, and the text is made safe before it goes
 * anywhere Slack reads mrkdwn (React escapes it on the site; SVG gets xmlEscape()). The database
 * checks the same limits again (kudos_qr_submit()).
 */

export const MAX_QR_MESSAGE = 1000;
export const MAX_QR_NAME = 80;
export const MAX_QR_ORG = 80;
export const MAX_QR_EMAIL = 254;
export const MAX_QR_LINKS = 2;
export const MAX_QR_RECIPIENTS = 5;
export const MAX_QR_LABEL = 60;
export const MAX_QR_HEADLINE = 200;
export const MAX_QR_NOTE = 500;

/** Control characters other than tab and newline (and every one of them in one-line fields). */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u0080-\u009F]/g;
const CONTROL_ONE_LINE = /[\u0000-\u001F\u007F\u0080-\u009F]/g;
/** Characters that change how text is drawn (bidi overrides, zero-width joiners used to hide text). */
const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** A message: CRLF → LF, control and invisible characters gone, at most 2 blank lines in a row, trimmed. */
export function cleanMessage(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .replace(INVISIBLE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A one-line field (name, organization, email): no control characters or line breaks, spaces collapsed. */
export function cleanLine(text: string): string {
  return text.replace(CONTROL_ONE_LINE, " ").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
}

/** Characters, as Postgres counts them (code points). */
export const charLength = (text: string) => [...text].length;

/** How many links a text holds (http://, https:// or www.). Mirrors kudos_qr_link_count(). */
export function linkCount(text: string): number {
  return (text.match(/(https?:\/\/|www\.)/gi) ?? []).length;
}

/** Escape for Slack mrkdwn and break the broadcast words. Mirrors kudos_qr_slack_safe(). */
export function slackSafe(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([@!])(here|channel|everyone)(?![\p{L}\p{N}_])/giu, "$1​$2");
}

/** A name or organization inside Slack bold: slackSafe() without the formatting marks that would end the bold. */
export function slackSafeName(text: string): string {
  return slackSafe(text.replace(/[*_~`]/g, ""));
}

/** For SVG / XML text and attributes. */
export function xmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** kudos.message holds at most this many characters (a teammate's note is stored Slack-safe there). */
export const MAX_KUDOS_MESSAGE = 3000;
export const TOO_LONG_FOR_SLACK = "That message is too long once it's formatted for Slack. Please shorten it";

export function messageProblem(message: string, options: { kudos?: boolean } = {}): string | null {
  if (!message) return "Write a message";
  if (charLength(message) > MAX_QR_MESSAGE) return `Keep the message to ${MAX_QR_MESSAGE.toLocaleString("en-US")} characters`;
  if (linkCount(message) > MAX_QR_LINKS) return `Keep it to ${MAX_QR_LINKS} links or fewer`;
  // Escaping (& → &amp;) makes it longer; a kudos can't be over 3,000 characters.
  if (options.kudos && charLength(slackSafe(message)) > MAX_KUDOS_MESSAGE) return TOO_LONG_FOR_SLACK;
  return null;
}

export interface VisitorFields {
  name: string;
  org: string;
  email: string;
}

/** A visitor's name, optional organization and optional email (already cleaned). */
export function visitorProblem(fields: VisitorFields): { field: "name" | "org" | "email"; error: string } | null {
  if (!fields.name) return { field: "name", error: "Add your name" };
  if (charLength(fields.name) > MAX_QR_NAME) return { field: "name", error: `Keep your name to ${MAX_QR_NAME} characters` };
  if (charLength(fields.org) > MAX_QR_ORG) return { field: "org", error: `Keep the organization to ${MAX_QR_ORG} characters` };
  // They're shown in Slack's headline: no links there (the message may have up to 2).
  if (linkCount(fields.name) > 0) return { field: "name", error: "Leave links out of your name" };
  if (linkCount(fields.org) > 0) return { field: "org", error: "Leave links out of the organization" };
  if (fields.email && (fields.email.length > MAX_QR_EMAIL || !EMAIL.test(fields.email))) return { field: "email", error: "That email doesn't look right" };
  return null;
}
