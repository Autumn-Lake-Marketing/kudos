/**
 * The admin pages a rewards manager may open (pure; the admin layout and the tests share it):
 * Overview, Requests and one request, Approvals and the Order queue. Every other /admin page is
 * for admins only. The layout's check is a first stop: each of these pages runs its own guard
 * (requireFulfilmentPage()), and every other admin page requireAdminPage().
 */

/** The request header src/proxy.ts sets on every page request: the path being rendered (layouts can't read it otherwise). */
export const PATH_HEADER = "x-kudos-path";

const EXACT = new Set(["/admin/overview", "/admin/redemptions", "/admin/approvals", "/admin/rewards/orders"]);
const REQUEST_PAGE = /^\/admin\/redemptions\/[A-Za-z0-9-]{1,64}$/;

export function isFulfilmentPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.split(/[?#]/)[0]!.replace(/\/+$/, "");
  return EXACT.has(path) || REQUEST_PAGE.test(path);
}
