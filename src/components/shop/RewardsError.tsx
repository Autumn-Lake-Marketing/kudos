"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";

/**
 * What the store's pages show when something they read failed (src/app/{rewards,prizes,redemptions}/error.tsx):
 * plain words and Try again (it asks the server for the page again), instead of the browser's crash
 * page. The error itself is in the server log; nothing about it is shown.
 */
export function RewardsError({ reset }: { reset: () => void }) {
  const router = useRouter();
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  return (
    <main className="page narrow-page">
      <section className="card rewards-error" role="alert">
        <h1>We couldn&apos;t load rewards</h1>
        <p className="muted">Something took too long on our side. Your points and requests are safe. Please try again.</p>
        <p className="rewards-error-actions">
          <button type="button" className="button primary" onClick={retry}>
            Try again
          </button>
          {/* A plain link: a fresh page load, whatever state this one is in. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="button ghost" href="/">
            Go to Home
          </a>
        </p>
      </section>
    </main>
  );
}
