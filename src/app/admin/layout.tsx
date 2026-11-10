import Link from "next/link";
import { Header } from "@/components/Header";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";

export const dynamic = "force-dynamic";

const TABS = [
  { href: "/admin", label: "Analytics" },
  { href: "/admin/values", label: "Values" },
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
            <Link key={t.href} href={t.href} className="tab">
              {t.label}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </>
  );
}
