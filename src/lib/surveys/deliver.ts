/**
 * Sending surveys: the daily cron (`/api/cron/surveys`) and a launch from Admin → Surveys run the
 * same steps.
 *
 * 1. Open the rounds that are due (dueRounds(): custom at its send date, pulse once per period,
 *    onboarding Day 7 / 30 / 60 / 90 after each start date in KUDOS_TIMEZONE, never back-filled).
 * 2. Invite everyone a round is for (counted teammates in the audience; an onboarding round's one
 *    person) and DM those with Slack a "Start survey" button, a few at a time. The invite row is
 *    the claim: only the run that added it sends the DM; an invite whose DM never went out is
 *    claimed again by a later run and retried.
 * 3. One reminder per round, the day before it closes (once it has been open 12 hours), to people
 *    who haven't answered.
 * 4. Close rounds whose time is up.
 *
 * Every step is safe to run again (unique rounds, invites and reminder claims). The cron also claims
 * the day first (its own run marker) and gives it back if the run fails. Errors are logged with
 * ids only; nothing here ever reads an answer.
 */
import type { KudosStore } from "@/lib/data/store";
import type { Person, Settings, Survey, SurveyRound } from "@/lib/domain/types";
import type { SlackClient } from "@/lib/slack/client";
import { surveyAnnouncement, surveyInviteMessage, surveyReminderMessage } from "@/lib/slack/survey-messages";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { isCountedTeammate } from "./rules";
import { closeDue, dueRounds, isRoundOpen, reminderDue, roundWindow, startDates } from "./schedule";
import { announcementGif, postWithGif } from "@/lib/gifs/announce";

export interface SurveyRunResult {
  status: "ran" | "skipped";
  detail: string;
  opened: number;
  invited: number;
  dms: number;
  reminded: number;
  closed: number;
  announced: number;
  /** Short reasons with ids only (never an answer or a message). */
  errors: string[];
}

/** DMs sent at once (Slack allows plenty; a big team still finishes well inside the function's time). */
export const DM_CONCURRENCY = 5;
/** An invite whose DM never went out is retried once it's this old (so a run still sending it isn't doubled). */
export const DM_RETRY_AFTER_MS = 15 * 60 * 1000;

/** Runs the jobs `size` at a time. */
async function inBatches(jobs: readonly (() => Promise<void>)[], size: number): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next]!;
      next += 1;
      await job();
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, worker));
}

const empty = (status: SurveyRunResult["status"], detail: string): SurveyRunResult => ({ status, detail, opened: 0, invited: 0, dms: 0, reminded: 0, closed: 0, announced: 0, errors: [] });
const reason = (error: unknown) => (error instanceof Error ? error.name === "Error" ? error.message.slice(0, 120) : error.name : typeof error);

/** Who a round is for: its one person (onboarding), or the counted teammates in the audience. */
export function roundAudience(survey: Pick<Survey, "audience" | "audienceIds">, round: Pick<SurveyRound, "personId">, people: readonly Person[]): Person[] {
  const counted = people.filter(isCountedTeammate);
  if (round.personId) return counted.filter((p) => p.id === round.personId);
  if (survey.audience === "people") {
    const picked = new Set(survey.audienceIds);
    return counted.filter((p) => picked.has(p.id));
  }
  return counted;
}

/**
 * One run. `surveyId`: a launch (only that survey, right away, without the day's run marker).
 * Without it: the daily cron (once per local day; `force` skips that check, for tests and test mode).
 */
export async function runSurveys(
  deps: { store: KudosStore; slack: SlackClient },
  options: { now: Date; timeZone: string; surveyId?: string; force?: boolean },
): Promise<SurveyRunResult> {
  const settings = await deps.store.getSettings();
  if (!settings.surveysEnabled) return empty("skipped", "Surveys are turned off in settings.");
  const daily = !options.surveyId;
  const key = toIsoDate(zonedDate(options.now, options.timeZone));
  if (daily && !options.force) {
    const already = empty("skipped", `Surveys for ${key} were already sent.`);
    if (settings.lastSurveysDate === key) return already;
    if (!(await deps.store.claimRunMarker("lastSurveysDate", key))) return already;
  }
  try {
    return await run(deps, settings, options);
  } catch (error) {
    if (daily && !options.force) await deps.store.releaseRunMarker("lastSurveysDate", key, settings.lastSurveysDate);
    throw error;
  }
}

