import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Redemption, RedemptionStatus } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { notifyAdminsOfRequest, notifyRequester, statusDm } from "@/lib/redemptions/notify";
import { examplePrizes } from "@/lib/seed/fake-points";
import { handleSlashCommand } from "@/lib/slack/handlers";
import { POINTS_OFF_TEXT } from "@/lib/slack/shop";
import { setup, slashParams } from "./fixtures";

const SITE = "https://kudos.example.com";

async function shop(options: { balance?: number } = {}) {
  const ctx = setup();
  ctx.store.prizes = examplePrizes().map((p) => ({ ...p, createdAt: new Date() }));
  const people = await ensurePeople(ctx.deps, ["U0GIVER", "U0ALICE", "U0BOB"]);
  const alice = people.get("U0ALICE")!;
  if (options.balance) await ctx.store.adjustPoints({ personId: alice.id, amount: options.balance, reason: "test balance", actor: "test" });
  return { ...ctx, alice, giver: people.get("U0GIVER")! };
}

const reply = async (deps: Awaited<ReturnType<typeof shop>>["deps"], text: string, user: string) =>
  ((await (await handleSlashCommand(deps, slashParams(text, user))).json()) as { response_type: string; text: string });

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE));
afterEach(() => vi.unstubAllEnvs());

describe("/kudos balance", () => {
  it("shows the allowance left to give, the balance to spend and a shop link", async () => {
    const { deps, store, alice } = await shop({ balance: 300 });
    await reply(deps, "<@U0ALICE> +25 thanks", "U0GIVER");
    await store.requestRedemption({ personId: alice.id, prizeId: store.prizes[2]!.id, denominationId: null, variantId: null, shipping: null });

    const mine = await reply(deps, "balance", "U0ALICE");
    expect(mine.response_type).toBe("ephemeral");
    expect(mine.text).toContain("*100 of 100* points left to give this month (resets on ");
    // 300 + 25 earned, 50 on hold for the playlist request.
    expect(mine.text).toContain("*275 points* to spend (plus 50 on hold for requests in progress)");
    expect(mine.text).toContain(`<${SITE}/prizes|Open the prize shop>`);

    const giver = await reply(deps, "balance", "U0GIVER");
    expect(giver.text).toContain("*75 of 100* points left to give");
    expect(giver.text).toContain("*0 points* to spend");
  });

  it("is a short notice when points are off", async () => {
    const { deps, store } = await shop();
    store.settings.pointsEnabled = false;
    expect((await reply(deps, "balance", "U0ALICE")).text).toBe(POINTS_OFF_TEXT);
    expect((await reply(deps, "prizes", "U0ALICE")).text).toBe(POINTS_OFF_TEXT);
  });
});

describe("/kudos prizes", () => {
  it("lists what you can redeem now, in the admins' order, with the balance and a shop link", async () => {
    const { deps } = await shop({ balance: 250 });
    const text = (await reply(deps, "prizes", "U0ALICE")).text;
    expect(text).toContain("*250 points* to spend");
    expect(text).toContain("*You can redeem:*\n• Pick the next team playlist · 50 points\n• Team T-shirt · from 200 points\n• Coffee gift card · from 100 points\n• Donate to a local food bank · 100 points");
    expect(text).toContain("…and 2 more in the shop.");
    expect(text).toContain(`<${SITE}/prizes|Open the prize shop>`);
  });

  it("follows a new order from Admin > Prizes", async () => {
    const { deps, store } = await shop({ balance: 250 });
    const ids = (await store.listPrizes({ includeHidden: true })).filter((p) => !p.isArchived).map((p) => p.id);
    await store.reorderPrizes([...ids].reverse());
    const text = (await reply(deps, "prizes", "U0ALICE")).text;
    expect(text).toContain("*You can redeem:*\n• Donate to a local food bank · 100 points\n• Coffee gift card · from 100 points\n• Team T-shirt · from 200 points\n• Pick the next team playlist · 50 points");
  });

  it("points to the closest prize when nothing is affordable yet", async () => {
    const { deps } = await shop();
    expect((await reply(deps, "prizes", "U0ALICE")).text).toContain("Nothing within reach yet. The closest is *Pick the next team playlist* at 50 points.");
  });

  it("works without a site URL configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    const { deps } = await shop();
    expect((await reply(deps, "prizes", "U0ALICE")).text).toContain("Browse prizes on the Kudos site");
  });
});

