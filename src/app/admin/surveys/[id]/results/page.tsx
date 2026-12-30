import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BarList } from "@/components/charts/BarList";
import { Meter } from "@/components/charts/Meter";
import { RollingNumber } from "@/components/RollingNumber";
import { StatTile } from "@/components/StatTile";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { SurveyAnswerValue, SurveyQuestionResult } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { participation, roundLabel } from "@/lib/surveys/admin";
import { pulseTrend } from "@/lib/surveys/results";
import { ANONYMITY_LABELS, ANONYMOUS_ADMIN_HELP, categoryAverages, enpsOf, KIND_LABELS, lockText, meanOf, scaleOptionLabel } from "@/lib/surveys/rules";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Survey results" };

const fmt = (n: number, digits = 1) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (n: number | null) => (n === null ? "—" : n > 0 ? `+${n}` : String(n));

/** The eNPS: the score, then the split of detractors / passives / promoters with their counts (color is never the only cue). */
function EnpsGauge({ distribution }: { distribution: number[] }) {
  const e = enpsOf(distribution);
  const pct = (n: number) => (e.total === 0 ? 0 : (n / e.total) * 100);
  return (
    <div className="enps-gauge">
      <div>
        <span className="enps-score">
          <RollingNumber text={signed(e.score)} />
        </span> <span className="muted small">eNPS (−100 to +100): % promoters − % detractors</span>
      </div>
      {e.total > 0 ? (
        <div className="enps-split" role="img" aria-label={`${e.detractors} detractors, ${e.passives} passives, ${e.promoters} promoters`}>
          {e.detractors ? <span className="detractors" style={{ width: `${pct(e.detractors)}%` }} title={`Detractors (0–6): ${e.detractors}`} /> : null}
          {e.passives ? <span className="passives" style={{ width: `${pct(e.passives)}%` }} title={`Passives (7–8): ${e.passives}`} /> : null}
          {e.promoters ? <span className="promoters" style={{ width: `${pct(e.promoters)}%` }} title={`Promoters (9–10): ${e.promoters}`} /> : null}
        </div>
      ) : null}
      <ul className="enps-legend small">
        <li className="detractors">Detractors (0–6): {e.detractors}</li>
        <li className="passives">Passives (7–8): {e.passives}</li>
        <li className="promoters">Promoters (9–10): {e.promoters}</li>
      </ul>
    </div>
  );
}

