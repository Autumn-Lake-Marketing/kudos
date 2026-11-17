"use client";

import { useActionState, useRef, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";

/** "Something went wrong" for an action that threw (its message may not be meant for people). */
export const ACTION_FAILED_MESSAGE = "Something went wrong. Reload the page to check whether it saved, then try again.";

/** Next signals redirect() from a server action with an error whose digest starts with NEXT_REDIRECT. */
function isRedirect(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

/**
 * An admin form for a server action, showing "Working…" while it runs and its result after.
 *
 * The result and the pending state live here, not in useActionState's transition: after an
 * action that calls revalidatePath(), Next refreshes the page in that same transition, so a slow
 * or stuck refresh used to leave the button on "Working…" with no message even though the write
 * had saved. Now the button resets and the message shows as soon as the action answers; the page
 * refresh carries on by itself.
 */
export function ActionForm({
  action,
  submitLabel,
  children,
  className,
  variant = "primary",
  resetOnSuccess = false,
  id,
  requestKey,
  confirmText,
  confirmByField,
}: {
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  submitLabel: string;
  children?: React.ReactNode;
  className?: string;
  variant?: "primary" | "secondary";
  /** Clear the fields after a success (e.g. a points adjustment, so it isn't sent twice). */
  resetOnSuccess?: boolean;
  /** For fields outside the form that belong to it (`form="…"`), e.g. the gift card catalog picker. */
  id?: string;
  /**
   * A one-time key (made on the server when the page renders), sent as `requestKey` so the same
   * submission twice is written once. A new one is made after each success.
   */
  requestKey?: string;
  /** Asks first ("OK" / "Cancel"); Cancel sends nothing. For changes like who is a super admin. */
  confirmText?: string;
  /**
   * Like confirmText, but the question depends on what was picked: the text for the value of
   * field `name` (e.g. the role chosen in a select). A value without a text (e.g. the one already
   * saved) sends without asking.
   */
  confirmByField?: { name: string; texts: Record<string, string> };
}) {
  // Only for a submit before the page is interactive: the form still posts to the server action
  // (never a GET that would put the fields, e.g. a gift card code, in the URL).
  const [, formAction] = useActionState(action, null);
  const [state, setState] = useState<ActionResult>(null);
  const [pending, setPending] = useState(false);
  const [key, setKey] = useState(requestKey);
  const running = useRef(false);

  async function submit(form: HTMLFormElement) {
    if (running.current) return;
    const picked = confirmByField ? String(new FormData(form).get(confirmByField.name) ?? "") : "";
    const question = confirmText ?? (confirmByField && Object.hasOwn(confirmByField.texts, picked) ? confirmByField.texts[picked] : undefined);
    if (question && !window.confirm(question)) return;
    running.current = true;
    setPending(true);
    try {
      const result = await action(state, new FormData(form));
      setState(result);
      if (result?.ok && resetOnSuccess) form.reset();
      if (result?.ok && requestKey) setKey(crypto.randomUUID());
    } catch (error) {
      // A redirect is Next opening another page (e.g. a new prize), not a failure.
      if (!isRedirect(error)) setState({ ok: false, message: ACTION_FAILED_MESSAGE });
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return (
    <form
      id={id}
      action={formAction}
      className={className}
      onSubmit={(event) => {
        // Our own submit instead of the form action, so React doesn't reset the fields (admins
        // keep seeing the date or values they just used) and the result isn't tied to the refresh.
        event.preventDefault();
        void submit(event.currentTarget);
      }}
    >
      {key ? <input type="hidden" name="requestKey" value={key} /> : null}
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
