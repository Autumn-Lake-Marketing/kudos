import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { Header } from "@/components/Header";
import { SurveyFields } from "@/components/surveys/SurveyFields";
import { requireUserPage } from "@/lib/auth/guards";
import { pageNavigation } from "@/lib/nav/header";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { anonymityNotice, isCountedTeammate, rewardLine } from "@/lib/surveys/rules";
import { isRoundOpen } from "@/lib/surveys/schedule";
import { submitSurveyAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Survey" };

/**
 * Answer a survey on the site (the fallback for Slack): the same questions and the same database
 * function. Only a round the signed-in teammate was asked to answer (their own invite, read
 * through RLS) shows; anything else is a 404.
 */
export default async function AnswerSurveyPage({ params }: { params: Promise<{ roundId: string }> }) {
  const { roundId } = await params;
  const user = await requireUserPage(`/feedback/surveys/${roundId}`);
  const store = await getUserStore();
  const [me, config, points, { isAdmin, sidebar }] = await Promise.all([
    user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null),
    store.getSurveysConfig(),
    store.getPointsConfig(),
    pageNavigation(user),
  ]);
  if (!me || !isCountedTeammate(me) || !config.surveysEnabled) notFound();
  const [round, invites, done] = await Promise.all([
    store.getSurveyRound(roundId),
    store.listSurveyInvites({ roundIds: [roundId], personId: me.id }),
    store.listSurveyCompletions({ roundIds: [roundId], personId: me.id }),
  ]);
  // Only their own invite (demo mode has no RLS, so this checks it here too).
  if (!round || invites.length === 0) notFound();
  const survey = await store.getSurvey(round.surveyId);
  if (!survey) notFound();
  const timeZone = appTimezone();
  const open = survey.status === "live" && isRoundOpen(round, new Date());
  const reward = rewardLine(survey.rewardPoints, points.pointsEnabled);

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={points} />
      <main className="page narrow-page">
        <p className="breadcrumb">
          <Link href="/feedback">Feedback</Link> /
        </p>
        <h1>{survey.title}</h1>
        {survey.intro ? <p>{survey.intro}</p> : null}
        {done.length > 0 ? (
          <p className="notice">You answered this survey on {formatDate(done[0]!.completedAt, timeZone)}. Thanks!</p>
        ) : !open ? (
          <p className="notice">This survey has closed, so it can&apos;t be answered anymore.</p>
        ) : (
          <>
            <p className="notice small">{anonymityNotice(survey.anonymity, config.minResponses)}</p>
            <p className="muted small">
              Open until {formatDate(new Date(round.closesAt.getTime() - 1), timeZone)}.{reward ? ` ${reward}.` : ""}
            </p>
            <ActionForm action={submitSurveyAction} submitLabel="Send answers" className="survey-form" requestKey={randomUUID()}>
              <input type="hidden" name="roundId" value={round.id} />
              {[...survey.questions]
                .sort((a, b) => a.position - b.position)
                .map((q) => (
                  <input key={q.id} type="hidden" name="questionIds" value={q.id} />
                ))}
              <SurveyFields questions={[...survey.questions].sort((a, b) => a.position - b.position)} />
            </ActionForm>
          </>
        )}
      </main>
    </>
  );
}
