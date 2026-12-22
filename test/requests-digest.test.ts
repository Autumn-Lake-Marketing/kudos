/**
 * Approver emails (Avi, Dec 21, 2026): the per-request email's details and links, and the weekly
 * digest (Mondays, /api/cron/requests-digest): what's in it, who gets it, once a week, and nothing at
 * all while email isn't set up. A fake mailer; no email leaves these tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { isFulfilmentPath } from "@/lib/auth/fulfilment-paths";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole, Person, Redemption } from "@/lib/domain/types";
import { digestEmail, DIGEST_ROWS } from "@/lib/email/digest-email";
import type { EmailMessage, Mailer } from "@/lib/email/mailer";
import { requestEmail } from "@/lib/email/request-email";
import { digestFor, digestRecipients, runRequestsDigest } from "@/lib/redemptions/digest";
import { listRequestHandlers } from "@/lib/redemptions/notify";
import { buildFakeData } from "@/lib/seed/fake-data";
import { renderHtml } from "./render";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
  getAdminDeps: async () => ({ store: ctx.store, slack: null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
const { default: OverviewPage } = await import("@/app/admin/overview/page");
const { saveRequestNotificationsAction } = await import("@/app/admin/overview/actions");
const route = await import("@/app/api/cron/requests-digest/route");

const SITE = "https://kudos.example.com";
const TZ = "Asia/Hebron";
/** A Monday, 08:00 in Hebron. */
const MONDAY = new Date("2026-12-21T06:00:00Z");
const OWNER = PLACEHOLDER_OWNER_EMAILS[0]!;
const MANAGER = "priya.raman@example.com";
const HEAD = "daniel.levi@example.com";
const MAYA = "maya.cohen@example.com";

class FakeMailer implements Mailer {
  readonly mode = "send" as const;
  sent: EmailMessage[] = [];
  failFor = new Set<string>();
  async send(message: EmailMessage) {
    if (this.failFor.has(message.to)) throw new Error("email: Resend answered 500");
    this.sent.push(message);
  }
  to = () => this.sent.map((m) => m.to).sort();
}

const person = (email: string): Person => ctx.store.people.find((p) => p.email === email)!;
const role = (email: string, r: KudosRole) => ctx.store.setRole(person(email).id, r);
const daysAgo = (n: number) => new Date(MONDAY.getTime() - n * 86_400_000);
let n = 0;
function add(by: string, patch: Partial<Redemption> = {}): Redemption {
  const base = ctx.store.redemptions[0]!;
  const r: Redemption = {
    ...base,
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    personId: person(by).id,
    prizeName: "Example Books gift card",
    optionLabel: "$25",
    points: 250,
    status: "requested",
    provider: "manual",
    providerStatus: null,
    providerRef: null,
    requestedAt: daysAgo(2),
    approvedAt: null,
    orderedAt: null,
    shippedAt: null,
    deliveredAt: null,
    declinedAt: null,
    cancelledAt: null,
    shipping: null,
    answers: null,
    ...patch,
  };
  extra.push(r);
  return r;
}
let extra: Redemption[] = [];
const run = (mailer: Mailer | null, now = MONDAY) => {
  ctx.store.redemptions = [...extra];
  return runRequestsDigest({ store: ctx.store, mailer }, { now, timeZone: TZ });
};
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  for (const name of ["KUDOS_EMAIL_MODE", "RESEND_API_KEY", "KUDOS_EMAIL_FROM"]) vi.stubEnv(name, "");
  vi.stubEnv("CRON_SECRET", "test-cron-secret");
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(MONDAY.getTime()));
  ctx.store.ownerEmails = [];
  extra = [];
  await role(MANAGER, "rewards_manager");
  await role(HEAD, "admin");
});
afterEach(() => vi.unstubAllEnvs());

