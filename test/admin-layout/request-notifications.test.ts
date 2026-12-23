import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole, Person, Redemption } from "@/lib/domain/types";
import { EMAIL_STATUS_TEXT, emailMode, emailStatus, mailerFromEnv, RESEND_API_URL, type EmailMessage, type Mailer } from "@/lib/email/mailer";
import { requestEmail } from "@/lib/email/request-email";
import { ensurePeople } from "@/lib/people/sync";
import { handleNewRequest } from "@/lib/redemptions/approvals";
import { listRedemptionAdmins, listRequestHandlers, requestRecipients } from "@/lib/redemptions/notify";
import { dueReminders, isQuietDay, reminderHours, reminderStage, runRequestReminders } from "@/lib/redemptions/reminders";
import { examplePrizes } from "@/lib/seed/fake-points";
import { handleInteraction } from "@/lib/slack/handlers";
import { APPROVE_ACTION_ID } from "@/lib/slack/ids";
import { ONLY_ADMINS_TEXT } from "@/lib/slack/redemption-buttons";
import { zonedToUtc } from "@/lib/points/premium";
import { setup } from "../slack/fixtures";

// Step 9: everyone who can act on a request hears about it (Slack DM + email), with reminders and
// per-person switches; rewards managers among them.

const SITE = "https://kudos.example.com";
const TZ = "Asia/Hebron";
const OWNER_EMAIL = PLACEHOLDER_OWNER_EMAILS[0]!;
const RESPONSE_URL = "https://hooks.slack.com/actions/T0FAKE/1/fake";

/** A mailer that keeps what it was asked to send. */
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

/** Alice requests; Rina is a rewards manager, Hadas an admin, Bea a super admin, the owner owns; Bob is a member. */
async function world() {
  const ctx = setup();
  ctx.store.prizes = examplePrizes().map((p) => ({ ...p, createdAt: new Date() }));
  ctx.slack.users.push(
    { id: "U0OWNER", profile: { email: OWNER_EMAIL, display_name: "Owner" } },
    { id: "U0RINA", profile: { email: "rina.rm@example.com", display_name: "Rina" } },
    { id: "U0HEAD", profile: { email: "hd.head@example.com", display_name: "Head" } },
    { id: "U0BOSS", profile: { email: "bo.boss@example.com", display_name: "Boss" } },
  );
  const people = await ensurePeople(ctx.deps, ["U0ALICE", "U0BOB", "U0OWNER", "U0RINA", "U0HEAD", "U0BOSS"]);
  const role = (slack: string, r: KudosRole) => {
    const p = people.get(slack)!;
    ctx.store.giving.set(p.id, { personId: p.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: r });
  };
  role("U0RINA", "rewards_manager");
  role("U0HEAD", "admin");
  role("U0BOSS", "super_admin");
  // A rewards manager who only has email (not linked to Slack), and a guest with the role (never counts).
  const emailOnly: Person = { ...people.get("U0BOB")!, id: "rm-email-only", slackUserId: null, email: "eo.manager@example.com", displayName: "Email Only" };
  const guest: Person = { ...people.get("U0BOB")!, id: "rm-guest", slackUserId: "U0GUEST", email: "gu.guest@example.com", displayName: "Guest", isGuest: true };
  ctx.store.people.push(emailOnly, guest);
  for (const p of [emailOnly, guest]) ctx.store.giving.set(p.id, { personId: p.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "rewards_manager" });
  const alice = people.get("U0ALICE")!;
  await ctx.store.adjustPoints({ personId: alice.id, amount: 5000, reason: "test balance", actor: "test" });
  const prize = (name: string) => ctx.store.prizes.find((p) => p.name === name)!;
  return { ...ctx, alice, people, prize, emailOnly, guest, mailer: new FakeMailer() };
}
type World = Awaited<ReturnType<typeof world>>;

