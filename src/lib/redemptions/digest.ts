/**
 * The weekly requests digest (Mondays, /api/cron/requests-digest): one email to everyone who handles
 * requests (listRequestHandlers(): owners, admins, super admins and rewards managers) and left the
 * digest on (Admin → Overview → Request notifications). It lists what's waiting and what was handled
 * in the past week, without the reader's own requests (someone else has to handle those), and isn't
 * sent when both are empty.
 *
 * Once a week at most: the week (its first day in KUDOS_TIMEZONE) is claimed before anything is sent
 * (settings.last_requests_digest_week_start) and given back only when nobody could be emailed.
 */
import type { KudosStore } from "@/lib/data/store";
import type { NotificationPrefs, Person, Redemption } from "@/lib/domain/types";
import { digestEmail, type DigestContent } from "@/lib/email/digest-email";
import { isSendableAddress, type Mailer } from "@/lib/email/mailer";
import { STATUS_TIMESTAMP, statusLabel } from "@/lib/points/redemptions";
import { weekContaining } from "@/lib/recap/week";
import { listRequestHandlers } from "./notify";
import { needsAction } from "./queue";

const WEEK_MS = 7 * 86_400_000;

/** Handlers with an address to send to who left the weekly digest on (no saved settings = on). */
export function digestRecipients(handlers: readonly Person[], prefs: ReadonlyMap<string, Pick<NotificationPrefs, "requestDigest">>): Person[] {
  return handlers.filter((p) => isSendableAddress(p.email?.trim()) && prefs.get(p.id)?.requestDigest !== false);
}

/**
 * One reader's digest (pure), or null when there's nothing to report: the requests that need action
 * (oldest first), and those someone approved, declined, ordered, shipped or delivered in the last 7
 * days that don't need anything more now (newest first). Not their own, and not what a requester
 * cancelled.
 */
export function digestFor(readerId: string, redemptions: readonly Redemption[], people: ReadonlyMap<string, Pick<Person, "displayName" | "realName">>, now: Date): DigestContent | null {
  const others = redemptions.filter((r) => r.personId !== readerId);
  const who = (r: Redemption) => people.get(r.personId)?.realName ?? people.get(r.personId)?.displayName ?? "Someone";
  const waiting = needsAction(others).sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
  const waitingIds = new Set(waiting.map((r) => r.id));
  const changedAt = (r: Redemption) => (r[STATUS_TIMESTAMP[r.status]] as Date | null) ?? r.requestedAt;
  const handled = others
    .filter((r) => r.status !== "requested" && r.status !== "cancelled" && !waitingIds.has(r.id))
    .filter((r) => changedAt(r).getTime() > now.getTime() - WEEK_MS && changedAt(r).getTime() <= now.getTime())
    .sort((a, b) => changedAt(b).getTime() - changedAt(a).getTime());
  if (waiting.length === 0 && handled.length === 0) return null;
  return {
    waiting: waiting.map((r) => ({ redemption: r, requester: who(r) })),
    handled: handled.map((r) => ({ redemption: r, requester: who(r), status: statusLabel(r, r.status) })),
  };
}

export interface DigestRunResult {
  /** off: email isn't set up. already: this week's went out. nothing: nobody has anything to report. failed: nobody could be emailed. */
  status: "sent" | "off" | "already" | "nothing" | "failed";
  week: string;
  sent: number;
  /** Person ids and error words only, never an address. */
  errors: string[];
}

export async function runRequestsDigest(deps: { store: KudosStore; mailer: Mailer | null }, options: { now: Date; timeZone: string }): Promise<DigestRunResult> {
  const week = weekContaining(options.now, options.timeZone).key;
  const result: DigestRunResult = { status: "off", week, sent: 0, errors: [] };
  const { store, mailer } = deps;
  if (!mailer) return result;
  const settings = await store.getSettings();
  if (settings.lastRequestsDigestWeekStart === week) return { ...result, status: "already" };

  // A failed read stops here, before the week is claimed: nobody who turned it off is emailed by mistake.
  const [handlers, prefs, redemptions, people] = await Promise.all([listRequestHandlers(store), store.listNotificationPrefs(), store.listRedemptions(), store.listPeople()]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const emails = digestRecipients(handlers, new Map(prefs.map((p) => [p.personId, p]))).flatMap((person) => {
    const content = digestFor(person.id, redemptions, byId, options.now);
    return content ? [{ person, message: digestEmail(content, options.timeZone) }] : [];
  });
  if (emails.length === 0) return { ...result, status: "nothing" };
  if (!(await store.claimRunMarker("lastRequestsDigestWeekStart", week))) return { ...result, status: "already" };

  // Together: the mailer spaces them to the mail service's rate limit.
  const sent = await Promise.allSettled(
    emails.map(({ person, message }) => mailer.send({ ...message, to: person.email!.trim(), idempotencyKey: `kudos-requests-digest-${week}-${person.id}` })),
  );
  sent.forEach((outcome, i) => {
    if (outcome.status === "fulfilled") result.sent += 1;
    else result.errors.push(`email ${emails[i]!.person.id}: ${outcome.reason instanceof Error ? outcome.reason.message : typeof outcome.reason}`);
  });
  if (result.sent > 0) return { ...result, status: "sent" };
  await store.releaseRunMarker("lastRequestsDigestWeekStart", week, settings.lastRequestsDigestWeekStart);
  return { ...result, status: "failed" };
}
