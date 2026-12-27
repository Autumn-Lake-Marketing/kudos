/**
 * Delivery details: the format, state and ZIP checks, Google's answers (always a fake fetch), and the
 * review step that ties the final submit to exactly what was reviewed, by the same person.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkDelivery,
  deliveryInput,
  emptyDelivery,
  formatPhone,
  fullAddressText,
  instructionsText,
  normalizePhone,
  type DeliveryInput,
} from "@/lib/address/delivery";
import { askGoogle, googleConfig, GOOGLE_ADDRESS_URL, readGoogleResult } from "@/lib/address/google";
import { lastShipping } from "@/lib/address/last-order";
import { submittedDelivery } from "@/lib/address/mine";
import { confirmDelivery, GOOGLE_PER_MINUTE, personReviewer, REVIEW_AGAIN_TEXT, reviewDelivery } from "@/lib/address/review";
import { US_STATES, zipFitsState, type StateCode } from "@/lib/address/zip";
import { MemoryStore } from "@/lib/data/memory-store";
import { DELIVERY, delivery } from "./delivery";

const typed = (patch: Partial<DeliveryInput> = {}): DeliveryInput => ({ ...deliveryInput(DELIVERY), ...patch });
const errorsOf = (patch: Partial<DeliveryInput>) => {
  const r = checkDelivery(typed(patch));
  return r.ok ? {} : r.errors;
};
const { validation: _v, ...ENTERED } = DELIVERY;

describe("checking the fields", () => {
  it("a whole home address, cleaned", () => {
    expect(checkDelivery(typed({ name: "  Alice   Adams ", phone: "1 (212) 555-0123" }))).toEqual({ ok: true, delivery: ENTERED });
  });

  it("names: two words, any letters, hyphens and apostrophes", () => {
    for (const name of ["Anne-Marie O'Neil", "José Núñez", "חנה כהן", "李 小龍", "J. Smith", "D’Angelo de la Cruz"]) expect(errorsOf({ name }), name).toEqual({});
    for (const name of ["", "Prince", "Anne 7", "- -"]) expect(errorsOf({ name }).name, name).toMatch(/full name/);
  });

  it("phones: ten US digits, however they're written, saved as +1…", () => {
    for (const phone of ["2125550123", "(212) 555-0123", "212.555.0123", "1-212-555-0123", "+1 212 555 0123"]) expect(normalizePhone(phone), phone).toBe("+12125550123");
    for (const phone of ["", "555-0123", "112 555 0123", "012 555 0123", "212 055 0123", "212 155 0123", "+44 20 7946 0123", "+2125550123", "21255501234", "call me", "2125550123 x5"]) expect(normalizePhone(phone), phone).toBeNull();
    expect(formatPhone("+12125550123")).toBe("(212) 555-0123");
    expect(formatPhone("+1 555 0100")).toBe("+1 555 0100");
  });

  it("the street needs a letter and no control characters", () => {
    for (const line1 of ["12 Main St", "Broadway", "PO Box 9", "N5678 County Rd A"]) expect(errorsOf({ line1 }), line1).toEqual({});
    for (const line1 of ["", "   ", "12345"]) expect(errorsOf({ line1 }).line1, line1).toMatch(/street address/);
    expect(errorsOf({ line1: "12 Main\u0000 St" }).line1).toMatch(/character/);
    expect(errorsOf({ line1: `1 ${"a".repeat(200)}` }).line1).toMatch(/200/);
  });

  it("line 2, or saying there's none", () => {
    expect(errorsOf({ line2: "", noUnit: "" }).line2).toMatch(/tick/);
    expect(errorsOf({ line2: "Apt 4B", noUnit: "" })).toEqual({});
    // Both: the unit counts.
    expect(checkDelivery(typed({ line2: "Apt 4B", noUnit: "on" }))).toMatchObject({ ok: true, delivery: { line2: "Apt 4B", noUnit: false } });
  });

  it("a business needs its hours; a home never keeps any; the gate code is optional", () => {
    expect(errorsOf({ addressType: "" }).addressType).toBeTruthy();
    expect(errorsOf({ addressType: "business" }).businessHours).toMatch(/hours/);
    expect(checkDelivery(typed({ businessHours: "9-5" }))).toMatchObject({ ok: true, delivery: { businessHours: null } });
    expect(errorsOf({ leaveAt: "" }).leaveAt).toMatch(/leave the package/);
    expect(checkDelivery(typed({ gateCode: "#4521" }))).toMatchObject({ ok: true, delivery: { gateCode: "#4521" } });
  });

  it("ZIPs: 5 or 9 digits, zeros kept, in the picked state", () => {
    expect(checkDelivery(typed({ region: "MA", postalCode: "02108-1234", city: "Boston" }))).toMatchObject({ ok: true, delivery: { postalCode: "02108-1234" } });
    for (const postalCode of ["", "1234", "123456", "12345-", "12345-12", "ABCDE", "１０００１"]) expect(errorsOf({ postalCode }).postalCode, postalCode).toMatch(/ZIP code/);
    expect(errorsOf({ postalCode: "90210" }).postalCode).toBe("That ZIP code isn't in New York. Check the ZIP code and the state.");
    expect(errorsOf({ region: "ZZ" }).region).toMatch(/Pick the state/);
  });

  it("every state has its capital's ZIP; shared and odd prefixes aren't refused", () => {
    const capitals: Record<StateCode, string> = {
      AL: "36104", AK: "99801", AZ: "85001", AR: "72201", CA: "95814", CO: "80202", CT: "06103", DE: "19901", DC: "20001", FL: "32301", GA: "30303", HI: "96813", ID: "83702", IL: "62701",
      IN: "46225", IA: "50309", KS: "66603", KY: "40601", LA: "70802", ME: "04330", MD: "21401", MA: "02201", MI: "48933", MN: "55102", MS: "39205", MO: "65101", MT: "59623", NE: "68502",
      NV: "89701", NH: "03301", NJ: "08608", NM: "87501", NY: "12207", NC: "27601", ND: "58501", OH: "43215", OK: "73102", OR: "97301", PA: "17101", RI: "02903", SC: "29217", SD: "57501",
      TN: "37219", TX: "78701", UT: "84111", VT: "05602", VA: "23219", WA: "98507", WV: "25301", WI: "53703", WY: "82001",
    };
    expect(US_STATES).toHaveLength(51);
    for (const { code } of US_STATES) expect(zipFitsState(capitals[code], code), code).toBe(true);
    const odd: [string, StateCode][] = [["06390", "NY"], ["83414", "WY"], ["88595", "TX"], ["56901", "DC"], ["00501", "NY"], ["05501", "MA"], ["73301", "TX"], ["86515", "AZ"], ["42223", "TN"], ["63673", "IL"], ["20101", "VA"]];
    for (const [zip, state] of odd) expect(zipFitsState(zip, state), `${zip} ${state}`).toBe(true);
    // Military and territories: gifts ship to the 50 states and DC.
    for (const zip of ["09012", "96201", "34001", "00901", "96910"]) expect(US_STATES.some((s) => zipFitsState(zip, s.code)), zip).toBe(false);
  });
});

describe("filling a form in, and reading an order", () => {
  const old = { name: "Pat Private", line1: "1 Old Road", line2: null, city: "Austin", region: "Texas", postalCode: "78701", country: "USA", phone: "+1 555 0100" };

  it("an older US order fills what it has and leaves the new fields to be asked for", () => {
    expect(deliveryInput(old)).toMatchObject({ line1: "1 Old Road", region: "TX", noUnit: "", addressType: "", leaveAt: "" });
    expect(Object.keys(errorsOf(deliveryInput(old))).sort()).toEqual(["addressType", "leaveAt", "line2", "phone"]);
  });

  it("an address outside the US only fills the name, and still reads on its order", () => {
    const abroad = { ...old, region: null, country: "Example Country" };
    expect(deliveryInput(abroad)).toEqual(emptyDelivery("Pat Private"));
    expect(fullAddressText(abroad)).toBe("Pat Private\n1 Old Road\nAustin, 78701\nExample Country\n+1 555 0100");
    expect(instructionsText(abroad)).toBe("Address type: Not provided\nWhere to leave it: Not provided\nGate or door code: Not provided");
  });

  it("a new one says it all", () => {
    expect(instructionsText(delivery({ addressType: "business", businessHours: "Mon–Fri 9–5" }))).toBe("Address type: Business\nBusiness hours: Mon–Fri 9–5\nWhere to leave it: By the front door\nGate or door code: None");
  });
});

const CONFIG = { key: "test-key", url: GOOGLE_ADDRESS_URL };
const OK = { validationGranularity: "PREMISE", addressComplete: true, possibleNextAction: "ACCEPT" };
const postal = (patch = {}) => ({ regionCode: "US", addressLines: ["9 Example Street"], locality: "New York", administrativeArea: "NY", postalCode: "10001-2345", ...patch });
const answers = (result: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ result }), { status }));

it("the last order's address: their newest request, or a gift whose address they confirmed, never one an admin typed", async () => {
  const at = (day: number) => new Date(Date.UTC(2026, 10, day));
  const to = (line1: string) => delivery({ line1 });
  const store = (gifts: object[]) =>
    ({ listRedemptions: async () => [{ requestedAt: at(3), shipping: to("3 Request St") }, { requestedAt: at(9), shipping: null }], listDirectGifts: async () => gifts }) as unknown as Parameters<typeof lastShipping>[0];
  const admins = { createdAt: at(8), addressConfirmedAt: at(8), shipping: to("8 Admin St") };
  expect((await lastShipping(store([admins]), "p"))!.line1).toBe("3 Request St");
  expect((await lastShipping(store([admins, { createdAt: at(4), addressConfirmedAt: at(5), shipping: to("5 Gift St") }]), "p"))!.line1).toBe("5 Gift St");
  expect((await lastShipping(store([{ createdAt: at(1), addressConfirmedAt: at(2), shipping: to("2 Gift St") }]), "p"))!.line1).toBe("3 Request St");
});

describe("Google Address Validation", () => {
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it("is sent only the street, city, state and ZIP, with the key in a header", async () => {
    const fetchImpl = answers({ verdict: OK, address: { postalAddress: postal() } });
    await askGoogle(ENTERED, CONFIG, { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(GOOGLE_ADDRESS_URL);
    expect(JSON.parse(init!.body as string)).toEqual({ address: { regionCode: "US", administrativeArea: "NY", locality: "New York", postalCode: "10001", addressLines: ["9 Example Street"] } });
    expect(new Headers(init!.headers).get("x-goog-api-key")).toBe("test-key");
    for (const secret of ["Alice", "555", "front door", "test-key"]) expect(`${String(url)}${init!.body as string}`, secret).not.toContain(secret);
  });

  it("confirmed, with a suggestion when Google writes it differently (ZIP+4 included)", () => {
    expect(readGoogleResult(ENTERED, { verdict: OK, address: { postalAddress: postal({ postalCode: "10001" }) } })).toEqual({ kind: "confirmed", entered: true, suggested: null });
    expect(readGoogleResult(ENTERED, { verdict: OK, address: { postalAddress: postal() } })).toEqual({ kind: "confirmed", entered: true, suggested: { ...ENTERED, postalCode: "10001-2345" } });
    // Google changed the street: theirs is confirmed, what was typed isn't.
    expect(readGoogleResult(ENTERED, { verdict: { ...OK, hasReplacedComponents: true }, address: { postalAddress: postal({ addressLines: ["9 Sample Street"] }) } })).toMatchObject({
      kind: "confirmed", entered: false, suggested: { line1: "9 Sample Street", name: "Alice Adams", leaveAt: "By the front door" },
    });
    // USPS's ZIP+4 when the postal address has only five digits.
    expect(readGoogleResult(ENTERED, { verdict: OK, address: { postalAddress: postal({ postalCode: "10001" }) }, uspsData: { standardizedAddress: { zipCode: "10001", zipCodeExtension: "6789" } } })).toMatchObject({ suggested: { postalCode: "10001-6789" } });
  });

  it("keeps the unit on its own line", () => {
    const flat = { ...ENTERED, line2: "apt 4b", noUnit: false };
    const result = { verdict: { ...OK, validationGranularity: "SUB_PREMISE" }, address: { postalAddress: postal({ addressLines: ["9 Example Street APT 4B"], postalCode: "10001" }), addressComponents: [{ componentType: "subpremise", componentName: { text: "APT 4B" } }] } };
    expect(readGoogleResult(flat, result)).toEqual({ kind: "confirmed", entered: true, suggested: null });
    expect(readGoogleResult(flat, { ...result, address: { postalAddress: postal({ addressLines: ["9 Example Street APT 4B"] }), addressComponents: result.address.addressComponents } })).toMatchObject({ suggested: { line1: "9 Example Street", line2: "APT 4B", postalCode: "10001-2345" } });
  });

  it("a corrected street without the unit keeps theirs beside it; one we can't split is never offered as Google's (CI, Dec 27)", () => {
    const flat = { ...ENTERED, line1: "7 Mispelled Street", line2: "Apt 4B", noUnit: false };
    const corrected = (line: string) => ({ verdict: { ...OK, hasSpellCorrectedComponents: true }, address: { postalAddress: postal({ addressLines: [line], postalCode: "10001-4321" }) } });
    expect(readGoogleResult(flat, corrected("100 Suggested Avenue"))).toMatchObject({ kind: "confirmed", entered: false, suggested: { line1: "100 Suggested Avenue", line2: "Apt 4B", noUnit: false, postalCode: "10001-4321" } });
    expect(readGoogleResult(flat, corrected("100 Suggested Avenue Unit 4B"))).toEqual({ kind: "unconfirmed", missingUnit: false });
    // The house number isn't the unit.
    expect(readGoogleResult({ ...flat, line2: "Unit 100" }, corrected("100 Suggested Avenue"))).toMatchObject({ suggested: { line1: "100 Suggested Avenue", line2: "Unit 100" } });
  });

  it.each([
    [{ ...OK, addressComplete: false }],
    [{ ...OK, hasUnconfirmedComponents: true }],
    [{ ...OK, validationGranularity: "ROUTE" }],
    [{ ...OK, possibleNextAction: "FIX" }],
    [{}],
  ])("isn't confirmed: %j", (verdict) => {
    expect(readGoogleResult(ENTERED, { verdict, address: { postalAddress: postal() } })).toMatchObject({ kind: "unconfirmed" });
  });

  it("says when a unit seems to be missing", () => {
    expect(readGoogleResult(ENTERED, { verdict: { ...OK, possibleNextAction: "CONFIRM_ADD_SUBPREMISES" } })).toEqual({ kind: "unconfirmed", missingUnit: true });
  });

  it("an error, a quota, junk, no network or a slow answer is “unavailable”, and nothing private is logged", async () => {
    const failing: (typeof fetch)[] = [
      answers({}, 500),
      answers({}, 429),
      answers({}, 403),
      vi.fn(async () => new Response("<html>")),
      vi.fn(async () => Promise.reject(new TypeError("fetch failed: 9 Example Street"))),
      vi.fn((_url, init) => new Promise<Response>((_, fail) => init!.signal!.addEventListener("abort", () => fail(init!.signal!.reason)))),
    ];
    for (const fetchImpl of failing) expect(await askGoogle(ENTERED, CONFIG, { fetchImpl, timeoutMs: 20 })).toEqual({ kind: "unavailable" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/Example Street|test-key/);
  });

  it("is off without the key; a local address for tests is ignored outside test mode", () => {
    expect(googleConfig({})).toBeNull();
    expect(googleConfig({ KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY: " " })).toBeNull();
    vi.stubEnv("KUDOS_TEST_GOOGLE_ADDRESS_URL", "http://127.0.0.1:4011/");
    expect(googleConfig({ KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY: "k" })).toEqual({ key: "k", url: GOOGLE_ADDRESS_URL });
    vi.unstubAllEnvs();
  });

  it("in test mode only the local fake is ever asked, never Google", () => {
    const on = { KUDOS_TEST_AUTH: "1", KUDOS_TEST_AUTH_SECRET: "s".repeat(32), KUDOS_ENVIRONMENT: "test", VERCEL: "", NEXT_PUBLIC_SITE_URL: "http://localhost:3000", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" };
    for (const [k, v] of Object.entries(on)) vi.stubEnv(k, v);
    const key = { KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY: "k" };
    for (const url of ["", GOOGLE_ADDRESS_URL, "http://fake.example.com/", "https://127.0.0.1:4011/"]) {
      vi.stubEnv("KUDOS_TEST_GOOGLE_ADDRESS_URL", url);
      expect(googleConfig(key), url).toBeNull();
    }
    vi.stubEnv("KUDOS_TEST_GOOGLE_ADDRESS_URL", "http://127.0.0.1:4011/validate");
    expect(googleConfig(key)).toEqual({ key: "k", url: "http://127.0.0.1:4011/validate" });
    vi.unstubAllEnvs();
  });
});

describe("the review step", () => {
  const ME = personReviewer("p1");
  let store: MemoryStore;
  beforeEach(() => {
    store = new MemoryStore();
  });
  const review = async (input = typed(), options: Parameters<typeof reviewDelivery>[3] = { google: null }, by = ME) => {
    const r = await reviewDelivery(store, by, input, options);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    return r.review;
  };
  const google = (fetchImpl: typeof fetch) => ({ google: CONFIG, fetchImpl });

  it("no key: no call, format checked only, and exactly that can be confirmed", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const r = await review();
    expect(r).toMatchObject({ enteredStatus: "format_only", suggested: null, entered: { postalCode: "10001" } });
    expect(await confirmDelivery(store, ME, r.checkId, typed())).toEqual({ ok: true, delivery: DELIVERY });
    // Sending the same confirmation again still works (a repeated submit makes one order).
    expect((await confirmDelivery(store, ME, r.checkId, typed())).ok).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("changing any field, another person, an old or made-up review: review it again", async () => {
    const r = await review();
    const changes: Partial<DeliveryInput>[] = [{ name: "Alice Other" }, { phone: "2125550199" }, { line1: "10 Example Street" }, { line2: "Apt 1" }, { city: "Brooklyn" }, { postalCode: "10002" }, { leaveAt: "Out back" }, { gateCode: "1" }, { addressType: "business", businessHours: "9-5" }];
    for (const change of changes) expect(await confirmDelivery(store, ME, r.checkId, typed(change)), JSON.stringify(change)).toEqual({ ok: false, message: REVIEW_AGAIN_TEXT });
    expect((await confirmDelivery(store, personReviewer("p2"), r.checkId, typed())).ok).toBe(false);
    expect((await confirmDelivery(store, "admin:p1", r.checkId, typed())).ok).toBe(false);
    for (const id of ["", "nope", "00000000-0000-4000-8000-000000000000"]) expect((await confirmDelivery(store, ME, id, typed())).ok).toBe(false);
    expect((await confirmDelivery(store, ME, r.checkId, typed(), new Date(Date.now() + 3 * 3_600_000))).ok).toBe(false);
  });

  it("a bad format is never confirmed, whatever was reviewed", async () => {
    const r = await review();
    expect(await confirmDelivery(store, ME, r.checkId, typed({ postalCode: "90210" }))).toMatchObject({ ok: false, errors: { postalCode: expect.stringContaining("isn't in New York") } });
  });

  it("the suggestion or what was typed, each with how it was checked", async () => {
    const fixed = answers({ verdict: { ...OK, hasReplacedComponents: true }, address: { postalAddress: postal({ addressLines: ["9 Sample Street"] }) } });
    const r = await review(typed(), google(fixed));
    expect(r).toMatchObject({ enteredStatus: "unconfirmed", suggested: { line1: "9 Sample Street", postalCode: "10001-2345" } });
    expect(await confirmDelivery(store, ME, r.checkId, typed({ line1: "9 Sample Street", postalCode: "10001-2345" }))).toMatchObject({ ok: true, delivery: { validation: "confirmed" } });
    expect(await confirmDelivery(store, ME, r.checkId, typed())).toMatchObject({ ok: true, delivery: { validation: "unconfirmed" } });
  });

  it("an address Google couldn't confirm needs their say-so on the server too", async () => {
    const r = await review(typed(), google(answers({ verdict: { ...OK, hasReplacedComponents: true }, address: { postalAddress: postal({ addressLines: ["9 Sample Street"] }) } })));
    const submit = (extra: Record<string, string>) => {
      const form = new FormData();
      for (const [k, v] of Object.entries({ ...typed(), addressCheckId: r.checkId, ...extra })) form.set(k, v);
      return submittedDelivery(store, ME, form);
    };
    expect(await submit({})).toMatchObject({ ok: false, result: { ok: false, message: expect.stringContaining("Tick that it's right") } });
    expect(await submit({ addressIsRight: "on" })).toMatchObject({ ok: true, delivery: { validation: "unconfirmed" } });
    // Google's own version needs no tick.
    expect((await submit({ line1: "9 Sample Street", postalCode: "10001-2345" })).ok).toBe(true);
  });

  it("asks Google once per review, never for a bad format, and not past the limit", async () => {
    const fetchImpl = answers({ verdict: OK, address: { postalAddress: postal({ postalCode: "10001" }) } });
    expect((await reviewDelivery(store, ME, typed({ city: "" }), google(fetchImpl))).ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    for (let i = 0; i < GOOGLE_PER_MINUTE; i++) expect((await review(typed(), google(fetchImpl))).enteredStatus).toBe("confirmed");
    expect((await review(typed(), google(fetchImpl))).enteredStatus).toBe("format_only");
    expect(fetchImpl).toHaveBeenCalledTimes(GOOGLE_PER_MINUTE);
    expect((await review(typed(), google(fetchImpl), personReviewer("p2"))).enteredStatus).toBe("confirmed");
  });

  it("what's kept of a review has no address in it", async () => {
    await review(typed({ gateCode: "4521" }));
    expect(JSON.stringify(store.addressChecks)).not.toMatch(/Example|Alice|4521|New York|10001|555/);
  });
});
