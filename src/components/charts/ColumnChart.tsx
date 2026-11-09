"use client";

import { useState } from "react";

export interface Column {
  key: string;
  label: string;
  /** Longer label for the tooltip and table, e.g. "Week of Nov 8". */
  title: string;
  value: number;
}

const HEIGHT = 200;
const PAD = { top: 24, right: 8, bottom: 28, left: 32 };
const BAR_MAX = 24;

function niceMax(max: number): number {
  if (max <= 5) return 5;
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  return Math.ceil(max / step) * step;
}

/** Single-series column chart (kudos per week) with a per-column hover/focus tooltip. */
export function ColumnChart({ columns, valueLabel, width = 640 }: { columns: Column[]; valueLabel: string; width?: number }) {
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...columns.map((c) => c.value)));
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, columns.length);
  const barW = Math.min(BAR_MAX, band * 0.6);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  const peak = columns.reduce((best, c, i) => (c.value > (columns[best]?.value ?? -1) ? i : best), 0);
  const last = columns.length - 1;
  const hovered = active === null ? null : columns[active];

  return (
    <div className="chart" onPointerLeave={() => setActive(null)}>
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} role="group" aria-label={`${valueLabel} by week`} className="chart-svg">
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
          const labelled = i === peak || i === last;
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
              {/* Hit target: the whole band, taller than the mark. */}
              <rect x={PAD.left + band * i} y={PAD.top} width={band} height={plotH} fill="transparent" />
              {path ? <path d={path} className="col-mark" /> : null}
              {labelled && c.value > 0 ? (
                <text x={x + barW / 2} y={top - 6} textAnchor="middle" className="value-label">
                  {c.value}
                </text>
              ) : null}
              <text x={x + barW / 2} y={HEIGHT - 8} textAnchor="middle" className="tick">
                {c.label}
              </text>
            </g>
          );
        })}
      </svg>
      {hovered ? (
        <div
          className="chart-tooltip"
          style={{ left: `${((PAD.left + band * (active ?? 0) + band / 2) / width) * 100}%` }}
          role="status"
        >
          <strong>{hovered.value}</strong> <span>{valueLabel}</span>
          <span className="muted small">{hovered.title}</span>
        </div>
      ) : null}
    </div>
  );
}
