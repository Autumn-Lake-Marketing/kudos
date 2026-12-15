import { isCountedPerson } from "@/lib/awards/rules";
import type { KudosStore } from "@/lib/data/store";
import type { CelebrationDue, Person } from "@/lib/domain/types";
import type { JobResult } from "@/lib/recap/run";
import type { SlackClient } from "@/lib/slack/client";
import { addDays, toIsoDate, zonedDate } from "@/lib/time/zoned";
import { celebrationDm, celebrationsCard } from "./card";
import { celebrationsOn, type CelebrationMatch } from "./match";
import { isPosted, prefsMap, prefsOf } from "./prefs";
import { celebrationPoints } from "./rewards";
import { announcementGif, postWithGif } from "@/lib/gifs/announce";

/** What a run did besides the post: DMs sent, rewards paid, and what went wrong (ids and error names only). */
export type CelebrationsResult = JobResult & { dms?: number; rewarded?: number; errors?: string[] };

/** A posted day's unpaid rewards are tried again by every cron run for this many days. */
export const REWARD_CATCH_UP_DAYS = 7;

type Deps = { store: KudosStore; slack: SlackClient };

/**
 * Posts today's birthdays and work anniversaries (today in the configured timezone) for counted
 * teammates (active, not guests or bots) whose post is on. Cron runs post at most once per day:
 * the day is claimed first (a conditional update), and given back if there's nothing to do or
 * posting fails. If the opt-outs can't be read, nothing is posted and the day is given back (an
 * opt-out is never ignored).
 *
 * Celebration points (cron runs only, only while points are on): once the post went out (or
 * everyone celebrating turned their post off, which keeps the day's claim), the day is recorded
 * with who it owes and how many points (settings.birthdayPoints / anniversaryPoints, frozen then;
 * people who turned the post off are owed too: the opt-out is about the public post), and they're
 * paid through kudos_grant_celebration_reward(), once per person, kind and year whatever retries.
 * Every cron run first pays what's still unpaid from the days recorded in the last week, so a
 * reward that failed is paid later, while a day still being posted (or whose post failed) owes
 * nothing. The record is tried a few times; if it can't be saved at all, the run's errors name who
 * is still owed what (an admin adjusts it by hand). Then, with settings.celebrationDmEnabled, a short DM to each person in the post. Failed
 * DMs or rewards never undo the post.
 *
 * `force` (admin test mode) skips the enabled / already-posted checks, never touches the marker,
 * never records or pays points and sends no DMs: it shows the channel post only.
 */
