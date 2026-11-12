"use client";

import { useActionState, useRef, useState } from "react";

export type CheckoutResult = { ok: false; message: string } | null;

const NOT_SENT = Symbol("not sent");

/**
 * The checkout's submit: shows the refusal (e.g. not enough points) inline; success redirects.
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
  children,
}: {
  action: (prev: CheckoutResult, formData: FormData) => Promise<CheckoutResult>;
  submitLabel: string;
  disabled?: boolean;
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
      <button type="submit" className="button primary wide checkout-submit" disabled={disabled || busy} aria-disabled={disabled || busy}>
        {busy ? "Placing your request…" : submitLabel}
      </button>
    </form>
  );
}
