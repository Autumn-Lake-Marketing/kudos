import type { SurveyQuestion } from "@/lib/domain/types";
import { answerField } from "@/lib/surveys/form";
import { enpsOptionLabel, MAX_TEXT_ANSWER, numberRange, scaleOptionLabel } from "@/lib/surveys/rules";

type FieldQuestion = Pick<SurveyQuestion, "id" | "type" | "prompt" | "options" | "required">;

/**
 * A survey's questions as form fields: the site's answer form, and the preview in the builder
 * (disabled). Choices are sent by their index (`q_<id>`), numbers as numbers.
 */
export function SurveyFields({ questions, disabled = false }: { questions: readonly FieldQuestion[]; disabled?: boolean }) {
  return (
    <div className="survey-fields">
      {questions.map((q, i) => {
        const name = answerField(q.id);
        const range = numberRange(q.type);
        return (
          <fieldset key={q.id} className="survey-question">
            <legend>
              <span className="step-number">{i + 1}</span> {q.prompt}
              {q.required ? null : <span className="muted small"> (optional)</span>}
            </legend>
            {range ? (
              <div className={q.type === "enps" ? "survey-scale enps" : "survey-scale"} role="radiogroup" aria-label={q.prompt}>
                {Array.from({ length: range.high - range.low + 1 }, (_, k) => range.low + k).map((n) => (
                  <label key={n} className="survey-scale-option">
                    <input type="radio" name={name} value={n} required={q.required && n === range.low} disabled={disabled} />
                    <span>{q.type === "enps" ? n : scaleOptionLabel(n)}</span>
                  </label>
                ))}
                {q.type === "enps" ? (
                  <span className="survey-scale-ends muted small" aria-hidden="true">
                    <span>{enpsOptionLabel(0).replace(/^0 · /, "")}</span>
                    <span>{enpsOptionLabel(10).replace(/^10 · /, "")}</span>
                  </span>
                ) : null}
              </div>
            ) : q.type === "single" || q.type === "multi" ? (
              <div className="survey-choices">
                {q.options.map((o, k) => (
                  <label key={k} className="check">
                    <input type={q.type === "single" ? "radio" : "checkbox"} name={name} value={k} required={q.type === "single" && q.required && k === 0} disabled={disabled} /> {o}
                  </label>
                ))}
                {q.type === "multi" ? <span className="muted small">Pick any that apply.</span> : null}
              </div>
            ) : (
              <textarea name={name} rows={4} maxLength={MAX_TEXT_ANSWER} required={q.required} disabled={disabled} aria-label={q.prompt} />
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