async function run(deps: { store: KudosStore; slack: SlackClient }, settings: Settings, options: { now: Date; timeZone: string; surveyId?: string }): Promise<SurveyRunResult> {
  const { store, slack } = deps;
  const { now, timeZone } = options;
  const result = empty("ran", "");
  const surveys = await store.listSurveys({ statuses: ["live"], ...(options.surveyId ? { ids: [options.surveyId] } : {}) });
  const surveyIds = surveys.map((s) => s.id);
  const [people, rounds, celebrations] = await Promise.all([
    store.listPeople(),
    surveyIds.length ? store.listSurveyRounds({ surveyIds }) : Promise.resolve([]),
    surveys.some((s) => s.kind === "onboarding") ? store.listCelebrations() : Promise.resolve([]),
  ]);
  const starts = startDates(celebrations);
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const eligible = new Set(people.filter(isCountedTeammate).map((p) => p.id));
  const opts = { timeZone, minResponses: settings.surveyMinResponses, pointsEnabled: settings.pointsEnabled };
  const announceTo = settings.surveysChannelId ?? settings.kudosChannelId;

  // 1. Open what's due.
  const allRounds = [...rounds];
  const opened: SurveyRound[] = [];
  for (const survey of surveys) {
    const existingKeys = new Set(rounds.filter((r) => r.surveyId === survey.id).map((r) => r.roundKey));
    for (const due of dueRounds({ survey, existingKeys, now, timeZone, starts, eligible })) {
      try {
        const { created, round } = await store.openSurveyRound({ surveyId: survey.id, roundKey: due.roundKey, personId: due.personId, ...roundWindow(now, survey.closeAfterDays) });
        if (!created) continue;
        result.opened += 1;
        allRounds.push(round);
        opened.push(round);
      } catch (error) {
        result.errors.push(`open ${survey.id} ${due.roundKey}: ${reason(error)}`);
      }
    }
  }

  // The surveys again: their anonymity is fixed once a round exists, so the DMs say what holds.
  const bySurvey = new Map((surveyIds.length ? await store.listSurveys({ statuses: ["live"], ids: surveyIds }) : []).map((s) => [s.id, s]));
  const open = allRounds.filter((r) => bySurvey.has(r.surveyId) && isRoundOpen(r, now));

  // The optional channel post for each round opened now, from the survey as it is now.
  for (const round of opened) {
    const survey = bySurvey.get(round.surveyId);
    if (!survey?.announce || survey.kind === "onboarding" || !announceTo) continue;
    try {
      await postWithGif(slack, surveyAnnouncement(announceTo, survey, round, opts), await announcementGif(store, "surveys"));
      result.announced += 1;
    } catch (error) {
      result.errors.push(`announce round ${round.id}: ${reason(error)}`);
    }
  }
  const [invites, completions] = await Promise.all([
    open.length ? store.listSurveyInvites({ roundIds: open.map((r) => r.id) }) : Promise.resolve([]),
    open.length ? store.listSurveyCompletions({ roundIds: open.map((r) => r.id) }) : Promise.resolve([]),
  ]);
  const inviteOf = new Map(invites.map((i) => [`${i.roundId}:${i.personId}`, i]));
  const done = new Set(completions.map((c) => `${c.roundId}:${c.personId}`));
  const retryBefore = new Date(now.getTime() - DM_RETRY_AFTER_MS);
  /** Invite DMs sent in this run ("round:person"): never followed by a reminder in the same run. */
  const dmedNow = new Set<string>();

  // 2. Invite and DM. A new invite row is the claim (only the run that added it sends the DM); an
  // invite whose DM never went out (Slack refused it, or a run was cut off) is claimed again by a
  // later run (reclaimSurveyInvite()) and retried. DMs go out a few at a time.
  const jobs: (() => Promise<void>)[] = [];
  for (const round of open) {
    const survey = bySurvey.get(round.surveyId)!;
    for (const person of roundAudience(survey, round, people)) {
      const key = `${round.id}:${person.id}`;
      if (done.has(key)) continue;
      const existing = inviteOf.get(key);
      if (existing && (existing.dmTs !== null || !person.slackUserId)) continue;
      jobs.push(async () => {
        try {
          if (existing) {
            if (!(await store.reclaimSurveyInvite({ roundId: round.id, personId: person.id, olderThan: retryBefore, at: now }))) return;
          } else {
            if (!(await store.inviteToSurveyRound(round.id, person.id))) return;
            result.invited += 1;
          }
        } catch (error) {
          result.errors.push(`invite ${round.id} ${person.id}: ${reason(error)}`);
          return;
        }
        if (!person.slackUserId) return;
        let sent: { channel: string; ts: string };
        try {
          sent = await slack.postMessage(surveyInviteMessage(person.slackUserId, survey, round, opts));
          result.dms += 1;
          dmedNow.add(key);
        } catch (error) {
          // The invite stays without a DM; a later run tries again.
          result.errors.push(`DM ${round.id} ${person.id}: ${reason(error)}`);
          return;
        }
        try {
          await store.setSurveyInviteMessage({ roundId: round.id, personId: person.id, channel: sent.channel, ts: sent.ts });
        } catch (error) {
          // Sent, but not remembered: the "Done" update can't find it, and a later run may DM once more.
          result.errors.push(`save DM ${round.id} ${person.id}: ${reason(error)}`);
        }
      });
    }
  }
  await inBatches(jobs, DM_CONCURRENCY);

  // 3. One reminder per round, to people who were asked in Slack and haven't answered. If someone
  // is still waiting but nobody could be reached (Slack refused, or their invite DM is still to be
  // retried), the claim is given back so a later run tries again.
  for (const round of open) {
    if (!reminderDue(round, now)) continue;
    if (!(await store.claimSurveyReminder(round.id, now))) continue;
    const survey = bySurvey.get(round.surveyId)!;
    const [roundInvites, answered] = await Promise.all([
      store.listSurveyInvites({ roundIds: [round.id] }),
      store.listSurveyCompletions({ roundIds: [round.id] }).then((c) => new Set(c.map((x) => x.personId))),
    ]);
    let waiting = 0;
    let reached = 0;
    await inBatches(
      roundInvites.map((invite) => async () => {
        const person = peopleById.get(invite.personId);
        if (!person?.slackUserId || answered.has(person.id) || !isCountedTeammate(person)) return;
        waiting += 1;
        // Their invite went out moments ago: no reminder on top of it (if nobody else is reached,
        // the claim goes back and a later run reminds them).
        if (dmedNow.has(`${round.id}:${person.id}`)) return;
        // Their invite DM never went out: it's retried as an invite, not reminded.
        if (invite.dmTs === null) return;
        try {
          await slack.postMessage(surveyReminderMessage(person.slackUserId, survey, round, opts));
          reached += 1;
          result.reminded += 1;
        } catch (error) {
          result.errors.push(`reminder ${round.id} ${person.id}: ${reason(error)}`);
        }
      }),
      DM_CONCURRENCY,
    );
    if (waiting > 0 && reached === 0) await store.releaseSurveyReminder(round.id, now).catch(() => undefined);
  }

  // 4. Close what's past its time (only the daily run; a launch never closes anything).
  if (!options.surveyId) {
    const unclosed = await store.listSurveyRounds({ unclosed: true });
    for (const round of unclosed) {
      if (!closeDue(round, now)) continue;
      try {
        if (await store.closeSurveyRound(round.id)) result.closed += 1;
      } catch (error) {
        result.errors.push(`close ${round.id}: ${reason(error)}`);
      }
    }
  }

  result.detail = `Opened ${result.opened}, invited ${result.invited} (${result.dms} DMs), reminded ${result.reminded}, closed ${result.closed}.`;
  return result;
}
