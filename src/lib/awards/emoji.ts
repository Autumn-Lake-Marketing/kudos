/**
 * An award's emoji on the site: a Slack code like ":trophy:" becomes the emoji where we know it
 * (else the trophy); an emoji typed as is stays; empty is the trophy. Slack shows the code itself.
 */
import type { Award } from "@/lib/domain/types";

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

export function webEmoji(award: Pick<Award, "emoji">): string {
  const e = award.emoji.trim();
  if (!e) return "🏆";
  const code = /^:([a-z0-9_+-]+):$/i.exec(e);
  if (code) return SLACK_EMOJI[code[1]!.toLowerCase()] ?? "🏆";
  return /^[\p{L}\p{N}\s:_-]+$/u.test(e) ? "🏆" : e;
}

