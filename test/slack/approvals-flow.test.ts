import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole, Person, Redemption } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { handleNewRequest } from "@/lib/redemptions/approvals";
import { listRedemptionAdmins, notifyAdminsOfRequest } from "@/lib/redemptions/notify";
import { examplePrizes } from "@/lib/seed/fake-points";
import { handleInteraction } from "@/lib/slack/handlers";
import { APPROVE_ACTION_ID, CANCEL_ACTION_ID, DECLINE_ACTION_ID, MARK_REDEEMED_ACTION_ID } from "@/lib/slack/ids";
import { ONLY_ADMINS_TEXT } from "@/lib/slack/redemption-buttons";
import { FakeTremendous, TREMENDOUS_ON } from "../fake-tremendous";
import { setup } from "./fixtures";

const SITE = "https://kudos.example.com";
const RESPONSE_URL = "https://hooks.slack.com/actions/T0FAKE/1/fake";
const OWNER_EMAIL = PLACEHOLDER_OWNER_EMAILS[0]!;

/**
 * A workspace with a requester (Alice), a member (Bob), an owner, an admin, a super admin, a
 * guest who has the admin role (never counts) and an admin with no email (no admin access).
 */
async function world() {
  const ctx = setup();
  ctx.store.prizes = examplePrizes().map((p) => ({ ...p, createdAt: new Date() }));
  ctx.slack.users.push(
    { id: "U0OWNER", profile: { email: OWNER_EMAIL, display_name: "Owner" } },
    { id: "U0HEAD", profile: { email: "hd.head@example.com", display_name: "Head" } },
    { id: "U0BOSS", profile: { email: "bo.boss@example.com", display_name: "Boss" } },
    { id: "U0NOMAIL", profile: { display_name: "No Mail" } },
  );
  const people = await ensurePeople(ctx.deps, ["U0ALICE", "U0BOB", "U0OWNER", "U0HEAD", "U0BOSS", "U0NOMAIL"]);
  const role = (slack: string, r: KudosRole) => {
    const p = people.get(slack)!;
    ctx.store.giving.set(p.id, { personId: p.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: r });
  };
  role("U0HEAD", "admin");
  role("U0BOSS", "super_admin");
  role("U0NOMAIL", "admin");
  // A guest with the admin role: never a redemption admin.
  const guest: Person = { ...people.get("U0BOB")!, id: "guest-1", slackUserId: "U0GUEST", email: "gu.guest@example.com", displayName: "Guest", isGuest: true, isActive: false };
  ctx.store.people.push(guest);
  ctx.store.giving.set(guest.id, { personId: guest.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
  const alice = people.get("U0ALICE")!;
  await ctx.store.adjustPoints({ personId: alice.id, amount: 2000, reason: "test balance", actor: "test" });
  const prize = (name: string) => ctx.store.prizes.find((p) => p.name === name)!;
  return { ...ctx, alice, people, prize };
}

type World = Awaited<ReturnType<typeof world>>;

/** A request from Alice, announced to the admins the way the checkout does it. */
async function request(w: World, prizeName: string, options: { denominationValue?: number } = {}): Promise<Redemption> {
  const prize = w.prize(prizeName);
  const denom = options.denominationValue ? prize.denominations.find((d) => d.valueCents === options.denominationValue)!.id : null;
  const r = await w.store.requestRedemption({ personId: w.alice.id, prizeId: prize.id, denominationId: denom, variantId: null, shipping: null });
  await handleNewRequest({ store: w.store, slack: w.slack }, r, prize);
  return r;
}

const click = (w: World, actionId: string, userId: string, value: string) =>
  handleInteraction(w.deps, { type: "block_actions", user: { id: userId }, response_url: RESPONSE_URL, actions: [{ action_id: actionId, value }] });

const dmsTo = (w: World, slackId: string) => w.slack.postsTo(slackId);
const ephemerals = (w: World) => w.slack.responses.filter((r) => r.message.replace_original === false).map((r) => r.message.text);
const ledger = (w: World, id: string) => w.store.ledger.filter((e) => e.redemptionId === id).map((e) => e.kind);
const get = (w: World, id: string) => w.store.redemptions.find((r) => r.id === id)!;
const lastUpdateOf = (w: World, channel: string) => w.slack.updatedMessages.filter((u) => u.channel === channel).at(-1);

let fake: FakeTremendous;
const logged: string[] = [];

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  }
});