async function request(w: World, prizeName = "Team lunch on us", by: Person = w.alice): Promise<Redemption> {
  const prize = w.prize(prizeName);
  if (by.id !== w.alice.id) await w.store.adjustPoints({ personId: by.id, amount: 5000, reason: "test balance", actor: "test" });
  const r = await w.store.requestRedemption({ personId: by.id, prizeId: prize.id, denominationId: null, variantId: null, shipping: null });
  await handleNewRequest({ store: w.store, slack: w.slack, mailer: w.mailer }, r, prize);
  return r;
}
const adminDms = (w: World) => w.slack.posted.filter((p) => JSON.stringify(p.blocks ?? []).includes("New prize request")).map((p) => p.channel).sort();

const logged: string[] = [];
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  vi.stubEnv("KUDOS_EMAIL_MODE", "");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("KUDOS_EMAIL_FROM", "");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("unexpected", { status: 599 })));
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  }
});
afterEach(() => {
  // No key and no address ever reaches a log line.
  expect(logged.join("\n")).not.toMatch(/re_test_key|@example\.com/);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("who hears about a request", () => {
  it("rewards managers, admins, super admins and owners who are counted teammates; never members or guests", async () => {
    const w = await world();
    const handlers = (await listRequestHandlers(w.store)).map((p) => p.displayName).sort();
    expect(handlers).toEqual(["Boss", "Email Only", "Head", "Owner", "Rina"]);
    // Challenge claims, QR notes and the low balance alert keep going to admins only.
    expect((await listRedemptionAdmins(w.store)).map((p) => p.slackUserId).sort()).toEqual(["U0BOSS", "U0HEAD", "U0OWNER"]);
  });

  it("requestRecipients(): minus the requester, minus who turned a channel off; Slack needs a Slack id, email an address", async () => {
    const w = await world();
    const handlers = await listRequestHandlers(w.store);
    const rina = w.people.get("U0RINA")!;
    const head = w.people.get("U0HEAD")!;
    const prefs = new Map([
      [rina.id, { requestSlack: false, requestEmail: true }],
      [head.id, { requestSlack: true, requestEmail: false }],
    ]);
    const { slack, email } = requestRecipients(handlers, prefs, w.people.get("U0BOSS")!.id);
    expect(slack.map((p) => p.displayName).sort()).toEqual(["Head", "Owner"]);
    expect(email.map((p) => p.displayName).sort()).toEqual(["Email Only", "Owner", "Rina"]);
  });

  it("a new request: Slack DMs (Approve / Decline / Open the request) and emails to each, never the requester", async () => {
    const w = await world();
    const head = w.people.get("U0HEAD")!;
    await w.store.adjustPoints({ personId: head.id, amount: 5000, reason: "test balance", actor: "test" });
    const r = await request(w, "Team lunch on us", head);
    expect(adminDms(w)).toEqual(["U0BOSS", "U0OWNER", "U0RINA"]);
    expect(w.mailer.to()).toEqual(["bo.boss@example.com", "eo.manager@example.com", OWNER_EMAIL, "rina.rm@example.com"].sort());
    const dm = w.slack.postsTo("U0RINA")[0]!;
    const actions = (dm.blocks as { type: string; elements?: { action_id: string; url?: string }[] }[]).find((b) => b.type === "actions")!;
    expect(actions.elements!.map((e) => e.action_id)).toEqual(["kudos_redemption_approve", "kudos_redemption_decline", "kudos_home_link_request"]);
    expect(actions.elements![2]!.url).toBe(`${SITE}/admin/redemptions/${r.id}`);
    // Remembered, so it's redrawn once someone acts.
    expect((await w.store.listAdminMessages(r.id)).map((m) => m.channel).sort()).toEqual(["U0BOSS", "U0OWNER", "U0RINA"]);
    const mail = w.mailer.sent[0]!;
    expect(mail.subject).toBe("New reward request: Team lunch on us from Head");
    expect(mail.idempotencyKey).toMatch(new RegExp(`^kudos-request-new-${r.id}-`));
    expect(mail.html).toContain(`<a href="${SITE}/admin/redemptions/${r.id}"`);
    expect(mail.html).toContain(">Open the request</a>");
    expect(mail.text).toContain(`Open the request: ${SITE}/admin/redemptions/${r.id}`);
  });

  it("people who turned Slack or email off don't get that one", async () => {
    const w = await world();
    const rina = w.people.get("U0RINA")!;
    await w.store.saveNotificationPrefs({ personId: rina.id, requestSlack: false, requestEmail: true });
    await w.store.saveNotificationPrefs({ personId: w.people.get("U0OWNER")!.id, requestSlack: true, requestEmail: false });
    await request(w);
    expect(adminDms(w)).toEqual(["U0BOSS", "U0HEAD", "U0OWNER"]);
    expect(w.mailer.to()).toEqual(["bo.boss@example.com", "eo.manager@example.com", "hd.head@example.com", "rina.rm@example.com"]);
  });

  it("a failed email (or a failed settings read) never undoes the request or stops the others", async () => {
    const w = await world();
    w.mailer.failFor.add("rina.rm@example.com");
    vi.spyOn(w.store, "listNotificationPrefs").mockRejectedValue(new Error("relation does not exist"));
    const r = await request(w);
    expect((await w.store.getRedemption(r.id))!.status).toBe("requested");
    expect(adminDms(w)).toEqual(["U0BOSS", "U0HEAD", "U0OWNER", "U0RINA"]);
    expect(w.mailer.to()).toEqual(["bo.boss@example.com", "eo.manager@example.com", "hd.head@example.com", OWNER_EMAIL].sort());
    expect(logged.join("\n")).toContain("email rm-email-only".replace("rm-email-only", w.people.get("U0RINA")!.id));
  });

  it("no Slack: the emails still go; no mailer: Slack only (the default, email off)", async () => {
    const w = await world();
    const prize = w.prize("Team lunch on us");
    const r = await w.store.requestRedemption({ personId: w.alice.id, prizeId: prize.id, denominationId: null, variantId: null, shipping: null });
    await handleNewRequest({ store: w.store, slack: null, mailer: w.mailer }, r, prize);
    expect(w.mailer.sent).toHaveLength(5);
    expect(w.slack.posted).toHaveLength(0);
    const w2 = await world();
    const r2 = await w2.store.requestRedemption({ personId: w2.alice.id, prizeId: w2.prize("Team lunch on us").id, denominationId: null, variantId: null, shipping: null });
    // No mailer given: from the environment, which is off.
    await handleNewRequest({ store: w2.store, slack: w2.slack }, r2, w2.prize("Team lunch on us"));
    expect(adminDms(w2)).toHaveLength(5 - 1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the email never carries a gift card code or link, a cost or a buy link; HTML is escaped", () => {
    const r = {
      id: "r1",
      prizeName: 'Mug <script>alert("x")</script>',
      optionLabel: null,
      points: 300,
      answers: [{ id: "q1", label: "Size", value: "M & L" }],
      shipping: { name: "A", line1: "1 Secret St", line2: null, city: "Sampletown", region: null, postalCode: "99999", country: "Example Country", phone: "+1 555 0100" },
    } as unknown as Redemption;
    const mail = requestEmail(r, { requester: { displayName: "Alice", realName: null } });
    for (const part of [mail.html, mail.text, mail.subject]) {
      expect(part).not.toMatch(/1 Secret St|99999|555 0100|https:\/\/shop|cost|\$|gift card code/i);
    }
    expect(mail.html).toContain("Mug &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(mail.html).toContain("Size: M &amp; L");
    expect(mail.text).toContain("Ships to Sampletown, Example Country");
    expect(mail.subject).not.toMatch(/[\r\n]/);
    const reminder = requestEmail(r, { requester: { displayName: "Alice", realName: "Alice Adams" }, reminderHours: 24 });
    expect(reminder.subject).toContain("Reminder: Alice Adams's request for");
    expect(reminder.text).toContain("has waited more than 24 hours");
  });
});

describe("email (Resend over HTTPS)", () => {
  const SEND = { KUDOS_EMAIL_MODE: "send", RESEND_API_KEY: "re_test_key_not_real", KUDOS_EMAIL_FROM: "Kudos <kudos@example.com>" };

  it("off unless KUDOS_EMAIL_MODE=send with a key and a sender: no mailer, no HTTP", async () => {
    expect(emailMode({})).toBe("off");
    for (const env of [{}, { KUDOS_EMAIL_MODE: "off" }, { KUDOS_EMAIL_MODE: "yes", RESEND_API_KEY: "k", KUDOS_EMAIL_FROM: "a@example.com" }, { ...SEND, RESEND_API_KEY: "" }, { ...SEND, KUDOS_EMAIL_FROM: "" }, { ...SEND, KUDOS_EMAIL_FROM: "not an address" }, { ...SEND, KUDOS_EMAIL_FROM: "a@example.com\nBcc: x@example.com" }]) {
      expect(mailerFromEnv(env), JSON.stringify(env)).toBeNull();
    }
    expect(emailStatus({})).toBe("off");
    expect(emailStatus({ ...SEND, RESEND_API_KEY: "" })).toBe("missing");
    expect(emailStatus(SEND)).toBe("send");
    expect(EMAIL_STATUS_TEXT.missing).not.toMatch(/RESEND|key/i);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("log mode logs ids only (never the address, subject or body: they carry names) and sends nothing", async () => {
    const mailer = mailerFromEnv({ KUDOS_EMAIL_MODE: "log" })!;
    expect(mailer.mode).toBe("log");
    await mailer.send({ to: "someone@example.com", subject: "New reward request: Mug from Alice", html: "<p>secret body</p>", text: "secret body", idempotencyKey: "kudos-request-new-r1-p1" });
    await mailer.send({ to: "someone@example.com", subject: "New reward request: Mug from Alice", html: "<p>secret body</p>", text: "secret body" });
    expect(logged).toEqual(["Email (log mode, not sent): kudos-request-new-r1-p1", "Email (log mode, not sent): an email"]);
    expect(logged.join("\n")).not.toMatch(/Alice|Mug|secret body/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends made together are spaced to Resend's rate limit, and a 429 is tried once more with the same idempotency key (Opus F4)", async () => {
    const starts: number[] = [];
    const keys: string[] = [];
    // Resend's rule at the test's pace (perSecond 20 = one every 50 ms): more than 2 starts inside 100 ms is a 429.
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const now = Date.now();
      starts.push(now);
      keys.push((init!.headers as Record<string, string>)["Idempotency-Key"] ?? "");
      return starts.filter((t) => t > now - 100).length > 2 ? new Response(null, { status: 429, headers: { "retry-after": "0" } }) : Response.json({ id: "x" });
    }) as unknown as typeof fetch;
    // A fake clock, so the spacing is exact (no timer jitter on a busy machine).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const mailer = mailerFromEnv(SEND, fetchImpl, 20)!;
      const sending = Promise.allSettled(
        [1, 2, 3, 4, 5].map((n) => mailer.send({ to: `p${n}.person@example.com`, subject: "S", html: "H", text: "T", idempotencyKey: `kudos-request-new-r1-p${n}` })),
      );
      await vi.runAllTimersAsync();
      const outcomes = await sending;
      expect(outcomes.every((o) => o.status === "fulfilled")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    // Five requests, no refusal: one every 50 ms.
    expect(starts.map((t) => t - starts[0]!)).toEqual([0, 50, 100, 150, 200]);
    // A 429 (another sender got in first) is tried once more, with the same key; a second 429 throws.
    let refusals = 1;
    const busy = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      keys.push((init!.headers as Record<string, string>)["Idempotency-Key"] ?? "");
      return refusals-- > 0 ? new Response(null, { status: 429, headers: { "retry-after": "0" } }) : Response.json({ id: "y" });
    }) as unknown as typeof fetch;
    keys.length = 0;
    await mailerFromEnv(SEND, busy, 20)!.send({ to: "rina.rm@example.com", subject: "S", html: "H", text: "T", idempotencyKey: "kudos-request-new-r2-p1" });
    expect(keys).toEqual(["kudos-request-new-r2-p1", "kudos-request-new-r2-p1"]);
    const always = vi.fn(async () => new Response(null, { status: 429, headers: { "retry-after": "0" } })) as unknown as typeof fetch;
    await expect(mailerFromEnv(SEND, always, 20)!.send({ to: "rina.rm@example.com", subject: "S", html: "H", text: "T" })).rejects.toThrow(/^email: Resend answered 429$/);
    expect(always).toHaveBeenCalledTimes(2);
  });

  it("send mode: one POST to Resend's /emails per person, the key as a bearer token, an idempotency key; a refusal throws with the status only", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init! });
      return calls.length === 1 ? Response.json({ id: "email-1" }) : new Response('{"message":"echo of what you sent"}', { status: 422 });
    }) as unknown as typeof fetch;
    const mailer = mailerFromEnv(SEND, fetchImpl)!;
    await mailer.send({ to: "rina.rm@example.com", subject: "S", html: "<p>H</p>", text: "T", idempotencyKey: "kudos-request-new-r1-p1" });
    expect(calls[0]!.url).toBe(`${RESEND_API_URL}/emails`);
    expect(calls[0]!.url).toBe("https://api.resend.com/emails");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer re_test_key_not_real");
    expect(headers["Idempotency-Key"]).toBe("kudos-request-new-r1-p1");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ from: "Kudos <kudos@example.com>", to: ["rina.rm@example.com"], subject: "S", html: "<p>H</p>", text: "T" });
    await expect(mailer.send({ to: "rina.rm@example.com", subject: "S", html: "H", text: "T" })).rejects.toThrow(/^email: Resend answered 422$/);
    // A bad address is never sent.
    await expect(mailer.send({ to: "a@example.com, b@example.com", subject: "S", html: "H", text: "T" })).rejects.toThrow(/not a sendable address/);
    expect(calls).toHaveLength(2);
  });
});

