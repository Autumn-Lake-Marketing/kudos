import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { appTimezone } from "@/lib/config";
import { getStatusReader } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { statusForToken } from "@/lib/premium/status-link";

export const dynamic = "force-dynamic";

/** Static on purpose: the tab never says whose or what. Never indexed; the address never leaves in a Referer. */
export const metadata: Metadata = {
  title: "Order status",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

/**
 * /track/<token>: where a gift is, for the recipient or anyone they forward the link to, with no
 * sign-in and none of the member pages' header or menu. It shows only what statusForToken() gives: a
 * first name, the item, the stages with their dates and the carrier's link. A link that is unknown,
 * replaced or past its time is the same plain 404.
 */
export default async function OrderStatusPage({ params }: { params: Promise<{ token: string }> }) {
  const status = await statusForToken(getStatusReader(), (await params).token);
  if (!status) notFound();
  const timeZone = appTimezone();
  const current = status.stages.findLastIndex((s) => s.done);
  return (
    <main className="page status-page">
      <p className="status-page-brand">Kudos</p>
      <section className="card">
        <p className="muted">A gift for {status.firstName}</p>
        <h1>{status.item}</h1>
        <ol className="tracker" aria-label="Order progress">
          {status.stages.map((s, i) => (
            <li key={s.label} className={`tracker-step ${i === current ? "current" : s.done ? "done" : "todo"}`} aria-current={i === current ? "step" : undefined}>
              <span className="tracker-dot" aria-hidden="true" />
              <span className="tracker-label">{s.label}</span>
              <span className="tracker-date">{s.at ? formatDate(s.at, timeZone) : ""}</span>
            </li>
          ))}
        </ol>
        {status.tracking ? (
          <a className="button primary wide" href={status.tracking.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
            {status.tracking.label} ↗
          </a>
        ) : current === 0 ? (
          <p className="muted small">The tracking link shows here once it ships.</p>
        ) : null}
      </section>
      <p className="muted small">Anyone with this link can see this page.</p>
    </main>
  );
}
