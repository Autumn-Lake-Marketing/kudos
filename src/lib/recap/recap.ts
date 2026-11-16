import type { MessageTemplate, Kudos, LedgerEntry, Person } from "@/lib/domain/types";
import { leaderboard, type LeaderboardRow } from "@/lib/points/math";
import { isInWindow, type WeekWindow } from "./week";

export interface PersonTally {
  personId: string;
  /** Kudos received (a kudos with three recipients counts once for each of them). */
  received: number;
  /** How many different people gave them kudos. */
  distinctGivers: number;
}

export interface ValueTally {
  templateId: string;
  count: number;
}

export interface WeeklyRecap {
  totalKudos: number;
  peopleRecognized: number;
  givers: number;
  /** Most-used values, highest first (kudos without a value aren't counted). */
  topValues: ValueTally[];
  /** Everyone recognized this week, most kudos first. */
  shoutOuts: PersonTally[];
  /** Kudos MVP(s). More than one only when tied on both kudos received and distinct givers. */
  mvps: PersonTally[];
  /** Most points received this week; null when points are off. */
  topEarners: LeaderboardRow[] | null;
}

export const TOP_VALUES_LIMIT = 3;
export const TOP_EARNERS_LIMIT = 3;

/** Tally kudos received and distinct givers per recipient. */
export function tallyRecipients(kudos: Kudos[]): PersonTally[] {
  const received = new Map<string, number>();
  const givers = new Map<string, Set<string>>();
  for (const k of kudos) {
    for (const r of new Set(k.recipientIds)) {
      received.set(r, (received.get(r) ?? 0) + 1);
      if (!givers.has(r)) givers.set(r, new Set());
      givers.get(r)!.add(k.giverId);
    }
  }
  return [...received.entries()].map(([personId, n]) => ({
    personId,
    received: n,
    distinctGivers: givers.get(personId)?.size ?? 0,
  }));
}

/** Most kudos received first, then most distinct givers; personId keeps the order stable. */
export function compareTallies(a: PersonTally, b: PersonTally): number {
  return b.received - a.received || b.distinctGivers - a.distinctGivers || a.personId.localeCompare(b.personId);
}

/**
 * The Kudos MVP: most kudos received; ties broken by number of distinct givers. If people are
 * still tied after that, they share the title. Empty input → no MVP.
 */
export function pickKudosMvps(kudos: Kudos[]): PersonTally[] {
  const tallies = tallyRecipients(kudos).sort(compareTallies);
  const best = tallies[0];
  if (!best) return [];
  return tallies.filter((t) => t.received === best.received && t.distinctGivers === best.distinctGivers);
}

export function topValues(kudos: Kudos[], values: MessageTemplate[], limit = TOP_VALUES_LIMIT): ValueTally[] {
  const counts = new Map<string, number>();
  for (const k of kudos) if (k.templateId) counts.set(k.templateId, (counts.get(k.templateId) ?? 0) + 1);
  const order = new Map(values.map((v) => [v.id, v.sortOrder]));
  return [...counts.entries()]
    .map(([templateId, count]) => ({ templateId, count }))
    .sort((a, b) => b.count - a.count || (order.get(a.templateId) ?? 999) - (order.get(b.templateId) ?? 999))
    .slice(0, limit);
}

/**
 * Everything the weekly recap shows, from the kudos that fall inside `window`. Pass the
 * ledger's give entries when points are on to add the top point earners.
 */
export function buildWeeklyRecap(
  allKudos: Kudos[],
  window: Pick<WeekWindow, "start" | "end">,
  values: MessageTemplate[],
  gives: LedgerEntry[] | null = null,
): WeeklyRecap {
  const kudos = allKudos.filter((k) => isInWindow(k.createdAt, window));
  const shoutOuts = tallyRecipients(kudos).sort(compareTallies);
  return {
    totalKudos: kudos.length,
    peopleRecognized: shoutOuts.length,
    givers: new Set(kudos.map((k) => k.giverId)).size,
    topValues: topValues(kudos, values),
    shoutOuts,
    mvps: pickKudosMvps(kudos),
    topEarners: gives ? leaderboard(gives, window, TOP_EARNERS_LIMIT) : null,
  };
}

export type PeopleById = Map<string, Person>;
