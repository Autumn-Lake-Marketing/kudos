import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { runScheduledAnnouncements } from "@/lib/coach/scheduled";
import { parseScheduleInput, scheduledText } from "@/lib/coach/schedule";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { CoachDraftInput } from "@/lib/data/store";
import type { KudosRole, Person } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { SlackApiError } from "@/lib/slack/client";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { renderHtml } from "../render";

// Scheduled Coach announcements (Avi, Dec 20, 2026): on a waiting announcement an admin picks Post
// now (today's behavior) or Schedule for later (a date and time in KUDOS_TIMEZONE); a scheduled one
// can be rescheduled, posted now or have its schedule cancelled; the coach-scheduled cron posts it
// once at its time through the same code as Post now. Proposals are unchanged.

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient | null,
  path: "/admin/coach-drafts" as string | null,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getCoachStore: () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  getQrStore: () => ctx.store,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(ctx.path === null ? {} : { "x-kudos-path": ctx.path }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => ctx.path,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: CoachDraftsPage } = await import("@/app/admin/coach-drafts/page");
const { default: CoachDraftPage } = await import("@/app/admin/coach-drafts/[id]/page");
const draftActions = await import("@/app/admin/coach-drafts/actions");
const { GET: cronGET } = await import("@/app/api/cron/coach-scheduled/route");
const { Header } = await import("@/components/Header");

const TZ = "Asia/Hebron";
const GIF = "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif";
const SECRET = "scheduled-cron-test-secret-0123456789";

const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true });
let admin: Person;
let boss: Person;
let tokenId: string;

function setRole(p: Person, role: KudosRole) {
  ctx.store.giving.set(p.id, { personId: p.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role });
}
function form(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
}
const html = (p: Promise<React.ReactNode>) => renderHtml(p);
const page = (id: string) => CoachDraftPage({ params: Promise.resolve({ id }) });
/** A local day n days from now in KUDOS_TIMEZONE, YYYY-MM-DD. */
const day = (n: number) => toIsoDate(zonedDate(new Date(Date.now() + n * 86_400_000), TZ));
const instant = (date: string, time: string) => {
  const r = parseScheduleInput({ date, time }, { now: new Date(), timeZone: TZ });
  if (!r.ok) throw new Error(r.error);
  return r.at;
};
const row = (id: string) => ctx.store.coachDrafts.find((d) => d.id === id)!;
/** Moves a schedule into the past (the actions refuse a past time; only the clock makes one due). */
const makeDue = (id: string, minutesAgo = 1) => {
  row(id).scheduledFor = new Date(Date.now() - minutesAgo * 60_000);
};
const run = () => runScheduledAnnouncements({ store: ctx.store, slack: ctx.slack });
const scheduleIt = (id: string, date = day(3), time = "09:00") => draftActions.scheduleCoachDraftAction(null, form({ id, date, time }));

async function draft(over: Partial<CoachDraftInput> = {}) {
  const input: CoachDraftInput = {
    kind: "announcement",
    title: "Happy Hanukkah!",
    body: "Lights all week.",
    gifUrl: null,
    audiencePersonIds: [],
    audienceGroupIds: [],
    suggestedPoints: null,
    awardId: null,
    proposedDate: null,
    rationale: null,
    idempotencyKey: null,
    ...over,
  };
  return (await ctx.store.createCoachDraft(tokenId, input)).id;
}

beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com");
  vi.stubEnv("KUDOS_TIMEZONE", TZ);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200, headers: { "content-type": "image/gif" } })));
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  const people = ctx.store.people.filter((p) => p.email && p.isActive && !p.isGuest && !p.isBot && !PLACEHOLDER_OWNER_EMAILS.includes(p.email));
  [admin, boss] = [people[0]!, people[1]!];
  setRole(admin, "admin");
  setRole(boss, "super_admin");
  ctx.user = as(admin.email!);
  ctx.path = "/admin/coach-drafts";
  tokenId = (await ctx.store.createBotToken({ name: "Kudos Coach", prefix: "kudos_coach_ScHeDu", hash: "e".repeat(64), scopes: ["read", "draft"], actor: "x@example.com" })).id;
});