describe("redemption status DMs", () => {
  async function walk(prizeIndex: number, path: RedemptionStatus[], extra: Partial<Record<RedemptionStatus, { trackingUrl?: string; giftCardCode?: string; note?: string }>> = {}) {
    const ctx = await shop({ balance: 1000 });
    const prize = ctx.store.prizes[prizeIndex]!;
    const r = await ctx.store.requestRedemption({
      personId: ctx.alice.id,
      prizeId: prize.id,
      denominationId: prize.denominations[1]?.id ?? null,
      variantId: prize.variants[0]?.id ?? null,
      shipping:
        prize.type === "apparel"
          ? { name: "Alice Adams", line1: "1 Example St", line2: null, city: "Sampletown", region: null, postalCode: "00001", country: "Example Country", phone: "+1 555 0100" }
          : null,
    });
    const dms: string[] = [];
    let current: Redemption = r;
    for (const to of path) {
      current = await ctx.store.transitionRedemption({ redemptionId: r.id, to, actor: "admin@example.com", ...extra[to] });
      const before = ctx.slack.posted.length;
      await notifyRequester(ctx, current);
      dms.push(...ctx.slack.posted.slice(before).map((p) => `${p.channel}|${p.text}|${JSON.stringify(p.blocks)}`));
    }
    return { ...ctx, dms, redemption: current };
  }

  it("DMs on approve, ordered, shipped (with tracking) and delivered", async () => {
    const { dms } = await walk(3, ["approved", "ordered", "shipped", "delivered"], {
      shipped: { trackingUrl: "https://tracking.example.com/T-1" },
    });
    expect(dms).toHaveLength(4);
    for (const dm of dms) expect(dm.startsWith("U0ALICE|")).toBe(true);
    expect(dms[0]).toContain(":white_check_mark: Your request for *Team T-shirt* (S · Navy) was approved.");
    expect(dms[1]).toContain(":package: *Team T-shirt* (S · Navy) has been ordered. 200 points are now spent.");
    expect(dms[2]).toContain(":truck: *Team T-shirt* (S · Navy) is on its way!");
    expect(dms[2]).toContain("<https://tracking.example.com/T-1|Track your package>");
    expect(dms[3]).toContain(":tada: *Team T-shirt* (S · Navy) was delivered. Enjoy!");
    expect(dms[0]).toContain(`<${SITE}/redemptions/`);
  });

  it("DMs a decline with the admin's note and the points coming back", async () => {
    const { dms } = await walk(1, ["declined"], { declined: { note: "Lunches are paused this month" } });
    expect(dms).toHaveLength(1);
    expect(dms[0]).toContain("was declined. Your 300 points are back in your balance.");
    expect(dms[0]).toContain("*Note from the team:* Lunches are paused this month");
  });

  it("sends a gift-card code once, in the requester's DM only, never in the notification text", async () => {
    const { dms, slack } = await walk(4, ["approved", "ordered", "shipped", "delivered"], { shipped: { giftCardCode: "TEST-CODE-7777" } });
    expect(dms[2]).toContain("*Your gift card code:* `TEST-CODE-7777`");
    expect(dms[3]).not.toContain("TEST-CODE-7777");
    for (const p of slack.posted) expect(p.text).not.toContain("TEST-CODE-7777");
  });

  it("sends the code on delivery when the shipped step was skipped", async () => {
    const { dms } = await walk(4, ["approved", "ordered", "delivered"], { delivered: { giftCardCode: "TEST-CODE-8888" } });
    expect(dms[2]).toContain("`TEST-CODE-8888`");
  });

  it("skips people without a Slack account and reports Slack failures without throwing", async () => {
    const ctx = await shop({ balance: 100 });
    const r = await ctx.store.requestRedemption({ personId: ctx.alice.id, prizeId: ctx.store.prizes[2]!.id, denominationId: null, variantId: null, shipping: null });
    ctx.slack.failPostsTo.add("U0ALICE");
    expect(await notifyRequester(ctx, { ...r, status: "approved" })).toMatchObject({ sent: 0, errors: [expect.stringContaining("U0ALICE")] });
    ctx.store.people.find((p) => p.id === ctx.alice.id)!.slackUserId = null;
    expect(await notifyRequester(ctx, { ...r, status: "approved" })).toEqual({ sent: 0, errors: [] });
  });

  it("statusDm escapes prize names", () => {
    const dm = statusDm(
      { ...({} as Redemption), id: "r1", prizeName: "<!channel> & co", optionLabel: null, points: 10, status: "approved", trackingUrl: null, adminNote: null },
      null,
    );
    expect(dm.text).toContain("*&lt;!channel&gt; &amp; co*");
  });
});

