/**
 * A small Hebrew calendar conversion (pure, no dependencies): the arithmetic rules of the fixed
 * Hebrew calendar (the molad, the four postponement rules and the year's month lengths), as in
 * Dershowitz & Reingold, "Calendrical Calculations". Enough to find the Gregorian date of the
 * built-in Jewish holidays (special.ts). Days are "fixed" day numbers (R.D.:
 * day 1 = Monday, January 1 of year 1 in the proleptic Gregorian calendar); a Jewish holiday
 * starts at sundown the evening before the date given here.
 *
 * test/coach/special-dates.test.ts checks it against known dates and against the Hebrew calendar
 * in the JavaScript runtime (Intl, ICU) for many years.
 */
import type { CalendarDate } from "@/lib/time/zoned";

/** R.D. of 1 Tishrei, year 1 of the Hebrew calendar (Monday, October 7, 3761 BCE, Julian). */
const HEBREW_EPOCH = -1_373_427;
/** R.D. of 1970-01-01, to go to and from JavaScript dates. */
const UNIX_EPOCH_RD = 719_163;
const DAY_MS = 86_400_000;

/** A Hebrew leap year has a 13th month (Adar I): 7 years in every 19. */
export function isHebrewLeapYear(year: number): boolean {
  return (((7 * year + 1) % 19) + 19) % 19 < 7;
}

/** Days from the epoch to the molad-based new year, with the "molad zaken" and weekday rules. */
function elapsedDays(year: number): number {
  const monthsElapsed = Math.floor((235 * year - 234) / 19);
  const partsElapsed = 12_084 + 13_753 * monthsElapsed;
  const day = 29 * monthsElapsed + Math.floor(partsElapsed / 25_920);
  // Rosh Hashanah never falls on a Sunday, Wednesday or Friday.
  return (3 * (day + 1)) % 7 < 3 ? day + 1 : day;
}

/** The two remaining postponements, which keep every year 353–355 or 383–385 days long. */
function yearLengthCorrection(year: number): number {
  const ny0 = elapsedDays(year - 1);
  const ny1 = elapsedDays(year);
  const ny2 = elapsedDays(year + 1);
  if (ny2 - ny1 === 356) return 2;
  if (ny1 - ny0 === 382) return 1;
  return 0;
}

/** R.D. of 1 Tishrei (Rosh Hashanah) of Hebrew year `year`. */
export function hebrewNewYear(year: number): number {
  return HEBREW_EPOCH + elapsedDays(year) + yearLengthCorrection(year);
}

/** Days in Hebrew year `year` (353, 354, 355, 383, 384 or 385). */
export function hebrewYearLength(year: number): number {
  return hebrewNewYear(year + 1) - hebrewNewYear(year);
}

/** Heshvan has 30 days in a "complete" year (355 or 385 days), else 29. */
function heshvanDays(year: number): number {
  return hebrewYearLength(year) % 10 === 5 ? 30 : 29;
}