describe("Post now (a waiting announcement)", () => {
  it("posts once in the kudos channel, exactly as before: the GIF as an image block, approved with its ts", async () => {
    const id = await draft({ gifUrl: GIF });
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toEqual({ ok: true, message: "Approved and posted in the kudos channel." });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(ctx.slack!.posted[0]!.channel).toBe("C0KUDOS");
    expect(JSON.stringify(ctx.slack!.posted[0]!.blocks)).toContain(GIF);
    expect(row(id)).toMatchObject({ status: "approved", resultTs: ctx.slack!.posted[0]!.ts, decidedBy: admin.email, scheduledFor: null });
    // Again: nothing more.
    expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/already approved/);
    expect(ctx.slack!.posted).toHaveLength(1);
  });

  it("the text alone when Slack refuses the GIF", async () => {
    const id = await draft({ gifUrl: GIF });
    ctx.slack!.refusedImages.add(GIF);
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toMatchObject({ ok: true });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(JSON.stringify(ctx.slack!.posted[0]!.blocks)).not.toContain(GIF);
    expect(row(id).status).toBe("approved");
  });
});

describe("Schedule for later", () => {
  it("saves the schedule, posts nothing, and shows Scheduled for <date, time> (Asia/Hebron) with who set it", async () => {
    const id = await draft();
    const at = instant(day(3), "09:00");
    expect(await scheduleIt(id)).toEqual({
      ok: true,
      message: `Scheduled for ${scheduledText(at, TZ)}. It's posted once, automatically, within about 5 minutes of that time. Nothing was posted now.`,
    });
    expect(ctx.slack!.posted).toHaveLength(0);
    expect(row(id)).toMatchObject({ status: "pending", scheduledFor: at, scheduledBy: admin.email, postingClaimedAt: null });
    const p = await html(page(id));
    expect(p).toContain(`Scheduled for <strong>${scheduledText(at, TZ)}</strong>`);
    expect(p).toContain(`by ${admin.email}`);
    expect(p).toContain(">Reschedule</button>");
    expect(p).toContain(">Post now</button>");
    expect(p).toContain(">Cancel schedule</button>");
    expect(p).not.toContain(">Schedule for later</button>");
    // Reschedule starts from the current time; the label names the zone.
    expect(p).toContain(`name="date" value="${day(3)}"`);
    expect(p).toContain(`name="time" value="09:00"`);
    expect(p).toContain("<span>Time in Asia/Hebron</span>");
    expect(p).toContain('<span class="pill ok">Scheduled</span>');
  });

  it("refuses a time in the past or more than a year ahead (and a missing date) with a clear message; nothing is saved", async () => {
    const id = await draft();
    expect(await scheduleIt(id, day(-1), "09:00")).toEqual({ ok: false, message: "That time has already passed in Asia/Hebron. Pick a time in the future." });
    expect(await scheduleIt(id, day(400), "09:00")).toMatchObject({ ok: false, message: expect.stringMatching(/^Pick a time within a year \(by /) });
    expect(await scheduleIt(id, "", "09:00")).toEqual({ ok: false, message: "Pick a date." });
    expect(await scheduleIt(id, day(2), "")).toEqual({ ok: false, message: "Pick a time (hours and minutes)." });
    expect(row(id).scheduledFor).toBeNull();
    expect(ctx.slack!.posted).toHaveLength(0);
  });

  it("is prefilled from the bot's proposed time, else its proposed day at 09:00", async () => {
    const sendAt = instant(day(5), "16:45");
    const withTime = await draft({ proposedSendAt: sendAt, proposedDate: day(5) });
    let p = await html(page(withTime));
    expect(p).toContain(`name="date" value="${day(5)}"`);
    expect(p).toContain('name="time" value="16:45"');
    expect(p).toContain("Prefilled with the time the bot proposed.");
    expect(p).toContain(`<dt>Proposed for</dt><dd>${scheduledText(sendAt, TZ)}</dd>`);
    const withDay = await draft({ proposedDate: day(6) });
    p = await html(page(withDay));
    expect(p).toContain(`name="date" value="${day(6)}"`);
    expect(p).toContain('name="time" value="09:00"');
    const none = await draft();
    p = await html(page(none));
    expect(p).toContain('name="date" value=""');
    expect(p).not.toContain("Prefilled");
  });

  it("needs the kudos channel and Slack; never on a held draft or a proposal", async () => {
    const id = await draft();
    ctx.store.settings.kudosChannelId = null;
    expect(await scheduleIt(id)).toEqual({ ok: false, message: "Pick the kudos channel in Settings first. Nothing was scheduled." });
    ctx.store.settings.kudosChannelId = "C0KUDOS";
    const slack = ctx.slack;
    ctx.slack = null;
    expect(await scheduleIt(id)).toEqual({ ok: false, message: "Slack isn't connected (no bot token), so it can't be scheduled." });
    ctx.slack = slack;
    row(id).postUncertain = true;
    expect((await scheduleIt(id))!.message).toMatch(/didn't confirm an earlier post/);
    const proposal = await draft({ kind: "giveaway", title: "Raffle", body: "A raffle" });
    expect(await scheduleIt(proposal)).toEqual({ ok: false, message: "Only an announcement can be scheduled." });
    expect(ctx.store.coachDrafts.every((d) => d.scheduledFor === null)).toBe(true);
  });

  it("the list: a Scheduled section (soonest first, with the time and who), not also under Waiting; the badge counts only what waits", async () => {
    const [later, sooner, waiting] = [await draft({ title: "Later one" }), await draft({ title: "Sooner one" }), await draft({ title: "Still waiting" })];
    await scheduleIt(later, day(9), "10:00");
    ctx.user = as(boss.email!);
    await scheduleIt(sooner, day(2), "08:30");
    ctx.user = as(admin.email!);
    const list = await html(CoachDraftsPage());
    const waitingPart = list.slice(list.indexOf('id="waiting-title"'), list.indexOf('id="scheduled-title"'));
    const scheduledPart = list.slice(list.indexOf('id="scheduled-title"'), list.indexOf('id="decided-title"'));
    expect(waitingPart).toContain("Waiting (1)");
    expect(waitingPart).toContain("Still waiting");
    expect(waitingPart).not.toContain("Later one");
    expect(scheduledPart).toContain("Scheduled (2)");
    expect(scheduledPart.indexOf("Sooner one")).toBeLessThan(scheduledPart.indexOf("Later one"));
    expect(scheduledPart).toContain(`<strong>${scheduledText(instant(day(2), "08:30"), TZ)}</strong> · by ${boss.email}`);
    expect(scheduledPart).toContain(`<strong>${scheduledText(instant(day(9), "10:00"), TZ)}</strong> · by ${admin.email}`);
    expect(await ctx.store.pendingCoachDraftCount()).toBe(1);
    const header = await html(Header({ email: admin.email, isAdmin: true, points: null, adminAccess: "admin", access: "admin" }));
    expect(header).toContain('Coach drafts <span class="nav-badge" aria-hidden="true">1</span>');
    expect(waiting).toBeTruthy();
  });
});

describe("a scheduled announcement: Reschedule, Post now, Cancel schedule, Edit, Decline", () => {
  it("Reschedule changes the time (and who set it); scheduling again from a stale page says it's already scheduled", async () => {
    const id = await draft();
    await scheduleIt(id, day(3), "09:00");
    ctx.user = as(boss.email!);
    const at = instant(day(4), "14:15");
    expect(await draftActions.scheduleCoachDraftAction(null, form({ id, date: day(4), time: "14:15", mode: "reschedule" }))).toEqual({
      ok: true,
      message: `Rescheduled for ${scheduledText(at, TZ)}. It's posted once, automatically, within about 5 minutes of that time. Nothing was posted now.`,
    });
    expect(row(id)).toMatchObject({ scheduledFor: at, scheduledBy: boss.email, status: "pending" });
    expect((await scheduleIt(id, day(5)))!.message).toBe(`It's already scheduled for ${scheduledText(at, TZ)} by ${boss.email}. Reload the page to change the time. Nothing changed.`);
    expect(await draftActions.scheduleCoachDraftAction(null, form({ id, date: day(-2), time: "09:00", mode: "reschedule" }))).toMatchObject({ ok: false, message: expect.stringContaining("already passed") });
    expect(row(id).scheduledFor).toEqual(at);
    expect(ctx.slack!.posted).toHaveLength(0);
  });

  it("Post now posts it immediately, once (the schedule ends; approved by the admin who clicked)", async () => {
    const id = await draft({ gifUrl: GIF });
    await scheduleIt(id);
    ctx.user = as(boss.email!);
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toEqual({ ok: true, message: "Approved and posted in the kudos channel." });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(row(id)).toMatchObject({ status: "approved", scheduledFor: null, scheduledBy: null, decidedBy: boss.email, resultTs: ctx.slack!.posted[0]!.ts });
    // Its old time comes: the cron has nothing to post.
    expect(await run()).toEqual({ posted: [], failed: [], held: [], more: false });
    expect(ctx.slack!.posted).toHaveLength(1);
  });

  it("Cancel schedule: back to Waiting as a plain pending draft (Post now and Schedule for later again); then reschedule refuses", async () => {
    const id = await draft();
    await scheduleIt(id);
    expect(await draftActions.unscheduleCoachDraftAction(null, form({ id }))).toEqual({ ok: true, message: "Schedule cancelled. It's waiting again: edit it, post it now, schedule it again or decline it." });
    expect(row(id)).toMatchObject({ status: "pending", scheduledFor: null, scheduledBy: null, scheduledAt: null });
    const p = await html(page(id));
    expect(p).toContain(">Post now</button>");
    expect(p).toContain(">Schedule for later</button>");
    expect(p).not.toContain(">Cancel schedule</button>");
    expect(await html(CoachDraftsPage())).toContain("Waiting (1)");
    expect((await draftActions.unscheduleCoachDraftAction(null, form({ id })))!.message).toMatch(/isn't scheduled any more/);
    expect((await draftActions.scheduleCoachDraftAction(null, form({ id, date: day(3), time: "09:00", mode: "reschedule" })))!.message).toMatch(/isn't scheduled any more/);
    expect(await run()).toMatchObject({ posted: [] });
    expect(ctx.slack!.posted).toHaveLength(0);
  });

  it("an edit keeps the schedule; Decline ends it", async () => {
    const id = await draft();
    await scheduleIt(id);
    expect(await draftActions.editCoachDraftAction(null, form({ id, title: "Edited title", body: "Edited text" }))).toEqual({ ok: true, message: "Saved." });
    expect(row(id)).toMatchObject({ title: "Edited title", scheduledBy: admin.email });
    expect(row(id).scheduledFor).not.toBeNull();
    expect(await draftActions.declineCoachDraftAction(null, form({ id, reason: "Not this week" }))).toEqual({ ok: true, message: "Declined." });
    expect(row(id)).toMatchObject({ status: "declined", scheduledFor: null });
    // Even a stray past schedule on a declined draft is never picked by the cron.
    makeDue(id);
    expect(await run()).toMatchObject({ posted: [] });
    expect(ctx.slack!.posted).toHaveLength(0);
  });
});

describe("the cron run", () => {
  it("posts a due scheduled draft once: approved, its ts saved, approved by who scheduled it; the next run posts nothing; not-yet-due waits", async () => {
    const [due, notYet] = [await draft({ gifUrl: GIF }), await draft({ title: "Next week" })];
    ctx.user = as(boss.email!);
    await scheduleIt(due);
    ctx.user = as(admin.email!);
    await scheduleIt(notYet, day(7));
    makeDue(due);
    expect(await run()).toEqual({ posted: [due], failed: [], held: [], more: false });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(JSON.stringify(ctx.slack!.posted[0]!.blocks)).toContain(GIF);
    expect(row(due)).toMatchObject({ status: "approved", resultChannel: "C0KUDOS", resultTs: ctx.slack!.posted[0]!.ts, decidedBy: boss.email, scheduledFor: null, lastError: null });
    expect(await run()).toEqual({ posted: [], failed: [], held: [], more: false });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(row(notYet)).toMatchObject({ status: "pending", scheduledBy: admin.email });
  });

  it("two overlapping runs post it once", async () => {
    const id = await draft();
    await scheduleIt(id);
    makeDue(id);
    const real = ctx.slack!.postMessage.bind(ctx.slack!);
    ctx.slack!.postMessage = async (m) => {
      await new Promise((r) => setTimeout(r, 20));
      return real(m);
    };
    const [a, b] = await Promise.all([run(), run()]);
    expect([...a.posted, ...b.posted]).toEqual([id]);
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(row(id).status).toBe("approved");
  });

  it("a run and an admin's Post now at the same time post it once", async () => {
    for (let round = 0; round < 4; round++) {
      const id = await draft({ body: `Round ${round}` });
      await scheduleIt(id);
      makeDue(id);
      const real = ctx.slack!.postMessage.bind(ctx.slack!);
      ctx.slack!.postMessage = async (m) => {
        await new Promise((r) => setTimeout(r, 10));
        return real(m);
      };
      const before = ctx.slack!.posted.length;
      // Started in either order.
      const cronFirst = round % 2 === 0;
      const cronP = cronFirst ? run() : null;
      const clickP = draftActions.approveCoachDraftAction(null, form({ id }));
      const [cron, click] = await Promise.all([cronP ?? run(), clickP]);
      expect(ctx.slack!.posted.length - before, `round ${round}`).toBe(1);
      expect(row(id).status).toBe("approved");
      // Exactly one of them did it; the other was told.
      expect(Number(cron.posted.includes(id)) + Number(click!.ok)).toBe(1);
      ctx.slack!.postMessage = real;
    }
  });

  it("the text alone when Slack refuses the GIF", async () => {
    const id = await draft({ gifUrl: GIF });
    await scheduleIt(id);
    makeDue(id);
    ctx.slack!.refusedImages.add(GIF);
    expect(await run()).toMatchObject({ posted: [id] });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(JSON.stringify(ctx.slack!.posted[0]!.blocks)).not.toContain(GIF);
  });

  it("Slack refuses: nothing posted; the draft waits again with 'Scheduled post failed: …', shown on the list and the page and counted in the badge; never retried by itself", async () => {
    const id = await draft();
    await scheduleIt(id);
    makeDue(id);
    ctx.slack!.postMessage = async () => {
      throw new SlackApiError("chat.postMessage", "not_in_channel");
    };
    expect(await run()).toEqual({ posted: [], failed: [id], held: [], more: false });
    expect(row(id)).toMatchObject({ status: "pending", scheduledFor: null, postUncertain: false, postingClaimedAt: null, lastError: "Scheduled post failed: Slack refused the post (not_in_channel). Nothing was posted." });
    const list = await html(CoachDraftsPage());
    expect(list.slice(list.indexOf('id="waiting-title"'), list.indexOf('id="scheduled-title"'))).toContain("Last try: Scheduled post failed: Slack refused the post (not_in_channel). Nothing was posted.");
    expect(await ctx.store.pendingCoachDraftCount()).toBe(1);
    const p = await html(page(id));
    expect(p).toContain("Scheduled post failed");
    expect(p).toContain(">Post now</button>");
    expect(p).toContain(">Schedule for later</button>");
    expect(await run()).toEqual({ posted: [], failed: [], held: [], more: false });
  });

  it("Slack didn't confirm: held until an admin checks the channel; later runs never post it again, even past the lease", async () => {
    const id = await draft();
    await scheduleIt(id);
    makeDue(id);
    const real = ctx.slack!.postMessage.bind(ctx.slack!);
    ctx.slack!.postMessage = async () => {
      throw new SlackApiError("chat.postMessage", "http_503");
    };
    expect(await run()).toEqual({ posted: [], failed: [], held: [id], more: false });
    expect(row(id)).toMatchObject({ status: "pending", postUncertain: true, scheduledFor: null, lastError: expect.stringMatching(/^Scheduled post not confirmed: Slack didn't confirm the post \(http_503\)/) });
    ctx.slack!.postMessage = real;
    const later = new Date(Date.now() + 30 * 60_000);
    ctx.store.now = () => later;
    expect(await run()).toMatchObject({ posted: [] });
    expect(ctx.slack!.posted).toHaveLength(0);
    expect(await html(page(id))).toContain("It isn&#x27;t there: post it now");
  });

  it("a run that stopped mid-post leaves the draft held (a claim past its lease), never posted again by itself", async () => {
    const id = await draft();
    await scheduleIt(id);
    makeDue(id);
    const [claim] = await ctx.store.claimScheduledCoachPosts(1);
    expect(claim!.id).toBe(id);
    // The function died here. Six minutes on, a run finds nothing; an admin finds it held.
    const later = new Date(Date.now() + 6 * 60_000);
    ctx.store.now = () => later;
    expect(await run()).toMatchObject({ posted: [] });
    expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/didn't confirm an earlier post/);
    expect(row(id).postUncertain).toBe(true);
    expect(ctx.slack!.posted).toHaveLength(0);
  });

  it("no kudos channel or no Slack: nothing posted, the error recorded", async () => {
    const [a, b] = [await draft(), await draft()];
    for (const id of [a, b]) {
      await scheduleIt(id);
      makeDue(id);
    }
    ctx.store.settings.kudosChannelId = null;
    expect(await runScheduledAnnouncements({ store: ctx.store, slack: ctx.slack }, { limit: 1 })).toMatchObject({ failed: [expect.any(String)] });
    ctx.store.settings.kudosChannelId = "C0KUDOS";
    expect(await runScheduledAnnouncements({ store: ctx.store, slack: null })).toMatchObject({ failed: [expect.any(String)] });
    const errors = [row(a).lastError, row(b).lastError].sort();
    expect(errors).toEqual(["Scheduled post failed: Slack isn't connected (no bot token). Nothing was posted.", "Scheduled post failed: no kudos channel is picked in Settings. Nothing was posted."].sort());
    expect([row(a), row(b)].every((d) => d.status === "pending" && d.scheduledFor === null && !d.postUncertain)).toBe(true);
    expect(ctx.slack!.posted).toHaveLength(0);
  });

  it("at most 10 a run and nothing new after its time budget; the rest go next run, soonest first", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const id = await draft({ body: `Note ${i}` });
      await scheduleIt(id);
      makeDue(id, 60 - i);
      ids.push(id);
    }
    const first = await run();
    expect(first.posted).toEqual(ids.slice(0, 10));
    expect(first.more).toBe(true);
    expect(await run()).toEqual({ posted: ids.slice(10), failed: [], held: [], more: false });
    expect(ctx.slack!.posted).toHaveLength(12);

    const [x, y] = [await draft({ body: "X" }), await draft({ body: "Y" })];
    for (const id of [x, y]) {
      await scheduleIt(id);
      makeDue(id);
    }
    let t = 0;
    const r = await runScheduledAnnouncements({ store: ctx.store, slack: ctx.slack }, { budgetMs: 1000, clock: () => (t += 800) });
    expect(r.posted).toHaveLength(1);
    expect(r.more).toBe(true);
    // The other wasn't claimed: still scheduled, posted by the next run.
    expect(ctx.store.coachDrafts.filter((d) => [x, y].includes(d.id) && d.scheduledFor !== null)).toHaveLength(1);
    expect((await run()).posted).toHaveLength(1);
  });
});

describe("proposals are unchanged", () => {
  it("approving a proposal only records the OK; no schedule controls on its page; nothing posted", async () => {
    const id = await draft({ kind: "spot_award", title: "Shout-out", body: "For the launch team" });
    const p = await html(page(id));
    expect(p).not.toContain("Schedule for later");
    expect(p).not.toContain(">Post now</button>");
    expect(p).not.toContain('name="date"');
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toMatchObject({ ok: true, message: expect.stringContaining("Nothing was given automatically") });
    expect(row(id)).toMatchObject({ status: "approved", scheduledFor: null, resultTs: null });
    expect(ctx.slack!.posted).toHaveLength(0);
  });
});

describe("the cron route", () => {
  it("401 without the right CRON_SECRET (or with none set); with it, posts a due scheduled draft once, and the next call posts nothing", async () => {
    const id = await draft();
    await scheduleIt(id);
    makeDue(id);
    const call = (auth?: string) => cronGET(new Request("https://kudos.example.com/api/cron/coach-scheduled", { headers: auth ? { authorization: auth } : {} }));
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(`Bearer ${SECRET}`)).status).toBe(401);
    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong-secret")).status).toBe(401);
    expect(ctx.slack!.posted).toHaveLength(0);
    const ok = await call(`Bearer ${SECRET}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ posted: [id], failed: [], held: [], more: false });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(row(id)).toMatchObject({ status: "approved", resultTs: ctx.slack!.posted[0]!.ts });
    const again = await call(`Bearer ${SECRET}`);
    expect(await again.json()).toEqual({ posted: [], failed: [], held: [], more: false });
    expect(ctx.slack!.posted).toHaveLength(1);
  });
});

describe("review round 1 (Fable F1–F4)", () => {
  it("F2: a Post now on a scheduled draft that posts nothing says its schedule was cancelled", async () => {
    const id = await draft();
    await scheduleIt(id);
    ctx.slack!.postMessage = async () => {
      throw new SlackApiError("chat.postMessage", "not_in_channel");
    };
    expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toBe(
      "Slack refused the post (not_in_channel). Nothing was posted. The draft is still waiting. Its schedule was cancelled; schedule it again if needed.",
    );
    expect(row(id)).toMatchObject({ status: "pending", scheduledFor: null });
    // A plain waiting draft's refusal is worded as before.
    const plain = await draft();
    expect((await draftActions.approveCoachDraftAction(null, form({ id: plain })))!.message).toBe("Slack refused the post (not_in_channel). Nothing was posted. The draft is still waiting.");
  });

  it("F3: a scheduled post found more than 3 hours late (the cron didn't run) isn't posted: it waits again with the reason", async () => {
    const [late, onTime] = [await draft({ title: "Late" }), await draft({ title: "On time" })];
    for (const id of [late, onTime]) await scheduleIt(id);
    makeDue(late, 181);
    makeDue(onTime, 179);
    expect(await run()).toEqual({ posted: [onTime], failed: [late], held: [], more: false });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(row(late)).toMatchObject({
      status: "pending",
      scheduledFor: null,
      postingClaimedAt: null,
      lastError: "Scheduled post failed: it was more than 3 hours late (the scheduled run didn't happen in time), so nothing was posted.",
    });
    expect(row(onTime).status).toBe("approved");
  });

  it("F4: the list shows a draft held by a run that stopped mid-post (a claim past its lease) as Held", async () => {
    const id = await draft({ title: "Interrupted" });
    await scheduleIt(id);
    makeDue(id);
    await ctx.store.claimScheduledCoachPosts(1);
    let list = await html(CoachDraftsPage());
    const waiting = (h: string) => h.slice(h.indexOf('id="waiting-title"'), h.indexOf('id="scheduled-title"'));
    // While the claim is live it's being posted, not held.
    expect(waiting(list)).not.toContain("Held: check the kudos channel");
    row(id).postingClaimedAt = new Date(Date.now() - 6 * 60_000);
    list = await html(CoachDraftsPage());
    expect(waiting(list)).toContain("Interrupted");
    expect(waiting(list)).toContain("Held: check the kudos channel before it can be posted.");
  });

  it("F1: scheduled drafts don't count toward a bot's 50 waiting drafts", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 50; i++) ids.push(await draft({ body: `Waiting ${i}` }));
    await expect(draft({ body: "One too many" })).rejects.toThrow("This bot already has 50 drafts waiting for an admin");
    await scheduleIt(ids[0]!);
    expect(await draft({ body: "Room again" })).toEqual(expect.any(String));
    await expect(draft({ body: "Full again" })).rejects.toThrow("This bot already has 50 drafts waiting for an admin");
  });
});

