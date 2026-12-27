/**
 * Google's Address Validation API (server only). Asked once per review, with the street, city, state
 * and ZIP only: never the name, phone or delivery instructions. Off without
 * KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY. A slow answer, an error or a quota is "unavailable", and the
 * review goes on with the format checks alone.
 *
 * The standard request, without enableUspsCass: Google's docs (read Dec 27, 2026) don't say whether
 * CASS is billed as Enterprise instead of Pro, and it only adds usps_data. A ZIP+4 is used from
 * whichever part of the answer has one. Nothing from the answer is stored or logged; only the address
 * the person then confirms is saved.
 *
 * In test mode it only ever talks to the local fake (KUDOS_TEST_GOOGLE_ADDRESS_URL), never to Google.
 */
import "server-only";
import type { DeliveryDetails } from "@/lib/domain/types";
import { testGoogleAddressUrl } from "@/lib/test-mode";
import { checkDelivery, deliveryInput } from "./delivery";

export const GOOGLE_ADDRESS_URL = "https://addressvalidation.googleapis.com/v1:validateAddress";
export const GOOGLE_TIMEOUT_MS = 3_000;

export type GoogleAnswer =
  /** `entered`: what they typed stands as it is; false when Google changed part of it. */
  | { kind: "confirmed"; entered: boolean; suggested: DeliveryDetails | null }
  | { kind: "unconfirmed"; missingUnit: boolean }
  | { kind: "unavailable" };

export interface GoogleConfig {
  key: string;
  url: string;
}

/** The key and address to use, or null when it's off (no call is made). */
export function googleConfig(env: Record<string, string | undefined> = process.env): GoogleConfig | null {
  const key = env.KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY?.trim();
  if (!key) return null;
  const test = testGoogleAddressUrl();
  if (test.testMode) return test.url ? { key, url: test.url } : null;
  return { key, url: GOOGLE_ADDRESS_URL };
}

interface GoogleResult {
  verdict?: {
    validationGranularity?: string;
    addressComplete?: boolean;
    hasUnconfirmedComponents?: boolean;
    hasReplacedComponents?: boolean;
    hasSpellCorrectedComponents?: boolean;
    possibleNextAction?: string;
  };
  address?: {
    postalAddress?: { regionCode?: string; addressLines?: string[]; locality?: string; administrativeArea?: string; postalCode?: string };
    addressComponents?: { componentType?: string; componentName?: { text?: string } }[];
    missingComponentTypes?: string[];
    unresolvedTokens?: string[];
  };
  uspsData?: { standardizedAddress?: { zipCode?: string; zipCodeExtension?: string } };
}

/** The address as Google writes it, with everything else as they typed it. Null when it isn't one we could ship to. */
function suggestionOf(entered: DeliveryDetails, result: GoogleResult): DeliveryDetails | null {
  const postal = result.address?.postalAddress;
  if (!postal || (postal.regionCode && postal.regionCode !== "US")) return null;
  const lines = (postal.addressLines ?? []).map((l) => l.trim()).filter(Boolean);
  let line1 = lines[0] ?? entered.line1;
  let line2 = lines.length > 1 ? lines.slice(1).join(", ") : null;
  if (!line2 && entered.line2) {
    const unit = result.address?.addressComponents?.find((c) => c.componentType === "subpremise")?.componentName?.text?.trim();
    // The unit as they typed it, without its word: "4B" of "Apt 4B".
    const number = entered.line2.toLowerCase().match(/[a-z0-9]+/g)?.at(-1);
    if (unit && line1.length > unit.length && line1.toLowerCase().endsWith(unit.toLowerCase())) {
      // One line with the unit at its end: split it.
      line2 = line1.slice(-unit.length);
      line1 = line1.slice(0, -unit.length).replace(/[\s,]+$/, "");
    } else if (number && !new RegExp(`\\b${number}\\b`, "i").test(line1.replace(/^\S+/, ""))) {
      // Just the street: their unit stays beside it.
      line2 = entered.line2;
    } else {
      // The unit is somewhere in that line and we can't tell where it starts: nothing to suggest.
      return null;
    }
  }
  const usps = result.uspsData?.standardizedAddress;
  let postalCode = postal.postalCode ?? entered.postalCode;
  if (/^\d{5}$/.test(postalCode) && usps?.zipCode === postalCode && /^\d{4}$/.test(usps.zipCodeExtension ?? "")) postalCode = `${postalCode}-${usps.zipCodeExtension}`;
  const checked = checkDelivery({
    ...deliveryInput(entered),
    line1,
    line2: line2 ?? "",
    noUnit: line2 ? "" : "on",
    city: postal.locality ?? entered.city,
    region: postal.administrativeArea ?? entered.region,
    postalCode,
  });
  return checked.ok ? checked.delivery : null;
}

const place = (d: DeliveryDetails) => [d.line1, d.line2 ?? "", d.city, d.region, d.postalCode].map((x) => x.toLowerCase()).join("|");

/** What one answer means (pure). Confirmed only when Google matched a building, with nothing missing or in doubt. */
export function readGoogleResult(entered: DeliveryDetails, result: GoogleResult): GoogleAnswer {
  const verdict = result.verdict ?? {};
  const missingUnit = verdict.possibleNextAction === "CONFIRM_ADD_SUBPREMISES" || Boolean(result.address?.missingComponentTypes?.includes("subpremise"));
  const confirmed =
    (verdict.validationGranularity === "PREMISE" || verdict.validationGranularity === "SUB_PREMISE") &&
    verdict.addressComplete === true &&
    !verdict.hasUnconfirmedComponents &&
    verdict.possibleNextAction !== "FIX" &&
    !missingUnit &&
    !result.address?.unresolvedTokens?.length;
  if (!confirmed) return { kind: "unconfirmed", missingUnit };
  const suggested = suggestionOf(entered, result);
  const changed = Boolean(verdict.hasReplacedComponents || verdict.hasSpellCorrectedComponents);
  if (suggested && place(suggested) !== place(entered)) return { kind: "confirmed", entered: !changed, suggested };
  // Google says it changed something but gives nothing we can offer: don't call theirs confirmed.
  return changed && !suggested ? { kind: "unconfirmed", missingUnit: false } : { kind: "confirmed", entered: true, suggested: null };
}

export async function askGoogle(
  entered: DeliveryDetails,
  config: GoogleConfig,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<GoogleAnswer> {
  try {
    const res = await (options.fetchImpl ?? fetch)(config.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": config.key },
      body: JSON.stringify({
        address: {
          regionCode: "US",
          administrativeArea: entered.region,
          locality: entered.city,
          postalCode: entered.postalCode,
          addressLines: [entered.line1, ...(entered.line2 ? [entered.line2] : [])],
        },
      }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? GOOGLE_TIMEOUT_MS),
    });
    if (!res.ok) {
      // The status only: never the address, the key or Google's words.
      console.error("address validation unavailable", res.status);
      return { kind: "unavailable" };
    }
    const body = (await res.json()) as { result?: GoogleResult } | null;
    return body?.result?.verdict ? readGoogleResult(entered, body.result) : { kind: "unavailable" };
  } catch (error) {
    console.error("address validation unavailable", error instanceof Error ? error.name : typeof error);
    return { kind: "unavailable" };
  }
}
