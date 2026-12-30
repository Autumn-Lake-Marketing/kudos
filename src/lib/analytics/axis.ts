import { formatCalendarDate, parseIsoDate } from "@/lib/time/zoned";

/**
 * X-axis labels for the "Kudos over time" column chart: never two labels on top of each other,
 * at any width. Short ranges label every week ("Nov 8"); longer ones label the first week of a
 * month ("Sep", "Jan 2027"), skipping months evenly when even those don't fit. Every column
 * still has its full date in its tooltip and aria-label.
 */

export interface AxisColumn {
  /** Short label for this column ("Nov 8"). */
  label: string;
  /** Set on the first column of a month ("Sep"); used instead of `label` for long ranges. */
  group?: string | null;
}

export interface AxisLabel {
  index: number;
  text: string;
  /** "middle": centered under the column; "start": starts at the column (a month begins there). */
  anchor: "start" | "middle";
}

/** Columns up to this many get their own label (when it fits). */
export const DENSE_MAX = 8;
export const TICK_FONT_PX = 11;
/** Room between two labels. */
const GAP_PX = 10;
/** How far a label may run past the last column (the chart's right padding). */
const RIGHT_SLACK_PX = 8;

/** A generous width estimate for a tick label (no DOM to measure on the server). */
export function labelWidth(text: string, fontPx = TICK_FONT_PX): number {
  return text.length * fontPx * 0.62;
}

/** Labels for `columns` spread over `plotWidth` pixels. */
export function axisLabels(columns: readonly AxisColumn[], plotWidth: number): AxisLabel[] {
  const n = columns.length;
  if (n === 0 || plotWidth <= 0) return [];
  const band = plotWidth / n;
  const groups = columns.flatMap((c, index) => (c.group ? [{ index, text: c.group }] : []));

  if (n <= DENSE_MAX || groups.length === 0) {
    // Every column, or every k-th counting back from the latest week (which is always labelled).
    const widest = Math.max(...columns.map((c) => labelWidth(c.label)));
    const step = Math.max(1, Math.ceil((widest + GAP_PX) / band));
    return columns.flatMap((c, index) => ((n - 1 - index) % step === 0 ? [{ index, text: c.label, anchor: "middle" as const }] : []));
  }

  // A month label starts at its first column, so it must end before the chart does.
  const fitting = groups.filter((g) => g.index * band + labelWidth(g.text) <= plotWidth + RIGHT_SLACK_PX);
  for (let step = 1; step <= fitting.length; step++) {
    const kept = fitting.filter((_, j) => (fitting.length - 1 - j) % step === 0);
    const clear = kept.every((g, j) => j === 0 || (g.index - kept[j - 1]!.index) * band >= labelWidth(kept[j - 1]!.text) + GAP_PX);
    if (clear) return kept.map((g) => ({ ...g, anchor: "start" as const }));
  }
  return [];
}

/** Axis text for weekly columns keyed by their first day (YYYY-MM-DD). */
export function weekAxis(weekStarts: readonly string[]): AxisColumn[] {
  return weekStarts.map((key, i) => {
    const date = parseIsoDate(key);
    const prev = i > 0 ? parseIsoDate(weekStarts[i - 1]!) : null;
    if (!date) return { label: key, group: null };
    const newMonth = prev !== null && prev.month !== date.month;
    const month = formatCalendarDate(date, date.month === 1 ? { month: "short", year: "numeric" } : { month: "short" });
    return { label: formatCalendarDate(date), group: newMonth ? month : null };
  });
}

/** One sentence a screen reader can use instead of the bars. */
export function chartSummary(columns: readonly { title: string; value: number }[], valueLabel: string, unit = "week"): string {
  if (columns.length === 0) return `No ${valueLabel} to show.`;
  const total = columns.reduce((sum, c) => sum + c.value, 0);
  const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  if (total === 0) return `${plural(columns.length, unit)}, no ${valueLabel} yet.`;
  const peak = columns.reduce((best, c) => (c.value > best.value ? c : best), columns[0]!);
  const last = columns[columns.length - 1]!;
  return `${plural(columns.length, unit)}, ${total.toLocaleString("en-US")} ${valueLabel} in all. Most: ${peak.title} (${peak.value}). Latest: ${last.title} (${last.value}).`;
}