describe("the email for each request", () => {
  it("says who asked, for what, how many points and its details, with a link to the request and to all of them", () => {
    const r = add(MAYA, { prizeName: "Bose <Ultra> headphones", optionLabel: null, points: 4_600, shipping: { name: "Maya", line1: "1 Secret Street", line2: null, city: "Lakewood", region: "NJ", postalCode: "08701", country: "United States", phone: "+1 555 0100" } });
    const email = requestEmail(r, { requester: person(MAYA) });
    expect(email.subject).toBe("New reward request: Bose <Ultra> headphones from Maya Cohen");
    for (const body of [email.text, email.html]) {
      expect(body).toContain("Maya Cohen asked for Bose");
      expect(body).toContain("4,600 points");
      expect(body).toContain("Ships to Lakewood, United States");
      expect(body).toContain(`${SITE}/admin/redemptions/${r.id}`);
      expect(body).toContain(`${SITE}/admin/redemptions`);
      // Never the address, or what it costs us.
      expect(body).not.toMatch(/Secret Street|08701|555 0100|\$/);
    }
    expect(email.html).toContain("Bose &lt;Ultra&gt;");
    expect(email.html).toContain(`href="${SITE}/admin/overview"`);
  });

  it("a rewards manager can open every page it links to", () => {
    for (const p of ["/admin/redemptions", "/admin/redemptions/00000000-0000-4000-8000-000000000001", "/admin/overview"]) expect(isFulfilmentPath(p), p).toBe(true);
  });
});

describe("what's in the digest", () => {
  const names = () => new Map(ctx.store.people.map((p) => [p.id, p]));

  it("what needs action, oldest first, then what was handled in the past 7 days, newest first; cancelled and older ones left out", () => {
    const newer = add(MAYA, { requestedAt: daysAgo(1) });
    const older = add(MAYA, { requestedAt: daysAgo(6) });
    const toOrder = add(MAYA, { status: "approved", requestedAt: daysAgo(3), approvedAt: daysAgo(1) });
    const delivered = add(MAYA, { status: "delivered", requestedAt: daysAgo(20), deliveredAt: daysAgo(3) });
    const declined = add(MAYA, { status: "declined", requestedAt: daysAgo(9), declinedAt: daysAgo(1) });
    add(MAYA, { status: "delivered", requestedAt: daysAgo(30), deliveredAt: daysAgo(8) });
    add(MAYA, { status: "cancelled", cancelledAt: daysAgo(1) });
    const digest = digestFor(person(HEAD).id, extra, names(), MONDAY)!;
    expect(digest.waiting.map((w) => w.redemption.id)).toEqual([older.id, toOrder.id, newer.id]);
    expect(digest.handled.map((h) => [h.redemption.id, h.status])).toEqual([[declined.id, "Declined"], [delivered.id, "Delivered"]]);
  });

  it("the email: counts, who, what, points, when, a link per request; no dollars beyond the card's own amount, no address", () => {
    const waiting = add(MAYA, { requestedAt: new Date("2026-12-18T10:00:00Z"), prizeName: "Tom & Jerry's <card>" });
    const done = add(MAYA, { status: "delivered", deliveredAt: daysAgo(1) });
    const email = digestEmail(digestFor(person(HEAD).id, extra, names(), MONDAY)!, TZ);
    expect(email.subject).toBe("Kudos: 1 request needs action");
    expect(email.text).toContain(`Waiting for you: 1 request\n- Maya Cohen: Tom & Jerry's <card> ($25), 250 points · asked Dec 18, 2026\n  ${SITE}/admin/redemptions/${waiting.id}`);
    expect(email.text).toContain(`Handled in the past week: 1 request\n- Maya Cohen: Example Books gift card ($25), 250 points · asked Dec 19, 2026 · Delivered\n  ${SITE}/admin/redemptions/${done.id}`);
    expect(email.text).toContain(`All requests: ${SITE}/admin/redemptions`);
    expect(email.html).toContain(`href="${SITE}/admin/redemptions/${waiting.id}"`);
    expect(email.html).toContain("Tom &amp; Jerry&#39;s &lt;card&gt;");
    expect(email.html).not.toContain("<card>");
  });

  it("nothing waiting: says so, with what was handled; a long list is cut with how many more", () => {
    add(MAYA, { status: "declined", declinedAt: daysAgo(1) });
    expect(digestEmail(digestFor(person(HEAD).id, extra, names(), MONDAY)!, TZ).subject).toBe("Kudos: nothing waiting, 1 request handled this week");
    for (let i = 0; i < DIGEST_ROWS + 3; i++) add(MAYA);
    const text = digestEmail(digestFor(person(HEAD).id, extra, names(), MONDAY)!, TZ).text;
    expect(text).toContain("Waiting for you: 23 requests");
    expect(text).toContain("- and 3 more");
  });
});

