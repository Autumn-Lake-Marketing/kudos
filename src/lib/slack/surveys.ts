/**
 * Answering a survey in Slack: "Start survey" (the DM, the reminder, the channel post or the App
 * Home) opens the modal, and its submit saves through kudos_submit_survey_response().
 *
 * - A "Loading…" modal opens straight away (a Slack trigger lasts 3 seconds, so nothing is read
 *   first); after Slack is answered the survey is read and the modal is updated to it (or to a
 *   notice). Who may answer is checked per click (a counted teammate the round is for, not done).
 * - eNPS is a static_select 0–10 (radio buttons allow only 10 options), a 1–5 scale is radio
 *   buttons, one choice radio buttons, several choices checkboxes, text a multiline input.
 *   Required questions are Slack's own required inputs, and the server checks again
 *   (`response_action: errors` on the question's block). The whole submit (its reads too) runs
 *   inside the reply budget; past it the modal closes and the result arrives as a DM.
 * - private_metadata carries ids only: the round and the questions the form shows. A form whose
 *   questions were edited since it opened is refused ("This survey changed…"), never saved without
 *   its answers; every question it showed is sent (blank = null), so the database refuses it too.
 * - Anonymity rule 4: nothing here logs, stores or echoes what someone answered. Errors are logged
 *   with ids and the error's name only. A repeat (Slack retrying, a second click) is caught by the
 *   completion row in the database (submitted: false), never by slack_event_receipts.
 */
import { PointsRuleError } from "@/lib/data/store";
import type { Person, Survey, SurveyRound } from "@/lib/domain/types";
import { readAnswers } from "@/lib/surveys/form";
import { anonymityNotice, checkSurveyAnswers, enpsOptionLabel, isCountedTeammate, MAX_TEXT_ANSWER, rewardLine, scaleOptionLabel, SURVEY_CHANGED_TEXT } from "@/lib/surveys/rules";
import { formAnswers, sameQuestionSet } from "@/lib/surveys/form";
import { isRoundOpen } from "@/lib/surveys/schedule";
import { clip, plainText, slackJson } from "./blockkit";
import type { Block } from "./client";
import type { SlackHandlerDeps } from "./handlers";
import { publishHome } from "./home";
import { SURVEY_MODAL_CALLBACK_ID } from "./ids";
import { escapeMrkdwn } from "./mrkdwn";
import { surveyDoneMessage } from "./survey-messages";

/** Slack answers 3 seconds after a submit; past this we close the modal and finish in the background. */
const DEFAULT_BUDGET_MS = 2500;

export const SURVEY_CLOSED_TEXT = "This survey has closed, so it can't be answered anymore.";
export const SURVEY_ALREADY_TEXT = "You've already answered this survey. Thanks!";
export const SURVEY_NOT_FOR_YOU_TEXT = "This survey isn't for you, so there's nothing to answer.";
export const SURVEY_OFF_TEXT = "Surveys are turned off right now.";
export const SURVEY_OUTSIDER_TEXT = "Surveys are for teammates in this workspace.";
export const SURVEY_FAILED_TEXT = "Sorry, your answers couldn't be saved. Please try again.";
export const SURVEY_OPEN_FAILED_TEXT = "Sorry, the survey couldn't be opened. Please try again.";
const LOADING_TEXT = ":hourglass_flowing_sand: Loading the survey…";

const blockId = (questionId: string) => `q_${questionId}`;
const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text: clip(text, 3000) } });
const context = (text: string): Block => ({ type: "context", elements: [{ type: "mrkdwn", text: clip(text, 3000) }] });

/** A small modal with one message (closed, already answered, not for you…). */
export function surveyNotice(text: string, title = "Survey"): Block {
  return { type: "modal", title: plainText(title, 24), close: plainText("Close", 24), blocks: [section(text)] };
}

