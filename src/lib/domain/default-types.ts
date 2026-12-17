import type { KudosTypePermission } from "./types";

/**
 * The starting kudos types, in dropdown order: one thing with a title, an emoji, a card (colour
 * and our own art in public/kudos-types/) and fully prewritten messages (no blanks, no names,
 * nothing private). Our own wording.
 *
 * The first five replace the old message templates (once company values) and link to them
 * through `legacyValueId` (analytics maps old kudos' value_id to these). The other ten are the
 * cards built in since round 1 (20261125000400_kudos_types.sql), now with an emoji and messages.
 * supabase/migrations/20261216000100_kudos_types_messages_gifs.sql seeds exactly these (a test
 * keeps the two in sync); MemoryStore and the demo start from them. Admins edit everything after.
 */
export interface DefaultKudosType {
  key: string;
  title: string;
  emoji: string;
  color: string;
  /** Site path of the built-in art. */
  image: string;
  permission: KudosTypePermission;
  /** Words a GIF service would search with (only if one is ever turned on); "" = the title. */
  gifKeywords: string;
  /** The old message template (public."values") this type replaces, for analytics. */
  legacyValueId: string | null;
  /** Fully prewritten, 1–5, each at most 1000 characters. */
  messages: readonly string[];
  /** The ten round 1 cards keep their sort order 0–9; the five new types go first (−5 … −1). */
  sortOrder: number;
}

