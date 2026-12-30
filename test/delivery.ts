import type { ConfirmedDelivery } from "@/lib/domain/types";
import { deliveryInput, type DeliveryInput } from "@/lib/address/delivery";

/** Reviewed delivery details for tests (fake: a 555-01xx phone, "Example Street"). */
export const DELIVERY: ConfirmedDelivery = {
  name: "Alice Adams",
  phone: "+12125550123",
  line1: "9 Example Street",
  line2: null,
  noUnit: true,
  city: "New York",
  region: "NY",
  postalCode: "10001",
  country: "United States",
  addressType: "residential",
  businessHours: null,
  leaveAt: "By the front door",
  gateCode: null,
  validation: "format_only",
};
export const delivery = (patch: Partial<ConfirmedDelivery> = {}): ConfirmedDelivery => ({ ...DELIVERY, ...patch });

/** The same as the Postgres functions take it. */
export const DELIVERY_JSON = {
  name: DELIVERY.name,
  phone: DELIVERY.phone,
  line1: DELIVERY.line1,
  line2: null as string | null,
  no_unit: true,
  city: DELIVERY.city,
  region: DELIVERY.region,
  postal_code: DELIVERY.postalCode,
  country: DELIVERY.country,
  address_type: "residential",
  business_hours: null as string | null,
  leave_at: DELIVERY.leaveAt,
  gate_code: null as string | null,
  validation: "format_only",
};

/** The form fields a browser sends for these details. */
export const deliveryForm = (patch: Partial<ConfirmedDelivery> = {}): Record<string, string> => ({ ...deliveryInput(delivery(patch)) });

/** A status token's shape: 43 base64url characters. */
export const TOKEN = (n: number) => `${String(n).padStart(4, "0")}${"t".repeat(39)}`;

/** The fields of a form that went through its review step (`review`: the form's review action). */
export async function reviewedForm(
  review: (input: DeliveryInput) => Promise<{ ok: true; review: { checkId: string } } | { ok: false; message: string }>,
  patch: Partial<ConfirmedDelivery> = {},
): Promise<Record<string, string>> {
  const fields = deliveryForm(patch);
  const result = await review(fields as DeliveryInput);
  if (!result.ok) throw new Error(`review refused: ${result.message}`);
  return { ...fields, addressCheckId: result.review.checkId };
}
