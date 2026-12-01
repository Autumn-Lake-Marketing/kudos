import { isCountedPerson } from "@/lib/awards/rules";
import type { KudosStore } from "@/lib/data/store";
import type { Person, Settings } from "@/lib/domain/types";
import type { JobResult } from "@/lib/recap/run";
import type { SlackClient } from "@/lib/slack/client";
import { addDays, parseIsoDate, toIsoDate, zonedDate, type CalendarDate } from "@/lib/time/zoned";
import { celebrationDm, celebrationsCard } from "./card";
import { celebrationsOn, type CelebrationMatch } from "./match";
import { isPosted, prefsMap, prefsOf } from "./prefs";
import { celebrationPoints } from "./rewards";

/** What a run did besides the post: DMs sent, rewards paid, and what went wrong (ids and error names only). */
export type CelebrationsResult = JobResult & { dms?: number; rewarded?: number; errors?: string[] };

/** A day whose post went out is paid again (only what's still unpaid) for this many days after. */
export const REWARD_CATCH_UP_DAYS = 7;

/**
 * Posts today's birthdays and work anniversaries (today in the configured timezone) for counted
 * teammates (active, not guests or bots) whose post is on. Cron runs post at most once per day:
 * the day is claimed first (a conditional update), and given back if there's nothing to do or
 * posting fails. If the opt-outs can't be read, nothing is posted and the day is given back (an
 * opt-out is never ignored).
 *
 * After a successful post (cron runs only): celebration points (settings.birthdayPoints /
 * anniversaryPoints, only while points are on) through kudos_grant_celebration_reward(), once per
 * person, kind and year whatever retries (the database refuses a second payment); people who
 * turned the post off are still paid (the opt-out is about the public post), and a day where
 * everyone celebrating turned it off keeps its claim so they're paid once. A reward that failed is
 * paid by a later run: a cron run on a day already posted pays that day's unpaid rewards, and each
 * run first pays what's unpaid for the last day it posted (up to a week back). Then, with
 * settings.celebrationDmEnabled, a short DM to each person in the post. Failed DMs or rewards never
 * undo the post.
 *
 * `force` (admin test mode) skips the enabled / already-posted checks, never touches the marker,
 * never pays points and sends no DMs: it shows the channel post only.
 */
