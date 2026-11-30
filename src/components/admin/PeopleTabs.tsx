import Link from "next/link";

/** Admin > People's tabs: the team (dates, roles) and groups. */
export function PeopleTabs({ current }: { current: "team" | "groups" }) {
  const tabs = [
    { key: "team", href: "/admin/people", label: "Team" },
    { key: "groups", href: "/admin/people/groups", label: "Groups" },
  ] as const;
  return (
    <nav className="tabs" aria-label="People">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} className="tab" aria-current={t.key === current ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
