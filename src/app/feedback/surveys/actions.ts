"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/admin/actions";
import { getSessionUser } from "@/lib/auth/session";
import { getNotificationSlack, getPointsWriter, getUserStore } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { markSurveyDmDone } from "@/lib/slack/surveys";
import { formAnswers, readAnswers, sameQuestionSet } from "@/lib/surveys/form";
import { checkSurveyAnswers, isCountedTeammate } from "@/lib/surveys/rules";

const SURVEY_CHANGED_PAGE_TEXT = "This survey changed since you opened it. Reload the page to answer.";

/** The form's one-time key (a UUID made when the page renders). */
const REQUEST_KEY = /^[A-Za-z0-9-]{16,64}$/;

/**
 * The site's answer form (the fallback for Slack). Who is answering always comes from the sign-in
 * (matched to their person row on the server), never from the form; the round must be one they can
 * read (their own invite, through RLS). kudos_submit_survey_response() checks everything again in
 * one transaction. Anonymity rule 4: answers are never logged or echoed back.
 */
export async function submitSurveyAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified || user.signInMethod === "other") return { ok: false, message: "Please sign in to answer surveys." };
  const requestKey = formData.get("requestKey")?.toString() ?? "";
  if (!REQUEST_KEY.test(requestKey)) return { ok: false, message: "This form is out of date. Reload the page and try again." };
  const roundId = formData.get("roundId")?.toString() ?? "";
  const store = await getUserStore();
  const me = await store.getPersonByEmail(user.email);
  if (!me || !isCountedTeammate(me)) return { ok: false, message: "We couldn't match your sign-in to a teammate in the directory." };
  const round = roundId ? await store.getSurveyRound(roundId) : null;
  const survey = round ? await store.getSurvey(round.surveyId) : null;
  if (!round || !survey) return { ok: false, message: "That survey isn't for you, or it doesn't exist anymore." };
  // Questions edited since the page opened: never save it without its answers.
  const questionIds = formData.getAll("questionIds").filter((v): v is string => typeof v === "string");
  if (!sameQuestionSet(questionIds, survey.questions)) return { ok: false, message: SURVEY_CHANGED_PAGE_TEXT };
  const checked = checkSurveyAnswers(survey.questions, readAnswers(survey.questions, (name) => formData.getAll(name).filter((v): v is string => typeof v === "string")));
  if (!checked.ok) return { ok: false, message: `${checked.message}.` };
  let result: { submitted: boolean; rewardPoints: number };
  try {
    result = await (await getPointsWriter()).submitSurveyResponse({ roundId: round.id, personId: me.id, answers: formAnswers(questionIds, checked.answers), requestKey });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: error.message.replace(/\.?$/, ".") };
    console.error("survey submit failed", round.id, error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Sorry, your answers couldn't be saved. Please try again." };
  }
  if (!result.submitted) redirect(`/feedback?survey=already#surveys`);
  const slack = getNotificationSlack();
  if (slack) {
    const writer = await getPointsWriter();
    const points = result.rewardPoints;
    after(() => markSurveyDmDone({ store: writer, slack }, { roundId: round.id, personId: me.id, title: survey.title, rewardPoints: points }));
  }
  redirect(`/feedback?survey=done${result.rewardPoints > 0 ? `&points=${result.rewardPoints}` : ""}#surveys`);
}
