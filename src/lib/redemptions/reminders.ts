/**
 * The request reminder (hourly, /api/cron/request-reminders): a request that has needed action for
 * KUDOS_REQUEST_REMINDER_HOURS (default 24) in the same stage gets one reminder to everyone who
 * handles requests (a Slack DM and an email, as for a new request: notifyRequestHandlers(), the
 * requester and anyone who turned a channel off left out), once per request and stage
 * (kudos_request_reminders: claimed with a 10-minute lease first, marked sent after, so it never
 * repeats, and a run the platform cut off mid-way leaves only a lease that runs out). Fridays and Saturdays in
 * KUDOS_TIMEZONE are quiet (the work week here is Sunday to Thursday); what's due then goes out on
 * Sunday. The rules are pure; runRequestReminders() does the claiming and sending.
 */
import type { KudosStore } from "@/lib/data/store";
import type { Redemption, RequestReminderStage } from "@/lib/domain/types";
import type { Mailer } from "@/lib/email/mailer";
import { STATUS_TIMESTAMP } from "@/lib/points/redemptions";
import type { SlackClient } from "@/lib/slack/client";
import { weekdayOf, zonedDate } from "@/lib/time/zoned";
import { notifyRequestHandlers } from "./notify";
import { OPEN_STATUSES, queueStage } from "./queue";

export const DEFAULT_REMINDER_HOURS = 24;
/** At most this many reminders a run (the hourly runs send the rest). */
export const REMINDERS_PER_RUN = 25;
/**
 * A run starts no new reminder after this long, and one reminder may take this long, so a run ends
 * well inside the route's 60-second limit and never leaves a reminder claimed without trying it.
 */
export const RUN_BUDGET_MS = 30_000;
export const REMINDER_TIMEOUT_MS = 20_000;
/** Friday and Saturday (0 = Sunday). */
const QUIET_WEEKDAYS = new Set([5, 6]);

/** KUDOS_REQUEST_REMINDER_HOURS: a whole number of hours from 1 to 720; anything else is 24. */
export function reminderHours(value: string | undefined = process.env.KUDOS_REQUEST_REMINDER_HOURS): number {
  const n = Number(value?.trim());
  return value?.trim() && Number.isInteger(n) && n >= 1 && n <= 720 ? n : DEFAULT_REMINDER_HOURS;
}

/** Friday or Saturday in `timeZone`: no reminders. */
export function isQuietDay(now: Date, timeZone: string): boolean {
  return QUIET_WEEKDAYS.has(weekdayOf(zonedDate(now, timeZone)));
}

const STAGES: readonly RequestReminderStage[] = ["requested", "approved", "ordered", "shipped"];

/** The stage a request is waiting in, while it needs action (queueStage()); null otherwise. */
export function reminderStage(r: Pick<Redemption, "status" | "provider" | "providerStatus" | "providerRef">): RequestReminderStage | null {
  if (queueStage(r) !== "needs-action") return null;
  return (STAGES as readonly string[]).includes(r.status) ? (r.status as RequestReminderStage) : null;
}

/** When it entered its current stage (requested, approved, ordered or shipped), else when it was requested. */
export function waitingSince(r: Redemption): Date {
  const at = r[STATUS_TIMESTAMP[r.status]];
  return at instanceof Date ? at : r.requestedAt;
}

/** The requests whose reminder is due now (oldest wait first): needing action for at least `hours` in their stage. */
export function dueReminders(redemptions: readonly Redemption[], now: Date, hours: number): { redemption: Redemption; stage: RequestReminderStage }[] {
  const cutoff = now.getTime() - hours * 3_600_000;
  return redemptions
    .flatMap((r) => {
      const stage = reminderStage(r);
      return stage && waitingSince(r).getTime() <= cutoff ? [{ redemption: r, stage }] : [];
    })
    .sort((a, b) => waitingSince(a.redemption).getTime() - waitingSince(b.redemption).getTime());
}

