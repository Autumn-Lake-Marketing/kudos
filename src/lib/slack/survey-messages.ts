/**
 * Slack messages for surveys (all through the Block Kit guard): the invite DM with "Start survey",
 * the reminder the day before it closes, the optional channel post (the same button; who may answer
 * is checked per click), and the DM after someone answered ("Done, thanks", plus the points with a
 * reward). Nothing here ever contains an answer.
 */
import { appLink } from "@/lib/config";
import type { Survey, SurveyRound } from "@/lib/domain/types";
import { anonymityNotice, rewardLine } from "@/lib/surveys/rules";
import { formatCalendarDate, zonedDate } from "@/lib/time/zoned";
import { clip, plainText } from "./blockkit";
import type { Block, SlackMessage } from "./client";
import { SURVEY_START_ACTION_ID } from "./ids";
import { escapeMrkdwn } from "./mrkdwn";

type SurveyBits = Pick<Survey, "title" | "intro" | "anonymity" | "rewardPoints">;

const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text: clip(text, 3000) } });
const context = (text: string): Block => ({ type: "context", elements: [{ type: "mrkdwn", text: clip(text, 3000) }] });

/** "Start survey" for this round. */
export function startButton(roundId: string, label = "Start survey"): Block {
  return { type: "actions", block_id: "survey_start", elements: [{ type: "button", text: plainText(label), action_id: SURVEY_START_ACTION_ID, value: roundId, style: "primary" }] };
}

function closesText(round: Pick<SurveyRound, "closesAt">, timeZone: string): string {
  return `Open until ${formatCalendarDate(zonedDate(new Date(round.closesAt.getTime() - 1), timeZone))}.`;
}

function siteLine(): string | null {
  const url = appLink("/feedback");
  return url ? `You can also answer on the Kudos site: <${url}|Feedback>.` : null;
}

/** The invite DM. */
export function surveyInviteMessage(channel: string, survey: SurveyBits, round: Pick<SurveyRound, "id" | "closesAt">, opts: { timeZone: string; minResponses: number; pointsEnabled: boolean }): SlackMessage {
  const title = escapeMrkdwn(survey.title);
  const reward = rewardLine(survey.rewardPoints, opts.pointsEnabled);
  const lines = [`:memo: *${title}*`, ...(survey.intro.trim() ? [escapeMrkdwn(survey.intro.trim())] : []), `${anonymityNotice(survey.anonymity, opts.minResponses)} ${closesText(round, opts.timeZone)}`];
  if (reward) lines.push(`:gem: ${reward}.`);
  const site = siteLine();
  return {
    channel,
    text: `A short survey for you: ${survey.title}`,
    blocks: [section(lines.join("\n")), startButton(round.id), ...(site ? [context(site)] : [])],
  };
}

/** The one reminder, the day before it closes (only to people who haven't answered). */
export function surveyReminderMessage(channel: string, survey: SurveyBits, round: Pick<SurveyRound, "id" | "closesAt">, opts: { timeZone: string; minResponses: number; pointsEnabled: boolean }): SlackMessage {
  const reward = rewardLine(survey.rewardPoints, opts.pointsEnabled);
  const text = `:hourglass_flowing_sand: Reminder: *${escapeMrkdwn(survey.title)}* closes soon. ${closesText(round, opts.timeZone)}${reward ? ` ${reward}.` : ""}`;
  return { channel, text: `Reminder: ${survey.title} closes soon`, blocks: [section(`${text}\n${anonymityNotice(survey.anonymity, opts.minResponses)}`), startButton(round.id)] };
}

/** The optional post in the surveys channel (custom and pulse only). */
export function surveyAnnouncement(channel: string, survey: SurveyBits, round: Pick<SurveyRound, "id" | "closesAt">, opts: { timeZone: string; minResponses: number; pointsEnabled: boolean }): SlackMessage {
  const reward = rewardLine(survey.rewardPoints, opts.pointsEnabled);
  const lines = [`:memo: *New survey: ${escapeMrkdwn(survey.title)}*`, `${anonymityNotice(survey.anonymity, opts.minResponses)} ${closesText(round, opts.timeZone)}`];
  if (reward) lines.push(`:gem: ${reward}.`);
  return { channel, text: `New survey: ${survey.title}`, blocks: [section(lines.join("\n")), startButton(round.id), context("Everyone it's for can answer once. It also arrives in your DMs.")] };
}

/** "Done, thanks" (and the points), replacing the invite DM after they answered. */
export function surveyDoneMessage(channel: string, survey: Pick<Survey, "title">, rewardPoints: number): SlackMessage {
  const points = rewardPoints > 0 ? ` ${rewardPoints.toLocaleString("en-US")} ${rewardPoints === 1 ? "point" : "points"} added to your balance.` : "";
  const text = `:white_check_mark: Done, thanks for answering *${escapeMrkdwn(survey.title)}*.${points}`;
  return { channel, text: `Done, thanks for answering ${survey.title}.${points}`, blocks: [section(text)] };
}
