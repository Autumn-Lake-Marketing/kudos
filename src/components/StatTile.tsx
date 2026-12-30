import { RollingNumber } from "./RollingNumber";

/** One headline number with its label; the number rolls in (RollingNumber), other text just shows. */
export function StatTile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="stat-tile">
      <p className="stat-label">{label}</p>
      <p className="stat-value">
        <RollingNumber text={value} />
      </p>
      {note ? <p className="stat-note">{note}</p> : null}
    </div>
  );
}
