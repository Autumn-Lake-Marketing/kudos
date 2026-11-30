import type { MessageTemplate, Kudos, Person } from "@/lib/domain/types";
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

export interface TemplateCount {
  /** null = written from scratch (no template clicked, or the template was deleted since). */
  template: MessageTemplate | null;
  count: number;
}

/**
 * Kudos per message template, most first. Active templates nobody used are included so admins
 * see the gap; "written from scratch" is one row at the end of its count.
 */
export function kudosByTemplate(kudos: Kudos[], templates: MessageTemplate[]): TemplateCount[] {
  const counts = new Map<string | null, number>();
  for (const k of kudos) counts.set(k.templateId, (counts.get(k.templateId) ?? 0) + 1);
  const rows: TemplateCount[] = templates
    .filter((t) => t.isActive || counts.has(t.id))
    .map((t) => ({ template: t, count: counts.get(t.id) ?? 0 }));
  const known = new Set(templates.map((t) => t.id));
  const scratch = [...counts.entries()].filter(([id]) => id === null || !known.has(id)).reduce((n, [, c]) => n + c, 0);
  if (scratch > 0) rows.push({ template: null, count: scratch });
  return rows.sort((a, b) => b.count - a.count || (a.template?.sortOrder ?? 999) - (b.template?.sortOrder ?? 999));
}

/** Show "Templates used" only when some kudos in range started from a template. */
export function anyTemplateUsed(rows: TemplateCount[]): boolean {
  return rows.some((r) => r.template !== null && r.count > 0);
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