describe("reminders (hourly, once per request and stage, never on Friday or Saturday)", () => {
  // Sunday 2026-12-20 10:00 in Hebron, and the days around it.
  const at = (day: number, hour = 10) => zonedToUtc(2026, 12, day, hour, 0, TZ);

  it("the rules: 24 hours by default (KUDOS_REQUEST_REMINDER_HOURS), Fri / Sat quiet, the stage it waits in", () => {
    expect(reminderHours(undefined)).toBe(24);
    expect(reminderHours("6")).toBe(6);
    for (const bad of ["", "0", "-3", "2.5", "abc", "1000"]) expect(reminderHours(bad), bad).toBe(24);
    expect(isQuietDay(at(18), TZ)).toBe(true); // Friday
    expect(isQuietDay(at(19), TZ)).toBe(true); // Saturday
    expect(isQuietDay(at(20), TZ)).toBe(false); // Sunday
    expect(isQuietDay(at(17), TZ)).toBe(false); // Thursday
    // Friday 00:30 in Hebron is still Thursday in UTC: the zone decides.
    expect(isQuietDay(zonedToUtc(2026, 12, 18, 0, 30, TZ), TZ)).toBe(true);
    const base = { provider: "manual", providerStatus: null, providerRef: null } as const;
    expect(reminderStage({ ...base, status: "requested" })).toBe("requested");
    expect(reminderStage({ ...base, status: "approved" })).toBe("approved");
    expect(reminderStage({ ...base, status: "delivered" })).toBeNull();
    // A vendor order still being placed is in progress: no reminder.
    expect(reminderStage({ status: "approved", provider: "tremendous", providerStatus: "pending", providerRef: "x" })).toBeNull();
  });

  it("after 24 hours in the same stage: one Slack + email reminder to everyone; never twice; a new stage gets its own", async () => {
    const w = await world();
    w.store.now = () => at(19);
    const r = await request(w);
    w.slack.posted.length = 0;
    w.mailer.sent.length = 0;
    const deps = { store: w.store, slack: w.slack, mailer: w.mailer };
    const run = (now: Date) => runRequestReminders(deps, { now, timeZone: TZ, hours: 24 });
    const requestedAt = (await w.store.getRedemption(r.id))!.requestedAt;
    // 23 hours: not yet.
    expect(await run(new Date(requestedAt.getTime() + 23 * 3_600_000))).toMatchObject({ status: "nothing-due", sent: 0 });
    // 25 hours later, on a working day.
    const due = new Date(requestedAt.getTime() + 25 * 3_600_000);
    expect(isQuietDay(due, TZ)).toBe(false);
    expect(await run(due)).toMatchObject({ status: "sent", sent: 1 });
    const reminders = w.slack.posted.filter((p) => p.text.startsWith("Reminder:"));
    expect(reminders.map((p) => p.channel).sort()).toEqual(["U0BOSS", "U0HEAD", "U0OWNER", "U0RINA"]);
    expect(JSON.stringify(reminders[0]!.blocks)).toContain("has waited more than 24 hours and still needs action");
    // Only "Open the request": a reminder isn't redrawn once someone acts, so it has no buttons that could go stale.
    const actions = (reminders[0]!.blocks as { type: string; elements?: { action_id: string; url?: string }[] }[]).find((b) => b.type === "actions")!;
    expect(actions.elements!.map((e) => e.action_id)).toEqual(["kudos_home_link_request"]);
    expect(actions.elements![0]!.url).toBe(`${SITE}/admin/redemptions/${r.id}`);
    // The first DM stays the one that's remembered and redrawn.
    const remembered = await w.store.listAdminMessages(r.id);
    expect(remembered.every((m) => !reminders.some((p) => p.ts === m.ts))).toBe(true);
    expect(w.mailer.sent.map((m) => m.subject)).toEqual(Array(5).fill("Reminder: Alice Adams's request for Team lunch on us still needs action"));
    expect(w.mailer.sent.every((m) => m.idempotencyKey!.startsWith(`kudos-request-reminder-requested-${r.id}-`))).toBe(true);
    // Every later run: nothing more for this stage.
    const posts = w.slack.posted.length;
    expect(await run(new Date(due.getTime() + 3_600_000))).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(await run(new Date(due.getTime() + 48 * 3_600_000))).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(w.slack.posted.length).toBe(posts);
    // Approved (still needs handing over): its own reminder a day after the approval.
    w.store.now = () => due;
    await w.store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: "hd.head@example.com" });
    expect(await run(new Date(due.getTime() + 2 * 3_600_000))).toMatchObject({ sent: 0 });
    const approvedDue = new Date(due.getTime() + 49 * 3_600_000);
    expect(await run(isQuietDay(approvedDue, TZ) ? new Date(approvedDue.getTime() + 48 * 3_600_000) : approvedDue)).toMatchObject({ sent: 1 });
  });

  it("nothing on a Friday or a Saturday (it goes out on Sunday)", async () => {
    const w = await world();
    w.store.now = () => at(16);
    await request(w);
    const deps = { store: w.store, slack: w.slack, mailer: w.mailer };
    for (const day of [18, 19]) expect(await runRequestReminders(deps, { now: at(day), timeZone: TZ, hours: 24 })).toMatchObject({ status: "quiet-day", sent: 0 });
    expect(await w.store.claimRequestReminder(w.store.redemptions.at(-1)!.id, "requested")).toBe(true);
    await w.store.releaseRequestReminder(w.store.redemptions.at(-1)!.id, "requested");
    expect(await runRequestReminders(deps, { now: at(20), timeZone: TZ, hours: 24 })).toMatchObject({ status: "sent", sent: 1 });
  });

  it("a reminder that reached nobody because Slack and email failed is given back and tried next hour; nobody to tell keeps it claimed", async () => {
    const w = await world();
    w.store.now = () => at(14);
    const r = await request(w);
    for (const id of ["U0OWNER", "U0RINA", "U0HEAD", "U0BOSS"]) w.slack.failPostsTo.add(id);
    expect(await runRequestReminders({ store: w.store, slack: w.slack, mailer: null }, { now: at(15), timeZone: TZ, hours: 24 })).toMatchObject({ sent: 0 });
    expect(await w.store.claimRequestReminder(r.id, "requested")).toBe(true);
    await w.store.releaseRequestReminder(r.id, "requested");
    // Everyone turned both off: nobody to tell, nothing failed: claimed for good.
    for (const p of await listRequestHandlers(w.store)) await w.store.saveNotificationPrefs({ personId: p.id, requestSlack: false, requestEmail: false });
    expect(await runRequestReminders({ store: w.store, slack: w.slack, mailer: w.mailer }, { now: at(15), timeZone: TZ, hours: 24 })).toMatchObject({ sent: 0 });
    expect(await w.store.claimRequestReminder(r.id, "requested")).toBe(false);
  });

  it("at most `limit` a run; the rest next run; no Slack and no mailer = off", async () => {
    const w = await world();
    w.store.now = () => at(13);
    for (let i = 0; i < 3; i++) {
      // A minute apart (the same prize twice within 60 seconds is refused).
      w.store.now = () => at(13, 10 + i);
      await request(w);
    }
    const deps = { store: w.store, slack: w.slack, mailer: w.mailer };
    expect(dueReminders(w.store.redemptions, at(15), 24)).toHaveLength(3);
    expect(await runRequestReminders(deps, { now: at(15), timeZone: TZ, hours: 24, limit: 2 })).toMatchObject({ sent: 2, left: 1 });
    expect(await runRequestReminders(deps, { now: at(15, 11), timeZone: TZ, hours: 24, limit: 2 })).toMatchObject({ sent: 1, alreadySent: 2, left: 0 });
    expect(await runRequestReminders({ store: w.store, slack: null, mailer: null }, { now: at(15), timeZone: TZ })).toMatchObject({ status: "off" });
  });
});

