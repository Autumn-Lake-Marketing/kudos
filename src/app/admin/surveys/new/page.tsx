import type { Metadata } from "next";
import Link from "next/link";
import { SurveyBuilder } from "@/components/admin/SurveyBuilder";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import type { OnboardingDay, SurveyKind } from "@/lib/domain/types";
import { isCountedTeammate, KIND_LABELS, ONBOARDING_DAYS, SURVEY_KINDS } from "@/lib/surveys/rules";
import { defaultQuestions, startersFor } from "@/lib/surveys/starter";
import { saveSurveyAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New survey" };

const KIND_HELP: Record<SurveyKind, string> = {
  custom: "Ask anything, once. Anonymous or attributed, everyone or the people you pick.",
  pulse: "A short survey that repeats every month or quarter, with an eNPS question and categories to follow over time.",
  onboarding: "A check-in Day 7, 30, 60 or 90 after each new teammate's start date. Always attributed (it goes to one person).",
};

/** Admin → Surveys → New: pick the type, then the builder (a draft until it's launched). */
export default async function NewSurveyPage({ searchParams }: { searchParams: Promise<{ kind?: string; day?: string }> }) {
  const admin = await requireAdminPage("/admin/surveys/new");
  const { kind: rawKind, day: rawDay } = await searchParams;
  const kind = SURVEY_KINDS.includes(rawKind as SurveyKind) ? (rawKind as SurveyKind) : null;
  if (!kind) {
    return (
      <main>
        <p className="breadcrumb">
          <Link href="/admin/surveys">Surveys</Link> /
        </p>
        <h1>New survey</h1>
        <div className="columns">
          {SURVEY_KINDS.map((k) => (
            <section key={k} className="card">
              <h2>{KIND_LABELS[k]}</h2>
              <p className="muted small">{KIND_HELP[k]}</p>
              {k === "onboarding" ? (
                <p className="row-actions">
                  {ONBOARDING_DAYS.map((d) => (
                    <Link key={d} className="button secondary" href={`/admin/surveys/new?kind=onboarding&day=${d}`}>
                      Day {d}
                    </Link>
                  ))}
                </p>
              ) : (
                <Link className="button" href={`/admin/surveys/new?kind=${k}`}>
                  Start a {KIND_LABELS[k].toLowerCase()}
                </Link>
              )}
            </section>
          ))}
        </div>
      </main>
    );
  }
  const day = (ONBOARDING_DAYS.includes(Number(rawDay) as OnboardingDay) ? Number(rawDay) : 7) as OnboardingDay;
  const store = await getUserStore();
  const [people, config, points] = await Promise.all([store.listPeople(), store.getSurveysConfig(), store.getPointsConfig()]);
  return (
    <main>
      <p className="breadcrumb">
        <Link href="/admin/surveys">Surveys</Link> / <Link href="/admin/surveys/new">New</Link> /
      </p>
      <h1>New {KIND_LABELS[kind].toLowerCase()}</h1>
      <SurveyBuilder
        action={saveSurveyAction}
        survey={null}
        kind={kind}
        initialQuestions={defaultQuestions(kind, kind === "onboarding" ? day : null)}
        starters={startersFor(kind, kind === "onboarding" ? day : null)}
        people={people.filter(isCountedTeammate).map((p) => ({ id: p.id, name: p.realName ?? p.displayName }))}
        canSetReward={canManageGiving(admin)}
        pointsEnabled={points.pointsEnabled}
        questionsLocked={false}
        minResponses={config.minResponses}
        opensOn=""
        defaultOnboardingDay={day}
        key={`${kind}-${day}`}
      />
      {kind === "onboarding" ? <OnboardingDayHint day={day} /> : null}
    </main>
  );
}

function OnboardingDayHint({ day }: { day: OnboardingDay }) {
  return <p className="muted small">Starting from the Day {day} questions. Change the day above; each day is its own survey.</p>;
}
