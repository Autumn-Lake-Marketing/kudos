"use client";

import { useId } from "react";
import { ADDRESS_TYPE_LABELS, DELIVERY_LABELS, DELIVERY_MAX, US_COUNTRY, type DeliveryErrors, type DeliveryField, type DeliveryInput } from "@/lib/address/delivery";
import { US_STATES } from "@/lib/address/zip";
import type { AddressType } from "@/lib/domain/types";

const AUTOCOMPLETE: Partial<Record<DeliveryField, string>> = {
  name: "name",
  phone: "tel",
  line1: "address-line1",
  line2: "address-line2",
  city: "address-level2",
  region: "address-level1",
  postalCode: "postal-code",
};

/**
 * The delivery details fields: checkout, /me/settings and an admin's direct gift. The parent keeps the
 * values, so a refusal never clears what was typed. `autofill` false: someone else's address.
 */
export function DeliveryFields({
  value,
  errors,
  onChange,
  autofill = true,
}: {
  value: DeliveryInput;
  errors: DeliveryErrors;
  onChange: (field: DeliveryField, text: string) => void;
  autofill?: boolean;
}) {
  const id = useId();
  const error = (f: DeliveryField) =>
    errors[f] ? (
      <span id={`${id}-${f}-error`} className="field-error">
        {errors[f]}
      </span>
    ) : null;
  const shared = (f: DeliveryField) => ({
    id: `${id}-${f}`,
    "data-field": f,
    "aria-invalid": errors[f] ? true : undefined,
    "aria-describedby": errors[f] ? `${id}-${f}-error` : undefined,
    autoComplete: autofill ? AUTOCOMPLETE[f] : "off",
  });
  const input = (f: keyof typeof DELIVERY_MAX, options: { full?: boolean; required?: boolean; type?: string; disabled?: boolean; placeholder?: string; inputMode?: "numeric" } = {}) => (
    <div className={`field ${options.full ? "full" : ""}`}>
      <label htmlFor={`${id}-${f}`}>{DELIVERY_LABELS[f]}</label>
      <input
        {...shared(f)}
        name={f}
        type={options.type ?? "text"}
        inputMode={options.inputMode}
        maxLength={DELIVERY_MAX[f]}
        aria-required={options.required ?? true}
        disabled={options.disabled}
        placeholder={options.placeholder}
        value={value[f]}
        onChange={(event) => onChange(f, event.target.value)}
      />
      {error(f)}
    </div>
  );
  const noUnit = value.noUnit === "on";
  return (
    <>
      <div className="address-grid">
        {input("name", { full: true })}
        {input("phone", { full: true, type: "tel" })}
        {input("line1", { full: true })}
        <div className="full unit-row">
          {input("line2", { disabled: noUnit, required: !noUnit })}
          <label className="check">
            <input type="checkbox" name="noUnit" data-field="noUnit" checked={noUnit} onChange={(event) => onChange("noUnit", event.target.checked ? "on" : "")} />
            {DELIVERY_LABELS.noUnit}
          </label>
        </div>
        {input("city")}
        <div className="field">
          <label htmlFor={`${id}-region`}>{DELIVERY_LABELS.region}</label>
          <select {...shared("region")} name="region" aria-required value={value.region} onChange={(event) => onChange("region", event.target.value)}>
            <option value="">Pick a state</option>
            {US_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
          {error("region")}
        </div>
        {input("postalCode", { placeholder: "12345 or 12345-6789" })}
        <div className="field">
          <span>Country</span>
          <p className="field-fixed">{US_COUNTRY}</p>
        </div>
      </div>
      <h3 className="delivery-heading">Delivery instructions</h3>
      <div className="address-grid">
        <div className="field">
          <label htmlFor={`${id}-addressType`}>{DELIVERY_LABELS.addressType}</label>
          <select {...shared("addressType")} name="addressType" aria-required value={value.addressType} onChange={(event) => onChange("addressType", event.target.value)}>
            <option value="">Pick one</option>
            {(Object.keys(ADDRESS_TYPE_LABELS) as AddressType[]).map((t) => (
              <option key={t} value={t}>
                {ADDRESS_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          {error("addressType")}
        </div>
        {value.addressType === "business" ? input("businessHours", { placeholder: "Mon–Fri 9–5" }) : null}
        {input("leaveAt", { full: true, placeholder: "Front door, mailroom, with the doorman…" })}
        {input("gateCode", { required: false })}
      </div>
    </>
  );
}
