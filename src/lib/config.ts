/** App-wide defaults. Runtime overrides come from env vars or the settings table. */
export const DEFAULT_TIMEZONE = "Asia/Hebron";

/** Weeks run Sunday–Saturday (0 = Sunday), matching a Sunday–Thursday work week. */
export const WEEK_STARTS_ON = 0;

export function appTimezone(): string {
  return process.env.KUDOS_TIMEZONE?.trim() || DEFAULT_TIMEZONE;
}
