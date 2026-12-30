import { addressLines, formatPhone, instructionRows, unitText } from "@/lib/address/delivery";
import type { ShippingAddress } from "@/lib/domain/types";

/** Where an order goes and how to deliver it, to read. Older orders say "Not provided" for what they never had. */
export function DeliverySummary({ address, instructions = true }: { address: ShippingAddress; instructions?: boolean }) {
  return (
    <div className="delivery-summary">
      <address className="address">
        <strong>{address.name}</strong>
        {addressLines(address).map((line, i) => (
          <span key={i} className="block">
            {line}
          </span>
        ))}
        {address.phone ? <span className="block muted">{formatPhone(address.phone)}</span> : null}
      </address>
      {instructions ? (
        <dl className="delivery-facts">
          {address.line2 ? null : (
            <div>
              <dt>Apartment, suite or unit</dt>
              <dd>{unitText(address)}</dd>
            </div>
          )}
          {instructionRows(address).map((r) => (
            <div key={r.label}>
              <dt>{r.label}</dt>
              <dd>{r.text}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
