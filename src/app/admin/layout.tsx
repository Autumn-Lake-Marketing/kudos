import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Header } from "@/components/Header";
import { isAdminAccess } from "@/lib/auth/authorize";
import { isFulfilmentPath, PATH_HEADER } from "@/lib/auth/fulfilment-paths";
import { ADMINS_ONLY_PATH, requireFulfilmentPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { loadSidebar } from "@/lib/nav/header";
import { ADMIN_TITLE } from "@/lib/meta/titles";

export const dynamic = "force-dynamic";

/** Admin tabs read "Kudos – Admin · <Page>" (each page gives its own short name). */
export const metadata: Metadata = { title: ADMIN_TITLE };

/** The path being rendered (src/proxy.ts sets it); null when unknown, which lets only admins through. */
async function renderedPath(): Promise<string | null> {
  try {
    return (await headers()).get(PATH_HEADER);
  } catch {
    return null;
  }
}

/**
 * Every admin page: the top bar and the left sidebar (Home, Rewards, Feedback, then the Admin
 * section, grouped; super-only items only for owners and super admins: src/lib/nav/sidebar.ts).
 *
 * Admins get every admin page. A rewards manager gets only the request pages and the Order queue
 * (isFulfilmentPath(), from the path src/proxy.ts passes in PATH_HEADER; no path = not let
 * through) and a sidebar without the Admin section; anything else sends them to
 * /not-allowed?reason=admin. Each page's own guard stays the real check (requireAdminPage(), or
 * requireFulfilmentPage() on those pages).
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const path = await renderedPath();
  const user = await requireFulfilmentPage(path || "/admin");
  if (!isAdminAccess(user.access) && !isFulfilmentPath(path)) redirect(ADMINS_ONLY_PATH);
  const isAdmin = isAdminAccess(user.access);
  const [config, sidebar] = await Promise.all([
    getUserStore().then((store) => store.getPointsConfig()),
    loadSidebar(user.email, isAdmin, user.access),
  ]);
  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} points={config} sidebar={sidebar} />
      <div className="page">{children}</div>
    </>
  );
}
