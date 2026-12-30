/**
 * Which Admin sidebar groups someone collapsed, kept in the `kudos_sidebar` cookie so they stay
 * collapsed across page loads (Header reads it on the server, so each group is drawn open or closed
 * in the first HTML: no flash, nothing for hydration to fix up). Pure: the client Sidebar writes the
 * cookie with formatSidebarCookie(), the server reads it with parseSidebarCookie().
 *
 * The value is `<userKey>:<id>,<id>`: `userKey` is a short hash of the signed-in email made on the
 * server (sidebarUserKey(), never the email itself), so on a shared computer one person's layout is
 * never applied to someone else; the ids are the groups' stable ids (never their labels). Anything
 * else (another person's key, a malformed value) is ignored, and unknown ids are dropped.
 */

export const SIDEBAR_COOKIE = "kudos_sidebar";
/** One year, in seconds. */
export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** The Admin sidebar's collapsible groups (NavGroup.id in sidebar.ts). */
export const ADMIN_GROUP_IDS = ["people", "recognition", "rewards", "reports", "settings"] as const;
export type AdminGroupId = (typeof ADMIN_GROUP_IDS)[number];

const USER_KEY = /^[0-9a-f]{12}$/;
const VALUE = /^([0-9a-f]{12}):([a-z][a-z-]{0,39}(?:,[a-z][a-z-]{0,39}){0,19})?$/;
/** Longer than any value this app writes: ignored without parsing. */
const MAX_VALUE_LENGTH = 400;

export function isSidebarUserKey(value: unknown): value is string {
  return typeof value === "string" && USER_KEY.test(value);
}

/**
 * The collapsed group ids saved for `userKey`, in `known` order; [] for a missing, malformed or
 * someone else's value (and for a bad key). Unknown ids are dropped.
 */
export function parseSidebarCookie(value: string | null | undefined, userKey: string | null | undefined, known: readonly string[] = ADMIN_GROUP_IDS): string[] {
  if (!value || !isSidebarUserKey(userKey) || value.length > MAX_VALUE_LENGTH) return [];
  const match = VALUE.exec(value);
  if (!match || match[1] !== userKey) return [];
  const ids = new Set((match[2] ?? "").split(",").filter(Boolean));
  return known.filter((id) => ids.has(id));
}

/** `<userKey>:<id>,<id>` for the collapsed ids (known ids only, in `known` order, no repeats). */
export function formatSidebarCookie(userKey: string, collapsed: Iterable<string>, known: readonly string[] = ADMIN_GROUP_IDS): string {
  const ids = new Set(collapsed);
  return `${userKey}:${known.filter((id) => ids.has(id)).join(",")}`;
}

/**
 * The `document.cookie` assignment that saves `collapsed`: path=/, SameSite=Lax, a year, Secure on
 * https. The value is URI-encoded (a comma isn't allowed bare in a cookie); the server's cookie
 * reader decodes it.
 */
export function sidebarCookieString(userKey: string, collapsed: Iterable<string>, options: { secure?: boolean } = {}): string {
  const value = encodeURIComponent(formatSidebarCookie(userKey, collapsed));
  return `${SIDEBAR_COOKIE}=${value}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}; samesite=lax${options.secure ? "; secure" : ""}`;
}

/**
 * Whether a group is drawn open: not collapsed, or it holds the current page (shown open without
 * changing what's saved) unless they closed it on this very page.
 */
export function groupIsOpen(id: string, state: { collapsed: ReadonlySet<string>; current: string | null; closedHere: string | null }): boolean {
  if (!state.collapsed.has(id)) return true;
  return id === state.current && state.closedHere !== id;
}

/**
 * What a <details> toggle means for the saved state. `open` is the element's new state. A toggle
 * that matches what was drawn (the browser's own event for an <details open> on load, or React
 * setting it) changes nothing. Opening a group un-collapses it; closing one collapses it (and on
 * the current page's group, remembers it was closed here so it stays closed until they move on).
 */
export function afterToggle(
  id: string,
  open: boolean,
  state: { collapsed: ReadonlySet<string>; current: string | null; closedHere: string | null },
): { collapsed: Set<string>; closedHere: string | null; changed: boolean } {
  const collapsed = new Set(state.collapsed);
  if (open === groupIsOpen(id, state)) return { collapsed, closedHere: state.closedHere, changed: false };
  if (open) {
    collapsed.delete(id);
    return { collapsed, closedHere: state.closedHere === id ? null : state.closedHere, changed: true };
  }
  collapsed.add(id);
  return { collapsed, closedHere: id === state.current ? id : state.closedHere, changed: true };
}
