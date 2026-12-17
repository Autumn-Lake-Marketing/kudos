import type { Kudos, KudosType, Person } from "@/lib/domain/types";
import { tallyRecipients } from "@/lib/recap/recap";
import { weekContaining, type WeekWindow } from "@/lib/recap/week";

/** The last `count` local weeks, oldest first, ending with the week that contains `now`. */
export function lastWeeks(now: Date, timeZone: string, count: number): WeekWindow[] {
  const weeks: WeekWindow[] = [weekContaining(now, timeZone)];
  while (weeks.length < count) weeks.unshift(weekContaining(new Date(weeks[0]!.start.getTime() - 1), timeZone));
  return weeks;
}

export interface WeekCount {
  week: WeekWindow;
  count: number;
}

export function kudosPerWeek(kudos: Kudos[], weeks: WeekWindow[]): WeekCount[] {
  return weeks.map((week) => ({
    week,
    count: kudos.filter((k) => k.createdAt >= week.start && k.createdAt < week.end).length,
  }));
}

/**
 * The kudos type a kudos counts for: its own type, or (kudos sent before kudos types, from an old
 * message template) the type that replaced that template (`legacyValueId`); null = no type.
 */
export function typeOfKudos(k: Pick<Kudos, "typeId" | "templateId">, byId: ReadonlyMap<string, KudosType>, byLegacy: ReadonlyMap<string, KudosType>): KudosType | null {
  if (k.typeId) return byId.get(k.typeId) ?? null;
  if (k.templateId) return byLegacy.get(k.templateId) ?? null;
  return null;
}

/** Lookups for typeOfKudos(): every type by id, and by the old template it replaced. */
export function typeLookups(types: readonly KudosType[]): { byId: Map<string, KudosType>; byLegacy: Map<string, KudosType> } {
  return {
    byId: new Map(types.map((t) => [t.id, t])),
    byLegacy: new Map(types.filter((t) => t.legacyValueId).map((t) => [t.legacyValueId!, t])),
  };
}

export interface TypeCount {
  /** null = no type (written from scratch, or a type / template deleted since). */
  type: KudosType | null;
  count: number;
}

/**
 * Kudos per kudos type, most first ("Kudos types used"): by the kudos's type, else its old
 * template through `legacy_value_id`, else "No type" (one row at the end of its count). Only
 * types used in the range are listed.
 */
export function kudosByType(kudos: readonly Kudos[], types: readonly KudosType[]): TypeCount[] {
  const { byId, byLegacy } = typeLookups(types);
  const counts = new Map<string | null, number>();
  for (const k of kudos) {
    const id = typeOfKudos(k, byId, byLegacy)?.id ?? null;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const rows: TypeCount[] = [...counts.entries()].map(([id, count]) => ({ type: id ? byId.get(id)! : null, count }));
  return rows.sort((a, b) => (a.type === null ? 1 : 0) - (b.type === null ? 1 : 0) || b.count - a.count || (a.type!.sortOrder - b.type!.sortOrder));
}

/** Show "Kudos types used" only when some kudos in range has a type. */
export function anyTypeUsed(rows: readonly TypeCount[]): boolean {
  return rows.some((r) => r.type !== null && r.count > 0);
}

export interface PersonStats {
  person: Person;
  received: number;
  given: number;
  distinctGivers: number;
}

/** Per-person received/given counts, most received first. People with no activity are left out. */
export function kudosByPerson(kudos: Kudos[], people: Person[]): PersonStats[] {
  const tallies = new Map(tallyRecipients(kudos).map((t) => [t.personId, t]));
  const given = new Map<string, number>();
  for (const k of kudos) given.set(k.giverId, (given.get(k.giverId) ?? 0) + 1);
  return people
    .map((person) => ({
      person,
      received: tallies.get(person.id)?.received ?? 0,
      distinctGivers: tallies.get(person.id)?.distinctGivers ?? 0,
      given: given.get(person.id) ?? 0,
    }))
    .filter((s) => s.received > 0 || s.given > 0)
    .sort((a, b) => b.received - a.received || b.given - a.given || a.person.displayName.localeCompare(b.person.displayName));
}

export interface Participation {
  /** Active, non-bot people. */
  activePeople: number;
  givers: number;
  receivers: number;
  /** Share of active people who gave at least one kudos (0–1). */
  givingRate: number;
  /** Share of active people who received at least one kudos (0–1). */
  receivingRate: number;
}

export function participation(kudos: Kudos[], people: Person[]): Participation {
  const active = new Set(people.filter((p) => p.isActive && !p.isBot).map((p) => p.id));
  const givers = new Set(kudos.map((k) => k.giverId).filter((id) => active.has(id)));
  const receivers = new Set(kudos.flatMap((k) => k.recipientIds).filter((id) => active.has(id)));
  const rate = (n: number) => (active.size === 0 ? 0 : n / active.size);
  return {
    activePeople: active.size,
    givers: givers.size,
    receivers: receivers.size,
    givingRate: rate(givers.size),
    receivingRate: rate(receivers.size),
  };
}

/**
 * Spot awards given and challenges completed in a range (Admin > Analytics): grants made in it,
 * and claims approved in it (by when they were approved). Pure: the page reads only the range.
 */
export function recognitionCounts(
  grants: readonly { createdAt: Date }[],
  approvedClaims: readonly { reviewedAt: Date | null; status: string }[],
  range: { start: Date; end: Date },
): { awardsGiven: number; challengesCompleted: number } {
  const inRange = (d: Date | null) => d !== null && d >= range.start && d < range.end;
  return {
    awardsGiven: grants.filter((g) => inRange(g.createdAt)).length,
    challengesCompleted: approvedClaims.filter((c) => c.status === "approved" && inRange(c.reviewedAt)).length,
  };
}