afterEach(() => {
  // Gift-card links and vendor keys never reach a log line.
  expect(logged.join("\n")).not.toMatch(/FAKELINK|rewards\/redeem|test-key-not-real/);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function useTremendous(w: World) {
  for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
  const coffee = w.prize("Coffee gift card");
  for (const d of coffee.denominations) d.tremendousProductId = "FAKECOFFEE1";
}

describe("who gets the request DM", () => {
  it("owners, admins and super admins in Slack; not members, guests, or an admin without an email", async () => {
    const w = await world();
    const admins = (await listRedemptionAdmins(w.store)).map((p) => p.slackUserId).sort();
    expect(admins).toEqual(["U0BOSS", "U0HEAD", "U0OWNER"]);
    const r = await request(w, "Team lunch on us");
    for (const id of ["U0OWNER", "U0HEAD", "U0BOSS"]) expect(dmsTo(w, id), id).toHaveLength(1);
    for (const id of ["U0BOB", "U0GUEST", "U0NOMAIL"]) expect(dmsTo(w, id), id).toHaveLength(0);
    expect((await w.store.listAdminMessages(r.id)).map((m) => m.channel).sort()).toEqual(["U0BOSS", "U0HEAD", "U0OWNER"]);
  });

  it("the DM: who asked, the prize and points, Approve / Decline (return points) with a confirm, and a link to the request", async () => {
    const w = await world();
    const r = await request(w, "Team lunch on us");
    const dm = dmsTo(w, "U0HEAD")[0]!;
    expect(dm.text).toContain("New prize request from <@U0ALICE>: Team lunch on us for 300 points.");
    const actions = (dm.blocks as { type: string; elements?: { action_id: string; style?: string; text: { text: string }; confirm?: unknown }[] }[]).find((b) => b.type === "actions")!;
    // Since the admin layout build, "Open the request" is a link button beside them (it was a context link).
    expect(actions.elements!.map((e) => [e.action_id, e.text.text, e.style])).toEqual([
      [APPROVE_ACTION_ID, "Approve", "primary"],
      [DECLINE_ACTION_ID, "Decline (return points)", "danger"],
      ["kudos_home_link_request", "Open the request", undefined],
    ]);
    expect(actions.elements![1]!.confirm).toBeTruthy();
    expect((actions.elements![2] as { url?: string }).url).toBe(`${SITE}/admin/redemptions/${r.id}`);
    // No gift card, so no balance line (and no call to Tremendous).
    expect(JSON.stringify(dm.blocks)).not.toContain("Gift card balance");
    expect(fake.calls).toHaveLength(0);
    // The requester got "We got your request" with a Cancel button.
    const mine = dmsTo(w, "U0ALICE")[0]!;
    expect(mine.text).toMatch(/^:inbox_tray: We got your request for \*Team lunch on us\*/);
    expect(JSON.stringify(mine.blocks)).toContain(`"action_id":"${CANCEL_ACTION_ID}"`);
  });

  it("a gift card DM shows the Tremendous balance while it's on, and leaves the line out when it can't be read", async () => {
    const w = await world();
    useTremendous(w);
    await request(w, "Coffee gift card", { denominationValue: 2500 });
    expect(JSON.stringify(dmsTo(w, "U0HEAD")[0]!.blocks)).toContain("Gift card balance: $99,975.00");
    fake.failNext(/^GET \/funding_sources$/, 500);
    await w.store.adjustPoints({ personId: w.alice.id, amount: 1, reason: "test", actor: "test" });
    w.store.now = () => new Date(Date.now() + 120_000);
    await request(w, "Coffee gift card", { denominationValue: 1000 });
    expect(dmsTo(w, "U0HEAD")).toHaveLength(2);
    expect(JSON.stringify(dmsTo(w, "U0HEAD")[1]!.blocks)).not.toContain("Gift card balance");
  });

  it("no balance line with Tremendous off", async () => {
    const w = await world();
    await request(w, "Coffee gift card", { denominationValue: 2500 });
    expect(JSON.stringify(dmsTo(w, "U0HEAD")[0]!.blocks)).not.toContain("Gift card balance");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("Approve in Slack", () => {
  it("a gift card is ordered from Tremendous, the link DMed and delivered; every admin message says who approved it, without buttons", async () => {
    const w = await world();
    useTremendous(w);
    w.store.settings.fulfillmentChannelId = "C0FULFIL";
    const r = await request(w, "Coffee gift card", { denominationValue: 2500 });
    const response = await click(w, APPROVE_ACTION_ID, "U0HEAD", r.id);
    // Slack is answered at once; the work runs after.
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    await w.flush();
    expect(get(w, r.id)).toMatchObject({ status: "delivered", provider: "tremendous", decidedByPersonId: w.people.get("U0HEAD")!.id });
    expect(fake.purchases).toBe(1);
    expect(fake.calls.find((c) => c.method === "POST")!.body).toMatchObject({ external_id: r.id, reward: { value: { denomination: 25 } } });
    expect(ledger(w, r.id)).toEqual(["hold", "spend"]);
    expect(JSON.stringify(dmsTo(w, "U0ALICE").at(-1)!.blocks)).toContain("Open your gift card");
    for (const channel of ["U0OWNER", "U0HEAD", "U0BOSS", "C0FULFIL"]) {
      const update = lastUpdateOf(w, channel)!;
      expect(update, channel).toBeTruthy();
      const blocks = JSON.stringify(update.blocks);
      expect(blocks).toMatch(/\*Approved\* by <@U0HEAD> · <!date\^\d+\^\{date_short_pretty\} at \{time\}\|[^>]+>/);
      expect(blocks).toContain("Gift card sent to them.");
      expect(blocks).not.toContain(APPROVE_ACTION_ID);
      expect(blocks).not.toContain("FAKELINK");
    }
  });

  it("a custom prize is approved and says it needs to be done manually; Mark redeemed later spends once", async () => {
    const w = await world();
    const r = await request(w, "Team lunch on us");
    await click(w, APPROVE_ACTION_ID, "U0BOSS", r.id);
    await w.flush();
    expect(get(w, r.id).status).toBe("approved");
    expect(ledger(w, r.id)).toEqual(["hold"]);
    const update = JSON.stringify(lastUpdateOf(w, "U0OWNER")!.blocks);
    expect(update).toContain("This needs to be done manually.");
    expect(update).toContain(`"action_id":"${MARK_REDEEMED_ACTION_ID}"`);
    expect(dmsTo(w, "U0ALICE").at(-1)!.text).toMatch(/was approved\. An admin will be in touch/);

    await click(w, MARK_REDEEMED_ACTION_ID, "U0OWNER", r.id);
    await w.flush();
    expect(get(w, r.id).status).toBe("delivered");
    expect(ledger(w, r.id)).toEqual(["hold", "spend"]);
    expect(JSON.stringify(lastUpdateOf(w, "U0HEAD")!.blocks)).toContain("Redeemed.");
    expect(dmsTo(w, "U0ALICE").at(-1)!.text).toMatch(/is redeemed/);
    // A second click (another admin) changes nothing.
    await click(w, MARK_REDEEMED_ACTION_ID, "U0HEAD", r.id);
    await w.flush();
    expect(ledger(w, r.id)).toEqual(["hold", "spend"]);
    expect(ephemerals(w).at(-1)).toBe("Already marked redeemed. Nothing changed.");
  });

  it("a gift card with Tremendous off is approved and left to buy by hand (nothing ordered)", async () => {
    const w = await world();
    const r = await request(w, "Coffee gift card", { denominationValue: 2500 });
    await click(w, APPROVE_ACTION_ID, "U0OWNER", r.id);
    await w.flush();
    expect(get(w, r.id).status).toBe("approved");
    expect(fake.calls).toHaveLength(0);
    expect(JSON.stringify(lastUpdateOf(w, "U0HEAD")!.blocks)).toContain("This needs to be done manually. Order it from the request&#x27;s page.".replace("&#x27;", "'"));
  });
});

describe("Decline in Slack", () => {
  it("returns the points and the stock, DMs them with Redeem another reward, and updates every admin message", async () => {
    const w = await world();
    const lunch = w.prize("Team lunch on us");
    lunch.stock = 3;
    const r = await request(w, "Team lunch on us");
    expect(lunch.stock).toBe(2);
    await click(w, DECLINE_ACTION_ID, "U0HEAD", r.id);
    await w.flush();
    expect(get(w, r.id).status).toBe("declined");
    expect(ledger(w, r.id)).toEqual(["hold", "release"]);
    expect(lunch.stock).toBe(3);
    const dm = dmsTo(w, "U0ALICE").at(-1)!;
    expect(dm.text).toMatch(/was declined\. Your 300 points are back/);
    expect(JSON.stringify(dm.blocks)).toContain('"action_id":"kudos_redeem_open"');
    expect(JSON.stringify(dm.blocks)).toContain("Redeem another reward");
    for (const channel of ["U0OWNER", "U0HEAD", "U0BOSS"]) {
      expect(JSON.stringify(lastUpdateOf(w, channel)!.blocks), channel).toMatch(/\*Declined\* by <@U0HEAD>/);
    }
  });
});

describe("two admins at once", () => {
  it("clicked at the same moment: one approval, one order; the other is told who got there first", async () => {
    const w = await world();
    useTremendous(w);
    const r = await request(w, "Coffee gift card", { denominationValue: 2500 });
    await Promise.all([click(w, APPROVE_ACTION_ID, "U0HEAD", r.id), click(w, DECLINE_ACTION_ID, "U0BOSS", r.id), click(w, APPROVE_ACTION_ID, "U0OWNER", r.id)]);
    await w.flush();
    expect(get(w, r.id).status).toBe("delivered");
    expect(fake.purchases).toBe(1);
    expect(ledger(w, r.id)).toEqual(["hold", "spend"]);
    const replies = ephemerals(w);
    expect(replies).toHaveLength(2);
    for (const text of replies) expect(text).toMatch(/^Already approved by <@U0HEAD> at <!date\^\d+\^\{time\} on \{date_short\}\|[^>]+>\.$/);
  });

  it("one after the other: the second gets 'Already declined' and nothing changes", async () => {
    const w = await world();
    const r = await request(w, "Team lunch on us");
    await click(w, DECLINE_ACTION_ID, "U0BOSS", r.id);
    await w.flush();
    await click(w, APPROVE_ACTION_ID, "U0HEAD", r.id);
    await w.flush();
    expect(get(w, r.id).status).toBe("declined");
    expect(ledger(w, r.id)).toEqual(["hold", "release"]);
    expect(ephemerals(w)).toEqual([expect.stringMatching(/^Already declined by <@U0BOSS> at /)]);
  });

  it("an admin on the site after one in Slack is told it's already handled, and nothing changes", async () => {
    const w = await world();
    const r = await request(w, "Team lunch on us");
    await click(w, APPROVE_ACTION_ID, "U0HEAD", r.id);
    await w.flush();
    const done = await w.store.actOnRedemption({ redemptionId: r.id, action: "decline", actor: OWNER_EMAIL });
    expect(done).toMatchObject({ acted: false, redemption: { status: "approved" } });
    expect(ledger(w, r.id)).toEqual(["hold"]);
  });
});

describe("only redemption admins can act", () => {
  for (const [who, slackId] of [
    ["a member", "U0BOB"],
    ["the requester", "U0ALICE"],
    ["a guest with the admin role", "U0GUEST"],
    ["an admin without an email", "U0NOMAIL"],
    ["someone Kudos doesn't know", "U0STRANGER"],
  ] as const) {
    it(`${who} clicking Approve, Decline or Mark redeemed is refused and nothing changes`, async () => {
      const w = await world();
      const r = await request(w, "Team lunch on us");
      for (const action of [APPROVE_ACTION_ID, DECLINE_ACTION_ID, MARK_REDEEMED_ACTION_ID]) await click(w, action, slackId, r.id);
      await w.flush();
      expect(get(w, r.id).status).toBe("requested");
      expect(ledger(w, r.id)).toEqual(["hold"]);
      expect(ephemerals(w)).toEqual([ONLY_ADMINS_TEXT, ONLY_ADMINS_TEXT, ONLY_ADMINS_TEXT]);
      expect(w.slack.updatedMessages).toHaveLength(0);
    });
  }

  it("a role stops counting when they leave", async () => {
    const w = await world();
    const r = await request(w, "Team lunch on us");
    w.store.people.find((p) => p.slackUserId === "U0BOSS")!.isActive = false;
    await click(w, APPROVE_ACTION_ID, "U0BOSS", r.id);
    await w.flush();
    expect(get(w, r.id).status).toBe("requested");
    expect(ephemerals(w)).toEqual([ONLY_ADMINS_TEXT]);
  });
});

describe("admin message updates", () => {
  it("an admin acting while the DMs are still going out: every message ends up without buttons (review r1)", async () => {
    const w = await world();
    const prize = w.prize("Team lunch on us");
    const r = await w.store.requestRedemption({ personId: w.alice.id, prizeId: prize.id, denominationId: null, variantId: null, shipping: null });
    const post = w.slack.postMessage.bind(w.slack);
    let posts = 0;
    w.slack.postMessage = async (message) => {
      const done = await post(message);
      // Right after the first admin's DM is out, they approve it before the others are sent.
      if (message.channel !== "U0ALICE" && (posts += 1) === 1) await w.store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: OWNER_EMAIL });
      return done;
    };
    await handleNewRequest({ store: w.store, slack: w.slack }, r, prize);
    for (const m of await w.store.listAdminMessages(r.id)) {
      const shown = w.slack.posted.find((p) => p.channel === m.channel && p.ts === m.ts)!;
      expect(JSON.stringify(shown.blocks), m.channel).not.toContain(APPROVE_ACTION_ID);
      expect(JSON.stringify(shown.blocks), m.channel).toContain("*Approved*");
    }
  });

  it("an older redraw finishing after a newer one doesn't leave the older state showing (review r3)", async () => {
    const w = await world();
    const r = await request(w, "Team lunch on us");
    await w.store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: OWNER_EMAIL });
    const ownerDm = (await w.store.listAdminMessages(r.id)).find((m) => m.channel === "U0OWNER")!;
    // The first chat.update (drawn while it's still "approved") is slow.
    const update = w.slack.updateMessage.bind(w.slack);
    let release: () => void = () => {};
    let first = true;
    w.slack.updateMessage = async (message) => {
      if (first && message.channel === ownerDm.channel) {
        first = false;
        await new Promise<void>((resolve) => (release = resolve));
      }
      return update(message);
    };
    const { refreshAdminMessages } = await import("@/lib/redemptions/notify");
    const older = refreshAdminMessages({ store: w.store, slack: w.slack }, r.id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Meanwhile it's redeemed and redrawn.
    await w.store.redeemRedemption({ redemptionId: r.id, actor: OWNER_EMAIL });
    await refreshAdminMessages({ store: w.store, slack: w.slack }, r.id);
    release();
    await older;
    const shown = w.slack.posted.find((p) => p.channel === ownerDm.channel && p.ts === ownerDm.ts)!;
    expect(JSON.stringify(shown.blocks)).toContain("Redeemed.");
    expect(JSON.stringify(shown.blocks)).not.toContain(MARK_REDEEMED_ACTION_ID);
  });

  it("three changes landing during successive updates still end on the latest state (review r4)", async () => {
    const w = await world();
    const r = await request(w, "Team lunch on us");
    await w.store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: OWNER_EMAIL, actorPersonId: w.people.get("U0OWNER")!.id });
    const ownerDm = (await w.store.listAdminMessages(r.id)).find((m) => m.channel === "U0OWNER")!;
    const update = w.slack.updateMessage.bind(w.slack);
    const steps: ("ordered" | "shipped" | "delivered")[] = ["ordered", "shipped", "delivered"];
    w.slack.updateMessage = async (message) => {
      await update(message);
      // While each update is in flight the request moves on one step.
      const next = message.channel === ownerDm.channel ? steps.shift() : undefined;
      if (next) await w.store.transitionRedemption({ redemptionId: r.id, to: next, actor: OWNER_EMAIL });
    };
    const { refreshAdminMessages } = await import("@/lib/redemptions/notify");
    await refreshAdminMessages({ store: w.store, slack: w.slack }, r.id);
    expect(get(w, r.id).status).toBe("delivered");
    const shown = JSON.stringify(w.slack.posted.find((p) => p.channel === ownerDm.channel && p.ts === ownerDm.ts)!.blocks);
    expect(shown).toContain("Redeemed.");
    expect(shown).toContain("by <@U0OWNER>");
  });

  it("if automatic approval fails before anything is approved, it's handled like manual mode (review r1)", async () => {
    const w = await world();
    w.store.settings.redemptionApprovalMode = "auto_silent";
    const prize = w.prize("Team lunch on us");
    const r = await w.store.requestRedemption({ personId: w.alice.id, prizeId: prize.id, denominationId: null, variantId: null, shipping: null });
    w.store.actOnRedemption = async () => {
      throw new Error("database unavailable");
    };
    expect((await handleNewRequest({ store: w.store, slack: w.slack }, r, prize)).status).toBe("requested");
    expect(JSON.stringify(dmsTo(w, "U0HEAD")[0]!.blocks)).toContain(APPROVE_ACTION_ID);
    expect(JSON.stringify(dmsTo(w, "U0HEAD")[0]!.blocks)).toContain("couldn't be approved automatically");
    expect(JSON.stringify(dmsTo(w, "U0ALICE")[0]!.blocks)).toContain(CANCEL_ACTION_ID);
  });

  it("a failed chat.update is collected and never undoes the decision", async () => {
    const w = await world();
    const r = await request(w, "Team lunch on us");
    const ownerDm = (await w.store.listAdminMessages(r.id)).find((m) => m.channel === "U0OWNER")!;
    w.slack.failUpdatesTo.add(ownerDm.channel);
    await click(w, DECLINE_ACTION_ID, "U0HEAD", r.id);
    await w.flush();
    expect(get(w, r.id).status).toBe("declined");
    expect(lastUpdateOf(w, "U0BOSS")).toBeTruthy();
    expect(logged.join("\n")).toMatch(/admin message update errors/);
  });

  it("notifyAdminsOfRequest reports where nothing could be sent", async () => {
    const w = await world();
    const r = await w.store.requestRedemption({ personId: w.alice.id, prizeId: w.prize("Team lunch on us").id, denominationId: null, variantId: null, shipping: null });
    w.store.giving.clear();
    w.store.people = w.store.people.filter((p) => p.email !== OWNER_EMAIL);
    expect(await notifyAdminsOfRequest({ store: w.store, slack: w.slack }, r)).toMatchObject({ sent: 0, errors: [expect.stringMatching(/no fulfillment channel/)] });
  });
});
