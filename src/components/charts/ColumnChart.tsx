"use client";

import { useEffect, useId, useRef, useState } from "react";
import { axisLabels, chartSummary, labelWidth } from "@/lib/analytics/axis";

export interface Column {
  key: string;
  /** Short axis label, e.g. "Nov 8". */
  label: string;
  /** Set on the first column of a month ("Sep"): long ranges label months instead of weeks. */
  group?: string | null;
  /** Longer label for the tooltip and table, e.g. "Week of Nov 8". */
  title: string;
  value: number;
}

const HEIGHT = 200;
const PAD = { top: 24, right: 8, bottom: 28, left: 32 };
const BAR_MAX = 24;
const MIN_WIDTH = 240;

function niceMax(max: number): number {
  if (max <= 5) return 5;
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  return Math.ceil(max / step) * step;
}

/**
 * Single-series column chart (kudos per week) with a per-column hover/focus tooltip. It draws at
 * its real on-screen width (measured), so labels stay readable on a phone and the axis shows
 * only as many as fit without touching (see axisLabels()).
 */
export function ColumnChart({
  columns,
  valueLabel,
  width: initialWidth = 640,
  unit = "week",
}: {
  columns: Column[];
  valueLabel: string;
  /** Width to draw at before the real one is measured (server render). */
  width?: number;
  /** What one column is, for the screen-reader summary. */
  unit?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(initialWidth);
  const wrap = useRef<HTMLDivElement>(null);
  const summaryId = useId();

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      if (w > 0) setWidth(Math.max(MIN_WIDTH, w));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const max = niceMax(Math.max(0, ...columns.map((c) => c.value)));
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, columns.length);
  const barW = Math.max(2, Math.min(BAR_MAX, band * 0.6));
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  const peak = columns.reduce((best, c, i) => (c.value > (columns[best]?.value ?? -1) ? i : best), 0);
  const last = columns.length - 1;
  // The latest value gets a label too, unless it would run into the peak's.
  const lastLabelled =
    last !== peak && Math.abs(last - peak) * band >= (labelWidth(String(columns[peak]?.value ?? "")) + labelWidth(String(columns[last]?.value ?? ""))) / 2 + 4;
  const labels = new Map(axisLabels(columns, plotW).map((l) => [l.index, l]));
  const hovered = active === null ? null : columns[active];

  return (
    <div className="chart" ref={wrap} onPointerLeave={() => setActive(null)}>
      <p id={summaryId} className="visually-hidden">
        {chartSummary(columns, valueLabel, unit)}
      </p>
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="group"
        aria-label={`${valueLabel} by ${unit}`}
        aria-describedby={summaryId}
        className="chart-svg"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? "axis-line" : "grid-line"} />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">
              {Math.round(t)}
            </text>
          </g>
        ))}
        {columns.map((c, i) => {
          const x = PAD.left + band * i + (band - barW) / 2;
          const top = y(c.value);
          const h = PAD.top + plotH - top;
          const r = Math.min(4, h, barW / 2);
          // Rounded data-end (top), square at the baseline.
          const path =
            h <= 0
              ? ""
              : `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`;
          const valueShown = (i === peak || (i === last && lastLabelled)) && c.value > 0;
          const axis = labels.get(i);
          return (
            <g
              key={c.key}
              tabIndex={0}
              role="img"
              aria-label={`${c.title}: ${c.value} ${valueLabel}`}
              onPointerEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className={active === i ? "col active" : "col"}
            >
              <title>{`${c.title}: ${c.value} ${valueLabel}`}</title>
              {/* Hit target: the whole band, taller than the mark. */}
              <rect x={PAD.left + band * i} y={PAD.top} width={band} height={plotH} fill="transparent" />
              {path ? <path d={path} className="col-mark" /> : null}
              {valueShown ? (
                <text x={x + barW / 2} y={top - 6} textAnchor="middle" className="value-label">
                  {c.value}
                </text>
              ) : null}
              {axis ? (
                <text
                  x={axis.anchor === "start" ? PAD.left + band * i : x + barW / 2}
                  y={HEIGHT - 8}
                  textAnchor={axis.anchor}
                  className="tick"
                  aria-hidden="true"
                >
                  {axis.text}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {hovered ? (
        <div
          className="chart-tooltip"
          // Kept off the edges so it never pushes the page sideways on a phone.
          style={{ left: `clamp(4.5rem, ${((PAD.left + band * (active ?? 0) + band / 2) / width) * 100}%, calc(100% - 4.5rem))` }}
          role="status"
        >
          <strong>{hovered.value}</strong> <span>{valueLabel}</span>
          <span className="muted small">{hovered.title}</span>
        </div>
      ) : null}
    </div>
  );
}
