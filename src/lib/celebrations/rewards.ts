import type { CelebrationKind, Settings } from "@/lib/domain/types";

/** The most points a birthday or work anniversary can pay (the database checks it too). */
export const MAX_CELEBRATION_POINTS = 10_000;

/** Points for this kind of celebration right now: 0 while points are off (nothing is paid then). */
export function celebrationPoints(settings: Pick<Settings, "pointsEnabled" | "birthdayPoints" | "anniversaryPoints">, kind: CelebrationKind): number {
  if (!settings.pointsEnabled) return 0;
  const points = kind === "birthday" ? settings.birthdayPoints : settings.anniversaryPoints;
  return Number.isInteger(points) && points > 0 ? Math.min(points, MAX_CELEBRATION_POINTS) : 0;
}

/** A celebration points field from a form: a whole number from 0 to 10,000, or an error. */
export function parseCelebrationPoints(text: string, label: string): { ok: true; value: number } | { ok: false; error: string } {
  const t = text.trim();
  if (t === "") return { ok: true, value: 0 };
  if (!/^\d+$/.test(t)) return { ok: false, error: `${label}: enter a whole number from 0 to 10,000.` };
  const n = Number(t);
  if (n > MAX_CELEBRATION_POINTS) return { ok: false, error: `${label}: at most 10,000 points.` };
  return { ok: true, value: n };
}
