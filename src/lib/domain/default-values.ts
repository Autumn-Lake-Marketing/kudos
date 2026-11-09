import type { CompanyValue } from "./types";

/**
 * The five starting values. Inserted by supabase/migrations/20261109000200_default_values.sql
 * (a test checks they match) and editable by admins afterwards.
 */
export const DEFAULT_VALUES: readonly CompanyValue[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Teamwork",
    emoji: "🤝",
    description: "We win together: sharing context, lending a hand and making each other better.",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    name: "Compassion",
    emoji: "💛",
    description: "We lead with care for our clients and for each other.",
    sortOrder: 2,
    isActive: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    name: "Going the Extra Mile",
    emoji: "🚀",
    description: "We do more than asked when it matters, and we do it with heart.",
    sortOrder: 3,
    isActive: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    name: "Integrity",
    emoji: "🧭",
    description: "We are honest, keep our word and do the right thing when no one is watching.",
    sortOrder: 4,
    isActive: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    name: "Growth",
    emoji: "🌱",
    description: "We stay curious, learn out loud and help others level up.",
    sortOrder: 5,
    isActive: true,
  },
];
