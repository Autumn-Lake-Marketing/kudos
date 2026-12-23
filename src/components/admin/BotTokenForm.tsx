"use client";

import { useActionState, useRef, useState } from "react";
import type { TokenActionResult } from "@/app/admin/settings/coach/actions";

/**
 * Admin > Settings > Kudos Coach: "Make a token". The new token comes back from the server action
 * once and is shown here only (never in the URL, never stored in the browser); leaving or reloading
 * the page forgets it.
 */
export function BotTokenForm({
  action,
  scopes,
}: {
  action: (prev: TokenActionResult, formData: FormData) => Promise<TokenActionResult>;
  scopes: { id: string; label: string; help: string }[];
}) {
  // A submit before the page is interactive still posts to the server action (never a GET); its
  // answer is shown the same way.
  const [early, formAction] = useActionState(action, null);
  const [own, setResult] = useState<TokenActionResult>(null);
  const result = own ?? early;
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const running = useRef(false);

  async function submit(form: HTMLFormElement) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setCopied(false);
    try {
      const next = await action(null, new FormData(form));
      setResult(next);
      if (next?.ok) form.reset();
    } catch {
      setResult({ ok: false, message: "Something went wrong. Reload the page to check whether the token was made, then try again." });
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          event.preventDefault();
          void submit(event.currentTarget);
        }}
      >
        <label className="field">
          <span>Bot name</span>
          <input name="name" required maxLength={60} placeholder="Kudos Coach" autoComplete="off" />
        </label>
        <fieldset className="field">
          <legend>What it may do</legend>
          {scopes.map((s) => (
            <label key={s.id} className="check">
              <input type="checkbox" name="scopes" value={s.id} defaultChecked /> {s.label}
              <span className="muted small"> · {s.help}</span>
            </label>
          ))}
        </fieldset>
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={pending}>
            {pending ? "Working…" : "Make a token"}
          </button>
          {result && !result.token ? (
            <span className={result.ok ? "result ok" : "result error"} role="status">
              {result.message}
            </span>
          ) : null}
        </div>
      </form>
      {result?.ok && result.token ? (
        <div className="notice success token-once" role="status">
          <p>
            <strong>{result.message}</strong> Copy it now and put it in the bot&apos;s settings. You won&apos;t see this again.
          </p>
          <label className="field">
            <span>Token</span>
            <input className="token-value" readOnly value={result.token} onFocus={(e) => e.currentTarget.select()} spellCheck={false} autoComplete="off" />
          </label>
          <button type="button" className="button secondary small" onClick={() => void copy(result.token!)}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
