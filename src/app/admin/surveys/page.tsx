import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { participation, roundLabel, scheduleText } from "@/lib/surveys/admin";
import { ANONYMITY_LABELS, KIND_LABELS, STATUS_LABELS } from "@/lib/surveys/rules";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Surveys" };

/** Admin → Surveys: every survey, newest first, with its latest round's participation (counts only). */
export default async function SurveysPage() {
  await requireAdminPage("/admin/surveys");
  const store = await getUserStore();
  const [surveys, config, points] = await Promise.all([store.listSurveys(), store.getSurveysConfig(), store.getPointsConfig()]);
  const rounds = surveys.length ? await store.listSurveyRounds({ surveyIds: surveys.map((s) => s.id) }) : [];
  const latest = new Map<string, (typeof rounds)[number]>();
  for (const r of rounds) if (!latest.has(r.surveyId)) latest.set(r.surveyId, r);
  const counts = await participation(store, [...latest.values()].map((r) => r.id));
  const timeZone = appTimezone();

  return (
    <main>
      <div className="toolbar">
        <h1>Surveys</h1>
        <div className="toolbar-end">
          <Link className="button" href="/admin/surveys/new">
            New survey
          </Link>
        </div>
      </div>
      <p className="muted">
        Custom surveys, onboarding check-ins (Day 7, 30, 60 and 90 after a start date) and pulse surveys with an eNPS question. People answer
        in Slack (a DM with a Start button) or on the Kudos site under Feedback.
      </p>
      {!config.surveysEnabled ? <p className="notice">Surveys are turned off in Settings, so nothing is sent and nobody can answer.</p> : null}
      {surveys.length === 0 ? (
        <p className="card muted empty">No surveys yet. Create one.</p>
      ) : (
        <div className="card table-card table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Survey</th>
                <th scope="col">Type</th>
                <th scope="col">Who sees answers</th>
                <th scope="col">Status</th>
                <th scope="col">Latest round</th>
                <th scope="col" className="num">
                  Answered
                </th>
                {points.pointsEnabled ? (
                  <th scope="col" className="num">
                    Reward
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {surveys.map((s) => {
                const round = latest.get(s.id);
                const p = round ? counts.get(round.id) : undefined;
                return (
                  <tr key={s.id}>
                    <td>
                      <Link href={`/admin/surveys/${s.id}`}>
                        <strong>{s.title}</strong>
                      </Link>
                      <div className="muted small">{scheduleText(s, timeZone)}</div>
                    </td>
                    <td>{KIND_LABELS[s.kind]}</td>
                    <td>{ANONYMITY_LABELS[s.anonymity]}</td>
                    <td>
                      <span className={s.status === "live" ? "pill ok" : "pill"}>{STATUS_LABELS[s.status]}</span>
                    </td>
                    <td>{round ? roundLabel(s, round, undefined, timeZone) : <span className="muted">None yet</span>}</td>
                    <td className="num">{p ? `${p.answered} of ${p.asked}` : "—"}</td>
                    {points.pointsEnabled ? <td className="num">{s.rewardPoints > 0 ? `${s.rewardPoints} pts` : "—"}</td> : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
