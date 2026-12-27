"use client";

import { startTransition, useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { checkDelivery, deliveryInput, DELIVERY_FIELDS, FORMAT_ONLY_TEXT, sameDelivery, type DeliveryErrors, type DeliveryField, type DeliveryInput } from "@/lib/address/delivery";
import type { DeliveryReview } from "@/lib/address/review";
import type { DeliveryDetails } from "@/lib/domain/types";
import { DeliveryFields } from "./DeliveryFields";
import { DeliverySummary } from "./DeliverySummary";

export type ReviewResult = { ok: true; review: DeliveryReview } | { ok: false; message: string; errors?: DeliveryErrors };
/** `reviewAgain`: the address has to go back through the review step. */
export type DeliveryResult = { ok: boolean; message: string; errors?: DeliveryErrors; reviewAgain?: boolean } | null;

/**
 * saved: their saved address (to offer "Update my saved address" when the details differ), or null
 * when they have none yet (this one is saved, and the form says so). Left out: the form saves nothing
 * to an account, or that's all it does.
 */
type SavedChoice = { saved: DeliveryDetails | null };

const WRONG = "Something went wrong. Nothing was sent; please try again.";
const hydrated = () => () => {};

/**
 * A form with delivery details in two steps: fill in, then review. "Review" checks the fields here and
 * on the server (and with Google when it's set up) and shows exactly what will be used; only the last
 * button sends the form. Changing anything goes back to the fields and needs a new review: the server
 * accepts only the details it showed. What was typed stays through every refusal.
 */
export function DeliveryForm({
  action,
  review,
  initial,
  heading = "Delivery details",
  prefilled,
  confirmLabel,
  busyLabel = "Sending…",
  disabled = false,
  savedChoice,
  deliveryOff = false,
  submitLabel,
  autofill = true,
  resetOnSuccess = false,
  children,
  footer,
}: {
  action: (prev: DeliveryResult, formData: FormData) => Promise<DeliveryResult>;
  review: (input: DeliveryInput) => Promise<ReviewResult>;
  initial: DeliveryInput;
  heading?: string;
  /** Where the filled-in details came from, said above the fields. */
  prefilled?: string | null;
  confirmLabel: string;
  busyLabel?: string;
  disabled?: boolean;
  savedChoice?: SavedChoice;
  /** No address in this submit (a direct gift whose recipient is asked in Slack): `submitLabel` sends it at once. */
  deliveryOff?: boolean;
  submitLabel?: string;
  autofill?: boolean;
  /** Empties the form after it's sent (an admin's gift form, ready for the next person). */
  resetOnSuccess?: boolean;
  children?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<DeliveryErrors>({});
  const [shown, setShown] = useState<DeliveryReview | null>(null);
  const [pick, setPick] = useState<"suggested" | "entered">("entered");
  const [mineIsRight, setMineIsRight] = useState(false);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const [state, send, pending] = useActionState(async (prev: DeliveryResult, formData: FormData): Promise<DeliveryResult> => {
    const result = await action(prev, formData);
    if (result?.errors) setErrors(result.errors);
    if (result?.errors || result?.reviewAgain || result?.ok) setShown(null);
    if (result?.ok && resetOnSuccess) {
      setValues(initial);
      form.current?.reset();
    }
    return result;
  }, null);
  const [answered, setAnswered] = useState<DeliveryResult>(null);
  const sending = useRef(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  // Before the page is interactive there's no review step to go to, so the button waits.
  const ready = useSyncExternalStore(hydrated, () => true, () => false);

  useEffect(() => {
    if (!pending) sending.current = false;
  }, [pending]);
  useEffect(() => {
    if (shown) reviewHeading.current?.focus();
  }, [shown]);

  const change = (field: DeliveryField, text: string) => {
    setValues((v) => ({ ...v, [field]: text, ...(field === "noUnit" && text ? { line2: "" } : {}) }));
    setErrors(({ [field]: _fixed, ...rest }) => (field === "noUnit" ? { ...rest, line2: undefined } : rest));
    setShown(null);
    setProblem(null);
    setAnswered(state);
  };

  function showErrors(found: DeliveryErrors) {
    setErrors(found);
    const first = DELIVERY_FIELDS.find((f) => found[f]);
    if (first) form.current?.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus();
  }

  async function startReview() {
    setProblem(null);
    setAnswered(state);
    const checked = checkDelivery(values);
    if (!checked.ok) return showErrors(checked.errors);
    setErrors({});
    setChecking(true);
    try {
      const result = await review(values);
      if (!result.ok) {
        setProblem(result.message);
        if (result.errors) showErrors(result.errors);
        return;
      }
      setPick(result.review.suggested ? "suggested" : "entered");
      setMineIsRight(false);
      setShown(result.review);
    } catch {
      setProblem(WRONG);
    } finally {
      setChecking(false);
    }
  }

  const chosen = shown ? (pick === "suggested" && shown.suggested ? shown.suggested : shown.entered) : null;
  const unconfirmed = Boolean(shown && chosen === shown.entered && shown.enteredStatus === "unconfirmed");
  const differs = Boolean(chosen && savedChoice?.saved && !sameDelivery(chosen, savedChoice.saved));
  const message = problem ?? (state !== answered ? state?.message : null);
  const good = !problem && state !== answered && state?.ok;

  return (
    <form
      ref={form}
      className="checkout-form delivery-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (sending.current || pending || checking || disabled) return;
        // The other questions on the form keep the browser's own checks.
        if (!event.currentTarget.reportValidity()) return;
        if (!deliveryOff && !shown) {
          void startReview();
          return;
        }
        if (unconfirmed && !mineIsRight) return;
        sending.current = true;
        const formData = new FormData(event.currentTarget);
        startTransition(() => send(formData));
      }}
    >
      {/* Kept on the page while reviewing, so nothing typed is lost on the way back. */}
      <div hidden={shown !== null} className="delivery-step">
        {children}
        {deliveryOff ? null : (
          <fieldset className="address-fields" disabled={checking || shown !== null}>
            <legend>
              <h2>{heading}</h2>
            </legend>
            {prefilled ? <p className="muted small">{prefilled}</p> : null}
            <DeliveryFields value={values} errors={errors} onChange={change} autofill={autofill} />
          </fieldset>
        )}
      </div>

      {shown && chosen && !deliveryOff ? (
        <section className="delivery-review" aria-label="Review the delivery details">
          <h2 ref={reviewHeading} tabIndex={-1}>
            Review the delivery details
          </h2>
          {shown.enteredStatus === "format_only" ? (
            <p className="notice small">{FORMAT_ONLY_TEXT}. Check every line: we can&apos;t tell if this street address exists.</p>
          ) : null}
          {shown.suggested ? (
            <fieldset className="review-choices">
              <legend>Which address should we use?</legend>
              <label className="check">
                <input type="radio" name="addressPick" value="suggested" checked={pick === "suggested"} onChange={() => setPick("suggested")} />
                <span>
                  <strong>Suggested address</strong>
                  <DeliverySummary address={shown.suggested} instructions={false} />
                </span>
              </label>
              <label className="check">
                <input type="radio" name="addressPick" value="entered" checked={pick === "entered"} onChange={() => setPick("entered")} />
                <span>
                  <strong>The address you typed</strong>
                  <DeliverySummary address={shown.entered} instructions={false} />
                </span>
              </label>
            </fieldset>
          ) : null}
          {shown.suggested ? <h3 className="delivery-heading">We&apos;ll send it to</h3> : null}
          <DeliverySummary address={chosen} />
          {unconfirmed ? (
            <div className="notice small">
              <p>
                {shown.missingUnit
                  ? "This building seems to have apartments or units. Go back and add yours, or confirm the address as it is."
                  : "This address couldn't be confirmed. Go back and fix it, or confirm that it's right."}
              </p>
              <label className="check">
                <input type="checkbox" name="addressIsRight" value="on" checked={mineIsRight} onChange={(event) => setMineIsRight(event.target.checked)} /> This address is right. Use it as it is.
              </label>
            </div>
          ) : null}
          {shown.enteredStatus !== "format_only" ? (
            <p className="google-attribution" translate="no">
              Google Maps
            </p>
          ) : null}
          {savedChoice && savedChoice.saved === null ? <p className="muted small">We&apos;ll save these details to your Kudos account, so your next gift is quicker. Change them any time in My settings.</p> : null}
          {differs ? (
            <label className="check">
              <input type="checkbox" name="saveAddress" value="on" /> Update my saved address with these details
            </label>
          ) : null}
          {/* Exactly what was reviewed; the server checks it against its own record of this review. */}
          <input type="hidden" name="addressCheckId" value={shown.checkId} />
          {Object.entries(deliveryInput(chosen)).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
        </section>
      ) : null}

      {footer}
      {message ? (
        <p className={`result ${good ? "ok" : "error checkout-error"}`} role={good ? "status" : "alert"}>
          {message}
        </p>
      ) : null}
      <div className="form-actions">
        <button
          type="submit"
          className="button primary wide checkout-submit"
          disabled={disabled || !ready || checking || pending || (unconfirmed && !mineIsRight)}
          aria-disabled={disabled || !ready || checking || pending || (unconfirmed && !mineIsRight)}
        >
          {pending ? busyLabel : checking ? "Checking the address…" : deliveryOff ? submitLabel : shown ? confirmLabel : "Review delivery details"}
        </button>
        {shown && !deliveryOff ? (
          <button type="button" className="button ghost" onClick={() => setShown(null)} disabled={pending}>
            Edit details
          </button>
        ) : null}
      </div>
    </form>
  );
}
