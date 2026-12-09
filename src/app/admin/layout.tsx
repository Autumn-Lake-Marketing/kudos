import type { Metadata } from "next";
import { Header } from "@/components/Header";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { ADMIN_TITLE } from "@/lib/meta/titles";

export const dynamic = "force-dynamic";

/** Admin tabs read "Kudos – Admin · <Page>" (each page gives its own short name). */
export const metadata: Metadata = { title: ADMIN_TITLE };

/**
 * Every admin page: the top bar and the left sidebar (Home, Rewards, Feedback, then the Admin
 * section, grouped; super-only items only for owners and super admins: src/lib/nav/sidebar.ts).
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdminPage();
  const config = await (await getUserStore()).getPointsConfig();
  return (
    <>
      <Header email={admin.email} isAdmin points={config} adminAccess={admin.access} />
      <div className="page">{children}</div>
    </>
  );
}
