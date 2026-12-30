import "server-only";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { parseSidebarCookie, SIDEBAR_COOKIE } from "./sidebar-memory";

/**
 * The sidebar cookie's user key: the first 12 hex characters of a SHA-256 of the signed-in email
 * (trimmed, lower case), never the email itself. It only keeps one person's collapsed groups from
 * being applied to someone else on the same browser; nothing is authorized by it.
 */
export function sidebarUserKey(email: string | null | undefined): string | null {
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return null;
  return createHash("sha256").update(`kudos-sidebar:${normalized}`).digest("hex").slice(0, 12);
}

/** The Admin groups this person collapsed (from the request's cookie); [] when unreadable. */
export async function savedCollapsedGroups(userKey: string | null): Promise<string[]> {
  if (!userKey) return [];
  try {
    return parseSidebarCookie((await cookies()).get(SIDEBAR_COOKIE)?.value, userKey);
  } catch {
    // Outside a request (tests, static rendering): nothing saved, every group open.
    return [];
  }
}
