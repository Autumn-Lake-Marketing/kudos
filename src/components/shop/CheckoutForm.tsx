"use client";

import { useActionState, useRef, useState } from "react";
import { amountHint, amountInputValue, amountLabel, amountOverBalance, maxClaim, maxClaimHint, parseAmount, pointsForAmount, rangeDollars, shortOfMinText } from "@/lib/points/amounts";

export type CheckoutResult = { ok: boolean; message: string } | null;

const NOT_SENT = Symbol("not sent");

/** An any-amount gift card: the range, the point value and what they have to spend. */
export interface AmountChoice {
  minCents: number;
  maxCents: number;
  dollarsPerPoint: number;
  available: number;
}

/** What a typed amount costs, or why it can't be used (shown as they type). */
function priceAmount(text: string, choice: AmountChoice): { cents: number; points: number; left: number } | { problem: string } | null {
  if (!text.trim()) return null;
  const cents = parseAmount(text);
  if (cents === null) return { problem: "Enter dollars and cents, like 25 or 12.50." };
  if (cents < choice.minCents || cents > choice.maxCents) return { problem: `Enter an amount from ${rangeDollars(choice.minCents)} to ${rangeDollars(choice.maxCents)}.` };
  const points = pointsForAmount(cents, choice.dollarsPerPoint);
  if (points === null) return { problem: "This gift card can't be priced yet (no point value is set). Ask an admin." };
  // Over what their points cover: name the most they can claim (the server says the same).
  const over = amountOverBalance(choice, cents, choice.available, choice.dollarsPerPoint);
  if (over) return { problem: over };
  const left = choice.available - points;
  if (left < 0) return { problem: `That's ${points.toLocaleString("en-US")} points; you have ${choice.available.toLocaleString("en-US")}.` };
  return { cents, points, left };
}

/** The amount step: live cost and balance, then a confirm step before the request is placed. */
function AmountStep({ choice, busy, disabled }: { choice: AmountChoice; busy: boolean; disabled: boolean }) {
  const [text, setText] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const price = priceAmount(text, choice);
  const ok = price !== null && !("problem" in price);
  // The most their points cover (null: no point value set yet, or they can't redeem at all).
  const claim = disabled ? null : maxClaim(choice, choice.available, choice.dollarsPerPoint);
  const short = claim !== null && !claim.ok;
  if (confirmed && ok) {
    return (
      <div className="amount-confirm">
        <input type="hidden" name="amount" value={(price.cents / 100).toFixed(2)} />
        <p className="amount-summary" role="status">
          You&apos;ll spend <strong>{price.points.toLocaleString("en-US")} points</strong> on a {amountLabel(price.cents)} gift card, and have{" "}
          <strong>{price.left.toLocaleString("en-US")}</strong> left.
        </p>
        <div className="form-actions">
          <button type="submit" className="button primary wide checkout-submit" disabled={disabled || busy} aria-disabled={disabled || busy}>
            {busy ? "Placing your request…" : `Place request for ${price.points.toLocaleString("en-US")} points`}
          </button>
          <button type="button" className="button ghost" onClick={() => setConfirmed(false)} disabled={busy}>
            Change amount
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="amount-step">
      <label className="field">
        <span>Gift card amount (USD)</span>
        {/* Not named: Enter here can't place it before the review step (only the confirm step sends the amount). */}
        <input
          type="number"
          inputMode="decimal"
          step="0.01"
          min={amountInputValue(choice.minCents)}
          max={claim?.ok ? amountInputValue(claim.maxCents) : amountInputValue(choice.maxCents)}
          autoComplete="off"
          disabled={short}
          placeholder={`${amountLabel(choice.minCents)} to ${amountLabel(choice.maxCents)}`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (ok && !disabled) setConfirmed(true);
          }}
          aria-describedby="amount-max amount-hint amount-cost"
          required
        />
      </label>
      <p id="amount-max" className={short ? "result error claim-max" : "claim-max"}>
        {claim === null ? null : claim.ok ? maxClaimHint(choice, claim) : shortOfMinText(claim.pointsNeeded)}
      </p>
      <p id="amount-hint" className="muted small">
        {amountHint(choice, choice.dollarsPerPoint)}
      </p>
      <p id="amount-cost" className={price && "problem" in price ? "result error" : "amount-cost"} aria-live="polite">
        {price === null
          ? `You have ${choice.available.toLocaleString("en-US")} points to spend.`
          : "problem" in price
            ? price.problem
            : `${price.points.toLocaleString("en-US")} points · ${price.left.toLocaleString("en-US")} left after`}
      </p>
      <button type="button" className="button primary wide" disabled={disabled || short || !ok} onClick={() => setConfirmed(true)}>
        Review
      </button>
    </div>
  );
}

/**
 * The checkout's submit: shows the refusal (e.g. not enough points) inline; success redirects.
 * With `amount` (an any-amount gift card) they type the amount first, see its cost and what's left
 * as they type, then confirm it ("You'll spend N points, M left") before it's placed. The server
 * prices it again; what this shows is never sent as the cost.
 *
 * Sent once: the button is disabled from the first click until an answer comes back, and a
 * second submit meanwhile (double click, Enter twice) is ignored. Before the page is interactive
 * the form still posts to the server action; then the page's one-time key (and the database's
 * one-minute duplicate check) keeps a repeat from making a second redemption.
 */
export function CheckoutForm({
  action,
  submitLabel,
  disabled = false,
  amount,
  children,
}: {
  action: (prev: CheckoutResult, formData: FormData) => Promise<CheckoutResult>;
  submitLabel: string;
  disabled?: boolean;
  amount?: AmountChoice;
  children?: React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  // The result showing when it was last sent: until a new result comes back (a refusal; success
  // navigates away) it counts as sending. The ref answers a second click before React re-renders.
  const sentFor = useRef<CheckoutResult | typeof NOT_SENT>(NOT_SENT);
  const [sentWith, setSentWith] = useState<CheckoutResult | typeof NOT_SENT>(NOT_SENT);

  const busy = pending || sentWith === state;
  return (
    <form
      action={formAction}
      className="checkout-form"
      onSubmit={(event) => {
        if (sentFor.current === state) {
          event.preventDefault();
          return;
        }
        sentFor.current = state;
        setSentWith(state);
      }}
    >
      {children}
      {state && !state.ok ? (
        <p className="result error checkout-error" role="alert">
          {state.message}
        </p>
      ) : null}
      {amount ? (
        <AmountStep choice={amount} busy={busy} disabled={disabled} />
      ) : (
        <button type="submit" className="button primary wide checkout-submit" disabled={disabled || busy} aria-disabled={disabled || busy}>
          {busy ? "Placing your request…" : submitLabel}
        </button>
      )}
    </form>
  );
}
