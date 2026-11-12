/**
 * Which nav link is the current page. `exact`: only that path (Home "/", the Analytics tab
 * "/admin"); otherwise the path and anything under it, so /admin/redemptions/abc keeps the
 * Redemptions tab lit and /prizes/abc/checkout keeps Prizes lit. Matching is by whole path
 * segments, so /admin/prizes never lights a "/admin/p" link, and /redemptions never lights
 * /admin/redemptions.
 */
export function isActivePath(pathname: string | null, href: string, exact = false): boolean {
  if (!pathname) return false;
  const path = pathname.split(/[?#]/)[0]!.replace(/\/+$/, "") || "/";
  const target = href.replace(/\/+$/, "") || "/";
  if (exact || target === "/") return path === target;
  return path === target || path.startsWith(`${target}/`);
}
