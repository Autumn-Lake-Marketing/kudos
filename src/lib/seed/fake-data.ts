/**
 * Deterministic fake data for staging and local demos: ~15 fictional employees with
 * birthdays/anniversaries and ~8 weeks of kudos history, plus (Phase 2) the example prize
 * catalogue, points history and redemptions from fake-points.ts. Everyone here is made up and
 * uses an example.com address. Times are stored as "minutes ago" so the history always ends
 * near the moment the seed is loaded.
 */
import { DEFAULT_KUDOS_TYPES } from "@/lib/domain/default-types";
import { LEGACY_TEMPLATES } from "@/lib/domain/legacy-templates";
import type { CelebrationDate, KudosSource, Person } from "@/lib/domain/types";
import { buildFakePoints, type FakePoints } from "./fake-points";

export interface FakeKudos {
  id: string;
  giverId: string;
  recipientIds: string[];
  /** Older kudos: the old message template they started from (kudos.value_id, legacy). */
  templateId: string | null;
  /** Recent kudos: their kudos type (its builtin_key). */
  typeKey: string | null;
  message: string;
  source: KudosSource;
  minutesAgo: number;
}

export interface FakeData extends FakePoints {
  people: Person[];
  celebrations: (CelebrationDate & { id: string })[];
  kudos: FakeKudos[];
}

/** The picture cards anyone can use (not the admins-only one): some recent fake kudos use them. */
const CARD_KEYS = DEFAULT_KUDOS_TYPES.filter((t) => t.legacyValueId === null && t.permission === "all_members").map((t) => t.key);

const PEOPLE: { name: string; title: string; birthday: [number, number]; start: [number, number, number] }[] = [
  { name: "Maya Cohen", title: "Account Director", birthday: [3, 14], start: [2017, 4, 2] },
  { name: "Daniel Levi", title: "SEO Specialist", birthday: [7, 2], start: [2019, 9, 15] },
  { name: "Noa Shapiro", title: "Content Writer", birthday: [11, 21], start: [2021, 1, 10] },
  { name: "Omar Haddad", title: "Paid Media Manager", birthday: [1, 5], start: [2018, 6, 4] },
  { name: "Priya Raman", title: "Data Analyst", birthday: [2, 29], start: [2022, 2, 28] },
  { name: "Liam O'Brien", title: "Web Developer", birthday: [9, 30], start: [2020, 11, 9] },
  { name: "Sofia Martinez", title: "Designer", birthday: [5, 18], start: [2023, 3, 20] },
  { name: "Yosef Katz", title: "Operations Lead", birthday: [12, 8], start: [2016, 8, 1] },
  { name: "Hannah Weiss", title: "Social Media Manager", birthday: [4, 27], start: [2024, 5, 6] },
  { name: "Ethan Brooks", title: "Client Success", birthday: [8, 11], start: [2021, 10, 18] },
  { name: "Leah Goldberg", title: "Copy Editor", birthday: [6, 23], start: [2019, 1, 7] },
  { name: "Ari Friedman", title: "Marketing Strategist", birthday: [10, 3], start: [2020, 7, 13] },
  { name: "Rachel Adler", title: "Project Manager", birthday: [2, 14], start: [2018, 2, 26] },
  { name: "Sam Taylor", title: "Email Marketing Specialist", birthday: [12, 31], start: [2025, 1, 6] },
  { name: "Tamar Ben-David", title: "HR & People", birthday: [11, 12], start: [2015, 11, 9] },
];

const MESSAGES = [
  "jumped in on the client launch at the last minute and saved the day",
  "walked me through the new reporting dashboard with endless patience",
  "stayed late to get the campaign assets out on time",
  "gave such thoughtful feedback on my draft. It's so much better now",
  "flagged a billing mistake in our favor to the client before anyone asked",
  "ran the best workshop on keyword research I've been to",
  "covered my calls while I was out sick, thank you",
  "untangled the analytics tracking that has been broken for weeks",
  "made our new teammate feel welcome from day one",
  "turned a tough client conversation into a real win",
  "shared a great template that is saving the whole team hours",
  "kept the project on track through three rounds of changes",
  "took the time to mentor me on paid social strategy",
  "was honest about a missed deadline and had a plan ready to fix it",
  "redesigned the landing page and conversions are already up",
  "always shows up with snacks and good energy on launch day",
];