function questionBlock(q: Survey["questions"][number]): Block {
  const label = plainText(`${q.position + 1}. ${q.prompt}`, 2000);
  const base = { type: "input", block_id: blockId(q.id), label, optional: !q.required };
  const options = (items: { text: string; value: string }[]) => items.map((o) => ({ text: plainText(o.text), value: o.value }));
  if (q.type === "enps") {
    return { ...base, element: { type: "static_select", action_id: "value", placeholder: plainText("Pick 0 to 10", 150), options: options(Array.from({ length: 11 }, (_, n) => ({ text: enpsOptionLabel(n), value: String(n) }))) } };
  }
  if (q.type === "scale") {
    return { ...base, element: { type: "radio_buttons", action_id: "value", options: options([1, 2, 3, 4, 5].map((n) => ({ text: scaleOptionLabel(n), value: String(n) }))) } };
  }
  if (q.type === "single" || q.type === "multi") {
    return { ...base, element: { type: q.type === "single" ? "radio_buttons" : "checkboxes", action_id: "value", options: options(q.options.map((o, i) => ({ text: o, value: String(i) }))) } };
  }
  return { ...base, element: { type: "plain_text_input", action_id: "value", multiline: true, max_length: MAX_TEXT_ANSWER } };
}

/** The survey modal: the intro, what admins will see, the reward (points on only), then the questions. */
export function surveyModal(survey: Pick<Survey, "title" | "intro" | "anonymity" | "rewardPoints" | "questions">, roundId: string, opts: { minResponses: number; pointsEnabled: boolean }): Block {
  const head: Block[] = [section(`*${escapeMrkdwn(survey.title)}*${survey.intro.trim() ? `\n${escapeMrkdwn(survey.intro.trim())}` : ""}`), context(anonymityNotice(survey.anonymity, opts.minResponses))];
  const reward = rewardLine(survey.rewardPoints, opts.pointsEnabled);
  if (reward) head.push(context(`:gem: ${reward}`));
  return {
    type: "modal",
    callback_id: SURVEY_MODAL_CALLBACK_ID,
    private_metadata: JSON.stringify({ roundId, questionIds: [...survey.questions].sort((a, b) => a.position - b.position).map((q) => q.id) }),
    title: plainText(survey.title.length <= 24 ? survey.title : "Survey", 24),
    submit: plainText("Send answers", 24),
    close: plainText("Not now", 24),
    blocks: [...head, { type: "divider" }, ...[...survey.questions].sort((a, b) => a.position - b.position).map(questionBlock)],
  };
}

type StateValue = { value?: string | null; selected_option?: { value?: string } | null; selected_options?: { value?: string }[] | null };
export interface SurveyModalView {
  id?: string;
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, StateValue>> };
}

/** The modal's values as the same answers shape the site sends (then checked by checkSurveyAnswers()). */
export function readSurveyModal(view: SurveyModalView, questions: Survey["questions"]) {
  const values = view.state?.values ?? {};
  return readAnswers(questions, (name) => {
    const v = values[name]?.value;
    if (!v) return [];
    if (v.selected_options) return v.selected_options.map((o) => o.value ?? "").filter((x) => x !== "");
    if (v.selected_option) return v.selected_option.value ? [v.selected_option.value] : [];
    return typeof v.value === "string" ? [v.value] : [];
  });
}

/** The round id in the modal's private_metadata, or null. */
export function modalRoundId(view: SurveyModalView): string | null {
  return modalMeta(view).roundId;
}

/** The round and the question ids the modal was built with (private_metadata). */
export function modalMeta(view: SurveyModalView): { roundId: string | null; questionIds: string[] | null } {
  try {
    const meta = JSON.parse(view.private_metadata ?? "") as { roundId?: unknown; questionIds?: unknown };
    return {
      roundId: typeof meta.roundId === "string" && meta.roundId ? meta.roundId : null,
      questionIds: Array.isArray(meta.questionIds) && meta.questionIds.every((x) => typeof x === "string") ? (meta.questionIds as string[]) : null,
    };
  } catch {
    return { roundId: null, questionIds: null };
  }
}

interface Loaded {
  person: Person;
  round: SurveyRound;
  survey: Survey;
}

