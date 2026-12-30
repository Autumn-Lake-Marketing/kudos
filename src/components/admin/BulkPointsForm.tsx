"use client";

import { useMemo, useRef, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { ACTION_FAILED_MESSAGE } from "@/components/ActionForm";
import { PointsField } from "@/components/PointsField";
import { bulkPreview, parseBulkAmount } from "@/lib/points/bulk";

/** "Confirm" ignores presses this soon after "Review" (the same double click). */
const CONFIRM_DELAY_MS = 400;

export interface BulkPerson {
  id: string;
  name: string;
  /** Shown to help search (never sent). */
  email: string | null;
  /** Points they can spend now, so taking points away can warn before the database refuses. */
  available: number;
}

/**
 * Admin > Points > Give points: pick people (search, select all), one amount and one reason,
 * review the total, then confirm. One server action writes everyone's entry, all or nothing.
 */
export function BulkPointsForm({
  people,
  action,
  requestKey,
  superAdmin = false,
  presets = [],
  dollarsPerPoint = 0,
}: {
  people: BulkPerson[];
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  /** One-time key made when the page renders; a new one after each success (one form, one set of entries). */
  requestKey: string;
  /**
   * An owner or super admin (canManageGiving(); the only people this form is shown to): any
   * amount, + or −, and a dollar caption. Anyone else would get the presets only, points only.
   */
  superAdmin?: boolean;
  /** The company's preset amounts (chips). */
  presets?: readonly number[];
  /** The point value (a super admin's dollar caption). */
  dollarsPerPoint?: number;
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [amountText, setAmountText] = useState("");
  const [reason, setReason] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult>(null);
  const [key, setKey] = useState(requestKey);
  const running = useRef(false);
  /** When "Review" was pressed: a double click on it mustn't land on "Confirm". */
  const reviewedAt = useRef(0);

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => new Set(people.filter((p) => !q || p.name.toLowerCase().includes(q) || p.email?.toLowerCase().includes(q)).map((p) => p.id)), [people, q]);
  const amount = parseBulkAmount(amountText);
  const reasonOk = reason.trim().length >= 3 && reason.trim().length <= 500;
  const short = amount !== null && amount < 0 ? people.filter((p) => picked.has(p.id) && p.available + amount < 0) : [];
  const ready = picked.size > 0 && amount !== null && reasonOk && short.length === 0;
  const allShownPicked = matches.size > 0 && [...matches].every((id) => picked.has(id));

  function toggle(id: string, on: boolean) {
    setReviewing(false);
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function pickShown(on: boolean) {
    setReviewing(false);
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of matches) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function submit(form: HTMLFormElement) {
    if (running.current || !ready) return;
    running.current = true;
    setPending(true);
    try {
      const answer = await action(null, new FormData(form));
      setResult(answer);
      if (answer?.ok) {
        setKey(crypto.randomUUID());
        setPicked(new Set());
        setAmountText("");
        setReason("");
        setQuery("");
      }
    } catch {
      setResult({ ok: false, message: ACTION_FAILED_MESSAGE });
    } finally {
      running.current = false;
      setPending(false);
      setReviewing(false);
    }
  }

  return (
    <form
      className="bulk-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (reviewing) {
          if (event.timeStamp - reviewedAt.current > CONFIRM_DELAY_MS) void submit(event.currentTarget);
        } else if (ready) {
          reviewedAt.current = event.timeStamp;
          setReviewing(true);
        }
      }}
    >
      <input type="hidden" name="requestKey" value={key} />
      <fieldset className="bulk-people">
        <legend>1. Who</legend>
        <div className="bulk-tools">
          <label className="field grow">
            <span>Search</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or email" aria-controls="bulk-list" />
          </label>
          <button type="button" className="button secondary small" onClick={() => pickShown(!allShownPicked)} disabled={matches.size === 0}>
            {allShownPicked ? "Clear shown" : q ? `Select all ${matches.size} shown` : "Select everyone"}
          </button>
        </div>
        <p className="muted small" aria-live="polite">
          {picked.size === 0 ? "Nobody picked yet." : `${picked.size} picked.`}
        </p>
        <ul id="bulk-list" className="bulk-list">
          {people.map((p) => (
            // Hidden by the search, not removed, so someone picked earlier stays picked.
            <li key={p.id} hidden={!matches.has(p.id)}>
              <label className="check">
                <input type="checkbox" name="personId" value={p.id} checked={picked.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />{" "}
                {p.name} <span className="muted small">· {p.available.toLocaleString("en-US")} pts</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="bulk-what">
        <legend>2. How many, and why</legend>
        <PointsField
          name="amount"
          label={superAdmin ? "Points each (+ or −)" : "Points each"}
          value={amountText}
          onChange={(value) => {
            setReviewing(false);
            setAmountText(value);
          }}
          presets={presets}
          superAdmin={superAdmin}
          people={picked.size}
          dollarsPerPoint={dollarsPerPoint}
          signed
          placeholder="e.g. 25 or -10"
        />
        <label className="field grow">
          <span>Reason (kept with every entry)</span>
          <input
            name="reason"
            required
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(e) => {
              setReviewing(false);
              setReason(e.target.value);
            }}
            placeholder="e.g. Launch week thank-you"
          />
        </label>
      </fieldset>

      <div className="bulk-review" aria-live="polite">
        {amountText && amount === null ? <p className="result error">Enter a whole number other than 0, like 25 or -10.</p> : null}
        {short.length > 0 ? (
          <p className="result error">
            That would take {short.map((p) => `${p.name} (${p.available} available)`).join(", ")} below zero. Unpick them or use a smaller number.
          </p>
        ) : null}
        {amount !== null && picked.size > 0 ? <p className="bulk-preview">{bulkPreview(amount, picked.size)}</p> : null}
        <div className="form-actions">
          {reviewing ? (
            <>
              <button type="submit" className="button primary" disabled={pending}>
                {pending ? "Working…" : "Confirm"}
              </button>
              <button type="button" className="button secondary" onClick={() => setReviewing(false)} disabled={pending}>
                Back
              </button>
            </>
          ) : (
            <button type="submit" className="button primary" disabled={!ready}>
              Review
            </button>
          )}
          {result ? (
            <span className={result.ok ? "result ok" : "result error"} role="status">
              {result.message}
            </span>
          ) : null}
        </div>
        {reviewing ? <p className="muted small">One ledger entry each. If anyone can&apos;t take it, nothing is changed for anyone.</p> : null}
      </div>
    </form>
  );
}
