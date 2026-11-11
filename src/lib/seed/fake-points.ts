/**
 * Deterministic fake points data for staging and local demos: the example prize catalogue,
 * a points history for the 15 fake people, and redemptions in every status. Everything here is
 * made up; images are generic placeholders in /public/prize-placeholders (no real brands).
 * Times are "minutes ago" so the history always ends near the moment the seed is loaded.
 */
import { DEFAULT_MONTHLY_ALLOWANCE } from "@/lib/config";
import type { LedgerEntry, Person, Prize, Redemption, RedemptionStatus, ShippingAddress } from "@/lib/domain/types";
import type { FakeKudos } from "./fake-data";

export type FakePrize = Omit<Prize, "createdAt">;

export interface FakeLedgerEntry extends Omit<LedgerEntry, "createdAt"> {
  minutesAgo: number;
}

type RedemptionTimes = "requestedAt" | "approvedAt" | "orderedAt" | "shippedAt" | "deliveredAt" | "declinedAt";
export interface FakeRedemption extends Omit<Redemption, RedemptionTimes> {
  /** Minutes ago for each status the redemption has reached. */
  minutesAgo: Partial<Record<RedemptionStatus, number>>;
}

export interface FakePoints {
  prizes: FakePrize[];
  ledger: FakeLedgerEntry[];
  redemptions: FakeRedemption[];
}

const MINUTES_PER_DAY = 24 * 60;
/** Who the seeded admin decisions are attributed to (a fake address, not a real admin). */
export const SEED_ACTOR = "kudos-seed@example.com";
/** Everyone starts with this so staging has balances to spend. */
export const STARTER_BONUS = 300;

function fakeId(prefix: number, n: number): string {
  return `${prefix}0000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
}

const prizeId = (n: number) => fakeId(4, n);
const optionId = (n: number) => fakeId(5, n);

const EXAMPLE_NOTE = "Example prize: edit, unpublish or archive it in Admin → Prizes.";

function image(n: number, prize: number, file: string, alt: string, sortOrder = 0) {
  return { id: optionId(900 + n), prizeId: prizeId(prize), storagePath: null, url: `/prize-placeholders/${file}`, alt, sortOrder };
}

const base = {
  brand: null,
  stock: null,
  isPublished: true,
  isArchived: false,
  isExample: true,
  denominations: [],
  variants: [],
};

function tshirtVariants(): FakePrize["variants"] {
  // Stock after the seeded requests below reserved their units (M · Navy and L · Heather grey).
  const stock: [string, string, number][] = [
    ["S", "Navy", 3],
    ["M", "Navy", 4],
    ["L", "Navy", 2],
    ["XL", "Navy", 0],
    ["S", "Heather grey", 2],
    ["M", "Heather grey", 3],
    ["L", "Heather grey", 1],
    ["XL", "Heather grey", 2],
  ];
  return stock.map(([size, color, n], i) => ({
    id: optionId(200 + i + 1),
    prizeId: prizeId(4),
    size,
    color,
    stock: n,
    isActive: true,
    sortOrder: i,
  }));
}

/** The example catalogue from the Phase 2 spec. Every item is labeled as an editable example. */
export function examplePrizes(): FakePrize[] {
  return [
    {
      ...base,
      id: prizeId(1),
      type: "custom",
      category: "experiences",
      name: "Extra PTO half-day",
      description: `Take an extra half-day off, on us. Pick the day with your manager. ${EXAMPLE_NOTE}`,
      pointCost: 500,
      sortOrder: 1,
      images: [image(1, 1, "pto.svg", "Sun over a calendar page")],
    },
    {
      ...base,
      id: prizeId(2),
      type: "custom",
      category: "experiences",
      name: "Team lunch on us",
      description: `Lunch for you and your team, anywhere nearby. ${EXAMPLE_NOTE}`,
      pointCost: 300,
      sortOrder: 2,
      images: [image(2, 2, "lunch.svg", "A plate with a fork and knife")],
    },
    {
      ...base,
      id: prizeId(3),
      type: "custom",
      category: "experiences",
      name: "Pick the next team playlist",
      description: `You choose what plays in the office (or on the team call) for a week. ${EXAMPLE_NOTE}`,
      pointCost: 50,
      sortOrder: 3,
      images: [image(3, 3, "playlist.svg", "Music notes")],
    },
    {
      ...base,
      id: prizeId(4),
      type: "apparel",
      category: "apparel",
      name: "Team T-shirt",
      description: `A soft cotton tee in our team colors. Pick your size and color; we ship it to you. ${EXAMPLE_NOTE}`,
      pointCost: 200,
      sortOrder: 4,
      variants: tshirtVariants(),
      images: [
        image(4, 4, "tshirt-navy.svg", "Navy T-shirt", 0),
        image(5, 4, "tshirt-grey.svg", "Heather grey T-shirt", 1),
      ],
    },
    {
      ...base,
      id: prizeId(5),
      type: "gift_card",
      category: "gift_cards",
      name: "Coffee gift card",
      brand: "Example Coffee Co.",
      description: `A digital gift card for coffee and snacks, sent to you by email code. ${EXAMPLE_NOTE}`,
      pointCost: null,
      sortOrder: 5,
      denominations: [
        { id: optionId(101), prizeId: prizeId(5), valueCents: 1000, pointCost: 100, isActive: true, sortOrder: 0, tremendousProductId: null },
        { id: optionId(102), prizeId: prizeId(5), valueCents: 2500, pointCost: 250, isActive: true, sortOrder: 1, tremendousProductId: null },
        { id: optionId(103), prizeId: prizeId(5), valueCents: 5000, pointCost: 500, isActive: true, sortOrder: 2, tremendousProductId: null },
      ],
      images: [image(6, 5, "coffee-card.svg", "Gift card with a coffee cup")],
    },
    {
      ...base,
      id: prizeId(6),
      type: "donation",
      category: "give_back",
      name: "Donate to a local food bank",
      brand: "Example Community Food Bank",
      description: `Turn your points into a $10 donation. We send it and let you know when it's done. ${EXAMPLE_NOTE}`,
      pointCost: 100,
      sortOrder: 6,
      images: [image(7, 6, "donation.svg", "A heart held in two hands")],
    },
  ];
}

