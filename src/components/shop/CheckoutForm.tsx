"use client";

import { useActionState } from "react";

export type CheckoutResult = { ok: false; message: string } | null;

/** The checkout's submit: shows the refusal (e.g. not enough points) inline; success redirects. */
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
  return (
    <form action={formAction} className="checkout-form">
      {children}
      {state && !state.ok ? (
        <p className="result error checkout-error" role="alert">
          {state.message}
        </p>
      ) : null}
      <button type="submit" className="button primary wide checkout-submit" disabled={disabled || pending}>
        {pending ? "Placing your request…" : submitLabel}
      </button>
    </form>
  );
}
