import "server-only";
import { isAdminAccess, type SessionUser } from "@/lib/auth/authorize";
import { fulfilmentAccess } from "@/lib/auth/guards";
import { coachDraftsWaitingCount } from "./coach-drafts-count";
import { requestsNeedingActionCount } from "./requests-count";
import { adminNav, type NavAccess } from "./sidebar";
import { savedCollapsedGroups, sidebarUserKey } from "./sidebar-server";

/** Call after the page's sign-in check. No badge data is fetched until its role check passes. */
export async function loadSidebar(email: string | null, access: NavAccess) {
  const admin = adminNav(access);
  const userKey = sidebarUserKey(email);
  const [collapsed, requestCount, coachDraftCount] = await Promise.all([
    admin.length > 0 ? savedCollapsedGroups(userKey) : [],
    access ? requestsNeedingActionCount() : null,
    admin.length > 0 ? coachDraftsWaitingCount() : null,
  ]);
  return { access, admin, userKey, collapsed, requestCount, coachDraftCount };
}

export type SidebarData = Awaited<ReturnType<typeof loadSidebar>>;

/** One checked role for the page and the sidebar. Photo signing can use the role
 * immediately, without waiting for the badge queries that depend on it. */
export function navigationReads(user: SessionUser) {
  const access = fulfilmentAccess(user);
  return {
    isAdmin: access.then(isAdminAccess),
    sidebar: access.then((role) => loadSidebar(user.email, role)),
  };
}

export async function pageNavigation(user: SessionUser) {
  const reads = navigationReads(user);
  const [isAdmin, sidebar] = await Promise.all([reads.isAdmin, reads.sidebar]);
  return { isAdmin, sidebar };
}
