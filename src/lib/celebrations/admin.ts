import type { KudosStore } from "@/lib/data/store";
import { anniversaryDate, birthdayDate, parseBirthday, parseStartDate } from "./dates";

/**
 * Admin entry for one person: set or clear their birthday (MM-DD) and work start date
 * (YYYY-MM-DD). An empty field clears that date. Nothing is saved if either field is invalid.
 */
export async function savePersonDates(
  store: KudosStore,
  personId: string,
  input: { birthday: string; workStartDate: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const birthdayText = input.birthday.trim();
  const startText = input.workStartDate.trim();
  const birthday = birthdayText ? parseBirthday(birthdayText) : null;
  const start = startText ? parseStartDate(startText) : null;
  if (birthday && !birthday.ok) return { ok: false, error: birthday.error };
  if (start && !start.ok) return { ok: false, error: start.error };

  if (birthday?.ok) await store.setCelebration(birthdayDate(personId, birthday.value));
  else await store.clearCelebration(personId, "birthday");
  if (start?.ok) await store.setCelebration(anniversaryDate(personId, start.value));
  else await store.clearCelebration(personId, "work_anniversary");
  return { ok: true };
}