/** A fixed day number as a calendar date (proleptic Gregorian). */
export function fromFixed(rd: number): CalendarDate {
  const d = new Date((rd - UNIX_EPOCH_RD) * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** A calendar date as a fixed day number. */
export function toFixed(date: CalendarDate): number {
  const t = new Date(0);
  t.setUTCFullYear(date.year, date.month - 1, date.day);
  return Math.round(t.getTime() / DAY_MS) + UNIX_EPOCH_RD;
}

/** The Hebrew year whose Rosh Hashanah falls in the autumn of Gregorian `year`. */
export function hebrewYearStartingIn(year: number): number {
  return year + 3761;
}

/** Rosh Hashanah (1 Tishrei) in Gregorian `year` (September or October). */
export function roshHashanah(year: number): CalendarDate {
  return fromFixed(hebrewNewYear(hebrewYearStartingIn(year)));
}

/** Yom Kippur (10 Tishrei) in Gregorian `year`. */
export function yomKippur(year: number): CalendarDate {
  return fromFixed(hebrewNewYear(hebrewYearStartingIn(year)) + 9);
}

/** The first day of Hanukkah (25 Kislev) in Gregorian `year` (late November or December). */
export function hanukkah(year: number): CalendarDate {
  const y = hebrewYearStartingIn(year);
  // Tishrei (30 days), then Heshvan (29 or 30), then 25 Kislev.
  return fromFixed(hebrewNewYear(y) + 30 + heshvanDays(y) + 24);
}

/**
 * The first day of Passover (15 Nisan) in Gregorian `year` (March or April). Nisan to Elul always
 * has the same lengths (30, 29, 30, 29, 30, 29), so 15 Nisan is 163 days before the next Rosh
 * Hashanah.
 */
export function passover(year: number): CalendarDate {
  return fromFixed(hebrewNewYear(hebrewYearStartingIn(year)) - 163);
}

/*
 * The holidays below count back from the next Rosh Hashanah, because the months from Adar (Adar II
 * in a leap year) to Elul always have the same lengths: Adar 29, Nisan 30, Iyar 29, Sivan 30,
 * Tammuz 29, Av 30, Elul 29. Shevat (30 days) comes right before Adar, or before Adar I (30 days) in
 * a leap year. Israel's national days (Yom HaShoah, Yom HaZikaron, Yom HaAtzmaut) follow the
 * Knesset's rules for moving them off a Friday, Saturday or Sunday-eve (in force since 2004).
 */

/** R.D. of 1 Nisan in Gregorian `year` (March or April). */
function nisanFirst(year: number): number {
  return hebrewNewYear(hebrewYearStartingIn(year)) - 177;
}

/** 0 = Sunday … 6 = Saturday, of a fixed day number. */
const weekdayOfFixed = (rd: number) => (((rd % 7) + 7) % 7);

/** Tu BiShvat (15 Shevat) in Gregorian `year` (January or February). */
export function tuBishvat(year: number): CalendarDate {
  // Adar (or Adar II) starts 29 days before Nisan; Shevat 30 days before Adar, or 60 in a leap year.
  const leap = isHebrewLeapYear(hebrewYearStartingIn(year) - 1);
  return fromFixed(nisanFirst(year) - 29 - (leap ? 60 : 30) + 14);
}

/** Purim (14 Adar; 14 Adar II in a leap year) in Gregorian `year` (February or March). */
export function purim(year: number): CalendarDate {
  return fromFixed(nisanFirst(year) - 29 + 13);
}

/**
 * Yom HaShoah: 27 Nisan, moved to Thursday when that's a Friday and to Monday when it's a Sunday
 * (so it never touches Shabbat). April or May.
 */
export function yomHashoah(year: number): CalendarDate {
  const day = nisanFirst(year) + 26;
  const weekday = weekdayOfFixed(day);
  return fromFixed(weekday === 5 ? day - 1 : weekday === 0 ? day + 1 : day);
}

/**
 * Yom HaAtzmaut: 5 Iyar, moved to the Thursday before when that's a Friday or Saturday, and to
 * Tuesday when it's a Monday (so Yom HaZikaron, the day before, isn't on a Sunday). April or May.
 */
export function yomHaatzmaut(year: number): CalendarDate {
  const day = nisanFirst(year) + 30 + 4;
  const weekday = weekdayOfFixed(day);
  return fromFixed(weekday === 5 ? day - 1 : weekday === 6 ? day - 2 : weekday === 1 ? day + 1 : day);
}

/** Yom HaZikaron: always the day before Yom HaAtzmaut. */
export function yomHazikaron(year: number): CalendarDate {
  return fromFixed(toFixed(yomHaatzmaut(year)) - 1);
}

/** Lag BaOmer (18 Iyar) in Gregorian `year` (April to June). */
export function lagBaomer(year: number): CalendarDate {
  return fromFixed(nisanFirst(year) + 30 + 17);
}

/** Shavuot (6 Sivan, the first day) in Gregorian `year` (May or June). */
export function shavuot(year: number): CalendarDate {
  return fromFixed(nisanFirst(year) + 30 + 29 + 5);
}

/** Tisha B'Av: 9 Av, kept on Sunday 10 Av when 9 Av is a Saturday. July or August. */
export function tishaBav(year: number): CalendarDate {
  const day = nisanFirst(year) + 30 + 29 + 30 + 29 + 8;
  return fromFixed(weekdayOfFixed(day) === 6 ? day + 1 : day);
}

/** Sukkot (15 Tishrei, the first day) in Gregorian `year` (September or October). */
export function sukkot(year: number): CalendarDate {
  return fromFixed(hebrewNewYear(hebrewYearStartingIn(year)) + 14);
}

/** Shemini Atzeret (22 Tishrei; Simchat Torah the same day in Israel, the next day elsewhere). */
export function sheminiAtzeret(year: number): CalendarDate {
  return fromFixed(hebrewNewYear(hebrewYearStartingIn(year)) + 21);
}
