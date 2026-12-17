import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { SurveyBuilder } from "@/components/admin/SurveyBuilder";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { adminTitleFrom } from "@/lib/meta/page-titles";
import { participation, roundLabel, scheduleText } from "@/lib/surveys/admin";
import { ANONYMITY_LABELS, ANONYMOUS_ADMIN_HELP, isCountedTeammate, KIND_LABELS, rewardLine, roundClosed, STATUS_LABELS } from "@/lib/surveys/rules";
import { startersFor } from "@/lib/surveys/starter";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { archiveSurveyAction, closeSurveyRoundAction, launchSurveyAction, saveSurveyAction } from "../actions";

export const dynamic = "force-dynamic";

/** The tab: its title (for an admin), else "Survey". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitleFrom("Survey", async (store) => (await store.getSurvey(id))?.title);
}

/**
 * One survey: launch / archive, its rounds with how many were asked and answered (counts; names
 * only on an attributed survey's results), close a round now, and the builder.
 */
export default async function SurveyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { id } = await params;
  const admin = await requireAdminPage(`/admin/surveys/${id}`);
  const { saved } = await searchParams;
  const store = await getUserStore();
  const survey = await store.getSurvey(id);
  if (!survey) notFound();
  const [rounds, people, config, points] = await Promise.all([
    store.listSurveyRounds({ surveyIds: [survey.id] }),
    store.listPeople(),
    store.getSurveysConfig(),
    store.getPointsConfig(),
  ]);
  const counts = await participation(store, rounds.map((r) => r.id));
  const answered = [...counts.values()].some((p) => p.answered > 0);
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const timeZone = appTimezone();
  const reward = rewardLine(survey.rewardPoints, points.pointsEnabled);

  return (
    <main>
      <p className="breadcrumb">
        <Link href="/admin/surveys">Surveys</Link> /
      </p>
      <div className="toolbar">
        <h1>{survey.title}</h1>
        <div className="toolbar-end">
          <span className={survey.status === "live" ? "pill ok" : "pill"}>{STATUS_LABELS[survey.status]}</span>
        </div>
      </div>
      {saved ? <p className="notice">Saved as a draft. Launch it when it&apos;s ready.</p> : null}
      <p className="muted">
        {KIND_LABELS[survey.kind]} · {ANONYMITY_LABELS[survey.anonymity]} · {scheduleText(survey, timeZone)}
        {reward ? ` · ${reward}` : ""}
      </p>
      {survey.anonymity === "anonymous" ? <p className="notice small">{ANONYMOUS_ADMIN_HELP}</p> : null}

      <section className="card">
        <h2>Send</h2>
        {survey.status === "draft" ? (
          <>
            <p className="muted small">
              {survey.kind === "onboarding"
                ? "Launching starts the check-ins for people who start from today on."
                : survey.kind === "custom" && survey.opensAt
                  ? "Launching schedules it: it goes out on its send date."
                  : "Launching sends it now: everyone it's for gets a Slack DM with a Start button."}
            </p>
            <ActionForm action={launchSurveyAction} submitLabel="Launch">
              <input type="hidden" name="id" value={survey.id} />
            </ActionForm>
          </>
        ) : survey.status === "live" ? (
          <p className="muted small">Live since {survey.launchedAt ? formatDateTime(survey.launchedAt, timeZone) : "launch"}.</p>
        ) : (
          <p className="muted small">Archived{survey.archivedAt ? ` on ${formatDateTime(survey.archivedAt, timeZone)}` : ""}. Nothing more is sent.</p>
        )}
        {survey.status !== "archived" ? (
          <ActionForm action={archiveSurveyAction} submitLabel="Archive" variant="secondary" confirmText="Archive this survey? Open rounds close now and nothing more is sent.">
            <input type="hidden" name="id" value={survey.id} />
          </ActionForm>
        ) : null}
      </section>

      <section className="card">
        <h2>Rounds</h2>
        {rounds.length === 0 ? (
          <p className="muted small">None yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Round</th>
                  <th scope="col">Opened</th>
                  <th scope="col">Closes</th>
                  <th scope="col" className="num">
                    Answered
                  </th>
                  <th scope="col">Results</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {rounds.map((r) => {
                  const p = counts.get(r.id) ?? { asked: 0, answered: 0 };
                  // Until it's closed (closed_at), even past its time: closing is what makes results final.
                  const closed = roundClosed(r);
                  return (
                    <tr key={r.id}>
                      <td>{roundLabel(survey, r, peopleById, timeZone)}</td>
                      <td>{formatDateTime(r.opensAt, timeZone)}</td>
                      <td>{r.closedAt ? `Closed ${formatDateTime(r.closedAt, timeZone)}` : formatDateTime(r.closesAt, timeZone)}</td>
                      <td className="num">
                        {p.answered} of {p.asked}
                      </td>
                      <td>
                        <Link href={`/admin/surveys/${survey.id}/results?round=${r.id}`}>Results</Link>
                      </td>
                      <td>
                        {!closed ? (
                          <ActionForm action={closeSurveyRoundAction} submitLabel="Close now" variant="secondary" confirmText="Close this round now? Nobody can answer it after this.">
                            <input type="hidden" name="roundId" value={r.id} />
                            <input type="hidden" name="surveyId" value={survey.id} />
                          </ActionForm>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {survey.status === "archived" ? null : (
        <section className="card">
          <h2>Edit</h2>
          <SurveyBuilder
            action={saveSurveyAction}
            survey={survey}
            kind={survey.kind}
            initialQuestions={survey.questions.map((q) => ({ type: q.type, prompt: q.prompt, options: q.options, required: q.required, category: q.category }))}
            starters={startersFor(survey.kind, survey.onboardingDay)}
            people={people.filter(isCountedTeammate).map((p) => ({ id: p.id, name: p.realName ?? p.displayName }))}
            canSetReward={canManageGiving(admin)}
            pointsEnabled={points.pointsEnabled}
            questionsLocked={answered}
            anonymityLocked={rounds.length > 0}
            minResponses={config.minResponses}
            opensOn={survey.opensAt ? toIsoDate(zonedDate(survey.opensAt, timeZone)) : ""}
          />
        </section>
      )}
    </main>
  );
}
