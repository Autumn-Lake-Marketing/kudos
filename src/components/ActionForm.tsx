"use client";

import { startTransition, useActionState } from "react";
import type { ActionResult } from "@/app/admin/actions";

export function ActionForm({
  action,
  submitLabel,
  children,
  className,
  variant = "primary",
}: {
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  submitLabel: string;
  children?: React.ReactNode;
  className?: string;
  variant?: "primary" | "secondary";
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form
      action={formAction}
      className={className}
      onSubmit={(event) => {
        // Submit through a transition instead of the default form action so React doesn't
        // reset the fields: admins keep seeing the date or values they just used.
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => formAction(formData));
      }}
    >
      {children}
      <div className="form-actions">
        <button type="submit" className={`button ${variant}`} disabled={pending}>
          {pending ? "Working…" : submitLabel}
        </button>
        {state ? (
          <span className={state.ok ? "result ok" : "result error"} role="status">
            {state.message}
          </span>
        ) : null}
      </div>
      {state?.details?.length ? (
        <ul className="result-details">
          {state.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      ) : null}
      {state?.preview ? (
        <figure className="slack-preview">
          <figcaption className="muted small">What was posted in Slack</figcaption>
          <pre>{state.preview}</pre>
        </figure>
      ) : null}
    </form>
  );
}
