"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActivePath } from "@/lib/nav/active";

/** A nav link that marks the current page (aria-current="page" and the "active" style). */
export function NavLink({ href, exact = false, className, children }: { href: string; exact?: boolean; className?: string; children: React.ReactNode }) {
  const active = isActivePath(usePathname(), href, exact);
  return (
    <Link href={href} className={[className, active ? "active" : null].filter(Boolean).join(" ") || undefined} aria-current={active ? "page" : undefined}>
      {children}
    </Link>
  );
}
