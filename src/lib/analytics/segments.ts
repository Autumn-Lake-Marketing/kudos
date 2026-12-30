import type { AnalyticsSegment, Kudos, KudosGroup, Person } from "@/lib/domain/types";

/**
 * Admin > Analytics segments: everyone, a saved segment (any of some groups), or groups picked
 * for this view only (`?segment=<id>` or `?groups=a,b`). A segment's people are the members of
 * any of its groups; people who left are left out unless the segment includes them, bots never
 * count. A kudos belongs to a segment when its giver OR any recipient is in it. Admins only.
 */

/** What the URL asked for. */
export type SegmentRequest = { kind: "everyone" } | { kind: "segment"; segmentId: string } | { kind: "groups"; groupIds: string[] };

/** A segment the page can filter by, with its people (null = everyone). */
export interface ResolvedSegment {
  request: SegmentRequest;
  /** "Everyone", the segment's name, or the groups' names. */
  label: string;
  /** Who's in it (null = everyone). */
  members: Set<string> | null;
  /** The saved segment, when one was picked. */
  segment: AnalyticsSegment | null;
  /** The groups it's made of that still exist. */
  groupIds: string[];
  /** A saved segment or group that doesn't exist (anymore): the page says so and shows everyone. */
  missing: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEMORY_ID = /^[A-Za-z0-9-]{1,64}$/;
const isId = (v: string) => UUID.test(v) || MEMORY_ID.test(v);

/** `?segment=<id>` wins over `?groups=a,b`; anything malformed is everyone. */
export function parseSegmentRequest(params: { segment?: string | string[] | null; groups?: string | string[] | null }): SegmentRequest {
  const first = (value: string | string[] | null | undefined) => ((Array.isArray(value) ? value[0] : value) ?? "").trim();
  const segment = first(params.segment);
  if (segment && isId(segment)) return { kind: "segment", segmentId: segment };
  const groups = [
    ...new Set(
      first(params.groups)
        .split(",")
        .map((g) => g.trim())
        .filter(Boolean),
    ),
  ];
  if (groups.length > 0 && groups.length <= 50 && groups.every(isId)) return { kind: "groups", groupIds: groups };
  return { kind: "everyone" };
}

/** The query string for a request ("" for everyone), to carry it across links. */
export function segmentQuery(request: SegmentRequest): string {
  if (request.kind === "segment") return `segment=${encodeURIComponent(request.segmentId)}`;
  if (request.kind === "groups") return `groups=${request.groupIds.map(encodeURIComponent).join(",")}`;
  return "";
}

/** The people in any of these groups: active ones (and people who left with `includeInactive`), never bots. */
export function membersOf(groupIds: readonly string[], groups: readonly KudosGroup[], people: readonly Person[], includeInactive = false): Set<string> {
  const wanted = new Set(groupIds);
  const inGroups = new Set(groups.filter((g) => wanted.has(g.id)).flatMap((g) => g.memberIds));
  return new Set(people.filter((p) => inGroups.has(p.id) && !p.isBot && (includeInactive || p.isActive)).map((p) => p.id));
}

export function resolveSegment(request: SegmentRequest, input: { segments: readonly AnalyticsSegment[]; groups: readonly KudosGroup[]; people: readonly Person[] }): ResolvedSegment {
  const everyone: ResolvedSegment = { request: { kind: "everyone" }, label: "Everyone", members: null, segment: null, groupIds: [], missing: false };
  const known = new Map(input.groups.map((g) => [g.id, g]));
  if (request.kind === "segment") {
    const segment = input.segments.find((s) => s.id === request.segmentId);
    if (!segment) return { ...everyone, missing: true };
    const groupIds = segment.groupIds.filter((id) => known.has(id));
    return { request, label: segment.name, members: membersOf(groupIds, input.groups, input.people, segment.includeInactive), segment, groupIds, missing: false };
  }
  if (request.kind === "groups") {
    const groupIds = request.groupIds.filter((id) => known.has(id));
    if (groupIds.length === 0) return { ...everyone, missing: true };
    const label = groupIds.map((id) => known.get(id)!.name).join(", ");
    return { request, label, members: membersOf(groupIds, input.groups, input.people), segment: null, groupIds, missing: groupIds.length !== request.groupIds.length };
  }
  return everyone;
}

/** Is this kudos the segment's: its giver or any recipient is in it (everyone: always). */
export function kudosInSegment(k: Pick<Kudos, "giverId" | "recipientIds">, members: ReadonlySet<string> | null): boolean {
  return members === null || members.has(k.giverId) || k.recipientIds.some((id) => members.has(id));
}

export function kudosForSegment<T extends Pick<Kudos, "giverId" | "recipientIds">>(kudos: readonly T[], members: ReadonlySet<string> | null): T[] {
  return members === null ? [...kudos] : kudos.filter((k) => kudosInSegment(k, members));
}

/** How many of a segment's kudos its people gave, and how many they received. */
export function segmentSplit(kudos: readonly Pick<Kudos, "giverId" | "recipientIds">[], members: ReadonlySet<string> | null): { total: number; givenBy: number; receivedBy: number } {
  const mine = kudosForSegment(kudos, members);
  if (members === null) return { total: mine.length, givenBy: mine.length, receivedBy: mine.length };
  return {
    total: mine.length,
    givenBy: mine.filter((k) => members.has(k.giverId)).length,
    receivedBy: mine.filter((k) => k.recipientIds.some((id) => members.has(id))).length,
  };
}

/** The people a segment covers (everyone: all of them). */
export function peopleInSegment<T extends Pick<Person, "id">>(people: readonly T[], members: ReadonlySet<string> | null): T[] {
  return members === null ? [...people] : people.filter((p) => members.has(p.id));
}

/** A person-keyed row is the segment's (everyone: always). */
export function personInSegment(personId: string | null | undefined, members: ReadonlySet<string> | null): boolean {
  return members === null || (!!personId && members.has(personId));
}
