import { DEFAULT_POINT_OPTIONS } from "@/lib/config";
import type { MessageTemplate } from "@/lib/domain/types";

export type CommandKind = "help" | "kudos" | "balance" | "prizes";

export interface ParsedKudosCommand {
  kind: CommandKind;
  /** Slack user ids mentioned at the start of the command, in order, without duplicates. */
  recipientSlackIds: string[];
  /**
   * Points per recipient from `+N` (0 when none). `@a +25 @b +10` gives each their own amount;
   * a `+N` after the last person (or after the value) goes to everyone without their own.
   */
  pointsBySlackId: Record<string, number>;
  templateId: string | null;
  /** Set when the user wrote a #value we don't know (we refuse rather than guess). */
  unknownValue: string | null;
  /** The rest of the text, still in Slack's escaped mrkdwn form. */
  message: string;
}

/** `#going-the-extra-mile` style tag for a value name. */
export function valueTag(name: string): string {
  return `#${name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")}`;
}

function compact(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");
}

// With `should_escape: true`, Slack sends mentions as <@U123> or <@U123|name>.
const MENTION = /^<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/;
// Separators allowed between recipients: spaces, commas, "&" (escaped by Slack) and "and".
const SEPARATOR_BEFORE_MENTION = /^(?:\s|,|&amp;|\band\b)*(?=<@)/i;
const HASHTAG = /^#([\p{L}\p{N}_-]+)/u;
// A Slack-escaped channel reference, e.g. when a #channel happens to share a value's name.
const CHANNEL_REF = /^<#[CG][A-Z0-9]+\|([^>]+)>/;
const LEADING_PUNCTUATION = /^[\s:,\-–—]+/;
// "+25", "+25 pts", "+25 points", ending at a space, comma, colon or the end ("+25%" is text).
const POINTS = /^\s*\+(\d{1,6})(\s*(?:pts?|points?)\b)?(?=[\s,:;]|$)/i;

/**
 * A `+N` is points when it says so (`+30 pts`) or when N is one of the configured amounts
 * (`+25`). Anything else, like "+1 for the demo", stays in the message, as it did in Phase 1.
 */
function readPoints(rest: string, options: readonly number[]): { amount: number; length: number } | null {
  const m = POINTS.exec(rest);
  if (!m) return null;
  const amount = Number(m[1]);
  if (!m[2] && !(amount > 0 && options.includes(amount))) return null;
  return { amount, length: m[0].length };
}
const SUBCOMMANDS: Record<string, CommandKind> = { help: "help", "?": "help", balance: "balance", prizes: "prizes" };

/**
 * Parses `/kudos @person [+N] [@person [+N]…] [#value | Value Name] [+N] message`.
 * Recipients are the mentions at the start; mentions later in the message stay in the message.
 * `pointOptions` are the admin's point amounts (they decide what a bare `+N` means).
 */
export function parseKudosCommand(
  text: string,
  values: MessageTemplate[],
  pointOptions: readonly number[] = DEFAULT_POINT_OPTIONS,
): ParsedKudosCommand {
  let rest = text.trim();
  const empty: ParsedKudosCommand = {
    kind: "kudos",
    recipientSlackIds: [],
    pointsBySlackId: {},
    templateId: null,
    unknownValue: null,
    message: "",
  };
  const sub = SUBCOMMANDS[rest.toLowerCase()];
  if (sub) return { ...empty, kind: sub };

  const recipients: string[] = [];
  const own: Record<string, number> = {};
  let shared: number | null = null;
  for (;;) {
    const m = MENTION.exec(rest);
    if (!m) break;
    const id = m[1] as string;
    const isNew = !recipients.includes(id);
    if (isNew) recipients.push(id);
    rest = rest.slice(m[0].length);
    const points = readPoints(rest, pointOptions);
    if (points) rest = rest.slice(points.length);
    const sep = SEPARATOR_BEFORE_MENTION.exec(rest);
    if (!sep) {
      // `+N` after the last person is for everyone who doesn't have their own amount.
      if (points) shared = points.amount;
      break;
    }
    if (points && isNew) own[id] = points.amount;
    rest = rest.slice(sep[0].length);
  }
  rest = rest.trim();

  let templateId: string | null = null;
  let unknownValue: string | null = null;
  const active = values.filter((v) => v.isActive);

  const tag = HASHTAG.exec(rest);
  const channelRef = CHANNEL_REF.exec(rest);
  if (tag) {
    const match = active.find((v) => compact(v.name) === compact(tag[1] as string));
    if (match) templateId = match.id;
    else unknownValue = `#${tag[1]}`;
    rest = rest.slice(tag[0].length);
  } else if (channelRef && active.some((v) => compact(v.name) === compact(channelRef[1] as string))) {
    templateId = active.find((v) => compact(v.name) === compact(channelRef[1] as string))!.id;
    rest = rest.slice(channelRef[0].length);
  } else {
    // A value written out by name, e.g. "Going the Extra Mile thanks for…". Longest name first.
    const byLength = [...active].sort((a, b) => b.name.length - a.name.length);
    const lower = rest.toLowerCase();
    for (const v of byLength) {
      const name = v.name.toLowerCase();
      const next = rest.charAt(name.length);
      if (lower.startsWith(name) && (next === "" || /[\s:,.!\-–—]/.test(next))) {
        templateId = v.id;
        rest = rest.slice(name.length);
        break;
      }
    }
  }

  // `@a #teamwork +25 thanks` works too.
  if (shared === null && recipients.length > 0) {
    const points = readPoints(rest, pointOptions);
    if (points) {
      shared = points.amount;
      rest = rest.slice(points.length);
    }
  }

  const pointsBySlackId: Record<string, number> = {};
  for (const id of recipients) pointsBySlackId[id] = own[id] ?? shared ?? 0;

  return {
    kind: "kudos",
    recipientSlackIds: recipients,
    pointsBySlackId,
    templateId,
    unknownValue,
    message: rest.replace(LEADING_PUNCTUATION, "").trim(),
  };
}

/** Total points a parsed command attaches. */
export function totalPoints(pointsBySlackId: Record<string, number>): number {
  return Object.values(pointsBySlackId).reduce((n, a) => n + a, 0);
}
