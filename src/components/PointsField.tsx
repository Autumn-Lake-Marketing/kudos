"use client";

import { pointsFieldCaption } from "@/lib/points/entry";

/**
 * One points field for the web (the Slack form's rules): preset chips for everyone, and a number
 * box only for a super admin (typing any amount is theirs alone). The caption under it shows
 * dollars only for a super admin; everyone else sees points only. It's a convenience: the server
 * action checks the amount again (parseTypedPoints() / checkGive(), parseBulkAmount()).
 *
 * First used by Admin → Points → Give points (BulkPointsForm). There is no web give-kudos form yet.
 */
export function PointsField({
  name,
  label,
  value,
  onChange,
  presets,
  superAdmin,
  people,
  dollarsPerPoint,
  signed = false,
  placeholder,
}: {
  name: string;
  label: string;
  /** What's in the field, as typed ("25", "-10", ""). */
  value: string;
  onChange: (value: string) => void;
  /** The company's preset amounts (0s are left out). */
  presets: readonly number[];
  /** A super admin (their counted role, from the server): the number box and dollars. */
  superAdmin: boolean;
  /** How many people it's for (the caption's "3 people × …"). */
  people: number;
  /** settings.dollarsPerPoint (only shown to a super admin). */
  dollarsPerPoint: number;
  /** "+ or −" amounts (taking points away), super admins only. */
  signed?: boolean;
  placeholder?: string;
}) {
  const chips = [...new Set(presets.filter((n) => Number.isSafeInteger(n) && n > 0))].sort((a, b) => a - b);
  const text = value.trim().replace(/^\+/, "");
  const amount = /^-?\d{1,7}$/.test(text) ? Number(text) : null;
  const caption = pointsFieldCaption({ amount, people, showDollars: superAdmin, dollarsPerPoint });
  return (
    <div className="field points-field">
      <span id={`${name}-label`}>{label}</span>
      {chips.length > 0 ? (
        <div className="points-chips" role="group" aria-labelledby={`${name}-label`}>
          {chips.map((n) => (
            <button key={n} type="button" className="button secondary small" aria-pressed={amount === n} onClick={() => onChange(String(n))}>
              +{n.toLocaleString("en-US")}
            </button>
          ))}
        </div>
      ) : null}
      {superAdmin ? (
        <input
          name={name}
          required
          inputMode="numeric"
          pattern={signed ? "[\\+\\-]?[0-9]+" : "[\\+]?[0-9]+"}
          aria-labelledby={`${name}-label`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
      ) : (
        <input type="hidden" name={name} value={value} />
      )}
      {caption ? (
        <p className="muted small points-caption" aria-live="polite">
          {caption}
        </p>
      ) : null}
    </div>
  );
}
