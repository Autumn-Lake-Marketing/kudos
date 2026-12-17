export function Meter({ label, rate, detail }: { label: string; rate: number; detail: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, rate)) * 100);
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <strong>{pct}%</strong>
      </div>
      <div className="meter-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
        <div className="meter-fill" style={{ width: `${pct}%` }} />
      </div>
      <p className="muted small">{detail}</p>
    </div>
  );
}