/** Small seeded PRNG (mulberry32) so the seed is identical every time it is generated. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fakeId(prefix: number, n: number): string {
  return `${prefix}0000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
}

function emailFor(name: string): string {
  const [first, ...rest] = name.toLowerCase().replace(/[^a-z\s-]/g, "").split(/\s+/);
  return `${first}.${rest.join("").replace(/-/g, "")}@example.com`;
}

export const SEED_WEEKS = 8;

export function buildFakeData(): FakeData {
  const rand = prng(20261109);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;

  const people: Person[] = PEOPLE.map((p, i) => ({
    id: fakeId(1, i + 1),
    // No Slack user id: these people only exist in the database. A real Slack user sync on
    // staging adds the people from the test workspace alongside them.
    slackUserId: null,
    email: emailFor(p.name),
    displayName: p.name.split(" ")[0] as string,
    realName: p.name,
    avatarUrl: null,
    title: p.title,
    isActive: true,
    isBot: false,
  }));

  const celebrations: FakeData["celebrations"] = [];
  PEOPLE.forEach((p, i) => {
    const personId = fakeId(1, i + 1);
    celebrations.push({ id: fakeId(3, i * 2 + 1), personId, kind: "birthday", month: p.birthday[0], day: p.birthday[1], year: null });
    celebrations.push({
      id: fakeId(3, i * 2 + 2),
      personId,
      kind: "work_anniversary",
      month: p.start[1],
      day: p.start[2],
      year: p.start[0],
    });
  });

  const kudos: FakeKudos[] = [];
  const minutesPerWeek = 7 * 24 * 60;
  let n = 0;
  for (let week = 0; week < SEED_WEEKS; week++) {
    // A gentle upward trend so the analytics chart has a shape: older weeks have fewer kudos.
    const count = 5 + Math.floor(rand() * 4) + Math.floor((SEED_WEEKS - week) / 2);
    for (let k = 0; k < count; k++) {
      const giver = pick(people);
      const others = people.filter((p) => p.id !== giver.id);
      const roll = rand();
      const recipientCount = roll < 0.8 ? 1 : roll < 0.95 ? 2 : 3;
      const recipients = new Set<string>();
      while (recipients.size < recipientCount) recipients.add(pick(others).id);
      // Most seeded kudos started from a message template (the giver then wrote their own words).
      const template = rand() < 0.85 ? pick(LEGACY_TEMPLATES) : null;
      const sourceRoll = rand();
      n += 1;
      // The last four weeks were sent with kudos types (the template's replacement, or now and then
      // one of the picture cards); older ones keep their old template (analytics maps it). No
      // extra random draws, so the rest of the fake data is unchanged.
      const recent = week < 4;
      const typeKey = !recent ? null : template ? (DEFAULT_KUDOS_TYPES.find((t) => t.legacyValueId === template.id)?.key ?? null) : n % 3 === 0 ? CARD_KEYS[n % CARD_KEYS.length]! : null;
      kudos.push({
        id: fakeId(2, n),
        giverId: giver.id,
        recipientIds: [...recipients],
        templateId: recent ? null : (template?.id ?? null),
        typeKey,
        message: pick(MESSAGES),
        source: sourceRoll < 0.6 ? "slash_command" : sourceRoll < 0.85 ? "modal" : "message_shortcut",
        // Spread across the week, at least an hour ago.
        minutesAgo: week * minutesPerWeek + 60 + Math.floor(rand() * (minutesPerWeek - 120)),
      });
    }
  }
  kudos.sort((a, b) => a.minutesAgo - b.minutesAgo);

  return { people, celebrations, kudos, ...buildFakePoints(people, kudos, SEED_WEEKS) };
}
