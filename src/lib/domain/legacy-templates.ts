/**
 * A row of the legacy `public."values"` table: once a company value, then a message template.
 * Kudos types replaced them (20261216000100_kudos_types_messages_gifs.sql); the table and
 * `kudos.value_id` stay for old kudos (analytics maps them through `kudos_types.legacy_value_id`),
 * nothing writes them any more, and no screen shows them.
 */
export interface LegacyTemplate {
  id: string;
  name: string;
  emoji: string;
  description: string;
  /** The old starter text (with its ___ blank): history only. */
  templateText: string;
  sortOrder: number;
  isActive: boolean;
}

/**
 * The five old starting templates, as 20261109000200_default_values.sql inserted them and
 * 20261117000100_message_templates.sql gave them text (tests of those migrations and the fake
 * seed use this). Their replacements are the first five kudos types (default-types.ts).
 */
export const LEGACY_TEMPLATES: readonly LegacyTemplate[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Teamwork",
    emoji: "🤝",
    description: "We win together: sharing context, lending a hand and making each other better.",
    templateText: "Thanks for being such a great teammate! When you helped with ___, it made a real difference.",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    name: "Compassion",
    emoji: "💛",
    description: "We lead with care for our clients and for each other.",
    templateText: "Thank you for the care you showed when ___. It meant a lot to the people around you.",
    sortOrder: 2,
    isActive: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    name: "Going the Extra Mile",
    emoji: "🚀",
    description: "We do more than asked when it counts, and we do it with heart.",
    templateText: "You went above and beyond on ___. Thank you for the extra effort!",
    sortOrder: 3,
    isActive: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    name: "Integrity",
    emoji: "🧭",
    description: "We are honest, keep our word and do the right thing when no one is watching.",
    templateText: "Thank you for doing the right thing with ___, even when it wasn't the easy choice.",
    sortOrder: 4,
    isActive: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    name: "Growth",
    emoji: "🌱",
    description: "We stay curious, learn out loud and help others level up.",
    templateText: "It's been great watching you grow. The way you ___ shows how much you've learned.",
    sortOrder: 5,
    isActive: true,
  },
];