function QuestionResult({ q }: { q: SurveyQuestionResult }) {
  return (
    <section className="card">
      <h3>
        {q.position + 1}. {q.prompt}
      </h3>
      <p className="muted small">
        {q.answered} {q.answered === 1 ? "answer" : "answers"}
        {q.category ? ` · ${q.category}` : ""}
      </p>
      {q.type === "enps" && q.distribution ? (
        <>
          <EnpsGauge distribution={q.distribution} />
          <BarList rows={q.distribution.map((value, i) => ({ key: String(i), label: String(i), value }))} valueLabel="people" />
        </>
      ) : null}
      {q.type === "scale" && q.distribution ? (
        <>
          <p>
            Average <strong>{meanOf(q.distribution, 1) === null ? "—" : fmt(meanOf(q.distribution, 1)!)}</strong> of 5
          </p>
          <BarList rows={q.distribution.map((value, i) => ({ key: String(i + 1), label: scaleOptionLabel(i + 1), value }))} valueLabel="people" />
        </>
      ) : null}
      {(q.type === "single" || q.type === "multi") && q.counts ? (
        <BarList rows={q.options.map((o, i) => ({ key: `${i}`, label: o, value: q.counts![i] ?? 0 }))} valueLabel="people" />
      ) : null}
      {q.type === "text" ? (
        q.texts && q.texts.length > 0 ? (
          <>
            <p className="muted small">Shown in a random order.</p>
            <ul className="survey-text-answers">
              {q.texts.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted small">No written answers.</p>
        )
      ) : null}
    </section>
  );
}

const answerText = (v: SurveyAnswerValue | undefined) => (v === undefined ? "—" : Array.isArray(v) ? v.join(", ") : String(v));

/**
 * A round's results. Everything comes from kudos_survey_results(): an anonymous round shows only
 * why it's locked until it's closed with enough answers, then totals (no names, written answers in a
 * random order). Participation is counts; names only for an attributed survey.
 */
export default async function SurveyResultsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ round?: string }> }) {
  const { id } = await params;
  await requireAdminPage(`/admin/surveys/${id}/results`);
  const { round: roundParam } = await searchParams;
  const store = await getUserStore();
  const survey = await store.getSurvey(id);
  if (!survey) notFound();
  const rounds = await store.listSurveyRounds({ surveyIds: [survey.id] });
  const round = rounds.find((r) => r.id === roundParam) ?? rounds[0];
  const timeZone = appTimezone();
  const people = await store.listPeople();
  const peopleById = new Map(people.map((p) => [p.id, p]));

  if (!round) {
    return (
      <main>
        <p className="breadcrumb">
          <Link href="/admin/surveys">Surveys</Link> / <Link href={`/admin/surveys/${survey.id}`}>{survey.title}</Link> /
        </p>
        <h1>Results</h1>
        <p className="card muted empty">No rounds yet: nothing has been sent.</p>
      </main>
    );
  }

  const [results, counts, completions, trend] = await Promise.all([
    store.surveyResults(round.id),
    participation(store, [round.id]),
    survey.anonymity === "attributed" ? store.listSurveyCompletions({ roundIds: [round.id] }) : Promise.resolve([]),
    survey.kind === "pulse" ? pulseTrend(store, rounds) : Promise.resolve([]),
  ]);
  const p = counts.get(round.id) ?? { asked: 0, answered: 0 };
  const categories = results.locked ? [] : categoryAverages(results.questions);
  const trendCategories = [...new Set(trend.flatMap((t) => [...t.categories.keys()]))].sort((a, b) => a.localeCompare(b));
  const questionsById = new Map(survey.questions.map((q) => [q.id, q]));

  return (
    <main>
      <p className="breadcrumb">
        <Link href="/admin/surveys">Surveys</Link> / <Link href={`/admin/surveys/${survey.id}`}>{survey.title}</Link> /
      </p>
      <div className="toolbar">
        <h1>Results: {roundLabel(survey, round, peopleById, timeZone)}</h1>
        {rounds.length > 1 ? (
          <form className="toolbar-end" method="get">
            <label className="field">
              <span className="visually-hidden">Round</span>
              <select name="round" defaultValue={round.id}>
                {rounds.map((r) => (
                  <option key={r.id} value={r.id}>
                    {roundLabel(survey, r, peopleById, timeZone)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="button secondary">
              Show
            </button>
          </form>
        ) : null}
      </div>
      <p className="muted">
        {KIND_LABELS[survey.kind]} · {ANONYMITY_LABELS[survey.anonymity]} · opened {formatDateTime(round.opensAt, timeZone)} ·{" "}
        {round.closedAt ? `closed ${formatDateTime(round.closedAt, timeZone)}` : results.closed ? `closed ${formatDateTime(round.closesAt, timeZone)}` : `closes ${formatDateTime(round.closesAt, timeZone)}`}
      </p>
      {survey.anonymity === "anonymous" ? <p className="notice small">{ANONYMOUS_ADMIN_HELP}</p> : null}

      <section className="card">
        <h2>Participation</h2>
        <div className="stat-row">
          <StatTile label="Asked" value={p.asked.toLocaleString("en-US")} note={survey.kind === "onboarding" ? "the new teammate" : "people"} />
          <StatTile label="Answered" value={p.answered.toLocaleString("en-US")} note={results.closed ? "final" : "so far"} />
        </div>
        {p.asked > 0 ? <Meter label="Response rate" rate={p.answered / p.asked} detail={`${p.answered} of ${p.asked} answered.`} /> : null}
        {survey.anonymity === "attributed" ? (
          completions.length > 0 ? (
            <p className="small">
              Answered:{" "}
              {completions
                .map((c) => peopleById.get(c.personId)?.realName ?? peopleById.get(c.personId)?.displayName ?? "Unknown")
                .sort((a, b) => a.localeCompare(b))
                .join(", ")}
            </p>
          ) : null
        ) : (
          <p className="muted small">Anonymous: counts only, never names.</p>
        )}
      </section>

      {results.locked ? (
        <p className="notice" role="status">
          {lockText(results.reason, results.responses, results.minResponses)}
        </p>
      ) : (
        <>
          <p className="row-actions">
            <a className="button secondary" href={`/admin/surveys/${survey.id}/export?round=${round.id}`}>
              Download totals (CSV)
            </a>
            {survey.anonymity === "attributed" ? (
              <a className="button secondary" href={`/admin/surveys/${survey.id}/export?round=${round.id}&view=people`}>
                Download each person&apos;s answers (CSV)
              </a>
            ) : null}
          </p>
          {categories.length > 0 ? (
            <section className="card">
              <h2>Categories</h2>
              <p className="muted small">The average of the 1–5 answers in each category.</p>
              <BarList rows={categories.map((c) => ({ key: c.category, label: c.category, value: Math.round(c.average * 10) / 10 }))} valueLabel="average of 5" />
            </section>
          ) : null}
          {results.questions.map((q) => (
            <QuestionResult key={q.id} q={q} />
          ))}
          {survey.anonymity === "attributed" && results.people && results.people.length > 0 ? (
            <section className="card">
              <h2>Each person&apos;s answers</h2>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Person</th>
                      <th scope="col">Answered</th>
                      {results.questions.map((q) => (
                        <th key={q.id} scope="col">
                          {q.position + 1}. {questionsById.get(q.id)?.prompt ?? q.prompt}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {results.people.map((row) => (
                      <tr key={row.personId}>
                        <td>{peopleById.get(row.personId)?.realName ?? peopleById.get(row.personId)?.displayName ?? "Unknown"}</td>
                        <td>{formatDateTime(row.submittedAt, timeZone)}</td>
                        {results.questions.map((q) => (
                          <td key={q.id}>{answerText(row.answers[q.id])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </>
      )}

      {survey.kind === "pulse" ? (
        <section className="card">
          <h2>Trend</h2>
          <p className="muted small">
            Closed rounds{survey.anonymity === "anonymous" ? " with enough answers to show (a locked round is left out)" : ""}, oldest first.
          </p>
          {trend.length === 0 ? (
            <p className="muted small">Nothing to compare yet.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Round</th>
                    <th scope="col" className="num">
                      Answered
                    </th>
                    <th scope="col" className="num">
                      eNPS
                    </th>
                    {trendCategories.map((c) => (
                      <th key={c} scope="col" className="num">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {trend.map((t) => (
                    <tr key={t.roundId}>
                      <td>{roundLabel(survey, { roundKey: t.roundKey, personId: null })}</td>
                      <td className="num">{t.responses}</td>
                      <td className="num">{signed(t.enps)}</td>
                      {trendCategories.map((c) => (
                        <td key={c} className="num">
                          {t.categories.has(c) ? fmt(t.categories.get(c)!) : "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </main>
  );
}
