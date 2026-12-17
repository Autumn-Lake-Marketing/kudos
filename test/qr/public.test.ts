/**
 * The public QR surface (step 5): /q/<token>, the picker API and the form action, internal and
 * external, with every abuse control. Unknown, malformed, switched-off and rotated tokens get the
 * same generic page and nothing else is read; the picker answers ≤ 8 names only, in scope, after
 * 2 letters, same-origin, rate-limited; the form checks the origin, the per-client and per-code
 * limits, the honeypot, the signed form token (too fast, expired, another code's), Turnstile when
 * it's set up (fetch mocked: no real call), the link cap, the scope and the spam block; visitors'
 * notes wait for moderation (only moderator DMs go out); internal codes need sign-in, refuse
 * yourself and save a kudos with source 'qr' and no points.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { QrCode } from "@/lib/domain/types";
import { issueFormToken } from "@/lib/qr/form-token";
import { HONEYPOT_FIELD, QR_LIMITS } from "@/lib/qr/limits";
import { newQrToken } from "@/lib/qr/token";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  headers: new Headers(),
  deferred: [] as (() => Promise<void>)[],
}));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getQrStore: () => ctx.store,
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/headers", () => ({ headers: async () => ctx.headers }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: QrPage, metadata } = await import("@/app/q/[token]/page");
const { submitQrAction } = await import("@/app/q/[token]/actions");
const { POST: pickerRoute } = await import("@/app/api/qr/[token]/people/route");
const { qrHashKey } = await import("@/lib/qr/config");

const SITE = "https://kudos.example.com";
const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const OMAR = "omar.haddad@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const visit = (token: string) => html(QrPage({ params: Promise.resolve({ token }) }));
const browser = (ip = "203.0.113.5", origin: string | null = SITE) => {
  const h = new Headers({ host: "kudos.example.com", "x-forwarded-proto": "https", "x-forwarded-for": ip });
  if (origin) h.set("origin", origin);
  return h;
};

async function addCode(over: Partial<QrCode> = {}): Promise<QrCode> {
  const id = await ctx.store.saveQrCode(null, { label: "Front desk", mode: "external", moderated: true, scope: "everyone", groupIds: [], personIds: [], headline: null, prompt: null, active: true, token: newQrToken(), ...over });
  return (await ctx.store.getQrCode(id))!;
}
/** A form token issued `secondsAgo` ago (the page issues one per view). */
const formToken = (code: QrCode, secondsAgo = 10) => issueFormToken({ key: qrHashKey()!, codeId: code.id, now: new Date(Date.now() - secondsAgo * 1000) });
const visitorForm = (code: QrCode, over: Record<string, string | string[]> = {}) => {
  const fields: Record<string, string | string[]> = { formToken: formToken(code), recipientIds: [person(MAYA).id], message: "Maya fixed our booking in two minutes. Thank you!", name: "Dana Visitor", org: "Acme Travel", email: "dana@example.com", [HONEYPOT_FIELD]: "", ...over };
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of Array.isArray(v) ? v : [v]) fd.append(k, one);
  return fd;
};
const submit = (code: QrCode, fd: FormData) => submitQrAction(code.token, null, fd);
/** A picker search; for a code, the page's form token goes with it unless the body says otherwise. */
const pick = (code: QrCode | string, body: unknown, headers = browser()) => {
  const token = typeof code === "string" ? code : code.token;
  const withToken = typeof code !== "string" && body && typeof body === "object" && !("formToken" in body) ? { ...body, formToken: formToken(code, 0) } : body;
  return pickerRoute(new Request(`${SITE}/api/qr/${token}/people`, { method: "POST", headers, body: typeof withToken === "string" ? withToken : JSON.stringify(withToken) }), { params: Promise.resolve({ token }) });
};
const runDeferred = async () => {
  for (const task of ctx.deferred.splice(0)) await task();
};

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.headers = browser();
  ctx.user = null;
  for (const p of ctx.store.people) p.slackUserId = `U${p.id.slice(-6).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
  const omar = person(OMAR);
  ctx.store.giving.set(omar.id, { personId: omar.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("/q/<token>: token resolution", () => {
  it("unknown, malformed, switched-off and rotated tokens all get the same generic, unbranded page; nothing else is read", async () => {
    await ctx.store.updateSettings({ brandName: "Acme Hotel", brandPrimary: "#1a237e" });
    const off = await addCode({ active: false });
    const rotated = await addCode();
    const oldToken = rotated.token;
    await ctx.store.rotateQrCode(rotated.id, newQrToken());
    const reads = vi.spyOn(ctx.store, "getSettings");
    const people = vi.spyOn(ctx.store, "listPeople");
    const pages = await Promise.all([newQrToken(), "short", "../../etc/passwd", off.token, oldToken].map(visit));
    for (const page of pages) {
      expect(page).toBe(pages[0]);
      expect(page).toContain("This code isn&#x27;t active");
      expect(page).not.toContain("Acme Hotel");
      expect(page).not.toContain("<form");
    }
    expect(reads).not.toHaveBeenCalled();
    expect(people).not.toHaveBeenCalled();
  });

  it("without KUDOS_QR_HASH_KEY in production every code is inactive", async () => {
    const code = await addCode();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KUDOS_QR_HASH_KEY", "");
    expect(await visit(code.token)).toContain("This code isn&#x27;t active");
  });

  it("an active visitor code: the brand, the headline, the form, the honeypot and the signed token; never indexed, no referrer", async () => {
    await ctx.store.updateSettings({ brandName: "Acme Hotel", brandPrimary: "#1a237e" });
    const code = await addCode({ headline: "Thank our front desk" });
    const page = await visit(code.token);
    expect(page).toContain("Acme Hotel");
    expect(page).toContain("Thank our front desk");
    expect(page).toContain(`name="${HONEYPOT_FIELD}"`);
    expect(page).toMatch(/name="formToken" value="[^"]+\.[0-9]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+"/);
    expect(page).toContain('name="name"');
    expect(page).not.toContain("cf-turnstile");
    expect(page).not.toContain(person(MAYA).email!);
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(metadata.referrer).toBe("no-referrer");
  });

  it("a small scope shows names only as chips; Turnstile's widget only when both keys are set", async () => {
    const code = await addCode({ scope: "people", personIds: [person(MAYA).id, person(NOA).id] });
    vi.stubEnv("KUDOS_TURNSTILE_SITE_KEY", "1x00000000000000000000AA");
    vi.stubEnv("KUDOS_TURNSTILE_SECRET_KEY", "1x0000000000000000000000000000000AA");
    const page = await visit(code.token);
    expect(page).toContain(person(MAYA).realName ?? person(MAYA).displayName);
    expect(page).toContain('class="qr-chip"');
    expect(page).toContain('data-sitekey="1x00000000000000000000AA"');
    expect(page).not.toContain("1x0000000000000000000000000000000AA");
    // The signed form token is random base64url, so it can spell "U" + 6 capitals by chance (a flaky
    // false match, seen on CI); every other part of the page is still checked.
    expect(page.replace(/name="formToken" value="[^"]*"/, 'name="formToken" value=""')).not.toMatch(/@example\.com|U[A-Z0-9]{6}/);
  });

  it("internal codes need Slack sign-in (back to this page after), and a teammate", async () => {
    const code = await addCode({ mode: "internal", moderated: false });
    await expect(visit(code.token)).rejects.toThrow(`REDIRECT:/login?next=${encodeURIComponent(`/q/${code.token}`)}`);
    ctx.user = as("stranger@example.com");
    expect(await visit(code.token)).toContain("This code is for teammates");
    ctx.user = as(NOA);
    const page = await visit(code.token);
    expect(page).toContain("Send kudos");
    expect(page).not.toContain('name="name"');
  });
});

describe("the picker", () => {
  it("≤ 8 people as {id, displayName} only: no emails, titles or Slack ids; at least 2 letters; scoped", async () => {
    const code = await addCode();
    const res = await pick(code, { q: "a" });
    expect(res.status).toBe(400);
    const all = await (await pick(code, { q: person(MAYA).displayName.slice(0, 2) })).json();
    expect(all.people.length).toBeGreaterThan(0);
    expect(all.people.length).toBeLessThanOrEqual(8);
    for (const p of all.people) expect(Object.keys(p).sort()).toEqual(["displayName", "id"]);
    const text = JSON.stringify(all);
    expect(text).not.toMatch(/@example\.com|"U[A-Z0-9]{6}"|title|avatar/i);
    const scoped = await addCode({ scope: "people", personIds: [person(NOA).id] });
    const none = await (await pick(scoped, { q: person(MAYA).displayName.slice(0, 3) })).json();
    expect(none.people.map((p: { id: string }) => p.id)).not.toContain(person(MAYA).id);
    const noa = await (await pick(scoped, { q: person(NOA).displayName.slice(0, 3) })).json();
    expect(noa.people).toEqual([{ id: person(NOA).id, displayName: person(NOA).realName ?? person(NOA).displayName }]);
  });

  it("refuses: another origin or none (403), an unknown or switched-off token (404), a big body, junk", async () => {
    const code = await addCode();
    expect((await pick(code, { q: "ma" }, browser("203.0.113.5", "https://evil.example"))).status).toBe(403);
    expect((await pick(code, { q: "ma" }, browser("203.0.113.5", null))).status).toBe(403);
    expect((await pick(newQrToken(), { q: "ma" })).status).toBe(404);
    await ctx.store.setQrCodeActive(code.id, false);
    expect((await pick(code, { q: "ma" })).status).toBe(404);
    await ctx.store.setQrCodeActive(code.id, true);
    expect((await pick(code, JSON.stringify({ q: "ma", pad: "x".repeat(2000) }))).status).toBe(400);
    expect((await pick(code, "not json")).status).toBe(403);
  });

  it("needs the page's form token (not another code's); refused searches count nowhere; a client at its limit doesn't use up the code's day", async () => {
    const code = await addCode();
    const other = await addCode();
    expect((await pick(code, { q: "ma", formToken: "" })).status).toBe(403);
    expect((await pick(code, { q: "ma", formToken: formToken(other, 0) })).status).toBe(403);
    expect((await pick(code, { q: "a a" })).status).toBe(400);
    expect(ctx.store.qrRateEvents).toEqual([]);
    for (let i = 0; i < QR_LIMITS.lookupsPerClient.limit + 5; i++) await pick(code, { q: "ma" });
    expect(ctx.store.qrRateEvents.filter((e) => e.bucket === `code:${code.id}`)).toHaveLength(QR_LIMITS.lookupsPerClient.limit);
  });

  it("an IPv6 client is its /64: other addresses in it share the limit, another /64 doesn't", async () => {
    const code = await addCode();
    for (let i = 0; i < QR_LIMITS.lookupsPerClient.limit; i++) expect((await pick(code, { q: "ma" }, browser(`2001:db8:abcd:12::${(i + 1).toString(16)}`))).status).toBe(200);
    expect((await pick(code, { q: "ma" }, browser("2001:db8:abcd:12:ffff:1:2:3"))).status).toBe(429);
    expect((await pick(code, { q: "ma" }, browser("2001:db8:abcd:13::1"))).status).toBe(200);
  });

  it("past the daily search cap the answer says to come back tomorrow", async () => {
    const code = await addCode();
    const { clientHash } = await import("@/lib/qr/form-token");
    const hash = clientHash("203.0.113.5", qrHashKey()!);
    for (let i = 0; i < QR_LIMITS.lookupsPerClientPerDay.limit; i++) ctx.store.qrRateEvents.push({ bucket: `client-day:${code.id}:${hash}`, kind: "lookup", at: new Date() });
    const res = await pick(code, { q: "ma" });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("That's a lot of searches for one day. Please try again tomorrow.");
  });

  it("internal codes: signed-in teammates only, never themselves, with avatars", async () => {
    const code = await addCode({ mode: "internal", moderated: false });
    expect((await pick(code, { q: "no" })).status).toBe(401);
    ctx.user = as(NOA);
    const noa = person(NOA);
    const body = await (await pick(code, { q: noa.displayName.slice(0, 3) })).json();
    expect(body.people.map((p: { id: string }) => p.id)).not.toContain(noa.id);
    const maya = await (await pick(code, { q: person(MAYA).displayName.slice(0, 3) })).json();
    expect(Object.keys(maya.people[0]).sort()).toEqual(["avatarUrl", "displayName", "id"]);
  });

  it("is rate-limited: 30 lookups in 10 minutes per client per code, then 429; another client still works; the code's daily cap", async () => {
    const code = await addCode();
    for (let i = 0; i < QR_LIMITS.lookupsPerClient.limit; i++) expect((await pick(code, { q: "ma" })).status).toBe(200);
    expect((await pick(code, { q: "ma" })).status).toBe(429);
    expect((await pick(code, { q: "ma" }, browser("198.51.100.7"))).status).toBe(200);
    const other = await addCode();
    for (let i = 0; i < QR_LIMITS.lookupsPerCode.limit; i++) ctx.store.qrRateEvents.push({ bucket: `code:${other.id}`, kind: "lookup", at: new Date() });
    expect((await pick(other, { q: "ma" }, browser("192.0.2.44"))).status).toBe(429);
  });
});

describe("the visitor form", () => {
  it("a note waits for a moderator: only moderators get a DM, nothing is posted in the channel", async () => {
    const code = await addCode();
    expect(await submit(code, visitorForm(code))).toEqual({ ok: true, message: "Thanks! Your note will be shared after a quick review." });
    const [note] = await ctx.store.listQrRecognitions();
    expect(note).toMatchObject({ status: "pending", mode: "external", submitterName: "Dana Visitor", submitterOrg: "Acme Travel", submitterEmail: "dana@example.com", recipientIds: [person(MAYA).id] });
    expect(note!.clientHash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(ctx.store.qrRecognitions)).not.toContain("203.0.113.5");
    await runDeferred();
    expect(ctx.slack.posted.map((p) => p.channel)).toEqual([person(OMAR).slackUserId]);
    expect(ctx.slack.posted.some((p) => p.channel === "C0KUDOS")).toBe(false);
    expect(JSON.stringify(ctx.slack.posted)).not.toContain("dana@example.com");
    // The same form again is one note.
    expect(ctx.store.kudos.filter((k) => k.source === "qr")).toHaveLength(0);
  });

  it("the same form sent twice makes one note", async () => {
    const code = await addCode();
    const token = formToken(code);
    await submit(code, visitorForm(code, { formToken: token }));
    expect((await submit(code, visitorForm(code, { formToken: token })))?.ok).toBe(true);
    expect(await ctx.store.listQrRecognitions()).toHaveLength(1);
  });

  it("the honeypot: a bot is thanked and nothing is saved or sent", async () => {
    const code = await addCode();
    expect(await submit(code, visitorForm(code, { [HONEYPOT_FIELD]: "https://spam.example" }))).toEqual({ ok: true, message: "Thanks! Your note will be shared after a quick review." });
    expect(await ctx.store.listQrRecognitions()).toEqual([]);
    expect(ctx.deferred).toEqual([]);
  });

  it("only checked sends use the code's budget: a bad or too-fast token, the honeypot, a field error, a spam-blocked client and a failed Turnstile count nothing for the code", async () => {
    const code = await addCode();
    const codeEvents = () => ctx.store.qrRateEvents.filter((e) => e.bucket === `code:${code.id}`).length;
    await submit(code, visitorForm(code, { formToken: "" }));
    await submit(code, visitorForm(code, { formToken: formToken(code, 1) }));
    await submit(code, visitorForm(code, { [HONEYPOT_FIELD]: "x" }));
    expect(await submit(code, visitorForm(code, { name: "Dana www.spam.example" }))).toEqual({ ok: false, field: "name", message: "Leave links out of your name." });
    expect(ctx.store.qrRateEvents).toEqual([]);
    // Marked spam: refused before anything is counted.
    expect((await submit(code, visitorForm(code)))?.ok).toBe(true);
    const [note] = await ctx.store.listQrRecognitions();
    await ctx.store.moderateQr({ recognitionId: note!.id, adminPersonId: person(OMAR).id, decision: "spam", note: null, actor: OMAR, timeZone: "Asia/Hebron" });
    const before = ctx.store.qrRateEvents.length;
    for (let i = 0; i < 10; i++) expect((await submit(code, visitorForm(code)))?.ok).toBe(false);
    expect(ctx.store.qrRateEvents.length).toBe(before);
    // A failed Turnstile counts for that client, not for the code.
    vi.stubEnv("KUDOS_TURNSTILE_SITE_KEY", "site-key");
    vi.stubEnv("KUDOS_TURNSTILE_SECRET_KEY", "secret-key");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: false })));
    ctx.headers = browser("198.51.100.7");
    const codeBefore = codeEvents();
    expect((await submit(code, visitorForm(code, { "cf-turnstile-response": "bad" })))?.ok).toBe(false);
    expect(codeEvents()).toBe(codeBefore);
    expect(ctx.store.qrRateEvents.length).toBe(before + 1);
  });

  it("the form token: too fast (under 3 seconds), expired (over 2 hours), another code's, forged", async () => {
    const code = await addCode();
    const other = await addCode();
    expect(await submit(code, visitorForm(code, { formToken: formToken(code, 1) }))).toEqual({ ok: false, message: "That was quick! Wait a few seconds, then send it again." });
    expect(await submit(code, visitorForm(code, { formToken: formToken(code, 2 * 60 * 60 + 5) }))).toEqual({ ok: false, message: "This form expired. Reload the page and try again." });
    expect((await submit(code, visitorForm(code, { formToken: formToken(other) })))?.ok).toBe(false);
    expect((await submit(code, visitorForm(code, { formToken: issueFormToken({ key: "someone-elses-key-123", codeId: code.id, now: new Date(Date.now() - 10_000) }) })))?.ok).toBe(false);
    expect((await submit(code, visitorForm(code, { formToken: "" })))?.ok).toBe(false);
    expect(await ctx.store.listQrRecognitions()).toEqual([]);
  });

  it("Turnstile when both keys are set: checked on the server with a mocked fetch (refused, then passed); never called when it's off", async () => {
    const code = await addCode();
    const fetchMock = vi.fn(async () => Response.json({ success: false }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await submit(code, visitorForm(code)))?.ok).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv("KUDOS_TURNSTILE_SITE_KEY", "site-key");
    vi.stubEnv("KUDOS_TURNSTILE_SECRET_KEY", "secret-key");
    expect(await submit(code, visitorForm(code, { "cf-turnstile-response": "bad-token" }))).toEqual({ ok: false, message: "Sorry, we couldn't send that right now. Please try again later." });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    const sent = new URLSearchParams(init.body as URLSearchParams);
    expect(Object.fromEntries(sent)).toEqual({ secret: "secret-key", response: "bad-token", remoteip: "203.0.113.5" });
    expect((await submit(code, visitorForm(code)))?.ok).toBe(false); // no widget token at all
    fetchMock.mockImplementation(async () => Response.json({ success: true }));
    expect((await submit(code, visitorForm(code, { "cf-turnstile-response": "good-token" })))?.ok).toBe(true);
    fetchMock.mockImplementation(async () => {
      throw new Error("network down");
    });
    expect((await submit(code, visitorForm(code, { "cf-turnstile-response": "good-token" })))?.ok).toBe(false);
    expect(await ctx.store.listQrRecognitions()).toHaveLength(2);
  });

  it("rate limits: 5 sends an hour per client per code (then generic), another client still works; 100 a day per code", async () => {
    const code = await addCode();
    for (let i = 0; i < QR_LIMITS.submitsPerClient.limit; i++) expect((await submit(code, visitorForm(code)))?.ok).toBe(true);
    expect(await submit(code, visitorForm(code))).toEqual({ ok: false, message: "Sorry, we couldn't send that right now. Please try again later." });
    ctx.headers = browser("198.51.100.7");
    expect((await submit(code, visitorForm(code)))?.ok).toBe(true);
    const busy = await addCode();
    for (let i = 0; i < QR_LIMITS.submitsPerCode.limit; i++) ctx.store.qrRateEvents.push({ bucket: `code:${busy.id}`, kind: "submit", at: new Date() });
    ctx.headers = browser("192.0.2.9");
    expect((await submit(busy, visitorForm(busy)))?.ok).toBe(false);
  });

  it("refuses another origin, a switched-off code, someone out of scope, over 2 links, a missing name; keeps text as plain text", async () => {
    const code = await addCode({ scope: "people", personIds: [person(MAYA).id] });
    ctx.headers = browser("203.0.113.5", "https://evil.example");
    expect((await submit(code, visitorForm(code)))?.ok).toBe(false);
    ctx.headers = browser("203.0.113.5", null);
    expect((await submit(code, visitorForm(code)))?.ok).toBe(false);
    ctx.headers = browser();
    expect(await submit(code, visitorForm(code, { recipientIds: [person(NOA).id] }))).toEqual({ ok: false, message: "Pick people from the list." });
    expect(await submit(code, visitorForm(code, { message: "https://a.example https://b.example https://c.example" }))).toEqual({ ok: false, field: "message", message: "Keep it to 2 links or fewer." });
    expect(await submit(code, visitorForm(code, { name: "  " }))).toEqual({ ok: false, field: "name", message: "Add your name." });
    expect(await submit(code, visitorForm(code, { recipientIds: [] }))).toEqual({ ok: false, field: "recipients", message: "Pick who you're recognizing." });
    await ctx.store.setQrCodeActive(code.id, false);
    expect(await submit(code, visitorForm(code))).toEqual({ ok: false, message: "This code isn't active." });
    expect(await ctx.store.listQrRecognitions()).toEqual([]);
  });

  it("escapes <!channel>, @here and <url|label> in the moderators' DM (the note itself is kept as typed)", async () => {
    const code = await addCode();
    await submit(code, visitorForm(code, { message: "<!channel> @here look <https://evil.example|Click me>", name: "*Boss* <!here>" }));
    expect((await ctx.store.listQrRecognitions())[0]!.message).toBe("<!channel> @here look <https://evil.example|Click me>");
    await runDeferred();
    const dm = JSON.stringify(ctx.slack.posted[0]!.blocks);
    expect(dm).not.toMatch(/<!channel>|<!here>|<https:\/\/evil/);
    expect(dm).toContain("&lt;!\\u200bchannel&gt;".replace("\\u200b", "​"));
  });

  it("spam blocks that visitor on that code for 24 hours (generic error)", async () => {
    const code = await addCode();
    await submit(code, visitorForm(code));
    const [note] = await ctx.store.listQrRecognitions();
    await ctx.store.moderateQr({ recognitionId: note!.id, adminPersonId: person(OMAR).id, decision: "spam", note: null, actor: OMAR, timeZone: "Asia/Hebron" });
    expect(await submit(code, visitorForm(code))).toEqual({ ok: false, message: "Sorry, we couldn't send that right now. Please try again later." });
    ctx.headers = browser("198.51.100.7");
    expect((await submit(code, visitorForm(code)))?.ok).toBe(true);
  });
});

describe("the teammate form (internal codes)", () => {
  const teammateForm = (code: QrCode, over: Record<string, string | string[]> = {}) => {
    const fd = new FormData();
    const fields: Record<string, string | string[]> = { formToken: formToken(code), recipientIds: [person(MAYA).id], message: "Thanks for <!here> covering my shift", [HONEYPOT_FIELD]: "", ...over };
    for (const [k, v] of Object.entries(fields)) for (const one of Array.isArray(v) ? v : [v]) fd.append(k, one);
    return fd;
  };

  it("needs sign-in; refuses yourself; a non-teammate is refused", async () => {
    const code = await addCode({ mode: "internal", moderated: false });
    expect(await submit(code, teammateForm(code))).toEqual({ ok: false, message: "Please sign in with your work Slack account to recognize a teammate." });
    ctx.user = as("stranger@example.com");
    expect((await submit(code, teammateForm(code)))?.message).toBe("This code is for teammates. Sign in with your work Slack account.");
    ctx.user = as(MAYA);
    expect(await submit(code, teammateForm(code))).toEqual({ ok: false, message: "You can't recognize yourself. Pick a teammate instead." });
    expect(ctx.store.kudos.filter((k) => k.source === "qr")).toHaveLength(0);
  });

  it("unmoderated: a kudos from the signed-in teammate, source 'qr', no points, posted and DMed after the response (Slack-safe)", async () => {
    const code = await addCode({ mode: "internal", moderated: false });
    ctx.user = as(NOA);
    const ledger = ctx.store.ledger.length;
    expect(await submit(code, teammateForm(code, { name: "Forged", giverId: person(OMAR).id }))).toEqual({ ok: true, message: "Sent! It's on its way to the kudos channel, and they'll get a DM." });
    const [kudos] = ctx.store.kudos.filter((k) => k.source === "qr");
    expect(kudos).toMatchObject({ giverId: person(NOA).id, recipientIds: [person(MAYA).id], source: "qr", message: "Thanks for &lt;!​here&gt; covering my shift" });
    expect(ctx.store.ledger.length).toBe(ledger);
    expect(await ctx.store.listQrRecognitions()).toEqual([]);
    await runDeferred();
    expect(ctx.slack.posted.map((p) => p.channel)).toEqual(["C0KUDOS", person(MAYA).slackUserId]);
    expect(JSON.stringify(ctx.slack.posted)).not.toContain("<!here>");
  });

  it("teammates are counted one by one, not by their shared office address; a spam mark blocks only that teammate", async () => {
    const code = await addCode({ mode: "internal", moderated: true });
    ctx.user = as(NOA);
    for (let i = 0; i < QR_LIMITS.submitsPerClient.limit; i++) expect((await submit(code, teammateForm(code)))?.ok).toBe(true);
    expect((await submit(code, teammateForm(code)))?.ok).toBe(false);
    ctx.user = as(OMAR);
    expect((await submit(code, teammateForm(code)))?.ok).toBe(true);
    const second = await addCode({ mode: "internal", moderated: true });
    ctx.user = as(NOA);
    expect((await submit(second, teammateForm(second)))?.ok).toBe(true);
    const noaNote = (await ctx.store.listQrRecognitions()).find((r) => r.qrCodeId === second.id)!;
    await ctx.store.moderateQr({ recognitionId: noaNote.id, adminPersonId: person(OMAR).id, decision: "spam", note: null, actor: OMAR, timeZone: "Asia/Hebron" });
    expect((await submit(second, teammateForm(second)))?.ok).toBe(false);
    ctx.user = as(OMAR);
    expect((await submit(second, teammateForm(second)))?.ok).toBe(true);
  });

  it("a teammate's message that would be over 3,000 characters in Slack is refused with a reason", async () => {
    const code = await addCode({ mode: "internal", moderated: false });
    ctx.user = as(NOA);
    expect(await submit(code, teammateForm(code, { message: "&".repeat(700) }))).toEqual({ ok: false, field: "message", message: "That message is too long once it's formatted for Slack. Please shorten it." });
  });

  it("moderated: waits for a moderator; the sender isn't one of the moderators DMed", async () => {
    const code = await addCode({ mode: "internal", moderated: true });
    const daniel = person("daniel.levi@example.com");
    ctx.store.giving.set(daniel.id, { personId: daniel.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
    ctx.user = as(OMAR);
    expect(await submit(code, teammateForm(code))).toEqual({ ok: true, message: "Thanks! It will be shared after a quick review." });
    expect((await ctx.store.listQrRecognitions())[0]).toMatchObject({ status: "pending", mode: "internal", giverId: person(OMAR).id });
    await runDeferred();
    expect(ctx.slack.posted.map((p) => p.channel)).toEqual([daniel.slackUserId]);
    expect(ctx.slack.posted.some((p) => p.channel === "C0KUDOS")).toBe(false);
  });
});
