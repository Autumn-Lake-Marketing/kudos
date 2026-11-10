import type { CompanyValue } from "@/lib/domain/types";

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
  valueId: string | null;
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
// "+25", "+25 pts", "+25 points". Up to six digits; anything bigger stays in the message.
const POINTS = /^\s*\+(\d{1,6})(?:\s*(?:pts?|points?)\b)?(?!\d)/i;
const SUBCOMMANDS: Record<string, CommandKind> = { help: "help", "?": "help", balance: "balance", prizes: "prizes" };

/**
 * Parses `/kudos @person [@person…] [#value | Value Name] message`.
 * Recipients are the mentions at the start; mentions later in the message stay in the message.
 */
export function parseKudosCommand(text: string, values: CompanyValue[]): ParsedKudosCommand {
  let rest = text.trim();
  const empty: ParsedKudosCommand = {
    kind: "kudos",
    recipientSlackIds: [],
    pointsBySlackId: {},
    valueId: null,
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
    const points = POINTS.exec(rest);
    if (points) rest = rest.slice(points[0].length);
    const sep = SEPARATOR_BEFORE_MENTION.exec(rest);
    if (!sep) {
      // `+N` after the last person is for everyone who doesn't have their own amount.
      if (points) shared = Number(points[1]);
      break;
    }
    if (points && isNew) own[id] = Number(points[1]);
    rest = rest.slice(sep[0].length);
  }
  rest = rest.trim();

  let valueId: string | null = null;
  let unknownValue: string | null = null;
  const active = values.filter((v) => v.isActive);

  const tag = HASHTAG.exec(rest);
  const channelRef = CHANNEL_REF.exec(rest);
  if (tag) {
    const match = active.find((v) => compact(v.name) === compact(tag[1] as string));
    if (match) valueId = match.id;
    else unknownValue = `#${tag[1]}`;
    rest = rest.slice(tag[0].length);
  } else if (channelRef && active.some((v) => compact(v.name) === compact(channelRef[1] as string))) {
    valueId = active.find((v) => compact(v.name) === compact(channelRef[1] as string))!.id;
    rest = rest.slice(channelRef[0].length);
  } else {
    // A value written out by name, e.g. "Going the Extra Mile thanks for…". Longest name first.
    const byLength = [...active].sort((a, b) => b.name.length - a.name.length);
    const lower = rest.toLowerCase();
    for (const v of byLength) {
      const name = v.name.toLowerCase();
      const next = rest.charAt(name.length);
      if (lower.startsWith(name) && (next === "" || /[\s:,.!\-–—]/.test(next))) {
        valueId = v.id;
        rest = rest.slice(name.length);
        break;
      }
    }
  }

  // `@a #teamwork +25 thanks` works too.
  if (shared === null && recipients.length > 0) {
    const points = POINTS.exec(rest);
    if (points) {
      shared = Number(points[1]);
      rest = rest.slice(points[0].length);
    }
  }

  const pointsBySlackId: Record<string, number> = {};
  for (const id of recipients) pointsBySlackId[id] = own[id] ?? shared ?? 0;

  return {
    kind: "kudos",
    recipientSlackIds: recipients,
    pointsBySlackId,
    valueId,
    unknownValue,
    message: rest.replace(LEADING_PUNCTUATION, "").trim(),
  };
}

/** Total points a parsed command attaches. */
export function totalPoints(pointsBySlackId: Record<string, number>): number {
  return Object.values(pointsBySlackId).reduce((n, a) => n + a, 0);
}
