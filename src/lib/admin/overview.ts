/**
 * Admin → Overview: what's waiting, read through the signed-in person's own store (row level
 * security decides what they see). Each count is read on its own and a failed read counts as 0
 * (like Analytics before a migration), so one missing table never breaks the page. Rewards
 * managers get only the Requests inbox and the Order queue (`full: false`); the other queues are
 * admin-only and aren't read for them at all.
 */
import type { KudosStore } from "@/lib/data/store";
import type { Person, Prize, PrizeType, Redemption } from "@/lib/domain/types";
import { orderQueueRows } from "@/lib/premium/queue";
import { needsAction, OPEN_STATUSES } from "@/lib/redemptions/queue";

/** How many of the oldest waiting requests the inbox lists. */
export const INBOX_ROWS = 5;

export interface InboxRow {
  redemption: Redemption;
  person: Person | null;
  prize: Prize | null;
}

export interface OverviewData {
  /** Requests on the "Needs action" tab. */
  needsAction: number;
  /** The oldest of them, oldest first (at most INBOX_ROWS). */
  inbox: InboxRow[];
  /** Requests waiting for an approve / decline (Approvals). */
  awaitingApproval: number;
  /** Order queue: premium gifts and apparel (and direct gifts) to buy. */
  toOrder: number;
  /** Admins only (null for a rewards manager): challenge claims to review, QR notes to moderate. */
  claimsToReview: number | null;
  qrToModerate: number | null;
}

const quietly = async <T>(what: string, read: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await read();
  } catch (error) {
    console.error(`Overview: couldn't read ${what}:`, error instanceof Error ? error.name : typeof error);
    return fallback;
  }
};

export async function loadOverview(store: KudosStore, options: { full: boolean }): Promise<OverviewData> {
  const [open, approved, directGifts, prizes, claims, qr] = await Promise.all([
    quietly("requests", () => store.listRedemptions({ statuses: [...OPEN_STATUSES] }), [] as Redemption[]),
    quietly("approved requests", () => store.listRedemptions({ statuses: ["approved"] }), [] as Redemption[]),
    quietly("direct gifts", () => store.listDirectGifts({ statuses: ["to_order"] }), []),
    quietly("rewards", () => store.listPrizes({ includeHidden: true }), [] as Prize[]),
    options.full ? quietly("challenge claims", async () => (await store.listChallengeClaims({ statuses: ["submitted"] })).length, 0) : Promise.resolve(null),
    options.full ? quietly("QR notes", async () => (await store.listQrRecognitions({ statuses: ["pending"] })).length, 0) : Promise.resolve(null),
  ]);
  const waiting = needsAction(open).sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
  const prizesById = new Map(prizes.map((p) => [p.id, p]));
  const oldest = waiting.slice(0, INBOX_ROWS);
  const people = new Map<string, Person | null>();
  await Promise.all(
    [...new Set(oldest.map((r) => r.personId))].map(async (id) => people.set(id, await quietly("a person", () => store.getPerson(id), null))),
  );
  const prizeTypes = new Map<string, PrizeType>(prizes.map((p) => [p.id, p.type]));
  const toOrder = orderQueueRows({ redemptions: approved, directGifts, prizeTypes, sourcing: new Map(), orders: [] }).filter((r) => r.stage === "to_order").length;
  return {
    needsAction: waiting.length,
    inbox: oldest.map((r) => ({ redemption: r, person: people.get(r.personId) ?? null, prize: prizesById.get(r.prizeId) ?? null })),
    awaitingApproval: open.filter((r) => r.status === "requested").length,
    toOrder,
    claimsToReview: claims,
    qrToModerate: qr,
  };
}