export async function runDailyCelebrations(deps: Deps, options: { now: Date; timeZone: string; force?: boolean }): Promise<CelebrationsResult> {
  const settings = await deps.store.getSettings();
  if (!settings.celebrationsEnabled && !options.force) return { status: "skipped", detail: "Celebrations are turned off in settings." };
  const channel = settings.celebrationsChannelId ?? settings.kudosChannelId;
  if (!channel) return { status: "skipped", detail: "No celebrations or kudos channel is configured." };

  const today = zonedDate(options.now, options.timeZone);
  const key = toIsoDate(today);
  const errors: string[] = [];
  const paid = new Map<string, number>();
  let caughtUp = 0;
  const extra = (dms = 0) => {
    const rewarded = caughtUp + paid.size;
    return { ...(dms ? { dms } : {}), ...(rewarded ? { rewarded } : {}), ...(errors.length ? { errors } : {}) };
  };

  // What earlier posted days still owe (never a day that wasn't recorded after its post).
  if (!options.force) caughtUp = await catchUp(deps, key, toIsoDate(addDays(today, -REWARD_CATCH_UP_DAYS)), errors);

  const already = `Celebrations for ${key} were already posted.`;
  if (settings.lastCelebrationsDate === key && !options.force) return { status: "skipped", detail: already, ...extra() };
  if (!options.force && !(await deps.store.claimRunMarker("lastCelebrationsDate", key))) return { status: "skipped", detail: already, ...extra() };
  const release = () => (options.force ? Promise.resolve() : deps.store.releaseRunMarker("lastCelebrationsDate", key, settings.lastCelebrationsDate));

  let card: ReturnType<typeof celebrationsCard>;
  let posted: { channel: string; ts: string } | null = null;
  let shown: CelebrationMatch[];
  let quiet: CelebrationMatch[];
  let counted: Map<string, Person>;
  try {
    // No catch on the opt-outs: if they can't be read, nothing is posted and the day is given back.
    const [dates, people, prefs] = await Promise.all([deps.store.listCelebrations(), deps.store.listPeople(), deps.store.listCelebrationPrefs()]);
    counted = new Map(people.filter((p) => isCountedPerson(p)).map((p) => [p.id, p]));
    const byPerson = prefsMap(prefs);
    const matches = celebrationsOn(today, dates).filter((m) => counted.has(m.personId));
    shown = matches.filter((m) => isPosted(prefsOf(byPerson, m.personId), m.kind));
    quiet = matches.filter((m) => !isPosted(prefsOf(byPerson, m.personId), m.kind));
    card = celebrationsCard(shown, counted);
    if (!card && (quiet.length === 0 || options.force)) {
      // Nothing to post or pay today: give the day back (as before, a later run may still post).
      await release();
      return { status: "skipped", detail: `Nothing to celebrate on ${key}.`, ...extra() };
    }
    if (card) posted = await postWithGif(deps.slack, { channel, ...card }, await announcementGif(deps.store, "celebrations"));
  } catch (error) {
    await release();
    throw error;
  }

  if (!options.force) {
    // The post went out (or everyone turned theirs off): record what the day owes, then pay it.
    const due: CelebrationDue[] = [...shown, ...quiet].map((m) => ({ personId: m.personId, kind: m.kind, points: celebrationPoints(settings, m.kind) })).filter((d) => d.points > 0);
    const recorded = await recordDay(deps, key, due);
    const failed = await payDue(deps, today.year, due, paid, errors);
    if (!recorded.ok) {
      // Not saved even after retries: later runs can't catch it up, so name the rewards that failed
      // on every try (ids and points only) for an admin to adjust by hand. A refusal or "already"
      // isn't owed and is never named.
      errors.push(`record ${key}: ${recorded.error}${failed.length ? `; unpaid: ${failed.map((d) => `${d.personId} ${d.kind} ${d.points}`).join(", ")}` : ""}`);
    }
  }

  let dms = 0;
  if (settings.celebrationDmEnabled && !options.force) {
    for (const m of shown) {
      const slackUserId = counted.get(m.personId)?.slackUserId;
      if (!slackUserId) continue;
      try {
        await deps.slack.postMessage({ channel: slackUserId, ...celebrationDm(m, { points: paid.get(`${m.personId}:${m.kind}`) }) });
        dms += 1;
      } catch (error) {
        errors.push(`dm ${m.personId}: ${error instanceof Error ? error.name : typeof error}`);
      }
    }
  }

  if (!card || !posted) return { status: "skipped", detail: `Nothing to post on ${key}: everyone celebrating turned their post off.`, ...extra(dms) };
  return { status: "posted", detail: `Posted celebrations for ${key}.`, channel: posted.channel, ts: posted.ts, message: card, ...extra(dms) };
}

/** Times the day's record is tried (a short pause between tries). */
export const RECORD_DAY_ATTEMPTS = 3;

/** Saves what the day owes, trying again after a pause (a database hiccup right after the post). */
async function recordDay(deps: Pick<Deps, "store">, day: string, due: CelebrationDue[]): Promise<{ ok: true } | { ok: false; error: string }> {
  let error = "unknown";
  for (let attempt = 1; attempt <= RECORD_DAY_ATTEMPTS; attempt++) {
    try {
      await deps.store.recordCelebrationDay({ day, due });
      return { ok: true };
    } catch (e) {
      error = e instanceof Error ? e.name : typeof e;
      if (attempt < RECORD_DAY_ATTEMPTS) await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
  return { ok: false, error };
}

/** Pays what the days recorded from `since` to `until` still owe. Returns how many were newly paid. */
async function catchUp(deps: Pick<Deps, "store">, until: string, since: string, errors: string[]): Promise<number> {
  const paid = new Map<string, number>();
  try {
    for (const day of await deps.store.listCelebrationDays({ since })) {
      if (day.day > until || day.due.length === 0) continue;
      await payDue(deps, Number(day.day.slice(0, 4)), day.due, paid, errors);
    }
  } catch (error) {
    errors.push(`catch up: ${error instanceof Error ? error.name : typeof error}`);
  }
  return paid.size;
}

/**
 * One reward per entry, for that day's calendar year (kudos_grant_celebration_reward() refuses a
 * second one). A call that throws is tried once more (if the first had gone through, the repeat
 * answers "already"). `paid` collects the newly paid (person:kind → points); failures go to
 * `errors`. Returns the entries every try failed on.
 */
async function payDue(deps: Pick<Deps, "store">, year: number, due: readonly CelebrationDue[], paid: Map<string, number>, errors: string[]): Promise<CelebrationDue[]> {
  const failed: CelebrationDue[] = [];
  for (const d of due) {
    const grant = () => deps.store.grantCelebrationReward({ personId: d.personId, kind: d.kind, year, points: d.points });
    try {
      const r = await grant().catch(() => grant());
      if (r.granted) paid.set(`${d.personId}:${d.kind}`, d.points);
    } catch (error) {
      failed.push(d);
      errors.push(`reward ${d.personId} ${d.kind}: ${error instanceof Error ? error.name : typeof error}`);
    }
  }
  return failed;
}