export async function runDailyCelebrations(deps: { store: KudosStore; slack: SlackClient }, options: { now: Date; timeZone: string; force?: boolean }): Promise<CelebrationsResult> {
  const settings = await deps.store.getSettings();
  if (!settings.celebrationsEnabled && !options.force) return { status: "skipped", detail: "Celebrations are turned off in settings." };
  const channel = settings.celebrationsChannelId ?? settings.kudosChannelId;
  if (!channel) return { status: "skipped", detail: "No celebrations or kudos channel is configured." };

  const today = zonedDate(options.now, options.timeZone);
  const key = toIsoDate(today);
  const errors: string[] = [];
  const paid = new Map<string, number>();
  const already = async () => {
    // This day's post already went out: pay anything a failed reward left unpaid (the database
    // refuses a second payment), then stop.
    const rewarded = await payDay(deps, settings, today, paid, errors);
    return { status: "skipped" as const, detail: `Celebrations for ${key} were already posted.`, ...(rewarded ? { rewarded } : {}), ...(errors.length ? { errors } : {}) };
  };
  if (settings.lastCelebrationsDate === key && !options.force) return already();
  // Lost the claim to a run that may still be posting: leave the paying to it.
  if (!options.force && !(await deps.store.claimRunMarker("lastCelebrationsDate", key))) return { status: "skipped", detail: `Celebrations for ${key} were already posted.` };
  const release = () => (options.force ? Promise.resolve() : deps.store.releaseRunMarker("lastCelebrationsDate", key, settings.lastCelebrationsDate));

  let card: ReturnType<typeof celebrationsCard>;
  let posted: { channel: string; ts: string } | null = null;
  let shown: CelebrationMatch[];
  let quiet: CelebrationMatch[];
  let counted: Map<string, Person>;
  try {
    // No catch on the opt-outs: if they can't be read, nothing is posted and the day is given back.
    const [dates, people, prefs] = await Promise.all([deps.store.listCelebrations(), deps.store.listPeople(), deps.store.listCelebrationPrefs()]);
    counted = countedPeople(people);
    const byPerson = prefsMap(prefs);
    const matches = celebrationsOn(today, dates).filter((m) => counted.has(m.personId));
    shown = matches.filter((m) => isPosted(prefsOf(byPerson, m.personId), m.kind));
    quiet = matches.filter((m) => !isPosted(prefsOf(byPerson, m.personId), m.kind));
    card = celebrationsCard(shown, counted);
    if (!options.force) {
      // First, what the last day posted before today left unpaid (its post went out: its claim was
      // kept), even on a day with nothing of its own.
      const last = settings.lastCelebrationsDate ? parseIsoDate(settings.lastCelebrationsDate) : null;
      if (last && toIsoDate(last) < key && toIsoDate(last) >= toIsoDate(addDays(today, -REWARD_CATCH_UP_DAYS))) {
        const known = counted;
        await payMatches(deps, settings, last, celebrationsOn(last, dates).filter((m) => known.has(m.personId)), new Map(), errors);
      }
    }
    if (!card && (quiet.length === 0 || options.force)) {
      // Nothing to post or pay today: give the day back (as before, a later run may still post).
      await release();
      return { status: "skipped", detail: `Nothing to celebrate on ${key}.` };
    }
    if (card) posted = await deps.slack.postMessage({ channel, ...card });
  } catch (error) {
    await release();
    throw error;
  }

  if (!options.force) await payMatches(deps, settings, today, [...shown, ...quiet], paid, errors);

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

  const extra = { ...(dms ? { dms } : {}), ...(paid.size ? { rewarded: paid.size } : {}), ...(errors.length ? { errors } : {}) };
  if (!card || !posted) return { status: "skipped", detail: `Nothing to post on ${key}: everyone celebrating turned their post off.`, ...extra };
  return { status: "posted", detail: `Posted celebrations for ${key}.`, channel: posted.channel, ts: posted.ts, message: card, ...extra };
}

function countedPeople(people: Person[]): Map<string, Person> {
  return new Map(people.filter((p) => isCountedPerson(p)).map((p) => [p.id, p]));
}

/** Pays this day's celebrations (re-read from the store). Returns how many were newly paid. */
async function payDay(deps: { store: KudosStore }, settings: Settings, day: CalendarDate, paid: Map<string, number>, errors: string[]): Promise<number> {
  if (celebrationPoints(settings, "birthday") === 0 && celebrationPoints(settings, "work_anniversary") === 0) return 0;
  try {
    const [dates, people] = await Promise.all([deps.store.listCelebrations(), deps.store.listPeople()]);
    const counted = countedPeople(people);
    await payMatches(deps, settings, day, celebrationsOn(day, dates).filter((m) => counted.has(m.personId)), paid, errors);
  } catch (error) {
    errors.push(`rewards ${toIsoDate(day)}: ${error instanceof Error ? error.name : typeof error}`);
  }
  return paid.size;
}

/**
 * One reward per match for `day`'s calendar year (kudos_grant_celebration_reward() refuses a second
 * one). `paid` collects the newly paid ones (person:kind → points); failures go to `errors`.
 */
async function payMatches(deps: { store: KudosStore }, settings: Settings, day: CalendarDate, matches: CelebrationMatch[], paid: Map<string, number>, errors: string[]): Promise<void> {
  for (const m of matches) {
    const points = celebrationPoints(settings, m.kind);
    if (points === 0) continue;
    try {
      const r = await deps.store.grantCelebrationReward({ personId: m.personId, kind: m.kind, year: day.year, points });
      if (r.granted) paid.set(`${m.personId}:${m.kind}`, points);
    } catch (error) {
      errors.push(`reward ${m.personId} ${m.kind}: ${error instanceof Error ? error.name : typeof error}`);
    }
  }
}