/** Small seeded PRNG (mulberry32), separate from the kudos seed so Phase 1 data is unchanged. */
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

const fakeAddress = (name: string, n: number): ShippingAddress => ({
  name,
  line1: `${10 + n} Example Street`,
  line2: n % 2 === 0 ? `Apt ${n}` : null,
  city: "Sampletown",
  region: "Example Region",
  postalCode: `000${n.toString().padStart(2, "0")}`,
  country: "Example Country",
  phone: `+1 555 01${n.toString().padStart(2, "0")}`,
});

interface PlannedRedemption {
  person: number;
  prize: number;
  denomination?: string;
  variant?: string;
  label: string | null;
  points: number;
  /** Days ago for each status reached, oldest first. */
  days: Partial<Record<RedemptionStatus, number>>;
  tracking?: string;
  note?: string;
}

// At least one redemption in every status. Person indexes are into the fake people list.
const PLANNED: PlannedRedemption[] = [
  { person: 0, prize: 5, denomination: optionId(102), label: "$25", points: 250, days: { requested: 2 } },
  { person: 1, prize: 4, variant: optionId(202), label: "M · Navy", points: 200, days: { requested: 1 } },
  { person: 2, prize: 2, label: null, points: 300, days: { requested: 5, approved: 4 } },
  { person: 3, prize: 5, denomination: optionId(101), label: "$10", points: 100, days: { requested: 9, approved: 8, ordered: 7 } },
  {
    person: 4,
    prize: 4,
    variant: optionId(207),
    label: "L · Heather grey",
    points: 200,
    days: { requested: 14, approved: 13, ordered: 12, shipped: 10 },
    tracking: "https://tracking.example.com/KUDOS-EXAMPLE-0001",
  },
  { person: 5, prize: 3, label: null, points: 50, days: { requested: 20, approved: 19.5, ordered: 19, delivered: 18 } },
  { person: 6, prize: 6, label: null, points: 100, days: { requested: 25, approved: 24, ordered: 23, delivered: 22 } },
  {
    person: 7,
    prize: 2,
    label: null,
    points: 300,
    days: { requested: 6, declined: 5 },
    note: "Example: team lunches are paused until the new office opens. Your points are back.",
  },
];

