import type { Metadata } from "next";
import { DeliverySummary } from "@/components/address/DeliverySummary";
import { StatusLinkTools } from "@/components/admin/OrderTracking";
import { getPointsWriter } from "@/lib/data";
import { trackingText } from "@/lib/premium/queue";
import { orderStatusUrl } from "@/lib/premium/status-link";
import { trackingLink, trackingLinkLabel } from "@/lib/premium/tracking";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cancelRedemptionAction, replaceMyStatusLinkAction } from "@/app/prizes/actions";
import { ActionForm } from "@/components/ActionForm";
import { Header } from "@/components/Header";
import { StatusBadge, StatusTracker } from "@/components/shop/Status";
import { appTimezone } from "@/lib/config";
import { answersText } from "@/lib/points/amounts";
import { GiftCodeUnreadableError } from "@/lib/points/gift-codes";
import { pointsPhrase } from "@/lib/points/math";
import { isGiftCardLink } from "@/lib/redemptions/notify";
import { getShopContext } from "@/lib/shop/context";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Redemption" };

const POINTS_STATE = {
  requested: "on hold",
  approved: "on hold",
  ordered: "spent",
  shipped: "spent",
  delivered: "spent",
  declined: "returned to your balance",
  cancelled: "returned to your balance",
} as const;

export default async function RedemptionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ placed?: string }>;
}) {
  const { id } = await params;
  const { user, store, me, isAdmin, config, sidebar } = await getShopContext(`/redemptions/${id}`);
  if (!config.pointsEnabled) notFound();
  const redemption = await store.getRedemption(id);
  // RLS already limits this to the requester and admins; check again for the open-access reader.
  if (!redemption || (redemption.personId !== me?.id && !isAdmin)) notFound();
  let code: string | null = null;
  let codeProblem: string | null = null;
  if (redemption.status === "shipped" || redemption.status === "delivered") {
    try {
      code = await store.getGiftCardCode(redemption.id);
    } catch (error) {
      // Fails closed: no code shown (F29). Admins see why; the requester is told to ask.
      if (!(error instanceof GiftCodeUnreadableError)) throw error;
      codeProblem = isAdmin ? error.message : "We can't show this gift card right now. Please ask an admin to check it.";
    }
  }
  // Something we ship has a status page to share, from ordered on (an older order's link is made here,
  // and nothing is sent). Only for the requester or an admin, who were checked above.
  const mine = redemption.personId === me?.id;
  const physical = redemption.shipping !== null;
  const link = physical ? await orderStatusUrl(await getPointsWriter(), { kind: "request", id: redemption.id }) : null;
  const tracking = trackingLink(redemption);
  const placed = (await searchParams).placed === "1";
  const s = redemption.shipping;

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page narrow-page">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/redemptions">My redemptions</Link>
        </nav>
        {placed ? (
          <div className="notice success" role="status">
            🎉 Request placed! We&apos;re holding {pointsPhrase(redemption.points)}. You&apos;ll get a Slack DM when it moves along.
          </div>
        ) : null}
        <div className="shop-head">
          <div>
            <h1>{redemption.prizeName}</h1>
            {redemption.optionLabel ? <p className="muted">{redemption.optionLabel}</p> : null}
          </div>
          <StatusBadge redemption={redemption} />
        </div>

        <section className="card">
          <StatusTracker redemption={redemption} timeZone={appTimezone()} />
          <p className="muted small">
            {pointsPhrase(redemption.points)} {POINTS_STATE[redemption.status]}.
          </p>
          {answersText(redemption.answers) ? <p className="small">{answersText(redemption.answers)}</p> : null}
          {redemption.status === "requested" && redemption.personId === me?.id ? (
            <ActionForm
              action={cancelRedemptionAction}
              submitLabel="Cancel request"
              variant="secondary"
              confirmText={`Cancel this request? Your ${pointsPhrase(redemption.points)} go back to your balance.`}
            >
              <input type="hidden" name="id" value={redemption.id} />
              <p className="muted small">You can cancel until an admin approves it.</p>
            </ActionForm>
          ) : null}
        </section>

        {codeProblem ? (
          <p className="notice" role="status">
            {codeProblem}
          </p>
        ) : null}
        {code && isGiftCardLink(code) ? (
          <section className="card code-card">
            <h2>Your gift card</h2>
            <p className="gift-code">
              <a href={code} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
                Open your gift card ↗
              </a>
            </p>
            <p className="muted small">Keep this link private; it works like cash.</p>
          </section>
        ) : code ? (
          <section className="card code-card">
            <h2>Your gift card code</h2>
            <p className="gift-code">
              <code>{code}</code>
            </p>
            <p className="muted small">Keep it private; it works like cash.</p>
          </section>
        ) : null}

        {tracking || trackingText(redemption) ? (
          <section className="card">
            <h2>Tracking</h2>
            {trackingText(redemption) ? <p>{trackingText(redemption)}</p> : null}
            {tracking ? (
              <a href={tracking} target="_blank" rel="noopener noreferrer nofollow">
                {trackingLinkLabel(redemption)} ↗
              </a>
            ) : null}
          </section>
        ) : null}

        {link ? (
          <section className="card">
            <h2>Share where it is</h2>
            <StatusLinkTools order={{ kind: "request", id: redemption.id }} url={link} action={mine ? replaceMyStatusLinkAction : undefined} />
          </section>
        ) : null}

        {redemption.adminNote ? (
          <section className="card">
            <h2>Note from the team</h2>
            <p>{redemption.adminNote}</p>
          </section>
        ) : null}

        {s ? (
          <section className="card">
            <h2>Shipping to</h2>
            <DeliverySummary address={s} />
          </section>
        ) : null}
      </main>
    </>
  );
}