describe("who gets it", () => {
  it("owners, admins and rewards managers with it on; not members, not whoever turned it off", async () => {
    ctx.store.ownerEmails = [OWNER];
    ctx.store.people.push({ ...person(MAYA), id: "owner-row", email: OWNER, displayName: "Owner", realName: "Owner", slackUserId: null });
    add(MAYA);
    const mailer = new FakeMailer();
    expect(await run(mailer)).toMatchObject({ status: "sent", sent: 3, week: "2026-12-20" });
    expect(mailer.to()).toEqual([HEAD, OWNER, MANAGER].sort());
    const handlers = await listRequestHandlers(ctx.store);
    expect(digestRecipients(handlers, new Map([[person(MANAGER).id, { requestDigest: false }]])).map((p) => p.email).sort()).toEqual([HEAD, OWNER].sort());
  });

  it("the per-request email switch and the digest's are separate", async () => {
    await ctx.store.saveNotificationPrefs({ personId: person(MANAGER).id, requestSlack: true, requestEmail: false, requestDigest: true });
    await ctx.store.saveNotificationPrefs({ personId: person(HEAD).id, requestSlack: true, requestEmail: true, requestDigest: false });
    add(MAYA);
    const mailer = new FakeMailer();
    await run(mailer);
    expect(mailer.to()).toEqual([MANAGER]);
  });

  it("an approver's own requests aren't in theirs; with nothing else to report they get none", async () => {
    add(MANAGER);
    const mailer = new FakeMailer();
    expect(await run(mailer)).toMatchObject({ status: "sent", sent: 1 });
    expect(mailer.to()).toEqual([HEAD]);
    expect(mailer.sent[0]!.text).toContain("Priya");
  });
});

