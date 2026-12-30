/**
 * The left sidebar's items (pure; Header renders them and the tests check them). Members get
 * Home, Rewards (while points are on), Feedback, Challenges, Celebrations and My settings (their saved
 * address; while points are on). Admins also get
 * Requests (with the needs-action badge) and the Admin section: Overview, then five plain groups
 * (People, Recognition, Rewards & points, Reports, Settings) that each collapse and stay collapsed
 * (sidebar-memory.ts). Items marked superOnly are left out for regular admins (and the pages and
 * actions refuse them on the server anyway). A rewards manager gets Requests, the Order queue and
 * Overview in the main list and no Admin section. Members never get Requests or the Admin section.
 *
 * Pages folded out of the sidebar stay where they are and light their parent through `also`:
 * Approvals → Requests, Challenge claims → Challenges, QR inbox → QR codes, Branding / Test mode /
 * Point giving / Kudos Coach → Settings (linked from the Settings page's "More settings").
 *
 * Recognition → Coach drafts carries the count of drafts the Kudos Coach bot left waiting (admins
 * only; hidden at 0), like the Requests badge.
 */
import type { FulfilmentAccess } from "@/lib/auth/authorize";
import type { PointsConfig } from "@/lib/domain/types";
import type { AdminGroupId } from "./sidebar-memory";

export interface NavItem {
  href: string;
  label: string;
  /** Only this exact path lights it (Home "/", Analytics "/admin"). */
  exact?: boolean;
  /** Also lit on these paths (e.g. Approvals under Requests). */
  also?: string[];
  /** Owners and super admins only. */
  superOnly?: boolean;
  /** Shows the count of requests that need action, or of Coach drafts waiting (hidden at 0). */
  badge?: "requests" | "coach_drafts";
  /**
   * A shortcut to a page that also has its own item in the Admin section: lit only when no other
   * item matches (so exactly one item is lit).
   */
  shortcut?: boolean;
}

export interface NavGroup {
  /** Stable id for remembering a collapsed group (never the label); null for an ungrouped list. */
  id: AdminGroupId | null;
  /** null: items shown without a group heading. */
  label: string | null;
  items: NavItem[];
}

/** Who the sidebar is for: an admin (and how), a rewards manager, or nobody extra (a member). */
export type NavAccess = FulfilmentAccess | null;

/** Admin → Requests (the redemption queue), opened on what needs doing. */
export const REQUESTS_HREF = "/admin/redemptions?status=needs-action";

export function memberNav(points: Pick<PointsConfig, "pointsEnabled"> | null): NavItem[] {
  return [
    { href: "/", label: "Home", exact: true },
    ...(points?.pointsEnabled ? [{ href: "/rewards", label: "Rewards", also: ["/prizes", "/redemptions"] }] : []),
    // The points leaderboard is linked from Feedback; giving an award from Home and Feedback.
    { href: "/feedback", label: "Feedback", also: ["/leaderboard", "/awards"] },
    { href: "/challenges", label: "Challenges" },
    // Their own birthday and "post my birthday / work anniversary" switches.
    { href: "/me/celebrations", label: "Celebrations" },
    // Their saved delivery address (only useful while there's a rewards shop).
    ...(points?.pointsEnabled ? [{ href: "/me/settings", label: "My settings" }] : []),
  ];
}

/**
 * The main list's extra items for someone who handles requests: Requests (with its badge), and
 * for a rewards manager (who has no Admin section) the Order queue and Overview too. Members: none.
 */
export function requestsNav(access: NavAccess): NavItem[] {
  if (!access) return [];
  const requests: NavItem = { href: REQUESTS_HREF, label: "Requests", badge: "requests", also: ["/admin/approvals"], shortcut: true };
  if (access !== "rewards_manager") return [requests];
  return [requests, { href: "/admin/rewards/orders", label: "Order queue" }, { href: "/admin/overview", label: "Overview" }];
}

const ADMIN_NAV: NavGroup[] = [
  { id: null, label: null, items: [{ href: "/admin/overview", label: "Overview" }] },
  { id: "people", label: "People", items: [{ href: "/admin/people", label: "People" }] },
  {
    id: "recognition",
    label: "Recognition",
    items: [
      { href: "/admin/recognition/kudos-types", label: "Kudos types" },
      { href: "/admin/recognition/awards", label: "Spot awards" },
      { href: "/admin/recognition/challenges", label: "Challenges", also: ["/admin/recognition/claims"] },
      { href: "/admin/surveys", label: "Surveys" },
      { href: "/admin/recognition/celebrations", label: "Celebrations" },
      { href: "/admin/special-dates", label: "Special dates" },
      { href: "/admin/recognition/qr-codes", label: "QR codes", also: ["/admin/recognition/qr-inbox"] },
      { href: "/admin/coach-drafts", label: "Coach drafts", badge: "coach_drafts" },
    ],
  },
  {
    id: "rewards",
    label: "Rewards & points",
    items: [
      { href: "/admin/redemptions", label: "Requests", badge: "requests", also: ["/admin/approvals"] },
      { href: "/admin/rewards/orders", label: "Order queue" },
      { href: "/admin/prizes", label: "Rewards catalogue" },
      { href: "/admin/rewards/gift-shelf", label: "Gift shelf" },
      { href: "/admin/rewards/direct-gifts", label: "Direct gifts" },
      { href: "/admin/points", label: "Points" },
    ],
  },
  {
    id: "reports",
    label: "Reports",
    items: [
      { href: "/admin", label: "Analytics", exact: true },
      { href: "/admin/rewards/reports", label: "Spend report" },
    ],
  },
  // Branding, Test mode, Point giving and Kudos Coach are in the Settings page's "More settings" (moreSettings()).
  { id: "settings", label: "Settings", items: [{ href: "/admin/settings", label: "Settings", also: ["/admin/test-mode"] }] },
];

const isSuper = (access: NavAccess) => access === "owner" || access === "super_admin";

/** The Admin section for this admin (null or a rewards manager: no section at all). */
export function adminNav(access: NavAccess): NavGroup[] {
  if (!access || access === "rewards_manager") return [];
  return ADMIN_NAV.map((g) => ({ ...g, items: g.items.filter((i) => isSuper(access) || !i.superOnly) })).filter((g) => g.items.length > 0);
}

const MORE_SETTINGS: NavItem[] = [
  { href: "/admin/settings/branding", label: "Branding" },
  { href: "/admin/test-mode", label: "Test mode" },
  { href: "/admin/settings/giving", label: "Point giving", superOnly: true },
  { href: "/admin/settings/coach", label: "Kudos Coach" },
];

/** Settings → "More settings": the settings pages that aren't in the sidebar (Point giving: owners and super admins). */
export function moreSettings(access: NavAccess): NavItem[] {
  if (!access || access === "rewards_manager") return [];
  return MORE_SETTINGS.filter((i) => isSuper(access) || !i.superOnly);
}
