import { Header } from "@/components/Header";
import { NavLink } from "@/components/NavLink";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";

export const dynamic = "force-dynamic";

const TABS: { href: string; label: string; exact?: boolean }[] = [
  { href: "/admin", label: "Analytics", exact: true },
  { href: "/admin/templates", label: "Message templates" },
  { href: "/admin/people", label: "People" },
  { href: "/admin/prizes", label: "Prizes" },
  { href: "/admin/redemptions", label: "Redemptions" },
  { href: "/admin/points", label: "Points" },
  { href: "/admin/settings", label: "Settings" },
  { href: "/admin/test-mode", label: "Test mode" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdminPage();
  const config = await (await getUserStore()).getPointsConfig();
  return (
    <>
      <Header email={admin.email} isAdmin points={config} />
      <div className="page">
        <nav className="tabs" aria-label="Admin">
          {TABS.map((t) => (
            <NavLink key={t.href} href={t.href} exact={t.exact} className="tab">
              {t.label}
            </NavLink>
          ))}
        </nav>
        {children}
      </div>
    </>
  );
}
