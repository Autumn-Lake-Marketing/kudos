/**
 * QR recognition's pure rules: text clean-up and escaping, the signed form token and client hash,
 * rate limit rules, scope and the picker's search (≤ 8, names only, ≥ 2 letters), brand colours
 * and contrast, the logo's byte sniffing, tokens and the code editor's form.
 */
import { describe, expect, it } from "vitest";
import type { KudosGroup, Person, QrCode } from "@/lib/domain/types";
import { brandOf, contrastRatio, contrastWarnings, DEFAULT_PRIMARY, normalizeHex, parseBrandForm, qrColors, QR_FALLBACK_DARK, textOn } from "@/lib/qr/brand";
import { parseQrCodeForm } from "@/lib/qr/codes";
import { checkFormToken, clientHash, clientIp, clientKey, FORM_MAX_AGE_MS, issueFormToken, personClientHash } from "@/lib/qr/form-token";
import { clientRules, codeRules, QR_LIMITS } from "@/lib/qr/limits";
import { checkLogo, isLogoPath, logoPath, MAX_LOGO_BYTES } from "@/lib/qr/logo";
import { inScope, MAX_MATCHES, nameMatches, pickerQuery, scopeChips, searchPeople } from "@/lib/qr/scope";
import { cleanLine, cleanMessage, linkCount, messageProblem, slackSafe, slackSafeName, visitorProblem, xmlEscape } from "@/lib/qr/text";
import { isQrToken, newQrToken } from "@/lib/qr/token";

const person = (id: string, name: string, over: Partial<Person> = {}): Person => ({
  id,
  slackUserId: `U${id}`,
  email: `${id}@example.com`,
  displayName: name.split(" ")[0]!,
  realName: name,
  avatarUrl: `https://example.com/${id}.png`,
  title: "Engineer",
  isActive: true,
  isBot: false,
  isGuest: false,
  ...over,
});
const code = (over: Partial<QrCode> = {}): QrCode => ({
  id: "c1",
  label: "Lobby",
  token: "t".repeat(43),
  mode: "external",
  moderated: true,
  scope: "everyone",
  groupIds: [],
  personIds: [],
  headline: null,
  prompt: null,
  active: true,
  createdBy: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  rotatedAt: null,
  ...over,
});