/** The person, round and survey for a click or a submit, or the notice to show instead. */
async function load(deps: SlackHandlerDeps, slackUserId: string, roundId: string): Promise<{ ok: true; loaded: Loaded; minResponses: number; pointsEnabled: boolean } | { ok: false; text: string }> {
  const [people, round, settings] = await Promise.all([deps.store.getPeopleBySlackIds([slackUserId]), roundId ? deps.store.getSurveyRound(roundId) : Promise.resolve(null), deps.store.getSettings()]);
  if (!settings.surveysEnabled) return { ok: false, text: SURVEY_OFF_TEXT };
  const person = people[0];
  if (!person || !isCountedTeammate(person)) return { ok: false, text: SURVEY_OUTSIDER_TEXT };
  if (!round) return { ok: false, text: SURVEY_CLOSED_TEXT };
  const [survey, invites, done] = await Promise.all([
    deps.store.getSurvey(round.surveyId),
    deps.store.listSurveyInvites({ roundIds: [round.id], personId: person.id }),
    deps.store.listSurveyCompletions({ roundIds: [round.id], personId: person.id }),
  ]);
  if (!survey || survey.status !== "live" || !isRoundOpen(round, new Date())) return { ok: false, text: SURVEY_CLOSED_TEXT };
  if (done.length > 0) return { ok: false, text: SURVEY_ALREADY_TEXT };
  const forThem = round.personId ? round.personId === person.id : invites.length > 0 || survey.audience === "everyone" || survey.audienceIds.includes(person.id);
  if (!forThem) return { ok: false, text: SURVEY_NOT_FOR_YOU_TEXT };
  return { ok: true, loaded: { person, round, survey }, minResponses: settings.surveyMinResponses, pointsEnabled: settings.pointsEnabled };
}

/**
 * "Start survey": a "Loading…" modal opens now (nothing is read before views.open), then, after
 * Slack is answered, the survey is read and the modal becomes the survey (or a notice saying why not).
 */
export async function openSurveyModal(deps: SlackHandlerDeps, input: { slackUserId: string; triggerId: string; roundId: string }): Promise<void> {
  if (!input.triggerId) return;
  const viewId = await deps.slack.openView(input.triggerId, surveyNotice(LOADING_TEXT));
  if (!viewId) return;
  deps.defer(async () => {
    try {
      const found = await load(deps, input.slackUserId, input.roundId);
      await deps.slack.updateView({ viewId, view: found.ok ? surveyModal(found.loaded.survey, found.loaded.round.id, found) : surveyNotice(found.text) });
    } catch (error) {
      console.error("survey open failed", input.roundId, error instanceof Error ? error.name : typeof error);
      await deps.slack.updateView({ viewId, view: surveyNotice(SURVEY_OPEN_FAILED_TEXT) }).catch(() => undefined);
    }
  });
}

function thanksView(survey: Pick<Survey, "title">, rewardPoints: number): Block {
  const points = rewardPoints > 0 ? `\n:gem: ${rewardPoints.toLocaleString("en-US")} ${rewardPoints === 1 ? "point" : "points"} added to your balance.` : "";
  return surveyNotice(`:white_check_mark: Thanks! Your answers to *${escapeMrkdwn(survey.title)}* are in.${points}`, "Thanks");
}

/**
 * Replaces someone's invite DM with "Done, thanks" (+ points). Best effort (the site's answer form
 * uses it too). Logs ids and the error's name only.
 */
export async function markSurveyDmDone(deps: { store: SlackHandlerDeps["store"]; slack: SlackHandlerDeps["slack"] }, input: { roundId: string; personId: string; title: string; rewardPoints: number }): Promise<boolean> {
  const [invite] = await deps.store.listSurveyInvites({ roundIds: [input.roundId], personId: input.personId });
  if (!invite?.dmChannel || !invite.dmTs) return false;
  try {
    await deps.slack.updateMessage({ ...surveyDoneMessage(invite.dmChannel, { title: input.title }, input.rewardPoints), ts: invite.dmTs });
    return true;
  } catch (error) {
    console.error("survey DM update failed", input.roundId, error instanceof Error ? error.name : typeof error);
    return false;
  }
}

/**
 * After a Slack answer: the DM says Done, and their App Home is refreshed. Best effort. `confirm`:
 * the modal closed before it could say thanks (a late save), so without an invite DM to update
 * (they answered from the channel post) they get a new "Done" DM.
 */
async function afterAnswer(deps: SlackHandlerDeps, loaded: Loaded, slackUserId: string, rewardPoints: number, confirm = false) {
  const updated = await markSurveyDmDone(deps, { roundId: loaded.round.id, personId: loaded.person.id, title: loaded.survey.title, rewardPoints });
  if (!updated && confirm) await deps.slack.postMessage(surveyDoneMessage(slackUserId, loaded.survey, rewardPoints)).catch(() => undefined);
  await publishHome(deps, slackUserId).catch((error: unknown) => console.error("survey home refresh failed", loaded.round.id, error instanceof Error ? error.name : typeof error));
}

