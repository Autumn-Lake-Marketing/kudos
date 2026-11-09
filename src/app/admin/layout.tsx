import Link from "next/link";
import { Header } from "@/components/Header";
import { requireAdminPage } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

const TABS = [
  { href: "/admin", label: "Analytics" },
  { href: "/admin/values", label: "Values" },
  { href: "/admin/people", label: "People" },
  { href: "/admin/settings", label: "Settings" },
  { href: "/admin/test-mode", label: "Test mode" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdminPage();
  return (
    <>
      <Header email={admin.email} isAdmin />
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
