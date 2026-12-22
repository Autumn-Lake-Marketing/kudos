import "server-only";
import type { SessionUser } from "@/lib/auth/authorize";
import { fulfilmentAccess, isAdminUser } from "@/lib/auth/guards";
import { coachDraftsWaitingCount } from "./coach-drafts-count";
import { requestsNeedingActionCount } from "./requests-count";
import { adminNav, type NavAccess } from "./sidebar";
import { savedCollapsedGroups, sidebarUserKey } from "./sidebar-server";

/** Call after the page's sign-in check. No badge data is fetched until its role check passes. */
export async function loadSidebar(email: string | null, isAdmin: boolean, given?: NavAccess) {
  const access: NavAccess =
    given !== undefined ? given : isAdmin ? "admin" : (await fulfilmentAccess()) === "rewards_manager" ? "rewards_manager" : null;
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

/** Start the role check and the dependent sidebar reads alongside the page's other queries. */
export async function pageNavigation(user: SessionUser) {
  const isAdmin = await isAdminUser(user);
  return { isAdmin, sidebar: await loadSidebar(user.email, isAdmin) };
}
