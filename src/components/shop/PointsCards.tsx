import Link from "next/link";
import type { AllowanceSummary, Balance } from "@/lib/points/math";
import { formatCalendarDate } from "@/lib/time/zoned";

/** Home and shop: what you can spend, and what you can still give this month. */
export function PointsCards({ balance, allowance, showShopLink = true }: { balance: Balance; allowance: AllowanceSummary; showShopLink?: boolean }) {
  const usedShare = allowance.allowance === 0 ? 1 : Math.min(1, allowance.used / allowance.allowance);
  return (
    <div className="points-cards">
      <section className="points-card balance" aria-labelledby="balance-title">
        <p id="balance-title" className="points-card-label">
          Your balance
        </p>
        <p className="points-card-value">
          {balance.available.toLocaleString("en-US")} <span>points</span>
        </p>
        <p className="points-card-note">
          {balance.held > 0 ? `${balance.held.toLocaleString("en-US")} more on hold for requests in progress · ` : ""}
          {balance.earned.toLocaleString("en-US")} earned all time. Points never expire.
        </p>
        {showShopLink ? (
          <Link href="/prizes" className="button primary small">
            Browse prizes →
          </Link>
        ) : null}
      </section>
      <section className="points-card allowance" aria-labelledby="allowance-title">
        <p id="allowance-title" className="points-card-label">
          Left to give this month
        </p>
        <p className="points-card-value">
          {allowance.remaining.toLocaleString("en-US")} <span>of {allowance.allowance.toLocaleString("en-US")}</span>
        </p>
        <div
          className="meter-track"
          role="meter"
          aria-label="Monthly allowance used"
          aria-valuemin={0}
          aria-valuemax={allowance.allowance}
          aria-valuenow={allowance.used}
        >
          <div className="meter-fill" style={{ width: `${Math.round(usedShare * 100)}%` }} />
        </div>
        <p className="points-card-note">
          Add points when you give kudos (<code>/kudos @teammate +25 thanks!</code>).{" "}
          {allowance.resetsOn ? `Resets on ${formatCalendarDate(allowance.resetsOn)}` : "Resets when an admin resets it"}; unused points don&apos;t
          roll over.
        </p>
      </section>
    </div>
  );
}
