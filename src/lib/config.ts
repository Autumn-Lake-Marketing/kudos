/** App-wide defaults. Runtime overrides come from env vars or the settings table. */
export const DEFAULT_TIMEZONE = "Asia/Hebron";

/** Weeks run Sunday–Saturday (0 = Sunday), matching a Sunday–Thursday work week. */
export const WEEK_STARTS_ON = 0;

export function appTimezone(): string {
  return process.env.KUDOS_TIMEZONE?.trim() || DEFAULT_TIMEZONE;
}

/** Points defaults (admins can change them in Settings; the migration uses the same values). */
export const DEFAULT_MONTHLY_ALLOWANCE = 100;
export const DEFAULT_POINT_OPTIONS: readonly number[] = [0, 10, 25, 50];
/** Budget estimate: 10 points = $1 ($0.10 a point). */
export const DEFAULT_DOLLARS_PER_POINT = 0.1;

/** Supabase Storage bucket for prize photos (created by the prize_images_storage migration). */
export const PRIZE_IMAGE_BUCKET = "kudos-prize-images";
/** Kudos card images (public read: the card renderer and Slack fetch them). */
export const KUDOS_TYPE_IMAGE_BUCKET = "kudos-type-images";

/** Public URL of the app without a trailing slash (for links in Slack), or null if not set. */
export function siteUrl(): string | null {
  return process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "") || null;
}

/** Absolute link to a page of the app for Slack messages, or null if the site URL isn't set. */
export function appLink(path: string): string | null {
  const base = siteUrl();
  return base ? `${base}${path}` : null;
}
