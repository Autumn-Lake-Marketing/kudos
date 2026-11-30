/**
 * What the results page and the export show, from kudos_survey_results() (which already applied
 * the anonymity lock): a pulse survey's trend across its closed rounds (only rounds that unlocked),
 * and the CSV export (anonymity rule 6: an anonymous round exports aggregates only, never a
 * written answer or anyone's row; an attributed one may export one row per person).
 */
import { csvCell } from "@/lib/analytics/export";
import type { KudosStore } from "@/lib/data/store";
import type { Person, Survey, SurveyAnswerValue, SurveyResults, SurveyRound } from "@/lib/domain/types";
import { categoryAverages, enpsOf, meanOf, numberRange, roundClosed } from "./rules";

export interface TrendPoint {
  roundId: string;
  roundKey: string;
  responses: number;
  /** null: no eNPS question, or nobody answered it. */
  enps: number | null;
  categories: Map<string, number>;
}

/**
 * The pulse trend: the latest `limit` closed rounds, oldest first, each read through
 * kudos_survey_results() (so an anonymous round that stayed locked is simply left out).
 */
export async function pulseTrend(store: KudosStore, rounds: readonly SurveyRound[], limit = 12): Promise<TrendPoint[]> {
  const closed = rounds
    .filter((r) => roundClosed(r))
    .sort((a, b) => b.opensAt.getTime() - a.opensAt.getTime())
    .slice(0, limit)
    .reverse();
  const out: TrendPoint[] = [];
  for (const round of closed) {
    const results = await store.surveyResults(round.id);
    if (results.locked) continue;
    const enps = results.questions.find((q) => q.type === "enps");
    out.push({
      roundId: round.id,
      roundKey: round.roundKey,
      responses: results.responses,
      enps: enps?.distribution ? enpsOf(enps.distribution).score : null,
      categories: new Map(categoryAverages(results.questions).map((c) => [c.category, c.average])),
    });
  }
  return out;
}

const rows = (lines: (string | number | null)[][]) => `${lines.map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`;
const one = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);

export const AGGREGATE_COLUMNS = ["question_number", "question", "type", "category", "answer", "count", "answered"] as const;

/** Aggregates only: counts per value or choice, the mean, the eNPS. Written answers are counted, never included. */
export function aggregatesCsv(results: Extract<SurveyResults, { locked: false }>): string {
  return rows([[...AGGREGATE_COLUMNS], ...aggregateRows(results)]);
}

/** The AGGREGATE_COLUMNS rows (no header), shared by the survey CSV and the report. Never a written answer. */
export function aggregateRows(results: Extract<SurveyResults, { locked: false }>): (string | number | null)[][] {
  const lines: (string | number | null)[][] = [];
  for (const q of results.questions) {
    const base = [q.position + 1, q.prompt, q.type, q.category];
    const range = numberRange(q.type);
    if (range && q.distribution) {
      q.distribution.forEach((count, i) => lines.push([...base, String(range.low + i), count, q.answered]));
      lines.push([...base, "mean", one(meanOf(q.distribution, range.low)), q.answered]);
      if (q.type === "enps") {
        const e = enpsOf(q.distribution);
        lines.push([...base, "eNPS", e.score, q.answered], [...base, "promoters (9-10)", e.promoters, q.answered], [...base, "passives (7-8)", e.passives, q.answered], [...base, "detractors (0-6)", e.detractors, q.answered]);
      }
    } else if (q.counts) {
      q.options.forEach((o, i) => lines.push([...base, o, q.counts![i] ?? 0, q.answered]));
    } else {
      lines.push([...base, "written answers", q.answered, q.answered]);
    }
  }
  return lines;
}

/** One answer as text (choices joined with "; "), or null when it was left blank. */
export const valueText = (v: SurveyAnswerValue | undefined) => (v === undefined ? null : Array.isArray(v) ? v.join("; ") : v);

/** Attributed surveys only: one row per person (who, when, then each question's answer). */
export function peopleCsv(survey: Pick<Survey, "anonymity">, results: Extract<SurveyResults, { locked: false }>, people: readonly Person[]): string {
  if (survey.anonymity !== "attributed" || results.anonymity !== "attributed") throw new Error("Only an attributed survey exports per-person rows");
  const byId = new Map(people.map((p) => [p.id, p]));
  const questions = [...results.questions].sort((a, b) => a.position - b.position);
  return rows([
    ["person", "person_email", "submitted_at_utc", ...questions.map((q) => `${q.position + 1}. ${q.prompt}`)],
    ...(results.people ?? []).map((p) => [
      byId.get(p.personId)?.realName ?? byId.get(p.personId)?.displayName ?? "Unknown",
      byId.get(p.personId)?.email ?? "",
      p.submittedAt.toISOString(),
      ...questions.map((q) => valueText(p.answers[q.id])),
    ]),
  ]);
}
