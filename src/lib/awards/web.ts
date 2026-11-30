/**
 * Spot awards on the site (pure): the emoji to show (Slack codes like ":trophy:" become the
 * emoji where we know it, else the trophy) and the award form's fields.
 */
import type { Award, Person } from "@/lib/domain/types";
import { awardMessageProblem, isCountedPerson } from "./rules";

const SLACK_EMOJI: Record<string, string> = {
  trophy: "🏆",
  star: "⭐",
  star2: "🌟",
  glowing_star: "🌟",
  medal: "🏅",
  sports_medal: "🏅",
  first_place_medal: "🥇",
  rocket: "🚀",
  tada: "🎉",
  heart: "❤️",
  fire: "🔥",
  crown: "👑",
  gem: "💎",
  sparkles: "✨",
  raised_hands: "🙌",
  clap: "👏",
  muscle: "💪",
  bulb: "💡",
  handshake: "🤝",
  seedling: "🌱",
  star_struck: "🤩",
  sunny: "☀️",
  dart: "🎯",
  books: "📚",
  mortar_board: "🎓",
  runner: "🏃",
  running: "🏃",
};

/** The emoji for the site: a known Slack code's emoji, an emoji typed as is, or the trophy. */
export function webEmoji(award: Pick<Award, "emoji">): string {
  const e = award.emoji.trim();
  if (!e) return "🏆";
  const code = /^:([a-z0-9_+-]+):$/i.exec(e);
  if (code) return SLACK_EMOJI[code[1]!.toLowerCase()] ?? "🏆";
  return /^[\p{L}\p{N}\s:_-]+$/u.test(e) ? "🏆" : e;
}

/** Who can get an award from `giver` on the site: counted teammates other than themselves, by name. */
export function awardRecipients(people: readonly Person[], giverId: string): Person[] {
  return people
    .filter((p) => isCountedPerson(p) && p.id !== giverId)
    .sort((a, b) => (a.realName ?? a.displayName).localeCompare(b.realName ?? b.displayName));
}

/** The give form's fields (the giver always comes from the sign-in, never the form). */
export function parseGiveForm(fields: { awardId: string; recipientId: string; message: string }, giverId: string): { ok: true } | { ok: false; message: string } {
  if (!fields.awardId) return { ok: false, message: "Pick an award." };
  if (!fields.recipientId) return { ok: false, message: "Pick who gets it." };
  if (fields.recipientId === giverId) return { ok: false, message: "You can't give an award to yourself. Pick a teammate instead." };
  const problem = awardMessageProblem(fields.message);
  return problem ? { ok: false, message: `${problem}.` } : { ok: true };
}
