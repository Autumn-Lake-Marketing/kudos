import { isCountedPerson } from "@/lib/awards/rules";
import { PointsRuleError, type CelebrationPrefsPatch, type KudosStore } from "@/lib/data/store";
import type { MyCelebrations } from "@/lib/domain/types";
import { birthdayDate } from "./dates";
import { isValidBirthday } from "./prefs";

/**
 * A teammate's own celebration settings: their birthday (month and day only) and the two post
 * switches. With a Supabase session these go through kudos_my_celebrations() /
 * kudos_set_my_birthday() / kudos_clear_my_birthday() / kudos_set_my_celebration_prefs() under
 * their own login (the database finds them by their verified email). Demo mode and the staging
 * open-access stand-in have no session for that, so the person matched from the sign-in on the
 * server (never from the browser) goes through `celebrationsFor()`, which checks the same things.
 */
export interface OwnCelebrations {
  read(): Promise<MyCelebrations | null>;
  setBirthday(month: number, day: number): Promise<void>;
  clearBirthday(): Promise<void>;
  setPrefs(patch: CelebrationPrefsPatch): Promise<void>;
}

/** Through the signed-in teammate's own session (the database checks who they are). */
export function sessionCelebrations(store: KudosStore): OwnCelebrations {
  return {
    read: () => store.getMyCelebrations(),
    setBirthday: (month, day) => store.setMyBirthday(month, day),
    clearBirthday: () => store.clearMyBirthday(),
    setPrefs: async (patch) => {
      await store.setMyCelebrationPrefs(patch);
    },
  };
}

/** For a person already matched on the server (service role / demo): the same rules as the functions. */
export function celebrationsFor(store: KudosStore, personId: string): OwnCelebrations {
  const counted = async () => {
    const me = await store.getPerson(personId);
    if (!me || !isCountedPerson(me)) throw new Error("Only active teammates can change their celebration settings");
  };
  return {
    read: async () => {
      const me = await store.getPerson(personId);
      if (!me || !isCountedPerson(me)) return null;
      const [dates, prefs] = await Promise.all([store.listCelebrations({ personId }), store.getCelebrationPrefs(personId)]);
      const birthday = dates.find((d) => d.kind === "birthday");
      return {
        birthday: birthday ? { month: birthday.month, day: birthday.day } : null,
        hasStartDate: dates.some((d) => d.kind === "work_anniversary"),
        birthdayPost: prefs.birthdayPost,
        anniversaryPost: prefs.anniversaryPost,
      };
    },
    setBirthday: async (month, day) => {
      await counted();
      if (!Number.isInteger(month) || month < 1 || month > 12) throw new PointsRuleError("Pick a month");
      if (!isValidBirthday(month, day)) throw new PointsRuleError("Pick a day that exists in that month");
      await store.setCelebration(birthdayDate(personId, { month, day }));
    },
    clearBirthday: async () => {
      await counted();
      await store.clearCelebration(personId, "birthday");
    },
    setPrefs: async (patch) => {
      await store.setCelebrationPrefsFor(personId, patch);
    },
  };
}

/** A month and day from the form (both whole numbers), or the reason they're refused. */
export function parseBirthdayForm(monthText: string, dayText: string): { ok: true; month: number; day: number } | { ok: false; message: string } {
  const month = /^\d{1,2}$/.test(monthText.trim()) ? Number(monthText) : NaN;
  const day = /^\d{1,2}$/.test(dayText.trim()) ? Number(dayText) : NaN;
  if (!(month >= 1 && month <= 12)) return { ok: false, message: "Pick a month." };
  if (!isValidBirthday(month, day)) return { ok: false, message: "Pick a day that exists in that month." };
  return { ok: true, month, day };
}