describe("once a week", () => {
  it("a second run the same week sends nothing; the next week's sends again", async () => {
    add(MAYA);
    const mailer = new FakeMailer();
    await run(mailer);
    expect(await run(mailer)).toMatchObject({ status: "already", sent: 0 });
    expect(await run(mailer, new Date(MONDAY.getTime() + 4 * 86_400_000))).toMatchObject({ status: "already" });
    expect(mailer.sent).toHaveLength(2);
    expect(await run(mailer, new Date(MONDAY.getTime() + 7 * 86_400_000))).toMatchObject({ status: "sent", week: "2026-12-27" });
    expect(new Set(mailer.sent.map((m) => m.idempotencyKey)).size).toBe(4);
    expect(mailer.sent[0]!.idempotencyKey).toMatch(/^kudos-requests-digest-2026-12-20-/);
  });

  it("two runs at the same moment send one set", async () => {
    add(MAYA);
    ctx.store.redemptions = [...extra];
    const mailer = new FakeMailer();
    const results = await Promise.all([1, 2].map(() => runRequestsDigest({ store: ctx.store, mailer }, { now: MONDAY, timeZone: TZ })));
    expect(results.map((r) => r.status).sort()).toEqual(["already", "sent"]);
    expect(mailer.sent).toHaveLength(2);
  });

  it("one address failing doesn't stop the others or send theirs twice; nobody reached gives the week back", async () => {
    add(MAYA);
    const mailer = new FakeMailer();
    mailer.failFor = new Set([HEAD]);
    const result = await run(mailer);
    expect(result).toMatchObject({ status: "sent", sent: 1, errors: [`email ${person(HEAD).id}: email: Resend answered 500`] });
    expect(JSON.stringify(result)).not.toContain("@");
    expect(await run(mailer)).toMatchObject({ status: "already" });

    ctx.store.settings.lastRequestsDigestWeekStart = "2026-12-13";
    mailer.failFor = new Set([HEAD, MANAGER]);
    expect(await run(mailer)).toMatchObject({ status: "failed", sent: 0 });
    expect(ctx.store.settings.lastRequestsDigestWeekStart).toBe("2026-12-13");
    mailer.failFor.clear();
    expect(await run(mailer)).toMatchObject({ status: "sent", sent: 2 });
  });

  it("nothing to report: nothing sent and the week isn't used up", async () => {
    const mailer = new FakeMailer();
    expect(await run(mailer)).toMatchObject({ status: "nothing", sent: 0 });
    expect(ctx.store.settings.lastRequestsDigestWeekStart).toBeNull();
  });

  it("switches that can't be read stop it before anything is sent (nobody who turned it off is emailed)", async () => {
    add(MAYA);
    vi.spyOn(ctx.store, "listNotificationPrefs").mockRejectedValue(new Error("down"));
    const mailer = new FakeMailer();
    await expect(run(mailer)).rejects.toThrow("down");
    expect(mailer.sent).toEqual([]);
    expect(ctx.store.settings.lastRequestsDigestWeekStart).toBeNull();
  });
});

describe("email not set up", () => {
  const call = (auth?: string) => route.GET(new Request(`${SITE}/api/cron/requests-digest`, auth ? { headers: { authorization: auth } } : undefined));

  it("sends nothing, changes nothing and doesn't fail", async () => {
    add(MAYA);
    expect(await run(null)).toEqual({ status: "off", week: "2026-12-20", sent: 0, errors: [] });
    expect(ctx.store.settings.lastRequestsDigestWeekStart).toBeNull();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
    const res = await call("Bearer test-cron-secret");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "off", sent: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("the cron answers only with CRON_SECRET", async () => {
    for (const auth of [undefined, "Bearer wrong", "test-cron-secret"]) expect((await call(auth)).status, String(auth)).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
  });
});

describe("Admin → Overview → Request notifications", () => {
  beforeEach(() => {
    ctx.user = { id: "u", email: MANAGER, emailVerified: true, signInMethod: "slack" };
  });

  it("a rewards manager sees the digest switch (on) and that email isn't set up, and turns it off", async () => {
    const page = await renderHtml(OverviewPage());
    expect(page).toMatch(/<input type="checkbox" name="requestDigest" checked=""\/>/);
    expect(page).toContain("Email isn&#x27;t turned on for Kudos yet");
    expect(await saveRequestNotificationsAction(null, form({ hasDigest: "1", requestSlack: "on", requestEmail: "on" }))).toEqual({ ok: true, message: "Saved. New requests reach you by Slack and email. The weekly digest is off." });
    expect(await ctx.store.getNotificationPrefs(person(MANAGER).id)).toMatchObject({ requestSlack: true, requestEmail: true, requestDigest: false });
    expect(await renderHtml(OverviewPage())).toMatch(/<input type="checkbox" name="requestDigest"\/>/);
  });

  it("a page opened before the switch existed leaves it as it was", async () => {
    await ctx.store.saveNotificationPrefs({ personId: person(MANAGER).id, requestSlack: true, requestEmail: true, requestDigest: false });
    await saveRequestNotificationsAction(null, form({ requestSlack: "on" }));
    expect(await ctx.store.getNotificationPrefs(person(MANAGER).id)).toMatchObject({ requestEmail: false, requestDigest: false });
  });
});
