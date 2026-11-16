import type { MessageTemplate } from "./types";

/**
 * The five starting message templates (once company values). Inserted by
 * supabase/migrations/20261109000200_default_values.sql, given their text by
 * 20261117000100_message_templates.sql (tests check both match) and editable by admins afterwards.
 */
export const DEFAULT_TEMPLATES: readonly MessageTemplate[] = [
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