describe("text", () => {
  it("cleans messages and one-line fields: control and invisible characters go, CRLF becomes LF", () => {
    expect(cleanMessage("  Hi\r\nthere\u0007‮!\n\n\n\nBye  ")).toBe("Hi\nthere!\n\nBye");
    expect(cleanMessage("tab\tstays")).toBe("tab\tstays");
    expect(cleanLine(" Dana\n\tVisitor\u0000 ​")).toBe("Dana Visitor");
  });

  it("counts links and caps them at 2", () => {
    expect(linkCount("https://a.example http://b.example www.c.example")).toBe(3);
    expect(linkCount("no links here, just example.com")).toBe(0);
    expect(messageProblem("see https://a.example and www.b.example")).toBeNull();
    expect(messageProblem("https://a https://b https://c")).toBe("Keep it to 2 links or fewer");
    expect(messageProblem("")).toBe("Write a message");
    expect(messageProblem("x".repeat(1001))).toBe("Keep the message to 1,000 characters");
    expect(messageProblem("😀".repeat(1000))).toBeNull();
    // A teammate's note is stored Slack-safe in a kudos (3,000 characters at most): & becomes &amp;.
    expect(messageProblem("&".repeat(601), { kudos: true })).toBe("That message is too long once it's formatted for Slack. Please shorten it");
    expect(messageProblem("&".repeat(601))).toBeNull();
    expect(messageProblem("&".repeat(600), { kudos: true })).toBeNull();
  });

  it("escapes for Slack: no <!channel>, @here or <url|label> injection", () => {
    const evil = "<!channel> @here @everyone <https://evil.example|Click me> <@U123> &amp;";
    const safe = slackSafe(evil);
    expect(safe).not.toMatch(/[<>]/);
    expect(safe).not.toMatch(/[@!](here|channel|everyone)(?![\p{L}\p{N}_])/iu);
    expect(safe).toContain("&lt;https://evil.example|Click me&gt;");
    expect(safe).toContain("&amp;amp;");
    expect(slackSafe("@hereby is fine")).toBe("@hereby is fine");
    expect(slackSafeName("*Dana* _the_ ~great~ `x` <!here>")).toBe("Dana the great x &lt;!​here&gt;");
  });

  it("escapes for SVG", () => {
    expect(xmlEscape(`<a href="x">'Tom & Jerry'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&apos;Tom &amp; Jerry&apos;&lt;/a&gt;");
  });

  it("checks a visitor's name, organization and email", () => {
    expect(visitorProblem({ name: "Dana", org: "", email: "" })).toBeNull();
    expect(visitorProblem({ name: "", org: "", email: "" })).toEqual({ field: "name", error: "Add your name" });
    expect(visitorProblem({ name: "x".repeat(81), org: "", email: "" })?.field).toBe("name");
    expect(visitorProblem({ name: "Dana", org: "x".repeat(81), email: "" })?.field).toBe("org");
    expect(visitorProblem({ name: "Dana", org: "", email: "nope" })?.field).toBe("email");
    expect(visitorProblem({ name: "Dana", org: "", email: "dana@example.com" })).toBeNull();
    expect(visitorProblem({ name: "Dana www.spam.example", org: "", email: "" })).toEqual({ field: "name", error: "Leave links out of your name" });
    expect(visitorProblem({ name: "Dana", org: "https://spam.example", email: "" })).toEqual({ field: "org", error: "Leave links out of the organization" });
  });
});

describe("form token and client hash", () => {
  const key = "test-key-0123456789";
  const t0 = new Date("2026-12-01T10:00:00Z");
  const at = (ms: number) => new Date(t0.getTime() + ms);

  it("comes back between 3 seconds and 2 hours, for the same code, signed with our key", () => {
    const token = issueFormToken({ key, codeId: "c1", now: t0 });
    expect(checkFormToken(token, { key, codeId: "c1", now: at(1_000) })).toEqual({ ok: false, reason: "too_fast" });
    const ok = checkFormToken(token, { key, codeId: "c1", now: at(3_000) });
    expect(ok.ok).toBe(true);
    expect(checkFormToken(token, { key, codeId: "c1", now: at(FORM_MAX_AGE_MS) }).ok).toBe(true);
    expect(checkFormToken(token, { key, codeId: "c1", now: at(FORM_MAX_AGE_MS + 1) })).toEqual({ ok: false, reason: "expired" });
    expect(checkFormToken(token, { key, codeId: "c2", now: at(5_000) })).toEqual({ ok: false, reason: "invalid" });
    expect(checkFormToken(token, { key: "another-key-xxxxxx", codeId: "c1", now: at(5_000) })).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses a token with a moved clock, a swapped nonce or junk", () => {
    const token = issueFormToken({ key, codeId: "c1", now: t0 });
    const [c, issued, nonce, sig] = token.split(".");
    const back = `${c}.${Number(issued) - 60_000}.${nonce}.${sig}`;
    expect(checkFormToken(back, { key, codeId: "c1", now: at(5_000) }).ok).toBe(false);
    expect(checkFormToken(`${c}.${issued}.${"A".repeat(24)}.${sig}`, { key, codeId: "c1", now: at(5_000) }).ok).toBe(false);
    for (const junk of ["", "a.b.c", "x".repeat(400), `${token}.extra`]) expect(checkFormToken(junk, { key, codeId: "c1", now: at(5_000) }).ok).toBe(false);
    expect(checkFormToken(token, { key: "", codeId: "c1", now: at(5_000) }).ok).toBe(false);
  });

  it("each token has its own nonce (the submission's one-time key)", () => {
    const a = checkFormToken(issueFormToken({ key, codeId: "c1", now: t0 }), { key, codeId: "c1", now: at(5_000) });
    const b = checkFormToken(issueFormToken({ key, codeId: "c1", now: t0 }), { key, codeId: "c1", now: at(5_000) });
    expect(a.ok && b.ok && a.nonce !== b.nonce).toBe(true);
    if (a.ok) expect(a.nonce).toMatch(/^[A-Za-z0-9_-]{24}$/);
  });

  it("the client hash is a keyed HMAC of the IP, never the IP", () => {
    const h = clientHash("203.0.113.9", key);
    expect(h).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(h).not.toContain("203");
    expect(clientHash("203.0.113.9", key)).toBe(h);
    expect(clientHash("203.0.113.10", key)).not.toBe(h);
    expect(clientHash("203.0.113.9", "other-key-xxxxxxx")).not.toBe(h);
    expect(() => clientHash("1.2.3.4", "")).toThrow();
  });

  it("a client is an IPv4 address, an IPv6 /64 (one subscriber's whole range), or a signed-in teammate", () => {
    expect(clientKey("203.0.113.5")).toBe("203.0.113.5");
    expect(clientKey("::ffff:203.0.113.5")).toBe("203.0.113.5");
    expect(clientKey("::ffff:cb00:7105")).toBe("203.0.113.5");
    expect(clientKey("0:0:0:0:0:ffff:102:304")).toBe("1.2.3.4");
    expect(clientKey("2001:db8:abcd:12:1:2:3:4")).toBe("2001:db8:abcd:12::/64");
    expect(clientKey("2001:DB8:ABCD:0012::99")).toBe("2001:db8:abcd:12::/64");
    expect(clientKey("garbage")).toBe("unknown");
    expect(clientHash("2001:db8:abcd:12::1", key)).toBe(clientHash("2001:db8:abcd:12:ffff:ffff:ffff:ffff", key));
    expect(clientHash("2001:db8:abcd:13::1", key)).not.toBe(clientHash("2001:db8:abcd:12::1", key));
    expect(clientHash("::ffff:203.0.113.5", key)).toBe(clientHash("203.0.113.5", key));
    expect(personClientHash("p1", key)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(personClientHash("p1", key)).not.toBe(personClientHash("p2", key));
  });

  it("the picker's check takes a fresh token (no minimum age), still signed, for this code, not expired", () => {
    const token = issueFormToken({ key, codeId: "c1", now: t0 });
    expect(checkFormToken(token, { key, codeId: "c1", now: t0, minAgeMs: 0 }).ok).toBe(true);
    expect(checkFormToken(token, { key, codeId: "c2", now: t0, minAgeMs: 0 }).ok).toBe(false);
    expect(checkFormToken(token, { key, codeId: "c1", now: at(FORM_MAX_AGE_MS + 1), minAgeMs: 0 })).toEqual({ ok: false, reason: "expired" });
  });

  it("reads the client IP from the platform's headers", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(clientIp(new Headers({ "x-real-ip": "2001:db8::1" }))).toBe("2001:db8::1");
    expect(clientIp(new Headers({ "x-forwarded-for": "<script>" }))).toBe("unknown");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("rate limit rules", () => {
  it("sends: 5 an hour per client per code, 100 a day per code; lookups: 30 in 10 minutes and 300 a day per client, 2,000 a day per code", () => {
    expect(clientRules("submit", "c1", "h1")).toEqual([{ bucket: "client:c1:h1", limit: 5, seconds: 3600 }]);
    expect(codeRules("submit", "c1")).toEqual([{ bucket: "code:c1", limit: 100, seconds: 86400 }]);
    expect(clientRules("lookup", "c1", "h1")).toEqual([
      { bucket: "client:c1:h1", limit: QR_LIMITS.lookupsPerClient.limit, seconds: 600 },
      { bucket: "client-day:c1:h1", limit: 300, seconds: 86400 },
    ]);
    expect(codeRules("lookup", "c1")).toEqual([{ bucket: "code:c1", limit: 2000, seconds: 86400 }]);
  });
});

describe("scope and the picker", () => {
  const people = [
    person("p1", "Dana Lee"),
    person("p2", "Daniel Cohen"),
    person("p3", "Adam Dahan"),
    person("p4", "Guest Dawn", { isGuest: true }),
    person("p5", "Bot Dave", { isBot: true }),
    person("p6", "Gone Dalia", { isActive: false }),
    person("p7", "José Dávila"),
    ...Array.from({ length: 20 }, (_, i) => person(`d${i}`, `Daria ${String.fromCharCode(65 + i)}`)),
  ];
  const groups: KudosGroup[] = [{ id: "g1", name: "Desk", memberIds: ["p1", "p3"], createdBy: null, createdAt: new Date(), updatedAt: new Date() }];

  it("needs at least 2 letters; matches the start of words, accents ignored", () => {
    expect(pickerQuery("d")).toBeNull();
    expect(pickerQuery("  ")).toBeNull();
    expect(pickerQuery(42)).toBeNull();
    expect(pickerQuery("Da")).toBe("da");
    // One-letter words can't stand in for two letters ("a a" would match everyone with an "a" word).
    expect(pickerQuery("a a")).toBeNull();
    expect(pickerQuery("a b c")).toBeNull();
    expect(pickerQuery("a ab")).toBe("a ab");
    expect(pickerQuery("ab cd ef gh ij")).toBeNull();
    expect(nameMatches("da le", "Dana Lee")).toBe(true);
    expect(nameMatches("ana", "Dana Lee")).toBe(false);
    expect(nameMatches("dav", "José Dávila")).toBe(true);
  });

  it("returns at most 8 counted people in scope as {id, displayName} only: no email, title, Slack id; the asker left out", () => {
    const q = pickerQuery("da")!;
    const found = searchPeople(people, { code: code(), groups, query: q });
    expect(found).toHaveLength(MAX_MATCHES);
    for (const m of found) expect(Object.keys(m).sort()).toEqual(["displayName", "id"]);
    expect(found.map((m) => m.id)).not.toContain("p4");
    expect(found.map((m) => m.id)).not.toContain("p5");
    expect(found.map((m) => m.id)).not.toContain("p6");
    expect(JSON.stringify(found)).not.toMatch(/example\.com|Engineer|"U/);
    expect(searchPeople(people, { code: code(), groups, query: pickerQuery("dana")!, excludeId: "p1" })).toEqual([]);
  });

  it("internal codes add the avatar; groups and people scopes narrow it", () => {
    const internal = searchPeople(people, { code: code({ mode: "internal" }), groups, query: pickerQuery("dana")! });
    expect(internal).toEqual([{ id: "p1", displayName: "Dana Lee", avatarUrl: "https://example.com/p1.png" }]);
    const byGroup = searchPeople(people, { code: code({ scope: "groups", groupIds: ["g1"] }), groups, query: pickerQuery("da")! });
    expect(byGroup.map((m) => m.id).sort()).toEqual(["p1", "p3"]);
    expect(inScope(code({ scope: "people", personIds: ["p2"] }), people[1]!, groups)).toBe(true);
    expect(inScope(code({ scope: "people", personIds: ["p4"] }), people[3]!, groups)).toBe(false);
  });

  it("a scope of 20 people or fewer shows chips (names only); everyone never does", () => {
    expect(scopeChips(code(), people, groups)).toBeNull();
    expect(scopeChips(code({ scope: "groups", groupIds: ["g1"] }), people, groups)).toEqual([
      { id: "p3", displayName: "Adam Dahan" },
      { id: "p1", displayName: "Dana Lee" },
    ]);
    const many = code({ scope: "people", personIds: people.map((p) => p.id) });
    expect(scopeChips(many, people, groups)).toBeNull();
    expect(scopeChips(code({ scope: "groups", groupIds: ["g1"] }), people, groups, "p1")).toEqual([{ id: "p3", displayName: "Adam Dahan" }]);
  });
});

describe("brand", () => {
  it("normalizes colours and falls back to defaults", () => {
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex("12AbEf")).toBe("#12abef");
    expect(normalizeHex("red")).toBeNull();
    expect(normalizeHex("#12345")).toBeNull();
    expect(brandOf({ brandName: null, brandPrimary: null, brandAccent: null, brandLogoPath: null })).toMatchObject({ name: "Kudos", primary: DEFAULT_PRIMARY });
  });

  it("QR codes are dark on light: a light primary is replaced by near-black; contrast warnings", () => {
    expect(qrColors({ primary: "#1a237e" })).toEqual({ dark: "#1a237e", light: "#ffffff" });
    expect(qrColors({ primary: "#ffeb3b" })).toEqual({ dark: QR_FALLBACK_DARK, light: "#ffffff" });
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(textOn("#ffeb3b")).toBe("#111111");
    expect(textOn("#1a237e")).toBe("#ffffff");
    expect(contrastWarnings({ primary: "#1a237e", accent: "#f5b72f" })).toEqual([]);
    expect(contrastWarnings({ primary: "#ffeb3b", accent: "#ffeb3c" })).toHaveLength(2);
  });

  it("parses the Branding form", () => {
    expect(parseBrandForm({ name: " Acme  Hotel ", primary: "#1A237E", accent: "" })).toEqual({ ok: true, value: { brandName: "Acme Hotel", brandPrimary: "#1a237e", brandAccent: null } });
    expect(parseBrandForm({ name: "x".repeat(61), primary: "", accent: "" }).ok).toBe(false);
    expect(parseBrandForm({ name: "", primary: "blue", accent: "" })).toEqual({ ok: false, message: "The primary colour must look like #5b45c9." });
  });
});

describe("logo", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  const webp = new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8 ")]);
  const svg = new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
  const gif = new Uint8Array(Buffer.from("GIF89a......"));

  it("accepts PNG, JPEG and WebP by their bytes; refuses SVG, GIF, empty and over 1 MB", () => {
    expect(checkLogo(png)).toEqual({ ok: true, contentType: "image/png", ext: "png" });
    expect(checkLogo(jpeg)).toEqual({ ok: true, contentType: "image/jpeg", ext: "jpg" });
    expect(checkLogo(webp)).toEqual({ ok: true, contentType: "image/webp", ext: "webp" });
    expect(checkLogo(svg)).toEqual({ ok: false, message: "The logo must be a PNG, JPG or WebP image." });
    expect(checkLogo(gif).ok).toBe(false);
    expect(checkLogo(new Uint8Array()).ok).toBe(false);
    const big = new Uint8Array(MAX_LOGO_BYTES + 1);
    big.set(png);
    expect(checkLogo(big)).toEqual({ ok: false, message: "The logo is over 1 MB. Use a smaller file." });
  });

  it("logo paths are logo/<uuid>.<ext> (what the database's check allows)", () => {
    const p = logoPath("png");
    expect(isLogoPath(p)).toBe(true);
    expect(isLogoPath("logo/../x.png")).toBe(false);
    expect(isLogoPath("logo/x.svg")).toBe(false);
  });
});

describe("tokens and the code editor", () => {
  it("tokens are 32 random bytes in base64url", () => {
    const t = newQrToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isQrToken(t)).toBe(true);
    expect(newQrToken()).not.toBe(t);
    for (const bad of ["", "short", "../../etc/passwd", "t".repeat(42), "t".repeat(42) + "!"]) expect(isQrToken(bad)).toBe(false);
  });

  it("the editor's form: external codes are always moderated; scope lists only for their scope", () => {
    const fd = new FormData();
    for (const [k, v] of [["label", " Front desk "], ["mode", "external"], ["scope", "people"], ["personIds", "p1"], ["personIds", "p1"], ["groupIds", "g1"], ["active", "on"]]) fd.append(k!, v!);
    expect(parseQrCodeForm(fd)).toEqual({
      ok: true,
      value: { label: "Front desk", mode: "external", moderated: true, scope: "people", groupIds: [], personIds: ["p1"], headline: null, prompt: null, active: true },
    });
    const internal = new FormData();
    for (const [k, v] of [["label", "Lobby"], ["mode", "internal"], ["scope", "everyone"]]) internal.append(k!, v!);
    expect(parseQrCodeForm(internal)).toMatchObject({ ok: true, value: { moderated: false, active: false } });
    const bad = new FormData();
    bad.append("label", "x");
    bad.append("mode", "everyone");
    expect(parseQrCodeForm(bad)).toEqual({ ok: false, message: "Pick who uses the code: teammates or visitors." });
  });
});
