/**
 * The left sidebar's items (pure; Header renders them and the tests check them). Members get
 * Home, Rewards (while points are on), Feedback, Challenges and Celebrations. Admins also get the Admin section, grouped;
 * items marked superOnly are left out for regular admins (and the pages and actions refuse them
 * on the server anyway). Members never get the Admin section.
 */
import type { AdminAccess } from "@/lib/auth/authorize";
import type { PointsConfig } from "@/lib/domain/types";

export interface NavItem {
  href: string;
  label: string;
  /** Only this exact path lights it (Home "/", Analytics "/admin"). */
  exact?: boolean;
  /** Also lit on these paths (e.g. the request pages under Rewards → Requests). */
  also?: string[];
  /** Owners and super admins only. */
  superOnly?: boolean;
}

export interface NavGroup {
  /** null: items shown without a group heading. */
  label: string | null;
  items: NavItem[];
}

export function memberNav(points: Pick<PointsConfig, "pointsEnabled"> | null): NavItem[] {
  return [
    { href: "/", label: "Home", exact: true },
    ...(points?.pointsEnabled ? [{ href: "/rewards", label: "Rewards", also: ["/prizes", "/redemptions"] }] : []),
    // The points leaderboard is linked from Feedback; giving an award from Home and Feedback.
    { href: "/feedback", label: "Feedback", also: ["/leaderboard", "/awards"] },
    { href: "/challenges", label: "Challenges" },
    // Their own birthday and "post my birthday / work anniversary" switches.
    { href: "/me/celebrations", label: "Celebrations" },
  ];
}

const ADMIN_NAV: NavGroup[] = [
  { label: null, items: [{ href: "/admin", label: "Analytics", exact: true }] },
  {
    label: "Recognition",
    items: [
      { href: "/admin/recognition/kudos-types", label: "Kudos types" },
      { href: "/admin/recognition/awards", label: "Spot awards" },
      { href: "/admin/recognition/challenges", label: "Challenges" },
      { href: "/admin/recognition/claims", label: "Challenge claims" },
      { href: "/admin/recognition/qr-codes", label: "QR codes" },
      { href: "/admin/recognition/qr-inbox", label: "QR inbox" },
      { href: "/admin/recognition/celebrations", label: "Celebrations" },
    ],
  },
  { label: "Feedback", items: [{ href: "/admin/surveys", label: "Surveys" }] },
  {
    label: "Rewards",
    items: [
      { href: "/admin/prizes", label: "Overview" },
      { href: "/admin/rewards/gift-shelf", label: "Gift shelf" },
      { href: "/admin/rewards/orders", label: "Order queue" },
      { href: "/admin/rewards/direct-gifts", label: "Direct gifts" },
      { href: "/admin/redemptions", label: "Requests" },
      { href: "/admin/rewards/reports", label: "Reports" },
    ],
  },
  {
    label: null,
    items: [
      { href: "/admin/people", label: "People" },
      { href: "/admin/approvals", label: "Approvals" },
      { href: "/admin/templates", label: "Templates" },
      { href: "/admin/points", label: "Points" },
    ],
  },
  {
    label: "Settings",
    items: [
      { href: "/admin/settings", label: "Settings" },
      { href: "/admin/settings/giving", label: "Point giving", superOnly: true },
      { href: "/admin/settings/branding", label: "Branding" },
      { href: "/admin/test-mode", label: "Test mode" },
    ],
  },
];

/** The Admin section for this admin (null: not an admin, so no section at all). */
export function adminNav(access: AdminAccess | null): NavGroup[] {
  if (!access) return [];
  const superAdmin = access === "owner" || access === "super_admin";
  return ADMIN_NAV.map((g) => ({ ...g, items: g.items.filter((i) => superAdmin || !i.superOnly) })).filter((g) => g.items.length > 0);
}
