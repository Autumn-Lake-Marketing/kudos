/**
 * The admin allowlist — the single source of truth for who can use the admin dashboard,
 * admin server actions and admin API routes. The `admin_allowlist` table (used by RLS) is
 * seeded from this list by migration and a test keeps the two in sync.
 */
export const ADMIN_EMAILS: readonly string[] = [
  "avweinreb@autumnlakemarketing.com",
  "avweinreb@gmail.com",
  "avi@autumnlakemarketing.com",
];

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return ADMIN_EMAILS.includes(normalizeEmail(email));
}
