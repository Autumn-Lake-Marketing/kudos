"use client";

import Script from "next/script";
import { useActionState, useEffect, useRef, useState } from "react";
import type { QrFormResult } from "@/app/q/[token]/actions";
import type { QrMode } from "@/lib/domain/types";
import { HONEYPOT_FIELD } from "@/lib/qr/limits";
import { MAX_QR_EMAIL, MAX_QR_MESSAGE, MAX_QR_NAME, MAX_QR_ORG, MAX_QR_RECIPIENTS } from "@/lib/qr/text";
import { TURNSTILE_SCRIPT_URL } from "@/lib/qr/turnstile";

type Pick = { id: string; displayName: string; avatarUrl?: string | null };

/**
 * The QR form: who (chips for a small scope, otherwise a name search that asks the server for at
 * most 8 matches once 2 letters are typed), the message, and for visitors their name, optional
 * organization and optional email. A hidden field bots fill, the signed form token, and the
 * Turnstile widget when it's set up go with it. After a send, the thank-you replaces the form.
 */
export function QrForm({
  action,
  token,
  mode,
  formToken,
  chips,
  turnstileSiteKey,
}: {
  action: (prev: QrFormResult, formData: FormData) => Promise<QrFormResult>;
  token: string;
  mode: QrMode;
  formToken: string;
  chips: Pick[] | null;
  turnstileSiteKey: string | null;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [picked, setPicked] = useState<Pick[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Pick[]>([]);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  // Kept in state so a refused send doesn't clear what they typed.
  const [visitor, setVisitor] = useState({ name: "", org: "", email: "" });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (chips) return;
    if (timer.current) clearTimeout(timer.current);
    const q = query.trim();
    if (q.length < 2) return;
    const controller = new AbortController();
    timer.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/qr/${encodeURIComponent(token)}/people`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ q, formToken }),
          credentials: "same-origin",
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as { people?: Pick[]; error?: string };
        setResults(res.ok ? (data.people ?? []) : []);
        setSearchNote(res.ok ? ((data.people ?? []).length === 0 ? "No one by that name here." : null) : (data.error ?? "Search isn't working right now."));
      } catch (error) {
        if ((error as Error).name !== "AbortError") setSearchNote("Search isn't working right now.");
      }
    }, 300);
    return () => controller.abort();
  }, [query, token, chips, formToken]);

  // A Turnstile token works once: after a refused send the widget asks again.
  useEffect(() => {
    if (state && !state.ok) (window as { turnstile?: { reset: () => void } }).turnstile?.reset();
  }, [state]);

  if (state?.ok) {
    return (
      <div className="qr-done" role="status">
        <p className="qr-done-title">{state.message}</p>
        <a className="qr-button secondary" href={`/q/${encodeURIComponent(token)}`}>
          Recognize someone else
        </a>
      </div>
    );
  }

  const full = picked.length >= MAX_QR_RECIPIENTS;
  const toggle = (p: Pick) => setPicked((now) => (now.some((x) => x.id === p.id) ? now.filter((x) => x.id !== p.id) : now.length >= MAX_QR_RECIPIENTS ? now : [...now, p]));

  return (
    <form action={formAction} className="qr-form">
      <input type="hidden" name="formToken" value={formToken} />
      {/* A field people never see or reach; bots fill it in. */}
      <div className="qr-hp" aria-hidden="true">
        <label>
          Leave this empty
          <input type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>

      <fieldset className="qr-field">
        <legend>Who are you recognizing?</legend>
        {picked.map((p) => (
          <input key={p.id} type="hidden" name="recipientIds" value={p.id} />
        ))}
        {chips ? (
          <div className="qr-chips" role="group" aria-label="People">
            {chips.map((p) => {
              const on = picked.some((x) => x.id === p.id);
              return (
                <button key={p.id} type="button" className={`qr-chip${on ? " on" : ""}`} aria-pressed={on} disabled={!on && full} onClick={() => toggle(p)}>
                  {p.displayName}
                </button>
              );
            })}
          </div>
        ) : (
          <>
            {picked.length > 0 ? (
              <ul className="qr-picked" aria-label="Picked">
                {picked.map((p) => (
                  <li key={p.id}>
                    <span>{p.displayName}</span>
                    <button type="button" className="qr-remove" aria-label={`Remove ${p.displayName}`} onClick={() => toggle(p)}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {full ? (
              <p className="qr-hint">That&apos;s the most for one note ({MAX_QR_RECIPIENTS}).</p>
            ) : (
              <label className="qr-search">
                <span className="visually-hidden">Search by name</span>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    if (e.target.value.trim().length < 2) {
                      setResults([]);
                      setSearchNote(null);
                    }
                  }}
                  placeholder="Type a name (2 letters or more)"
                  autoComplete="off"
                  maxLength={60}
                  aria-describedby="qr-search-note"
                />
              </label>
            )}
            {results.length > 0 && !full ? (
              <ul className="qr-results" aria-label="Matches">
                {results.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="qr-result"
                      disabled={picked.some((x) => x.id === p.id)}
                      onClick={() => {
                        toggle(p);
                        setQuery("");
                        setResults([]);
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- a teammate's Slack avatar (internal codes only) */}
                      {p.avatarUrl ? <img src={p.avatarUrl} alt="" className="qr-avatar" referrerPolicy="no-referrer" /> : null}
                      {p.displayName}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <p id="qr-search-note" className="qr-hint" aria-live="polite">
              {searchNote ?? ""}
            </p>
          </>
        )}
        {state?.field === "recipients" ? <p className="qr-error">{state.message}</p> : null}
      </fieldset>

      <label className="qr-field">
        <span>What did they do?</span>
        <textarea name="message" required maxLength={MAX_QR_MESSAGE} rows={5} value={message} onChange={(e) => setMessage(e.target.value)} />
        <span className="qr-hint">
          {message.length.toLocaleString("en-US")} / {MAX_QR_MESSAGE.toLocaleString("en-US")}
        </span>
      </label>

      {mode === "external" ? (
        <>
          <label className="qr-field">
            <span>Your name</span>
            <input name="name" required maxLength={MAX_QR_NAME} autoComplete="name" value={visitor.name} onChange={(e) => setVisitor({ ...visitor, name: e.target.value })} />
          </label>
          <label className="qr-field">
            <span>Organization (optional)</span>
            <input name="org" maxLength={MAX_QR_ORG} autoComplete="organization" value={visitor.org} onChange={(e) => setVisitor({ ...visitor, org: e.target.value })} />
          </label>
          <label className="qr-field">
            <span>Email (optional; only our admins see it, in case they want to thank you)</span>
            <input name="email" type="email" maxLength={MAX_QR_EMAIL} autoComplete="email" value={visitor.email} onChange={(e) => setVisitor({ ...visitor, email: e.target.value })} />
          </label>
          {turnstileSiteKey ? (
            <>
              <Script src={TURNSTILE_SCRIPT_URL} strategy="afterInteractive" />
              <div className="cf-turnstile" data-sitekey={turnstileSiteKey} data-action="qr-submit" />
            </>
          ) : null}
        </>
      ) : null}

      {state && !state.ok && state.field !== "recipients" ? (
        <p className="qr-error" role="alert">
          {state.message}
        </p>
      ) : null}
      <button type="submit" className="qr-button" disabled={pending || picked.length === 0}>
        {pending ? "Sending…" : mode === "external" ? "Send" : "Send kudos"}
      </button>
      {mode === "external" ? <p className="qr-hint">Notes are shared with the team after a quick review.</p> : null}
    </form>
  );
}
