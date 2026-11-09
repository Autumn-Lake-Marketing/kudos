/** App-wide defaults. Runtime overrides come from env vars or the settings table. */
export const DEFAULT_TIMEZONE = "Asia/Hebron";

export function appTimezone(): string {
  return process.env.KUDOS_TIMEZONE?.trim() || DEFAULT_TIMEZONE;
}
