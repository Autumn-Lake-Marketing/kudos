/**
 * The Requests badge (pure): the number shown ("99+" above 99) and what a screen reader says
 * ("3 requests need action"). Nothing at 0, or when the count couldn't be read (null).
 */
export function requestsBadge(count: number | null | undefined): { text: string; label: string } | null {
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return null;
  const n = Math.floor(count);
  return { text: n > 99 ? "99+" : String(n), label: `${n.toLocaleString("en-US")} ${n === 1 ? "request needs" : "requests need"} action` };
}

/**
 * The Coach drafts badge (pure): the drafts the Kudos Coach bot left waiting for an admin ("99+"
 * above 99; "3 drafts waiting for review"). Nothing at 0, or when the count couldn't be read.
 */
export function coachDraftsBadge(count: number | null | undefined): { text: string; label: string } | null {
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return null;
  const n = Math.floor(count);
  return { text: n > 99 ? "99+" : String(n), label: `${n.toLocaleString("en-US")} ${n === 1 ? "draft" : "drafts"} waiting for review` };
}
