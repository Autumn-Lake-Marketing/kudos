/**
 * Scheduling a Coach announcement (pure): the admin's date and time, read in KUDOS_TIMEZONE and
 * turned into an instant across DST changes; the window (after now, at most MAX_SCHEDULE_DAYS ahead;
 * kudos_coach_schedule_post() checks the same); the scheduler's prefill from the bot's proposed time
 * or day; the bot's proposed_send_at; and how a scheduled time is shown.
 *
 * A schedule is only an admin's approval for later: the coach-scheduled cron posts it once, through
 * the same code as Post now (approve.ts). The bot's proposed time never schedules anything.
 */
import type { CoachDraft } from "@/lib/domain/types";
import { formatCalendarDate, parseIsoDate, toIsoDate, zonedDate, zonedParts, zonedWallTimeToInstant } from "@/lib/time/zoned";
import { DEFAULT_SCHEDULE_TIME, MAX_PROPOSED_SEND_DAYS, MAX_SCHEDULE_DAYS } from "./limits";

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** "Thu, Dec 24, 2026, 9:00 AM" in `timeZone`. */
export function formatScheduleTime(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(at);
}

/** "Thu, Dec 24, 2026, 9:00 AM (Asia/Hebron)": a scheduled time as admins read it. */
export function scheduledText(at: Date, timeZone: string): string {
  return `${formatScheduleTime(at, timeZone)} (${timeZone})`;
}

/** The latest moment a schedule may be for. */
export const latestSchedule = (now: Date) => new Date(now.getTime() + MAX_SCHEDULE_DAYS * DAY_MS);

/** Why `at` can't be a schedule (the words shown to the admin), or null. */
export function checkScheduleTime(at: Date, opts: { now: Date; timeZone: string }): string | null {
  if (at.getTime() <= opts.now.getTime()) return `That time has already passed in ${opts.timeZone}. Pick a time in the future.`;
  if (at.getTime() > latestSchedule(opts.now).getTime()) {
    const last = zonedDate(latestSchedule(opts.now), opts.timeZone);
    return `Pick a time within a year (by ${formatCalendarDate(last, { month: "short", day: "numeric", year: "numeric" })}).`;
  }
  return null;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

/**
 * The scheduler form's date (YYYY-MM-DD) and time (HH:MM, 24-hour) in `timeZone`, as an instant. A
 * time the clocks skip that day is refused; one they pass twice is the first of the two.
 */
export function parseScheduleInput(input: { date: string; time: string }, opts: { now: Date; timeZone: string }): { ok: true; at: Date } | { ok: false; error: string } {
  const day = parseIsoDate(input.date ?? "");
  if (!day) return { ok: false, error: "Pick a date." };
  const time = TIME.exec((input.time ?? "").trim());
  if (!time) return { ok: false, error: "Pick a time (hours and minutes)." };
  const hour = Number(time[1]);
  const minute = Number(time[2]);
  const at = zonedWallTimeToInstant({ ...day, hour, minute }, opts.timeZone);
  if (!at.ok) {
    return { ok: false, error: `${pad(hour)}:${pad(minute)} doesn't exist on ${formatCalendarDate(day, { month: "short", day: "numeric", year: "numeric" })} in ${opts.timeZone} (the clocks go forward then). Pick another time.` };
  }
  const problem = checkScheduleTime(at.at, opts);
  return problem ? { ok: false, error: problem } : { ok: true, at: at.at };
}

/** A moment as the form's date and time fields in `timeZone`. */
export function localFields(at: Date, timeZone: string): { date: string; time: string } {
  const p = zonedParts(at, timeZone);
  return { date: toIsoDate(p), time: `${pad(p.hour)}:${pad(p.minute)}` };
}

/**
 * What the scheduler starts with: the bot's proposed time (proposed_send_at), else its proposed day
 * at 09:00, in `timeZone`; only while that's still to come. Otherwise no date and 09:00.
 */
export function schedulePrefill(draft: Pick<CoachDraft, "proposedSendAt" | "proposedDate">, opts: { now: Date; timeZone: string }): { date: string; time: string } {
  if (draft.proposedSendAt && checkScheduleTime(draft.proposedSendAt, opts) === null) return localFields(draft.proposedSendAt, opts.timeZone);
  const day = draft.proposedDate ? parseIsoDate(draft.proposedDate) : null;
  if (day) {
    const [hour, minute] = DEFAULT_SCHEDULE_TIME.split(":").map(Number) as [number, number];
    const at = zonedWallTimeToInstant({ ...day, hour, minute }, opts.timeZone);
    if (at.ok && checkScheduleTime(at.at, opts) === null) return { date: toIsoDate(day), time: DEFAULT_SCHEDULE_TIME };
  }
  return { date: "", time: DEFAULT_SCHEDULE_TIME };
}

/** The date field's min and max (today and a year ahead, in `timeZone`). */
export function scheduleDateBounds(opts: { now: Date; timeZone: string }): { min: string; max: string } {
  return { min: toIsoDate(zonedDate(opts.now, opts.timeZone)), max: toIsoDate(zonedDate(latestSchedule(opts.now), opts.timeZone)) };
}

const LOCAL = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/**
 * The bot's proposed_send_at: ISO 8601 with an offset ("2026-12-24T09:00:00+02:00", "…Z"), or
 * "YYYY-MM-DDTHH:MM" read in `timeZone`; from now to a year ahead. Only a prefill for the admin.
 */
export function parseProposedSendAt(text: string, opts: { now: Date; timeZone: string }): { ok: true; at: Date } | { ok: false; error: string } {
  const value = text.trim();
  let at: Date | null = null;
  const local = LOCAL.exec(value);
  if (local) {
    const day = parseIsoDate(local[1]!);
    if (!day) return { ok: false, error: "proposed_send_at isn't a real date and time" };
    const r = zonedWallTimeToInstant({ ...day, hour: Number(local[2]), minute: Number(local[3]) }, opts.timeZone);
    if (!r.ok) return { ok: false, error: `proposed_send_at doesn't exist in ${opts.timeZone} (the clocks go forward then)` };
    at = r.at;
  } else {
    const m = WITH_OFFSET.exec(value);
    if (!m || !parseIsoDate(`${m[1]}-${m[2]}-${m[3]}`)) return { ok: false, error: `proposed_send_at must be ISO 8601 with an offset (2026-12-24T09:00:00+02:00) or YYYY-MM-DDTHH:MM in ${opts.timeZone}` };
    at = new Date(value);
    if (Number.isNaN(at.getTime())) return { ok: false, error: "proposed_send_at isn't a real date and time" };
  }
  if (at.getTime() < opts.now.getTime() || at.getTime() > opts.now.getTime() + MAX_PROPOSED_SEND_DAYS * DAY_MS) {
    return { ok: false, error: "proposed_send_at must be from now to a year ahead" };
  }
  return { ok: true, at };
}