describe("reminders stay inside the cron's time limit (Codex F3)", () => {
  const at = (day: number, hour = 10) => zonedToUtc(2026, 12, day, hour, 0, TZ);

  it("no new reminder starts after the run's budget: the rest stay unclaimed for the next run", async () => {
    const w = await world();
    for (let i = 0; i < 3; i++) {
      w.store.now = () => at(13, 10 + i);
      await request(w);
    }
    const deps = { store: w.store, slack: w.slack, mailer: w.mailer };
    // Each look at the clock is 20 seconds later: the first reminder starts, then the budget (30 s) is spent.
    let t = 0;
    const clock = () => (t += 20_000);
    expect(await runRequestReminders(deps, { now: at(15), timeZone: TZ, hours: 24, clock, budgetMs: 30_000 })).toMatchObject({ sent: 1, left: 2 });
    const unclaimed = w.store.redemptions.filter((r) => r.status === "requested" && !w.store.requestReminders.has(`${r.id}:requested`));
    expect(unclaimed.length).toBeGreaterThanOrEqual(2);
    expect(await runRequestReminders(deps, { now: at(15, 11), timeZone: TZ, hours: 24 })).toMatchObject({ sent: 2, alreadySent: 1, left: 0 });
  });

  it("a run cut off after its claim (Codex F3): no other run sends it while the lease holds; once it runs out, the next run does, and marks it sent", async () => {
    const w = await world();
    w.store.now = () => at(14);
    const r = await request(w);
    w.slack.posted.length = 0;
    // The cut-off run: claimed, never sent or marked.
    w.store.now = () => at(15);
    expect(await w.store.claimRequestReminder(r.id, "requested")).toBe(true);
    const deps = { store: w.store, slack: w.slack, mailer: w.mailer };
    w.store.now = () => new Date(at(15).getTime() + 5 * 60_000);
    expect(await runRequestReminders(deps, { now: w.store.now(), timeZone: TZ, hours: 24 })).toMatchObject({ sent: 0, alreadySent: 1 });
    w.store.now = () => at(15, 11);
    expect(await runRequestReminders(deps, { now: at(15, 11), timeZone: TZ, hours: 24 })).toMatchObject({ sent: 1 });
    expect(w.store.requestReminders.get(`${r.id}:requested`)!.sentAt).toEqual(at(15, 11));
    expect(await runRequestReminders(deps, { now: at(16, 11), timeZone: TZ, hours: 24 })).toMatchObject({ sent: 0, alreadySent: 1 });
  });

  it("a reminder that hangs is given up on in time and its claim given back (tried again next run)", async () => {
    const w = await world();
    w.store.now = () => at(14);
    const r = await request(w);
    const hanging: Mailer = { mode: "send", send: () => new Promise<void>(() => {}) };
    const result = await runRequestReminders({ store: w.store, slack: null, mailer: hanging }, { now: at(15), timeZone: TZ, hours: 24, reminderTimeoutMs: 20 });
    expect(result).toMatchObject({ sent: 0 });
    expect(result.errors.join(" ")).toContain("ReminderTimeoutError");
    expect(await w.store.claimRequestReminder(r.id, "requested")).toBe(true);
  });

  it("emails go out together, so one slow mail service costs one wait, not one per person", async () => {
    const w = await world();
    let inFlight = 0;
    let most = 0;
    const slow: Mailer = {
      mode: "send",
      send: async () => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
      },
    };
    const prize = w.prize("Team lunch on us");
    const r = await w.store.requestRedemption({ personId: w.alice.id, prizeId: prize.id, denominationId: null, variantId: null, shipping: null });
    await handleNewRequest({ store: w.store, slack: null, mailer: slow }, r, prize);
    expect(most).toBe(5);
  });
});

