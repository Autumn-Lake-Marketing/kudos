/**
 * Delivery details for a gift we ship: the fields, their checks and how they read (pure; shared by
 * the web forms, the Slack modal, the server and the tests). New orders and saved addresses are US
 * addresses; older orders from anywhere still read through the same helpers, with "Not provided"
 * for what they never had. kudos_clean_delivery() in Postgres checks the format again.
 */
import type { AddressType, AddressValidation, ConfirmedDelivery, DeliveryDetails, ShippingAddress } from "@/lib/domain/types";
import { isStateCode, stateCodeOf, stateName, zipFitsState } from "./zip";

export const US_COUNTRY = "United States";

export const DELIVERY_FIELDS = [
  "name",
  "phone",
  "line1",
  "line2",
  "noUnit",
  "city",
  "region",
  "postalCode",
  "addressType",
  "businessHours",
  "leaveAt",
  "gateCode",
] as const;
export type DeliveryField = (typeof DELIVERY_FIELDS)[number];
/** What a form sends: text for every field ("on" or "" for noUnit). */
export type DeliveryInput = Record<DeliveryField, string>;
export type DeliveryErrors = Partial<Record<DeliveryField, string>>;

export const DELIVERY_LABELS: Readonly<Record<DeliveryField, string>> = {
  name: "Full name",
  phone: "Phone number",
  line1: "Address line 1",
  line2: "Address line 2 (apartment, suite or unit)",
  noUnit: "No apartment, suite, or unit",
  city: "City",
  region: "State",
  postalCode: "ZIP code",
  addressType: "Address type",
  businessHours: "Business hours",
  leaveAt: "Where to leave the package",
  gateCode: "Gate or door code (optional)",
};

/** The database has the same limits. */
export const DELIVERY_MAX: Readonly<Record<Exclude<DeliveryField, "noUnit" | "region" | "addressType">, number>> = {
  name: 200,
  phone: 40,
  line1: 200,
  line2: 200,
  city: 120,
  postalCode: 10,
  businessHours: 120,
  leaveAt: 200,
  gateCode: 40,
};

export const ADDRESS_TYPE_LABELS: Readonly<Record<AddressType, string>> = { residential: "Residential", business: "Business" };

export const NOT_PROVIDED = "Not provided";
export const FORMAT_ONLY_TEXT = "Format checked only; deliverability not verified";

/** How the address was checked, for whoever orders it. */
export const VALIDATION_LABELS: Readonly<Record<AddressValidation, string>> = {
  confirmed: "Address confirmed when it was entered",
  format_only: FORMAT_ONLY_TEXT,
  unconfirmed: "Google couldn't confirm this address; they said it's right",
};

/** Whether whoever orders it should look twice (an older order was never checked at all). */
export function needsAddressCare(a: Pick<ShippingAddress, "validation">): boolean {
  return a.validation !== "confirmed";
}

export function emptyDelivery(name = ""): DeliveryInput {
  return { name, phone: "", line1: "", line2: "", noUnit: "", city: "", region: "", postalCode: "", addressType: "", businessHours: "", leaveAt: "", gateCode: "" };
}

const isUs = (country: string) => /^(united states( of america)?|usa?|u\.s\.a?\.?)$/i.test(country.trim());

/**
 * A form filled in from an address we have: a saved one, or an older order's (whose missing
 * fields stay empty, so they're asked for). An address outside the US only gives the name.
 */
export function deliveryInput(a: ShippingAddress): DeliveryInput {
  if (!isUs(a.country)) return emptyDelivery(a.name);
  return {
    name: a.name,
    phone: formatPhone(a.phone),
    line1: a.line1,
    line2: a.line2 ?? "",
    noUnit: !a.line2 && a.noUnit ? "on" : "",
    city: a.city,
    region: stateCodeOf(a.region) ?? "",
    postalCode: a.postalCode,
    addressType: a.addressType ?? "",
    businessHours: a.businessHours ?? "",
    leaveAt: a.leaveAt ?? "",
    gateCode: a.gateCode ?? "",
  };
}

/** Every delivery field of a submitted form, missing ones as "". */
export function readDeliveryInput(get: (field: DeliveryField) => string | null | undefined): DeliveryInput {
  return Object.fromEntries(DELIVERY_FIELDS.map((f) => [f, get(f) ?? ""])) as DeliveryInput;
}

