import { isCountedPerson } from "@/lib/awards/rules";
import type { KudosStore } from "@/lib/data/store";
import type { CelebrationPrefs } from "@/lib/domain/types";
import type { JobResult } from "@/lib/recap/run";
import type { SlackClient } from "@/lib/slack/client";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { celebrationDm, celebrationsCard } from "./card";
import { celebrationsOn, type CelebrationMatch } from "./match";
import { isPosted, prefsMap, prefsOf } from "./prefs";
import { celebrationPoints } from "./rewards";

/** What a run did besides the post: DMs sent, rewards paid, and what went wrong (ids and error names only). */
export type CelebrationsResult = JobResult & { dms?: number; rewarded?: number; errors?: string[] };

/**
 * Posts today's birthdays and work anniversaries (today in the configured timezone) for counted
 * teammates (active, not guests or bots) whose post is on. Cron runs post at most once per day:
 * the day is claimed first (a conditional update), and given back if there's nothing to do or
 * posting fails.
 *
 * After a successful post (cron runs only): celebration points (settings.birthdayPoints /
 * anniversaryPoints, only while points are on) through kudos_grant_celebration_reward(), once per
 * person, kind and year whatever retries; people who turned the post off are still paid (the
 * opt-out is about the public post), and a day where everyone celebrated turned it off keeps its
 * claim so they're paid once. Then, with settings.celebrationDmEnabled, a short DM to each person
 * in the post. Failed DMs or rewards never undo the post.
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
  const already = { status: "skipped", detail: `Celebrations for ${key} were already posted.` } as const;
  if (settings.lastCelebrationsDate === key && !options.force) return already;
  if (!options.force && !(await deps.store.claimRunMarker("lastCelebrationsDate", key))) return already;
  const release = () => (options.force ? Promise.resolve() : deps.store.releaseRunMarker("lastCelebrationsDate", key, settings.lastCelebrationsDate));

  let card: ReturnType<typeof celebrationsCard>;
  let posted: { channel: string; ts: string } | null = null;
  let shown: CelebrationMatch[];
  let quiet: CelebrationMatch[];
  let counted: Map<string, Awaited<ReturnType<KudosStore["listPeople"]>>[number]>;
  try {
    const [dates, people, prefs] = await Promise.all([
      deps.store.listCelebrations(),
      deps.store.listPeople(),
      // Before the celebrations migration (or a failed read): nobody has turned anything off.
      deps.store.listCelebrationPrefs().catch((): CelebrationPrefs[] => []),
    ]);
    counted = new Map(people.filter((p) => isCountedPerson(p)).map((p) => [p.id, p]));
    const byPerson = prefsMap(prefs);
    const matches = celebrationsOn(today, dates).filter((m) => counted.has(m.personId));
    shown = matches.filter((m) => isPosted(prefsOf(byPerson, m.personId), m.kind));
    quiet = matches.filter((m) => !isPosted(prefsOf(byPerson, m.personId), m.kind));
    card = celebrationsCard(shown, counted);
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

  const errors: string[] = [];
  const paid = new Map<string, number>();
  if (!options.force) {
    for (const m of [...shown, ...quiet]) {
      const points = celebrationPoints(settings, m.kind);
      if (points === 0) continue;
      try {
        const r = await deps.store.grantCelebrationReward({ personId: m.personId, kind: m.kind, year: today.year, points });
        if (r.granted) paid.set(`${m.personId}:${m.kind}`, points);
      } catch (error) {
        errors.push(`reward ${m.personId} ${m.kind}: ${error instanceof Error ? error.name : typeof error}`);
      }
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

  const extra = { ...(dms ? { dms } : {}), ...(paid.size ? { rewarded: paid.size } : {}), ...(errors.length ? { errors } : {}) };
  if (!card || !posted) return { status: "skipped", detail: `Nothing to post on ${key}: everyone celebrating turned their post off.`, ...extra };
  return { status: "posted", detail: `Posted celebrations for ${key}.`, channel: posted.channel, ts: posted.ts, message: card, ...extra };
}