describe("Slack buttons", () => {
  it("a rewards manager may approve from the DM; a member is told no and nothing changes", async () => {
    const w = await world();
    const r = await request(w);
    await handleInteraction(w.deps, { type: "block_actions", user: { id: "U0BOB" }, response_url: RESPONSE_URL, actions: [{ action_id: APPROVE_ACTION_ID, value: r.id }] });
    await w.flush?.();
    expect((await w.store.getRedemption(r.id))!.status).toBe("requested");
    expect(w.slack.responses.map((x) => x.message.text)).toContain(ONLY_ADMINS_TEXT);
    expect(ONLY_ADMINS_TEXT).toBe("Only Kudos admins and rewards managers can do this.");
    await handleInteraction(w.deps, { type: "block_actions", user: { id: "U0RINA" }, response_url: RESPONSE_URL, actions: [{ action_id: APPROVE_ACTION_ID, value: r.id }] });
    await w.flush?.();
    const done = (await w.store.getRedemption(r.id))!;
    expect(done.status).toBe("approved");
    expect(done.decidedByPersonId).toBe(w.people.get("U0RINA")!.id);
  });

  it("clicking 'Open the request' is only acknowledged", async () => {
    const w = await world();
    const res = await handleInteraction(w.deps, { type: "block_actions", user: { id: "U0RINA" }, actions: [{ action_id: "kudos_home_link_request" }] });
    expect(res.status).toBe(200);
    expect(w.slack.posted).toHaveLength(0);
  });
});