const GIVE_AMOUNTS = [0, 0, 10, 10, 10, 25, 25, 50];

/**
 * Builds the catalogue, the ledger and the redemptions. Each giver gives at most one monthly
 * allowance across the whole 8-week history, so no calendar month is ever over the limit,
 * and nobody's available balance goes below zero.
 */
export function buildFakePoints(people: Person[], kudos: FakeKudos[], seedWeeks: number): FakePoints {
  const rand = prng(20261110);
  const prizes = examplePrizes();
  const ledger: FakeLedgerEntry[] = [];
  let n = 0;
  const entry = (e: Omit<FakeLedgerEntry, "id" | "giverId" | "kudosId" | "redemptionId" | "reason" | "createdBy"> & Partial<FakeLedgerEntry>) => {
    n += 1;
    ledger.push({ giverId: null, kudosId: null, redemptionId: null, reason: null, createdBy: null, ...e, id: fakeId(6, n) });
  };

  const historyStart = seedWeeks * 7 * MINUTES_PER_DAY + MINUTES_PER_DAY;
  for (const p of people) {
    entry({
      kind: "adjust",
      personId: p.id,
      amount: STARTER_BONUS,
      reason: "Example: starting balance so staging has points to spend",
      createdBy: SEED_ACTOR,
      minutesAgo: historyStart,
    });
  }

  const given = new Map<string, number>();
  for (const k of [...kudos].sort((a, b) => b.minutesAgo - a.minutesAgo)) {
    for (const recipientId of k.recipientIds) {
      const amount = GIVE_AMOUNTS[Math.floor(rand() * GIVE_AMOUNTS.length)] as number;
      const used = given.get(k.giverId) ?? 0;
      if (amount === 0 || used + amount > DEFAULT_MONTHLY_ALLOWANCE) continue;
      given.set(k.giverId, used + amount);
      entry({ kind: "give", personId: recipientId, amount, giverId: k.giverId, kudosId: k.id, minutesAgo: k.minutesAgo });
    }
  }

  const redemptions: FakeRedemption[] = PLANNED.map((plan, i) => {
    const person = people[plan.person]!;
    const prize = prizes.find((p) => p.id === prizeId(plan.prize))!;
    const id = fakeId(8, i + 1);
    const minutesAgo: FakeRedemption["minutesAgo"] = {};
    for (const [status, days] of Object.entries(plan.days)) minutesAgo[status as RedemptionStatus] = Math.round(days * MINUTES_PER_DAY);
    const statuses = Object.keys(plan.days) as RedemptionStatus[];
    const status = statuses[statuses.length - 1]!;

    entry({ kind: "hold", personId: person.id, amount: plan.points, redemptionId: id, minutesAgo: minutesAgo.requested! });
    if (minutesAgo.ordered !== undefined) {
      entry({ kind: "spend", personId: person.id, amount: plan.points, redemptionId: id, createdBy: SEED_ACTOR, minutesAgo: minutesAgo.ordered });
    }
    if (minutesAgo.declined !== undefined) {
      entry({ kind: "release", personId: person.id, amount: plan.points, redemptionId: id, createdBy: SEED_ACTOR, minutesAgo: minutesAgo.declined });
    }

    return {
      id,
      personId: person.id,
      prizeId: prize.id,
      denominationId: plan.denomination ?? null,
      variantId: plan.variant ?? null,
      prizeName: prize.name,
      optionLabel: plan.label,
      points: plan.points,
      // Apparel requests took a unit of their variant (the seeded stock is after that).
      stockReserved: prize.type === "apparel",
      status,
      shipping: prize.type === "apparel" ? fakeAddress(person.realName ?? person.displayName, i + 1) : null,
      trackingUrl: plan.tracking ?? null,
      adminNote: plan.note ?? null,
      provider: "manual",
      providerRef: null,
      providerStatus: null,
      providerMessage: null,
      providerUpdatedAt: null,
      linkDmAt: null,
      minutesAgo,
    };
  });

  ledger.sort((a, b) => b.minutesAgo - a.minutesAgo || a.id.localeCompare(b.id));
  return { prizes, ledger, redemptions };
}
