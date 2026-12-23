/**
 * Home page lists start short and grow with "Show more": the count shown lives in the URL
 * (`?feed=16`), so it works without JavaScript, survives a reload and can be shared.
 */
export interface ListWindowOptions {
  /** How many to show before anyone asks for more. */
  initial: number;
  /** How many more each "Show more" adds. */
  step: number;
  /** Never show more than this, whatever the URL says. */
  max: number;
}

export const FEED_WINDOW: ListWindowOptions = { initial: 8, step: 8, max: 120 };
export const MINE_WINDOW: ListWindowOptions = { initial: 3, step: 5, max: 50 };

/** How many to show for a `?feed=`-style param: a whole number from `initial` to `max`. */
export function shownCount(raw: string | string[] | undefined, opts: ListWindowOptions): number {
  const value = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isFinite(value) || value <= opts.initial) return opts.initial;
  return Math.min(opts.max, Math.floor(value));
}

export interface ListWindow<T> {
  items: T[];
  /** The count to ask for next, or null when everything is already shown (or the cap is hit). */
  next: number | null;
}

/**
 * The first `shown` items, and whether a "Show more" makes sense. Pass one more item than
 * `shown` when you can (e.g. fetch with `limit: shown + 1`) so "more" is known without a count.
 */
export function listWindow<T>(items: readonly T[], shown: number, opts: ListWindowOptions): ListWindow<T> {
  const more = items.length > shown && shown < opts.max;
  return { items: items.slice(0, shown), next: more ? Math.min(opts.max, shown + opts.step) : null };
}

/** The same page with one count changed, keeping the other lists where they are. */
export function showMoreHref(
  current: Record<string, string | string[] | undefined>,
  key: string,
  next: number,
  anchor?: string,
): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(current)) {
    const value = Array.isArray(v) ? v[0] : v;
    if (k !== key && value !== undefined && value !== "") params.set(k, value);
  }
  params.set(key, String(next));
  return `/?${params.toString()}${anchor ? `#${anchor}` : ""}`;
}

/** One item of a mixed feed: a kudos, a spot award or a visitor's note, newest first by when it happened. */
export type FeedEntry<K, A, V = never> = { kind: "kudos"; at: Date; item: K } | { kind: "award"; at: Date; item: A } | { kind: "visitor"; at: Date; item: V };

/**
 * Kudos, awards and approved visitor notes in one list, newest first (a visitor note by when it was
 * shared; ties by id, so pages are stable). Fetch `limit: shown + 1` of each: the first `shown + 1`
 * of the merged list only ever needs that many of any one of them.
 */
export function mergeFeed<K extends { id: string; createdAt: Date }, A extends { id: string; createdAt: Date }, V extends { id: string; sharedAt: Date } = never>(
  kudos: readonly K[],
  awards: readonly A[],
  visitors: readonly V[] = [],
): FeedEntry<K, A, V>[] {
  const entries: FeedEntry<K, A, V>[] = [
    ...kudos.map((k) => ({ kind: "kudos" as const, at: k.createdAt, item: k })),
    ...awards.map((a) => ({ kind: "award" as const, at: a.createdAt, item: a })),
    ...visitors.map((v) => ({ kind: "visitor" as const, at: v.sharedAt, item: v })),
  ];
  return entries.sort((a, b) => b.at.getTime() - a.at.getTime() || b.item.id.localeCompare(a.item.id));
}