describe("admin notice on new requests", () => {
  async function withAdmin() {
    const ctx = await shop({ balance: 500 });
    ctx.slack.users.push({ id: "U0ADMIN", profile: { email: PLACEHOLDER_OWNER_EMAILS[0], display_name: "Avi" } });
    await ensurePeople(ctx.deps, ["U0ADMIN"]);
    const shirt = ctx.store.prizes[3]!;
    const r = await ctx.store.requestRedemption({
      personId: ctx.alice.id,
      prizeId: shirt.id,
      denominationId: null,
      variantId: shirt.variants[1]!.id,
      shipping: { name: "Alice Adams", line1: "1 Example St", line2: null, city: "Sampletown", region: null, postalCode: "00001", country: "Example Country", phone: "+1 555 0100" },
    });
    return { ...ctx, r };
  }

  it("DMs each admin who is in Slack when no fulfillment channel is set", async () => {
    const { store, slack, r } = await withAdmin();
    store.settings.fulfillmentChannelId = null;
    const result = await notifyAdminsOfRequest({ store, slack }, r);
    expect(result).toEqual({ sent: 1, errors: [] });
    const dm = slack.postsTo("U0ADMIN")[0]!;
    expect(dm.text).toBe(":inbox_tray: New prize request from <@U0ALICE>: Team T-shirt (M · Navy) for 200 points.");
    const blocks = JSON.stringify(dm.blocks);
    expect(blocks).toContain("Ships to Sampletown, Example Country");
    // "Open the request" is a link button (since the admin layout build).
    expect(blocks).toContain(`{"type":"button","text":{"type":"plain_text","text":"Open the request","emoji":true},"action_id":"kudos_home_link_request","url":"${SITE}/admin/redemptions/${r.id}"}`);
    // Approve / Decline (return points) while it waits, and the message is remembered for updates.
    expect(blocks).toContain('"action_id":"kudos_redemption_approve"');
    expect(blocks).toContain('"action_id":"kudos_redemption_decline"');
    expect(await store.listAdminMessages(r.id)).toEqual([{ redemptionId: r.id, channel: "U0ADMIN", ts: dm.ts }]);
    // No street address or phone in Slack.
    expect(blocks).not.toContain("1 Example St");
    expect(blocks).not.toContain("555");
  });

  it("posts to the fulfillment channel too when one is set (same buttons), and the admins still get their DMs", async () => {
    const { store, slack, r } = await withAdmin();
    store.settings.fulfillmentChannelId = "C0FULFIL";
    expect(await notifyAdminsOfRequest({ store, slack }, r)).toEqual({ sent: 2, errors: [] });
    expect(slack.postsTo("C0FULFIL")).toHaveLength(1);
    expect(slack.postsTo("U0ADMIN")).toHaveLength(1);
    expect(JSON.stringify(slack.postsTo("C0FULFIL")[0]!.blocks)).toContain('"action_id":"kudos_redemption_approve"');
    expect((await store.listAdminMessages(r.id)).map((m) => m.channel).sort()).toEqual(["C0FULFIL", "U0ADMIN"]);
  });

  it("reports when there's nowhere to send it", async () => {
    const { store, slack, r } = await withAdmin();
    store.people = store.people.filter((p) => p.slackUserId !== "U0ADMIN");
    expect(await notifyAdminsOfRequest({ store, slack }, r)).toMatchObject({ sent: 0, errors: [expect.stringMatching(/no fulfillment channel/)] });
  });
});
