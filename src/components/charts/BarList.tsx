export interface BarRow {
  key: string;
  label: string;
  icon?: string;
  value: number;
}

/** Horizontal bars, one hue, value at the tip. Compares magnitudes across categories. */
export function BarList({ rows, valueLabel }: { rows: BarRow[]; valueLabel: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="bar-list">
      {rows.map((r) => (
        <li key={r.key} className="bar-row" title={`${r.label}: ${r.value} ${valueLabel}`}>
          <span className="bar-label">
            {r.icon ? <span aria-hidden="true">{r.icon} </span> : null}
            {r.label}
          </span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(r.value / max) * 100}%` }} />
            <span className="bar-value">{r.value}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
