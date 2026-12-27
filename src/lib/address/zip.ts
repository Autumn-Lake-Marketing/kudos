/**
 * US states and the first three digits of their ZIP codes (pure data and lookups).
 *
 * Source: made from two public datasets on Dec 27, 2026, not typed by hand:
 *   - GeoNames postal codes, US.zip (CC BY 4.0, https://download.geonames.org/export/zip/): the state
 *     USPS files each ZIP code under, including the ones with no homes (PO boxes, the IRS);
 *   - the Census Bureau's 2020 ZCTA to county file (tab20_zcta520_county20_natl.txt): every state a
 *     ZIP code's area reaches into.
 * A prefix is listed under every state either file puts it in, so shared ones (063 is Connecticut and
 * Fishers Island, NY; 834 is Idaho and Alta, WY) and odd ones (569 for DC, 885 for El Paso) aren't
 * refused. Military and territory prefixes are left out: gifts ship to the 50 states and DC.
 */

const ZIP_PREFIXES = {
  AK: "995-999",
  AL: "301 350-352 354-369 388",
  AR: "387 657 716-729 755",
  AZ: "845 850-853 855-857 859-860 863-865 873",
  CA: "890 894 900-908 910-928 930-961 976",
  CO: "691 800-816 820",
  CT: "060-069",
  DC: "200 202-205 569",
  DE: "197-199 218-219",
  FL: "320-339 341-342 344 346-347 349",
  GA: "300-319 368 398-399",
  HI: "967-968",
  IA: "500-516 520-528 560 570",
  ID: "598 831-838 898 979 990-991",
  IL: "600-620 622-629 636",
  IN: "460-479",
  KS: "660-662 664-679 683-684 689-690",
  KY: "380 385 400-418 420-427",
  LA: "700-701 703-708 710-714 717",
  MA: "010-028 055",
  MD: "199 205-212 214-219",
  ME: "035 039-049",
  MI: "480-499 545",
  MN: "513 550-551 553-567 570 580 582",
  MO: "516 525-526 630-631 633-641 644-658 726",
  MS: "383 386-397",
  MT: "577 586 590-599 828",
  NC: "270-289",
  ND: "567 572 574 576 580-588 592",
  NE: "515 577 665 669 680-681 683-693 807 820",
  NH: "030-038",
  NJ: "070-089",
  NM: "798-799 811 865 870-871 873-884",
  NV: "840 889-891 893-895 897-898",
  NY: "005 063 100-149",
  OH: "430-459",
  OK: "719 730-731 734-741 743-749",
  OR: "894 970-979 993",
  PA: "150-196",
  RI: "028-029",
  SC: "290-299",
  SD: "510 561-562 570-577 580 584-586 687 692-693 827",
  TN: "307 370-385 409 422 426 723",
  TX: "733 739 750-770 772-799 884-885",
  UT: "813 829 833 840-847 860 865",
  VA: "201 205 220-246 270 286 376-377",
  VT: "050-054 056-059",
  WA: "838 980-986 988-994",
  WI: "530-532 534-535 537-549",
  WV: "201 246-268",
  WY: "577 820-831 834",
} as const;

export type StateCode = keyof typeof ZIP_PREFIXES;

/** Every state (and DC) by its two-letter code, A to Z by name. */
export const US_STATES: readonly { code: StateCode; name: string }[] = [
  { code: "AL", name: "Alabama" },
  { code: "AK", name: "Alaska" },
  { code: "AZ", name: "Arizona" },
  { code: "AR", name: "Arkansas" },
  { code: "CA", name: "California" },
  { code: "CO", name: "Colorado" },
  { code: "CT", name: "Connecticut" },
  { code: "DE", name: "Delaware" },
  { code: "DC", name: "District of Columbia" },
  { code: "FL", name: "Florida" },
  { code: "GA", name: "Georgia" },
  { code: "HI", name: "Hawaii" },
  { code: "ID", name: "Idaho" },
  { code: "IL", name: "Illinois" },
  { code: "IN", name: "Indiana" },
  { code: "IA", name: "Iowa" },
  { code: "KS", name: "Kansas" },
  { code: "KY", name: "Kentucky" },
  { code: "LA", name: "Louisiana" },
  { code: "ME", name: "Maine" },
  { code: "MD", name: "Maryland" },
  { code: "MA", name: "Massachusetts" },
  { code: "MI", name: "Michigan" },
  { code: "MN", name: "Minnesota" },
  { code: "MS", name: "Mississippi" },
  { code: "MO", name: "Missouri" },
  { code: "MT", name: "Montana" },
  { code: "NE", name: "Nebraska" },
  { code: "NV", name: "Nevada" },
  { code: "NH", name: "New Hampshire" },
  { code: "NJ", name: "New Jersey" },
  { code: "NM", name: "New Mexico" },
  { code: "NY", name: "New York" },
  { code: "NC", name: "North Carolina" },
  { code: "ND", name: "North Dakota" },
  { code: "OH", name: "Ohio" },
  { code: "OK", name: "Oklahoma" },
  { code: "OR", name: "Oregon" },
  { code: "PA", name: "Pennsylvania" },
  { code: "RI", name: "Rhode Island" },
  { code: "SC", name: "South Carolina" },
  { code: "SD", name: "South Dakota" },
  { code: "TN", name: "Tennessee" },
  { code: "TX", name: "Texas" },
  { code: "UT", name: "Utah" },
  { code: "VT", name: "Vermont" },
  { code: "VA", name: "Virginia" },
  { code: "WA", name: "Washington" },
  { code: "WV", name: "West Virginia" },
  { code: "WI", name: "Wisconsin" },
  { code: "WY", name: "Wyoming" },
];

const NAMES = new Map<string, string>(US_STATES.map((s) => [s.code, s.name]));

export function isStateCode(value: string): value is StateCode {
  return NAMES.has(value);
}

export function stateName(code: string): string {
  return NAMES.get(code) ?? code;
}

/** A state's code from its code or its name, any case ("tx", "Texas"); null for anything else. */
export function stateCodeOf(text: string | null | undefined): StateCode | null {
  const value = text?.trim() ?? "";
  if (isStateCode(value.toUpperCase())) return value.toUpperCase() as StateCode;
  return US_STATES.find((s) => s.name.toLowerCase() === value.toLowerCase())?.code ?? null;
}

/** Whether a ZIP code's first three digits are used in this state. */
export function zipFitsState(zip: string, state: StateCode): boolean {
  const prefix = Number(zip.slice(0, 3));
  return ZIP_PREFIXES[state].split(" ").some((part) => {
    const [from, to] = part.split("-");
    return prefix >= Number(from) && prefix <= Number(to ?? from);
  });
}
