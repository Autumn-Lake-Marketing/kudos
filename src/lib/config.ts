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
/** Budget estimate: 1 point = $0.10. */
export const DEFAULT_DOLLARS_PER_POINT = 0.1;
