import type { Person } from "@/lib/domain/types";
import type { Block } from "@/lib/slack/client";
import { joinNames, mention } from "@/lib/slack/mrkdwn";
import type { CelebrationMatch } from "./match";

const years = (n: number) => `${n} ${n === 1 ? "year" : "years"}`;

/** The daily celebration message, or null when there's nothing to celebrate. */
export function celebrationsCard(matches: CelebrationMatch[], people: Map<string, Person>): { text: string; blocks: Block[] } | null {
  const named = matches.filter((m) => people.has(m.personId));
  const birthdays = named.filter((m) => m.kind === "birthday").map((m) => mention(people.get(m.personId)!));
  const anniversaries = named
    .filter((m) => m.kind === "work_anniversary")
    .sort((a, b) => (b.years ?? 0) - (a.years ?? 0));
  if (birthdays.length === 0 && anniversaries.length === 0) return null;

  const blocks: Block[] = [];
  const summary: string[] = [];
  if (birthdays.length > 0) {
    const text = `:birthday: *Happy birthday* to ${joinNames(birthdays)}! Wishing you a wonderful day.`;
    blocks.push({ type: "section", text: { type: "mrkdwn", text } });
    summary.push(`Happy birthday to ${joinNames(birthdays)}!`);
  }
  if (anniversaries.length > 0) {
    const lines = anniversaries.map((m) => `• ${mention(people.get(m.personId)!)}: *${years(m.years ?? 0)}* with the team`);
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `:confetti_ball: *Happy work anniversary!*\n${lines.join("\n")}` } });
    summary.push(`Happy work anniversary to ${joinNames(anniversaries.map((m) => mention(people.get(m.personId)!)))}!`);
  }
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "Add your wishes in the thread :thread:" }] });
  return { text: summary.join(" "), blocks };
}

/**
 * The short DM on someone's day (settings.celebrationDmEnabled; never to someone who turned that
 * post off). Points are named only when this run just paid them (so never while points are off).
 */
export function celebrationDm(match: CelebrationMatch, options: { points?: number } = {}): { text: string; blocks: Block[] } {
  const points = options.points && options.points > 0 ? ` You got *${options.points.toLocaleString("en-US")} ${options.points === 1 ? "point" : "points"}* to celebrate.` : "";
  const text =
    match.kind === "birthday"
      ? `:birthday: Happy birthday! The team is celebrating you today in the kudos channel.${points}`
      : `:confetti_ball: Happy work anniversary: *${years(match.years ?? 0)}* with the team! Thank you for everything you do.${points}`;
  return { text: text.replace(/\*/g, ""), blocks: [{ type: "section", text: { type: "mrkdwn", text } }] };
}
