/**
 * A small Hebrew calendar conversion (pure, no dependencies): the arithmetic rules of the fixed
 * Hebrew calendar (the molad, the four postponement rules and the year's month lengths), as in
 * Dershowitz & Reingold, "Calendrical Calculations". Enough to find the Gregorian date of a few
 * holidays (Rosh Hashanah, Yom Kippur, Hanukkah, Passover). Days are "fixed" day numbers (R.D.:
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
