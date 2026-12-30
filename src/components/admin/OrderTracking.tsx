import { replaceStatusLinkAction, retryOrderDmAction } from "@/app/admin/rewards/actions";
import { ActionForm } from "@/components/ActionForm";
import { CopyButton } from "@/components/CopyButton";
import type { OrderDm, OrderKind } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { canRetryDm, inStageOrder } from "@/lib/premium/queue";
import { CARRIERS } from "@/lib/premium/tracking";

type OrderRef = { kind: OrderKind; id: string };

export function OrderIds({ order }: { order: OrderRef }) {
  return (
    <>
      <input type="hidden" name="id" value={order.id} />
      <input type="hidden" name="kind" value={order.kind} />
    </>
  );
}

const STAGE_WORDS = { ordered: "“Ordered”", shipped: "“On its way”", delivered: "“Delivered”" } as const;

/**
 * Whether the recipient's DMs went out: the last one, and every earlier one that didn't, each with "Send
 * the DM again" (an order can move on before anyone sees that its DM failed).
 */
export function OrderDmStates({ order, dms, now, timeZone }: { order: OrderRef; dms: readonly OrderDm[]; now: Date; timeZone: string }) {
  return inStageOrder(dms).filter((dm, i) => !dm.sentAt || i === dms.length - 1).map((dm) => <OrderDmState key={dm.stage} order={order} dm={dm} now={now} timeZone={timeZone} />);
}

function OrderDmState({ order, dm, now, timeZone }: { order: OrderRef; dm: OrderDm; now: Date; timeZone: string }) {
  if (dm.sentAt) {
    return (
      <p className="small muted">
        {STAGE_WORDS[dm.stage]} Slack DM sent {formatDateTime(dm.sentAt, timeZone)}.
      </p>
    );
  }
  if (!canRetryDm(dm, now)) return <p className="small muted">Sending the {STAGE_WORDS[dm.stage]} Slack DM…</p>;
  return (
    <div className="notice small order-dm">
      <p>
        The {STAGE_WORDS[dm.stage]} Slack DM didn&apos;t go out. {dm.problem ?? "It was interrupted."}
      </p>
      <ActionForm action={retryOrderDmAction} submitLabel="Send the DM again" variant="secondary" className="row-action">
        <OrderIds order={order} />
        <input type="hidden" name="stage" value={dm.stage} />
      </ActionForm>
    </div>
  );
}

/** The order's public status link: open, copy, replace; or make one (an order from before links). */
export function StatusLinkTools({ order, url, action = replaceStatusLinkAction }: { order: OrderRef; url: string | null; /** The recipient's own page passes their action. */ action?: typeof replaceStatusLinkAction }) {
  if (!url) {
    return (
      <ActionForm action={action} submitLabel="Make a status link" variant="secondary" className="row-action">
        <OrderIds order={order} />
      </ActionForm>
    );
  }
  return (
    <div className="status-link">
      <p className="small">
        <a href={url} target="_blank" rel="noreferrer noopener">
          Status page ↗
        </a>{" "}
        <CopyButton text={url} label="Copy shareable link" />
      </p>
      <p className="small muted">Anyone with this link can see the first name, the gift and where it is, without signing in. It ends 90 days after delivery.</p>
      <ActionForm
        action={action}
        submitLabel="Replace the link"
        variant="secondary"
        className="row-action"
        confirmText="Replace this link? The old one stops working for everyone who has it."
      >
        <OrderIds order={order} />
        <input type="hidden" name="replace" value="yes" />
      </ActionForm>
    </div>
  );
}

/** The carrier with a number or a link. All of it is replaced together, so a correction shows what's saved now. */
export function TrackingFields({ saved }: { saved?: { carrier: string | null; number: string | null; url: string | null } }) {
  return (
    <>
      <p key="tracking-help" className="small muted">
        USPS, UPS and FedEx need only the number. For Amazon, open Track package there and use “Share tracking”. Never paste a private order page: the recipient can forward the tracking to anyone.
      </p>
      <label key="trackingCarrier" className="field">
        <span>Carrier</span>
        <select name="trackingCarrier" required defaultValue={CARRIERS.find((c) => c.toLowerCase() === saved?.carrier?.toLowerCase()) ?? ""}>
          <option value="" disabled>
            Pick the carrier
          </option>
          {CARRIERS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label key="trackingNumber" className="field">
        <span>Tracking number</span>
        <input name="trackingNumber" maxLength={60} autoComplete="off" defaultValue={saved?.number ?? ""} />
      </label>
      <label key="trackingUrl" className="field">
        <span>Tracking link</span>
        <input name="trackingUrl" type="url" maxLength={1000} autoComplete="off" placeholder="https://" defaultValue={saved?.url ?? ""} />
      </label>
      <label key="shareable" className="check small">
        <input type="checkbox" name="shareable" /> The link is a shareable tracking link, not a private order page
      </label>
    </>
  );
}
