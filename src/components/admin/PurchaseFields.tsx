"use client";

import { useState } from "react";
import { centsText, parseCents } from "@/lib/points/premium";
import { overPriceCents, overPriceText } from "@/lib/premium/price-value";

/**
 * What the buyer fills in on a claimed order. "Check checkout price" is only a calculator, for before
 * they pay; the rest is the purchase. A price over the points' value warns as it's typed and asks them
 * to say they know; the server compares it again.
 */
export function PurchaseFields({ valueCents, basis }: { valueCents: number | null; /** "300 points" / "The gift's current points". */ basis: string }) {
  const [checkout, setCheckout] = useState("");
  const [paid, setPaid] = useState("");
  const overOf = (text: string) => {
    const cents = parseCents(text, { allowZero: true });
    return cents === null || valueCents === null ? null : overPriceCents(cents, valueCents);
  };
  const checkoutOver = overOf(checkout);
  const paidOver = overOf(paid);
  return (
    <>
      <div className="price-check">
        <label className="field">
          <span>Check checkout price (before you buy; tax and shipping in)</span>
          {/* Not named: nothing here is saved. */}
          <input data-check="price" inputMode="decimal" autoComplete="off" placeholder="0.00" value={checkout} onChange={(event) => setCheckout(event.target.value)} />
        </label>
        <p className={`small ${checkoutOver ? "price-over" : "muted"}`} role="status">
          {checkoutOver === null || valueCents === null ? (
            <>
              {basis}: {centsText(valueCents)} at 10 points = $1.
            </>
          ) : checkoutOver > 0 ? (
            `${overPriceText(checkoutOver, valueCents)} You can still buy it.`
          ) : (
            `Within what its points are worth (${centsText(valueCents)}).`
          )}
        </p>
      </div>
      <label className="field">
        <span>Store you bought it from</span>
        <input name="retailer" required maxLength={120} autoComplete="off" />
      </label>
      <label className="field">
        <span>Order number</span>
        <input name="orderNumber" required maxLength={120} autoComplete="off" />
      </label>
      <label className="field">
        <span>Actual paid (USD, tax and shipping in)</span>
        <input name="actualPaid" required inputMode="decimal" autoComplete="off" value={paid} onChange={(event) => setPaid(event.target.value)} />
      </label>
      {paidOver && valueCents !== null ? (
        <div className="notice small price-warning" role="status">
          <p>{overPriceText(paidOver, valueCents)} No extra points are charged.</p>
          <label className="check">
            <input type="checkbox" name="overPriceOk" required /> I know it costs more than its points are worth
          </label>
        </div>
      ) : null}
    </>
  );
}