/** "+12125550123" from any usual way of writing a US number, or null. */
export function normalizePhone(text: string): string | null {
  const value = text.trim();
  if (!/^\+?[\d\s().-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  // A "+" is a country code, so it needs the 1.
  if (value.startsWith("+") && digits.length !== 11) return null;
  // Area codes and exchanges never start with 0 or 1.
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? `+1${ten}` : null;
}

/** "(212) 555-0123" for a US number we saved; anything else as it is. */
export function formatPhone(phone: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : phone;
}

const LETTER = /\p{L}/u;
const CONTROL = /\p{Cc}/u;

/** The delivery details a form sent, or what's wrong with each field. No server or browser may skip this. */
export function checkDelivery(input: DeliveryInput): { ok: true; delivery: DeliveryDetails } | { ok: false; errors: DeliveryErrors } {
  const errors: DeliveryErrors = {};
  const clean = (f: DeliveryField): string => {
    // A pasted line break is a space in the two free-text fields; nowhere else.
    const raw = f === "leaveAt" || f === "businessHours" ? input[f].replace(/[\r\n\t]+/g, " ") : input[f];
    const value = raw.trim().replace(/ {2,}/g, " ");
    const max = (DELIVERY_MAX as Partial<Record<DeliveryField, number>>)[f];
    if (CONTROL.test(value)) errors[f] = "This has a character we can't use. Type it again.";
    else if (max !== undefined && value.length > max) errors[f] = `Keep it under ${max} characters.`;
    return value;
  };
  const need = (f: DeliveryField, ok: boolean, message: string) => {
    if (!ok) errors[f] ??= message;
  };

  const name = clean("name");
  need("name", name.split(/\s+/).filter((w) => LETTER.test(w)).length >= 2, "Enter a full name (first and last).");
  const phone = normalizePhone(clean("phone"));
  need("phone", phone !== null, "Enter a 10-digit US phone number, like (212) 555-0123.");
  const line1 = clean("line1");
  need("line1", LETTER.test(line1), "Enter the street address, like 12 Main St.");
  const line2 = clean("line2");
  const noUnit = !line2 && input.noUnit === "on";
  need("line2", line2 !== "" || noUnit, "Enter the apartment, suite or unit, or tick “No apartment, suite, or unit”.");
  const city = clean("city");
  need("city", LETTER.test(city), "Enter the city.");
  const region = clean("region").toUpperCase();
  need("region", isStateCode(region), "Pick the state.");
  const postalCode = clean("postalCode");
  need("postalCode", /^\d{5}(-\d{4})?$/.test(postalCode), "Enter a ZIP code like 12345 or 12345-6789.");
  if (isStateCode(region) && !errors.postalCode) need("postalCode", zipFitsState(postalCode, region), `That ZIP code isn't in ${stateName(region)}. Check the ZIP code and the state.`);
  const addressType = clean("addressType");
  need("addressType", addressType === "residential" || addressType === "business", "Say if it's a home or a business.");
  const businessHours = clean("businessHours");
  if (addressType === "business") need("businessHours", businessHours !== "", "Enter the business hours, like Mon–Fri 9–5.");
  else delete errors.businessHours;
  const leaveAt = clean("leaveAt");
  need("leaveAt", leaveAt !== "", "Say where to leave the package, like the front door.");
  const gateCode = clean("gateCode");

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    delivery: {
      name,
      phone: phone!,
      line1,
      line2: line2 || null,
      noUnit,
      city,
      region,
      postalCode,
      country: US_COUNTRY,
      addressType: addressType as AddressType,
      businessHours: addressType === "business" ? businessHours : null,
      leaveAt,
      gateCode: gateCode || null,
    },
  };
}

/** The first problem, naming its field (for places with one message line). */
export function firstDeliveryError(errors: DeliveryErrors): { field: DeliveryField; message: string } | null {
  const field = DELIVERY_FIELDS.find((f) => errors[f]);
  return field ? { field, message: `${DELIVERY_LABELS[field].replace(/ \(.*\)$/, "")}: ${errors[field]}` } : null;
}

/** Two sets of details are the same when every field is (how they were checked doesn't count). */
export function sameDelivery(a: DeliveryDetails, b: DeliveryDetails): boolean {
  return deliveryKey(a) === deliveryKey(b);
}

/** Every field in a fixed order, for comparing and hashing. */
export function deliveryKey(d: DeliveryDetails): string {
  return JSON.stringify([d.name, d.phone, d.line1, d.line2, d.noUnit, d.city, d.region, d.postalCode, d.country, d.addressType, d.businessHours, d.leaveAt, d.gateCode]);
}

/** The details without how they were checked. */
export function detailsOf({ validation: _validation, ...details }: ConfirmedDelivery): DeliveryDetails {
  return details;
}

/** The street, city and country lines, without the name. */
export function addressLines(a: ShippingAddress): string[] {
  const place = [a.city, [a.region, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [a.line1, ...(a.line2 ? [a.line2] : []), place, a.country];
}

/** The whole label, as "Copy full address" copies it. */
export function fullAddressText(a: ShippingAddress): string {
  return [a.name, ...addressLines(a), ...(a.phone ? [formatPhone(a.phone)] : [])].join("\n");
}

/** Each delivery instruction and its value (null = never asked, or nothing to say). */
export function instructionRows(a: ShippingAddress): { label: string; value: string | null; text: string }[] {
  const rows: { label: string; value: string | null; text: string }[] = [];
  const add = (label: string, value: string | null | undefined, empty = NOT_PROVIDED) => rows.push({ label, value: value ?? null, text: value ?? empty });
  add("Address type", a.addressType ? ADDRESS_TYPE_LABELS[a.addressType] : null);
  if (a.addressType === "business") add("Business hours", a.businessHours);
  add("Where to leave it", a.leaveAt);
  // Asked for and left out is an answer; on an older order it was never asked.
  add("Gate or door code", a.gateCode, a.leaveAt ? "None" : NOT_PROVIDED);
  return rows;
}

/** As "Copy delivery instructions" copies them. */
export function instructionsText(a: ShippingAddress): string {
  return instructionRows(a)
    .map((r) => `${r.label}: ${r.text}`)
    .join("\n");
}

/** Line 2 as the order shows it. */
export function unitText(a: ShippingAddress): string {
  return a.line2 ?? (a.noUnit ? "No apartment, suite, or unit" : NOT_PROVIDED);
}