export interface ReminderDeps {
  store: KudosStore;
  slack: SlackClient | null;
  mailer: Mailer | null;
}

export interface ReminderRunResult {
  status: "sent" | "quiet-day" | "nothing-due" | "off";
  /** Reminders sent (one per request and stage). */
  sent: number;
  /** Due, but claimed already (sent before). */
  alreadySent: number;
  /** Left for the next run (over REMINDERS_PER_RUN or RUN_BUDGET_MS). */
  left: number;
  /** Request ids and error names only. */
  errors: string[];
}

/**
 * One run: on a working day, every request due a reminder (oldest first, at most `limit`, none
 * started after the time budget) is claimed for its stage, sent, then marked sent. Its lease is
 * given back only when the reminder reached nobody and something failed (Slack and email both
 * down), so a later run tries again; with nobody to tell (everyone turned it off) it's marked sent.
 * A run cut off between the claim and the mark leaves a lease that runs out in 10 minutes.
 */
export async function runRequestReminders(
  deps: ReminderDeps,
  options: {
    now: Date;
    timeZone: string;
    hours?: number;
    limit?: number;
    /** Tests: the run's clock (ms) and its budgets. */
    clock?: () => number;
    budgetMs?: number;
    reminderTimeoutMs?: number;
  },
): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { status: "nothing-due", sent: 0, alreadySent: 0, left: 0, errors: [] };
  if (!deps.slack && !deps.mailer) return { ...result, status: "off" };
  if (isQuietDay(options.now, options.timeZone)) return { ...result, status: "quiet-day" };
  const hours = options.hours ?? reminderHours();
  const limit = options.limit ?? REMINDERS_PER_RUN;
  const clock = options.clock ?? Date.now;
  const started = clock();
  const due = dueReminders(await deps.store.listRedemptions({ statuses: [...OPEN_STATUSES] }), options.now, hours);
  let handled = 0;
  for (const { redemption: r, stage } of due) {
    // Over the count or the time budget: left (unclaimed) for the next run.
    if (handled >= limit || clock() - started >= (options.budgetMs ?? RUN_BUDGET_MS)) {
      result.left += 1;
      continue;
    }
    if (!(await deps.store.claimRequestReminder(r.id, stage))) {
      result.alreadySent += 1;
      continue;
    }
    handled += 1;
    let reached = 0;
    let failed = false;
    try {
      // A reminder that hangs (Slack or the mail service not answering) is given up on in time to
      // give its claim back (below), rather than the platform cutting the run off with it claimed.
      const notice = await withTimeout(notifyRequestHandlers(deps, r, { reminderHours: hours }), options.reminderTimeoutMs ?? REMINDER_TIMEOUT_MS);
      reached = notice.sent + notice.emailed;
      failed = notice.errors.length > 0;
      if (notice.errors.length > 0) result.errors.push(`${r.id}: ${notice.errors.join("; ")}`);
    } catch (error) {
      failed = true;
      result.errors.push(`${r.id}: ${error instanceof Error ? error.name : typeof error}`);
    }
    try {
      // Reached someone, or nobody to tell (everyone turned it off): done for this stage. Reached
      // nobody because something failed: the lease goes back for the next run.
      if (reached > 0 || !failed) await deps.store.markRequestReminderSent(r.id, stage);
      else await deps.store.releaseRequestReminder(r.id, stage);
    } catch (error) {
      // Left as a lease that runs out: a later run tries it again.
      result.errors.push(`${r.id} ${reached > 0 || !failed ? "mark sent" : "release"}: ${error instanceof Error ? error.name : typeof error}`);
    }
    if (reached > 0) result.sent += 1;
  }
  if (result.sent > 0 || handled > 0) result.status = "sent";
  return result;
}

class ReminderTimeoutError extends Error {
  constructor() {
    super("reminder timed out");
    this.name = "ReminderTimeoutError";
  }
}

/** The work's result, or a ReminderTimeoutError after `ms` (the work itself isn't cancelled). */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ReminderTimeoutError()), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

