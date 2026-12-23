import type { Prize } from "@/lib/domain/types";
import { isSaleActive } from "@/lib/points/premium";

/**
 * A premium gift's price while a sale is on: a "Sale" badge, the regular points struck through and
 * the sale points. Null when there's no active sale (show the usual price). Members see only points.
 */
export function SalePrice({ prize, now = new Date(), unit = "pts" }: { prize: Pick<Prize, "pointCost" | "salePointCost" | "saleEndsAt">; now?: Date; unit?: string }) {
  if (!isSaleActive(prize, now)) return null;
  return (
    <span className="sale-price">
      <span className="sale-tag">Sale</span> <s className="muted" aria-label={`was ${prize.pointCost?.toLocaleString("en-US")} ${unit}`}>{prize.pointCost?.toLocaleString("en-US")}</s>{" "}
      <strong>{prize.salePointCost?.toLocaleString("en-US")}</strong> {unit}
    </span>
  );
}