export const DEFAULT_KUDOS_TYPES: readonly DefaultKudosType[] = [
  {
    key: "teamwork",
    title: "Teamwork",
    emoji: "🤝",
    color: "#0E7490",
    image: "/kudos-types/puzzle.svg",
    permission: "all_members",
    gifKeywords: "teamwork, high five",
    legacyValueId: "00000000-0000-4000-8000-000000000001",
    sortOrder: -5,
    messages: [
      "Thank you for being such a great teammate. You jumped in when it mattered, and the whole team is better for it.",
      "Working with you makes the work lighter. Thanks for sharing what you know and for always making room for others.",
      "This is what teamwork looks like: you listened, you pitched in, and you helped us get it done together. Thank you!",
    ],
  },
  {
    key: "compassion",
    title: "Compassion",
    emoji: "💛",
    color: "#B84A8A",
    image: "/kudos-types/caring-hands.svg",
    permission: "all_members",
    gifKeywords: "compassion, kindness, caring",
    legacyValueId: "00000000-0000-4000-8000-000000000002",
    sortOrder: -4,
    messages: [
      "Thank you for the care you showed. It made a real difference to the people around you, and it didn't go unnoticed.",
      "Your kindness and patience set the tone for everyone. Thank you for treating people with such warmth.",
      "You took the time to listen and to understand. That kind of compassion matters more than you know. Thank you.",
    ],
  },
  {
    key: "extra-mile",
    title: "Going the Extra Mile",
    emoji: "🚀",
    color: "#C8463B",
    image: "/kudos-types/finish-flag.svg",
    permission: "all_members",
    gifKeywords: "extra mile, above and beyond",
    legacyValueId: "00000000-0000-4000-8000-000000000003",
    sortOrder: -3,
    messages: [
      "You went above and beyond, and it showed. Thank you for the extra effort and the care you put into it.",
      "Nobody asked you to do more, and you did it anyway. We really appreciate it!",
      "Thank you for going the extra mile. Your dedication raises the bar for all of us.",
    ],
  },
  {
    key: "integrity",
    title: "Integrity",
    emoji: "🧭",
    color: "#1F3A93",
    image: "/kudos-types/compass.svg",
    permission: "all_members",
    gifKeywords: "integrity, honesty, doing the right thing",
    legacyValueId: "00000000-0000-4000-8000-000000000004",
    sortOrder: -2,
    messages: [
      "Thank you for doing the right thing, even when it wasn't the easy choice. Your integrity makes this a place people can trust.",
      "You were honest, you kept your word and you followed through. That builds trust, and we're grateful for it.",
      "Thank you for speaking up and standing by what's right. It takes courage, and it didn't go unnoticed.",
    ],
  },
  {
    key: "growth",
    title: "Growth",
    emoji: "🌱",
    color: "#3F8F2F",
    image: "/kudos-types/sprout.svg",
    permission: "all_members",
    gifKeywords: "growth, learning, proud",
    legacyValueId: "00000000-0000-4000-8000-000000000005",
    sortOrder: -1,
    messages: [
      "It's been great watching you grow. The progress you've made is real, and we're proud of you.",
      "Thank you for being open to learning and for taking on new challenges. Your growth inspires the people around you.",
      "You've come a long way, and you keep getting better. Keep it up!",
    ],
  },
  {
    key: "above-and-beyond",
    title: "Above and beyond",
    emoji: "🚀",
    color: "#5B45C9",
    image: "/kudos-types/rocket.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 0,
    messages: [
      "Above and beyond, once again. Thank you for the extra effort and the great result.",
      "You went further than anyone expected. Thank you for everything you put into this.",
    ],
  },
  {
    key: "big-win",
    title: "Big win",
    emoji: "🏆",
    color: "#C98A00",
    image: "/kudos-types/trophy.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 1,
    messages: [
      "That's a big win, and you made it happen. Congratulations, and thank you for all the hard work behind it!",
      "Huge congratulations on this result. It took real effort, and it shows.",
    ],
  },
  {
    key: "bright-idea",
    title: "Bright idea",
    emoji: "💡",
    color: "#E8A93B",
    image: "/kudos-types/light-bulb.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 2,
    messages: [
      "What a bright idea! Thank you for thinking differently and for making things better for all of us.",
      "Your idea made things simpler and smarter. Thank you for sharing it.",
    ],
  },
  {
    key: "team-spirit",
    title: "Team spirit",
    emoji: "🙌",
    color: "#2A78D6",
    image: "/kudos-types/high-five.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 3,
    messages: [
      "Thank you for the positive energy you bring. It lifts the whole team.",
      "You make this team a great place to be. Thank you for the good spirit and the support.",
    ],
  },
  {
    key: "thank-you",
    title: "Thank you",
    emoji: "❤️",
    color: "#D2476B",
    image: "/kudos-types/heart.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 4,
    messages: [
      "Thank you so much. Your help made a real difference, and I appreciate it.",
      "Just a big thank you for everything you do. It doesn't go unnoticed.",
    ],
  },
  {
    key: "coffee-on-me",
    title: "Coffee's on me",
    emoji: "☕",
    color: "#8A5A3B",
    image: "/kudos-types/coffee-cup.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 5,
    messages: ["Thanks for the help. Coffee's on me next time!", "You earned a coffee break. Thank you for all you do."],
  },
  {
    key: "helping-hand",
    title: "Helping hand",
    emoji: "🤲",
    color: "#178A6B",
    image: "/kudos-types/handshake.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 6,
    messages: [
      "Thank you for lending a hand right when it was needed. It meant a lot.",
      "You stepped up to help without being asked. Thank you for being so generous with your time.",
    ],
  },
  {
    key: "fresh-start",
    title: "Fresh start",
    emoji: "🌅",
    color: "#E2703A",
    image: "/kudos-types/sunrise.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 7,
    messages: [
      "Congratulations on the fresh start! Wishing you all the best in this next chapter.",
      "Welcome to the new beginning. We're excited to see what you do next.",
    ],
  },
  {
    key: "summit",
    title: "Reached the top",
    emoji: "⛰️",
    color: "#4D6575",
    image: "/kudos-types/mountain.svg",
    permission: "all_members",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 8,
    messages: [
      "You reached the summit. Congratulations on this milestone, and thank you for the work that got you here.",
      "What an achievement. Thank you for your persistence all the way to the top.",
    ],
  },
  {
    key: "shining-star",
    title: "Shining star",
    emoji: "🌟",
    color: "#7A3FB8",
    image: "/kudos-types/star.svg",
    permission: "admins_only",
    gifKeywords: "",
    legacyValueId: null,
    sortOrder: 9,
    messages: [
      "You're a shining star. Thank you for the standout work and the example you set.",
      "Outstanding work, and our sincere thanks. You make a real difference here.",
    ],
  },
];

/** The five types that replace the old message templates (they're new in the 20261216 migration). */
export const NEW_DEFAULT_TYPE_KEYS: readonly string[] = ["teamwork", "compassion", "extra-mile", "integrity", "growth"];
