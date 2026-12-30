import Link from "next/link";
import { RollingNumber } from "@/components/RollingNumber";
import { periodPhrase, SUPER_ADMIN_HELP } from "@/lib/points/giving";
import type { AllowanceSummary, Balance } from "@/lib/points/math";
import { formatCalendarDate } from "@/lib/time/zoned";

/**
 * Home and shop: what you can spend, and what you can still give in this allowance window.
 * `allowance` is null when giving is off for them: then there's no giving card at all. A super
 * admin's says "Unlimited".
 */
export function PointsCards({
  balance,
  allowance,
  received,
  showShopLink = true,
}: {
  balance: Balance;
  allowance: AllowanceSummary | null;
  /** Points received all time; leave out where it isn't shown. */
  received?: number;
  showShopLink?: boolean;
}) {
  return (
    <div className="points-cards">
      <section className="points-card balance" aria-labelledby="balance-title">
        <p id="balance-title" className="points-card-label">
          Your balance
        </p>
        <p className="points-card-value">
          <RollingNumber text={balance.available.toLocaleString("en-US")} /> <span className="points-card-unit">points</span>
        </p>
        <p className="points-card-note">
          {balance.held > 0 ? `${balance.held.toLocaleString("en-US")} more on hold for requests in progress · ` : ""}
          Points never expire.
        </p>
        {received !== undefined ? (
          <p className="points-card-lifetime">
            <strong>{received.toLocaleString("en-US")}</strong> points received all time
          </p>
        ) : null}
        {showShopLink ? (
          <Link href="/prizes" className="button primary small">
            Browse prizes →
          </Link>
        ) : null}
      </section>
      {allowance ? <AllowanceCard allowance={allowance} /> : null}
    </div>
  );
}

function AllowanceCard({ allowance }: { allowance: AllowanceSummary }) {
  // A super admin: nothing to count down, so no meter or reset date.
  if (allowance.unlimited) {
    return (
      <section className="points-card allowance" aria-labelledby="allowance-title">
        <p id="allowance-title" className="points-card-label">
          Left to give
        </p>
        <p className="points-card-value">Unlimited</p>
        <p className="points-card-note">
          You&apos;re a super admin. {SUPER_ADMIN_HELP} Add points when you give kudos (<code>/kudos @teammate +25 thanks!</code>).
        </p>
      </section>
    );
  }
  const usedShare = allowance.allowance === 0 ? 1 : Math.min(1, allowance.used / allowance.allowance);
  return (
    <section className="points-card allowance" aria-labelledby="allowance-title">
      <p id="allowance-title" className="points-card-label">
        {allowance.period === "manual" ? "Left to give" : `Left to give ${periodPhrase(allowance.period)}`}
      </p>
      <p className="points-card-value">
        <RollingNumber text={allowance.remaining.toLocaleString("en-US")} /> <span className="points-card-unit">of {allowance.allowance.toLocaleString("en-US")}</span>
      </p>
      <div
        className="meter-track"
        role="meter"
        aria-label="Giving allowance used"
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
  );
}
