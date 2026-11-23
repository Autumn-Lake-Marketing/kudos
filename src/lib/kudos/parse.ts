import { DEFAULT_POINT_OPTIONS } from "@/lib/config";

export type CommandKind = "help" | "kudos" | "balance" | "prizes";

export interface ParsedKudosCommand {
  kind: CommandKind;
  /** Slack user ids mentioned at the start of the command, in order, without duplicates. */
  recipientSlackIds: string[];
  /**
   * Points per recipient from `+N` (0 when none). `@a +25 @b +10` gives each their own amount;
   * a `+N` after the last person goes to everyone without their own.
   */
  pointsBySlackId: Record<string, number>;
  /**
   * The rest of the text, still in Slack's escaped mrkdwn form. Everything after the people (and
   * their points) is the message, `#words` included: there are no tags to pick (message
   * templates live in the form that `/kudos` on its own opens).
   */
  message: string;
}

// With `should_escape: true`, Slack sends mentions as <@U123> or <@U123|name>.
const MENTION = /^<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/;
// Separators allowed between recipients: spaces, commas, "&" (escaped by Slack) and "and".
const SEPARATOR_BEFORE_MENTION = /^(?:\s|,|&amp;|\band\b)*(?=<@)/i;
const LEADING_PUNCTUATION = /^[\s:,\-–—]+/;
// "+25", "+25 pts", "+25 points", ending at a space, comma, colon or the end ("+25%" is text).
const POINTS = /^\s*\+(\d{1,6})(\s*(?:pts?|points?)\b)?(?=[\s,:;]|$)/i;
// A super admin's: every digit, so a typo past the limit (`+1000000`) is refused, not message text.
// The whole run of digits and commas ("+1,500"), ending at a space, a comma that isn't followed
// by a digit ("+25, thanks"), a colon or the end. So "+100,000" is never read as 100 points, and a
// badly placed comma ("+1,5000", "+15,00") is never read as its first part.
const ANY_POINTS = /^\s*\+(\d+(?:,\d+)*)(\s*(?:pts?|points?)\b)?(?=[\s:;]|,(?!\d)|$)/i;
const WHOLE_OR_THOUSANDS = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;

/**
 * A `+N` is points when it says so (`+30 pts`) or when N is one of the configured amounts
 * (`+25`). Anything else, like "+1 for the demo", stays in the message, as it did in Phase 1.
 * For a super admin (`anyAmount`) every `+N` of 1 or more is points: they may give any amount.
 */
function readPoints(rest: string, options: readonly number[], anyAmount: boolean): { amount: number; length: number } | null {
  const m = (anyAmount ? ANY_POINTS : POINTS).exec(rest);
  if (!m) return null;
  // A super admin's badly placed comma is NaN: refused with a reason, never read as a smaller amount.
  if (anyAmount && !WHOLE_OR_THOUSANDS.test(m[1]!)) return { amount: Number.NaN, length: m[0].length };
  const amount = Number(m[1]!.replace(/,/g, ""));
  if (!m[2] && !(amount > 0 && (anyAmount || options.includes(amount)))) return null;
  return { amount, length: m[0].length };
}
const SUBCOMMANDS: Record<string, CommandKind> = { help: "help", "?": "help", balance: "balance", prizes: "prizes" };

/**
 * Parses `/kudos @person [+N] [@person [+N]…] message`.
 * Recipients are the mentions at the start; mentions later in the message stay in the message.
 * `pointOptions` are the admin's point amounts (they decide what a bare `+N` means).
 * `anyAmount`: the giver is a super admin, so any `+N` is points (the server checks the role
 * again and refuses an amount that isn't a preset from anyone else, or one over the limit).
 */
export function parseKudosCommand(
  text: string,
  pointOptions: readonly number[] = DEFAULT_POINT_OPTIONS,
  { anyAmount = false }: { anyAmount?: boolean } = {},
): ParsedKudosCommand {
  let rest = text.trim();
  const empty: ParsedKudosCommand = { kind: "kudos", recipientSlackIds: [], pointsBySlackId: {}, message: "" };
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
    const points = readPoints(rest, pointOptions, anyAmount);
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

  const pointsBySlackId: Record<string, number> = {};
  for (const id of recipients) pointsBySlackId[id] = own[id] ?? shared ?? 0;

  return {
    kind: "kudos",
    recipientSlackIds: recipients,
    pointsBySlackId,
    message: rest.trim().replace(LEADING_PUNCTUATION, "").trim(),
  };
}

/** Total points a parsed command attaches. */
export function totalPoints(pointsBySlackId: Record<string, number>): number {
  return Object.values(pointsBySlackId).reduce((n, a) => n + a, 0);
}
