import type { CelebrationKind, CelebrationPrefs } from "@/lib/domain/types";

/**
 * Celebration opt-outs. "Post my birthday" / "Post my work anniversary" hide the person from the
 * public post, the upcoming lines in the weekly reminder and the birthday column of the report.
 * They never change what onboarding surveys read (the start date stays where it is), and they
 * don't stop celebration points (the opt-out is about the public post).
 */

/** No row = both posts on. */
export function defaultPrefs(personId: string): CelebrationPrefs {
  return { personId, birthdayPost: true, anniversaryPost: true };
}

/** One person's switches from a list of saved rows (missing = both on). */
export function prefsOf(prefs: ReadonlyMap<string, CelebrationPrefs> | readonly CelebrationPrefs[], personId: string): CelebrationPrefs {
  const found = Array.isArray(prefs) ? (prefs as readonly CelebrationPrefs[]).find((p) => p.personId === personId) : (prefs as ReadonlyMap<string, CelebrationPrefs>).get(personId);
  return found ? { ...found } : defaultPrefs(personId);
}

export function prefsMap(prefs: readonly CelebrationPrefs[]): Map<string, CelebrationPrefs> {
  return new Map(prefs.map((p) => [p.personId, p]));
}

/** Is this kind of celebration posted for this person? */
export function isPosted(prefs: CelebrationPrefs, kind: CelebrationKind): boolean {
  return kind === "birthday" ? prefs.birthdayPost : prefs.anniversaryPost;
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** A month and day that exist in some year (Feb 29 is fine). Mirrors kudos_set_my_birthday(). */
export function isValidBirthday(month: number, day: number): boolean {
  return Number.isInteger(month) && Number.isInteger(day) && month >= 1 && month <= 12 && day >= 1 && day <= (DAYS_IN_MONTH[month - 1] ?? 0);
}

export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "March 14" (never a year). */
export function birthdayLabel(b: { month: number; day: number }): string {
  return `${MONTH_NAMES[b.month - 1] ?? "?"} ${b.day}`;
}