type SubmitOutcome =
  | { kind: "notice"; text: string }
  | { kind: "errors"; blockId: string | null; message: string }
  | { kind: "already" }
  | { kind: "saved"; loaded: Loaded; rewardPoints: number }
  | { kind: "failed" };

/** Everything a submit does (reads, checks, the save), as one outcome. Never throws; never logs an answer. */
async function submitWork(deps: SlackHandlerDeps, slackUserId: string, view: SurveyModalView): Promise<SubmitOutcome> {
  const { roundId, questionIds } = modalMeta(view);
  try {
    const found = await load(deps, slackUserId, roundId ?? "");
    if (!found.ok) return { kind: "notice", text: found.text };
    const { loaded } = found;
    // Questions edited since the form opened: never save it without its answers.
    if (!questionIds || !sameQuestionSet(questionIds, loaded.survey.questions)) return { kind: "notice", text: `${SURVEY_CHANGED_TEXT} to answer.` };
    const checked = checkSurveyAnswers(loaded.survey.questions, readSurveyModal(view, loaded.survey.questions));
    if (!checked.ok) {
      return { kind: "errors", blockId: checked.questionId ? blockId(checked.questionId) : null, message: checked.message };
    }
    // Slack keeps the view id when a submit is retried: the database's completion row makes a repeat
    // a no-op either way. The key is kept on the completion only, never on the response.
    const result = await deps.store.submitSurveyResponse({
      roundId: loaded.round.id,
      personId: loaded.person.id,
      answers: formAnswers(questionIds, checked.answers),
      requestKey: view.id || `slack-${loaded.round.id}`,
    });
    return result.submitted ? { kind: "saved", loaded, rewardPoints: result.rewardPoints } : { kind: "already" };
  } catch (error) {
    if (error instanceof PointsRuleError) return { kind: "notice", text: error.message.replace(/\.?$/, ".") };
    console.error("survey submit failed", roundId, error instanceof Error ? error.name : typeof error);
    return { kind: "failed" };
  }
}

/** The modal's submit. Answers go only to the database function; they're never logged or echoed. */
export async function submitSurveyModal(deps: SlackHandlerDeps, slackUserId: string, view: SurveyModalView): Promise<Response> {
  const startedAt = Date.now();
  const work = submitWork(deps, slackUserId, view);
  const budget = Math.max(0, (deps.replyBudgetMs ?? DEFAULT_BUDGET_MS) - (Date.now() - startedAt));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), budget);
  });
  const outcome = await Promise.race([work, late]).finally(() => clearTimeout(timer));
  if (outcome === "late") {
    // Too slow for Slack: the modal closes now; the result arrives as a DM (never with an answer).
    deps.defer(async () => {
      const result = await work;
      if (result.kind === "saved") return afterAnswer(deps, result.loaded, slackUserId, result.rewardPoints, true);
      const text =
        result.kind === "already"
          ? SURVEY_ALREADY_TEXT
          : result.kind === "failed"
            ? SURVEY_FAILED_TEXT
            : result.kind === "errors"
              ? `Your survey answers weren't saved: ${result.message}. Open the survey again to answer.`
              : `Your survey answers weren't saved: ${result.text}`;
      await deps.slack.postMessage({ channel: slackUserId, text }).catch(() => undefined);
    });
    return new Response(null, { status: 200 });
  }
  if (outcome.kind === "notice") return slackJson({ response_action: "update", view: surveyNotice(outcome.text) });
  if (outcome.kind === "failed") return slackJson({ response_action: "update", view: surveyNotice(SURVEY_FAILED_TEXT) });
  if (outcome.kind === "already") return slackJson({ response_action: "update", view: surveyNotice(SURVEY_ALREADY_TEXT) });
  if (outcome.kind === "errors") {
    if (!outcome.blockId) return slackJson({ response_action: "update", view: surveyNotice(outcome.message) });
    return slackJson({ response_action: "errors", errors: { [outcome.blockId]: outcome.message } });
  }
  const { loaded, rewardPoints } = outcome;
  deps.defer(() => afterAnswer(deps, loaded, slackUserId, rewardPoints));
  return slackJson({ response_action: "update", view: thanksView(loaded.survey, rewardPoints) });
}
