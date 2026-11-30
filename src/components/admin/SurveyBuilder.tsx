"use client";

import { useMemo, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { ActionForm } from "@/components/ActionForm";
import { SurveyFields } from "@/components/surveys/SurveyFields";
import type { OnboardingDay, Survey, SurveyAnonymity, SurveyAudience, SurveyKind, SurveyQuestionType } from "@/lib/domain/types";
import {
  anonymityNotice,
  CADENCE_LABELS,
  DEFAULT_CATEGORIES,
  defaultCloseDays,
  KIND_LABELS,
  MAX_CLOSE_DAYS,
  MAX_INTRO,
  MAX_OPTION,
  MAX_OPTIONS,
  MAX_PROMPT,
  MAX_QUESTIONS,
  MAX_REWARD,
  MAX_TITLE,
  ONBOARDING_DAYS,
  PULSE_CADENCES,
  QUESTION_TYPE_LABELS,
  QUESTION_TYPES,
  questionsProblem,
  rewardLine,
  type SurveyQuestionInput,
} from "@/lib/surveys/rules";
import type { StarterQuestion } from "@/lib/surveys/starter";

interface Draft extends SurveyQuestionInput {
  /** Only for React keys and the preview. */
  key: string;
}

let keyCounter = 0;
const withKey = (q: SurveyQuestionInput): Draft => ({ ...q, options: [...q.options], key: `q${(keyCounter += 1)}` });
const blank = (type: SurveyQuestionType): SurveyQuestionInput => ({
  type,
  prompt: "",
  options: type === "single" || type === "multi" ? ["", ""] : [],
  required: type !== "text",
  category: null,
});

/**
 * Admin → Surveys: create or edit a survey. The questions travel as JSON in one field (only while
 * nobody has answered; after that they're shown read-only and not sent). The reward field is only
 * for super admins and owners while points are on; the server checks that again.
 */
export function SurveyBuilder({
  action,
  survey,
  kind,
  initialQuestions,
  starters,
  people,
  canSetReward,
  pointsEnabled,
  questionsLocked,
  minResponses,
  opensOn,
  defaultOnboardingDay = 7,
  anonymityLocked = questionsLocked,
}: {
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  survey: Survey | null;
  kind: SurveyKind;
  initialQuestions: SurveyQuestionInput[];
  starters: StarterQuestion[];
  /** Counted teammates, for the "picked people" audience. */
  people: { id: string; name: string }[];
  canSetReward: boolean;
  pointsEnabled: boolean;
  /** Someone answered: anonymity and questions can't change. */
  questionsLocked: boolean;
  minResponses: number;
  /** Custom: the saved send date (YYYY-MM-DD, local), or "". */
  opensOn: string;
  /** A new onboarding check-in: the day picked on the New survey page. */
  defaultOnboardingDay?: OnboardingDay;
  /** It has been sent (a round exists): the DM and form already said who sees the answers. */
  anonymityLocked?: boolean;
}) {
  const [title, setTitle] = useState(survey?.title ?? "");
  const [intro, setIntro] = useState(survey?.intro ?? "");
  const [anonymity, setAnonymity] = useState<SurveyAnonymity>(kind === "onboarding" ? "attributed" : (survey?.anonymity ?? "anonymous"));
  const [audience, setAudience] = useState<SurveyAudience>(survey?.audience ?? "everyone");
  const [questions, setQuestions] = useState<Draft[]>(() => initialQuestions.map(withKey));
  const [reward, setReward] = useState(String(survey?.rewardPoints ?? 0));
  const [preview, setPreview] = useState(false);
  const problem = questionsLocked ? null : questionsProblem(questions);
  const hasEnps = questions.some((q) => q.type === "enps");
  const full = questions.length >= MAX_QUESTIONS;
  const showReward = canSetReward && pointsEnabled;
  const groups = useMemo(() => [...new Set(starters.map((s) => s.group))], [starters]);

  const update = (i: number, patch: Partial<SurveyQuestionInput>) => setQuestions((qs) => qs.map((q, k) => (k === i ? { ...q, ...patch } : q)));
  const move = (i: number, by: number) =>
    setQuestions((qs) => {
      const j = i + by;
      if (j < 0 || j >= qs.length) return qs;
      const out = [...qs];
      [out[i], out[j]] = [out[j]!, out[i]!];
      return out;
    });
  const add = (q: SurveyQuestionInput) => setQuestions((qs) => (qs.length >= MAX_QUESTIONS ? qs : [...qs, withKey(q)]));

  return (
    <ActionForm action={action} submitLabel={survey ? "Save survey" : "Create survey"} className="settings-form survey-builder">
      {survey ? <input type="hidden" name="id" value={survey.id} /> : <input type="hidden" name="kind" value={kind} />}
      <label className="field">
        <span>Title</span>
        <input name="title" required maxLength={MAX_TITLE} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "pulse" ? "e.g. Monthly team pulse" : kind === "onboarding" ? "e.g. Your first month" : "e.g. Office move check-in"} />
      </label>
      <label className="field">
        <span>Introduction (optional; shown above the questions)</span>
        <textarea name="intro" rows={2} maxLength={MAX_INTRO} value={intro} onChange={(e) => setIntro(e.target.value)} />
      </label>

      <fieldset className="survey-section">
        <legend>When it goes out</legend>
        {kind === "pulse" ? (
          <div className="form-grid">
            <label className="field">
              <span>How often</span>
              <select name="cadence" defaultValue={survey?.cadence ?? "monthly"}>
                {PULSE_CADENCES.map((c) => (
                  <option key={c} value={c}>
                    {CADENCE_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>On day (1–28; quarterly: of the quarter&apos;s first month)</span>
              <input name="cadenceDay" type="number" min={1} max={28} required defaultValue={survey?.cadenceDay ?? 1} />
            </label>
          </div>
        ) : null}
        {kind === "onboarding" ? (
          <label className="field">
            <span>Check-in day (days after each new teammate&apos;s start date, their work anniversary date)</span>
            <select name="onboardingDay" defaultValue={String(survey?.onboardingDay ?? defaultOnboardingDay)}>
              {ONBOARDING_DAYS.map((d) => (
                <option key={d} value={d}>
                  Day {d}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {kind === "custom" ? (
          <label className="field">
            <span>Send on (leave empty to send when you launch it)</span>
            <input name="opensOn" type="date" defaultValue={opensOn} />
          </label>
        ) : null}
        <label className="field">
          <span>Each round stays open for (days)</span>
          <input name="closeAfterDays" type="number" min={1} max={MAX_CLOSE_DAYS} required defaultValue={survey?.closeAfterDays ?? defaultCloseDays(kind)} />
        </label>
        <p className="muted small">
          {kind === "pulse"
            ? "The first round goes out when you launch it, then one each period. People get a Slack DM with a Start button, and one reminder the day before it closes."
            : kind === "onboarding"
              ? "Only for people who start on or after the day you launch it (nobody earlier is asked). They get a Slack DM on the day, and one reminder the day before it closes."
              : "People get a Slack DM with a Start button, and one reminder the day before it closes. They can also answer on the Kudos site (Feedback)."}
        </p>
      </fieldset>

      <fieldset className="survey-section">
        <legend>Who answers, and who sees what</legend>
        {kind === "onboarding" ? (
          <>
            <input type="hidden" name="anonymity" value="attributed" />
            <p className="small">
              <strong>Attributed.</strong> Each check-in goes to one person, so it can&apos;t be anonymous. The form tells them: &ldquo;
              {anonymityNotice("attributed", minResponses)}&rdquo;
            </p>
          </>
        ) : (
          <>
            {anonymityLocked ? <input type="hidden" name="anonymity" value={anonymity} /> : null}
            <label className="check">
              <input type="radio" name={anonymityLocked ? "anonymityShown" : "anonymity"} value="anonymous" checked={anonymity === "anonymous"} disabled={anonymityLocked} onChange={() => setAnonymity("anonymous")} />{" "}
              <span>
                <strong>Anonymous</strong>: admins see totals only, after a round closes with at least {minResponses} answers.
              </span>
            </label>
            <label className="check">
              <input type="radio" name={anonymityLocked ? "anonymityShown" : "anonymity"} value="attributed" checked={anonymity === "attributed"} disabled={anonymityLocked} onChange={() => setAnonymity("attributed")} />{" "}
              <span>
                <strong>Attributed</strong>: admins see each person&apos;s answers.
              </span>
            </label>
            {anonymityLocked ? <p className="muted small">It has been sent, so this can&apos;t change (people were told who sees their answers).</p> : null}
            <label className="check">
              <input type="radio" name="audience" value="everyone" checked={audience === "everyone"} onChange={() => setAudience("everyone")} /> Everyone on the team
            </label>
            <label className="check">
              <input type="radio" name="audience" value="people" checked={audience === "people"} onChange={() => setAudience("people")} /> Only the people I pick
            </label>
            {audience === "people" ? (
              <div className="survey-people">
                {people.map((p) => (
                  <label key={p.id} className="check">
                    <input type="checkbox" name="audienceIds" value={p.id} defaultChecked={survey?.audienceIds.includes(p.id) ?? false} /> {p.name}
                  </label>
                ))}
              </div>
            ) : null}
            <label className="check">
              <input type="checkbox" name="announce" defaultChecked={survey?.announce ?? false} /> Also post the Start button in the surveys channel (each person can still answer only once, and only if it&apos;s for them)
            </label>
          </>
        )}
      </fieldset>

      {showReward ? (
        <fieldset className="survey-section">
          <legend>Reward for finishing</legend>
          <label className="field">
            <span>Points each person gets when they finish (0 = none, up to {MAX_REWARD.toLocaleString("en-US")})</span>
            <input name="rewardPoints" type="number" min={0} max={MAX_REWARD} inputMode="numeric" value={reward} onChange={(e) => setReward(e.target.value)} />
          </label>
          <p className="muted small">
            Company-funded (nobody&apos;s giving allowance). It&apos;s a points ledger entry, so Admin → Points shows who finished, never what they answered.
          </p>
        </fieldset>
      ) : null}

      <fieldset className="survey-section">
        <legend>
          Questions ({questions.length} of {MAX_QUESTIONS})
        </legend>
        {questionsLocked ? (
          <>
            <p className="muted small">Someone has answered, so the questions are locked. Archive this survey and create a new one to change them.</p>
            <ol className="survey-locked-questions">
              {questions.map((q) => (
                <li key={q.key}>
                  {q.prompt} <span className="muted small">· {QUESTION_TYPE_LABELS[q.type]}{q.category ? ` · ${q.category}` : ""}{q.required ? "" : " · optional"}</span>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <>
            <input type="hidden" name="questions" value={JSON.stringify(questions.map(({ key: _key, ...q }) => q))} />
            {questions.length === 0 ? <p className="muted small">No questions yet. Add one below, or pick from the starter questions.</p> : null}
            <ol className="survey-question-list">
              {questions.map((q, i) => (
                <li key={q.key} className="survey-question-edit">
                  <div className="form-grid">
                    <label className="field">
                      <span>Type</span>
                      <select
                        value={q.type}
                        onChange={(e) => {
                          const type = e.target.value as SurveyQuestionType;
                          update(i, { type, options: type === "single" || type === "multi" ? (q.options.length ? q.options : ["", ""]) : [] });
                        }}
                      >
                        {QUESTION_TYPES.map((t) => (
                          <option key={t} value={t} disabled={t === "enps" && hasEnps && q.type !== "enps"}>
                            {QUESTION_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {kind === "pulse" ? (
                      <label className="field">
                        <span>Category (optional)</span>
                        <input list="survey-categories" maxLength={40} value={q.category ?? ""} onChange={(e) => update(i, { category: e.target.value || null })} placeholder="e.g. Teamwork" />
                      </label>
                    ) : null}
                  </div>
                  <label className="field">
                    <span>Question {i + 1}</span>
                    <textarea rows={2} maxLength={MAX_PROMPT} value={q.prompt} onChange={(e) => update(i, { prompt: e.target.value })} required />
                  </label>
                  {q.type === "single" || q.type === "multi" ? (
                    <label className="field">
                      <span>Choices, one per line (2–{MAX_OPTIONS}, up to {MAX_OPTION} characters each)</span>
                      <textarea rows={Math.max(2, q.options.length)} value={q.options.join("\n")} onChange={(e) => update(i, { options: e.target.value.split("\n").slice(0, MAX_OPTIONS) })} />
                    </label>
                  ) : null}
                  <div className="row-actions">
                    <label className="check">
                      <input type="checkbox" checked={q.required} onChange={(e) => update(i, { required: e.target.checked })} /> Required
                    </label>
                    <button type="button" className="link-button" onClick={() => move(i, -1)} disabled={i === 0}>
                      Move up
                    </button>
                    <button type="button" className="link-button" onClick={() => move(i, 1)} disabled={i === questions.length - 1}>
                      Move down
                    </button>
                    <button type="button" className="link-button" onClick={() => setQuestions((qs) => qs.filter((_, k) => k !== i))}>
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ol>
            <datalist id="survey-categories">
              {DEFAULT_CATEGORIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <div className="row-actions">
              <span className="small">Add a question:</span>
              {QUESTION_TYPES.map((t) => (
                <button key={t} type="button" className="button secondary" disabled={full || (t === "enps" && hasEnps)} onClick={() => add(blank(t))}>
                  {QUESTION_TYPE_LABELS[t]}
                </button>
              ))}
            </div>
            {problem && questions.length > 0 ? <p className="result error">{problem}.</p> : null}
            <details className="survey-starters">
              <summary>Starter questions</summary>
              {groups.map((group) => (
                <div key={group}>
                  <h4>{group}</h4>
                  <ul>
                    {starters
                      .filter((s) => s.group === group)
                      .map((s) => {
                        const added = questions.some((q) => q.prompt === s.question.prompt);
                        return (
                          <li key={s.key}>
                            <button type="button" className="link-button" disabled={added || full || (s.question.type === "enps" && hasEnps)} onClick={() => add(s.question)}>
                              {added ? "Added" : "Add"}
                            </button>{" "}
                            {s.question.prompt} <span className="muted small">· {QUESTION_TYPE_LABELS[s.question.type]}</span>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              ))}
            </details>
          </>
        )}
      </fieldset>

      <div className="survey-preview-toggle">
        <button type="button" className="button secondary" onClick={() => setPreview((p) => !p)} aria-expanded={preview}>
          {preview ? "Hide preview" : "Preview"}
        </button>
      </div>
      {preview ? (
        <section className="card survey-preview" aria-label="Preview">
          <p className="eyebrow">{KIND_LABELS[kind]} · preview</p>
          <h3>{title || "Untitled survey"}</h3>
          {intro ? <p>{intro}</p> : null}
          <p className="notice small">{anonymityNotice(anonymity, minResponses)}</p>
          {showReward && rewardLine(Number(reward) || 0, true) ? <p className="small">{rewardLine(Number(reward) || 0, true)}</p> : null}
          <SurveyFields questions={questions.map((q, i) => ({ id: q.key, type: q.type, prompt: q.prompt || `Question ${i + 1}`, options: q.options.filter(Boolean), required: q.required }))} disabled />
        </section>
      ) : null}
      <p className="muted small">{survey ? "" : `${KIND_LABELS[kind]}s start as a draft: nothing is sent until you launch it.`}</p>
    </ActionForm>
  );
}

