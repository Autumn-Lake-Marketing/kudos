/** The recipient's DM for each stage of something we ship: once, private, and safe when Slack fails. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OrderDmStates } from "@/components/admin/OrderTracking";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Redemption } from "@/lib/domain/types";
import { orderDm, orderDmText, sendOrderDm } from "@/lib/redemptions/order-dm";
import { SlackApiError } from "@/lib/slack/client";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { buildFakeData } from "@/lib/seed/fake-data";
import { delivery, TOKEN } from "./delivery";

const SITE = "https://kudos.example.com";
let store: MemoryStore;
let slack: FakeSlackClient;
let row: Redemption;
const send = (stage: "ordered" | "shipped" | "delivered", options = {}) => sendOrderDm({ store, slack }, { kind: "request", row }, stage, options);

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  slack = new FakeSlackClient();
  const maya = store.people.find((p) => p.email === "maya.cohen@example.com")!;
  maya.slackUserId = "U0MAYA";
  await store.adjustPoints({ personId: maya.id, amount: 1000, reason: "test", actor: "t" });
  const tee = store.prizes.find((p) => p.type === "apparel" && p.isPublished)!;
  const r = await store.requestRedemption({ personId: maya.id, prizeId: tee.id, denominationId: null, variantId: tee.variants.find((v) => v.stock > 0)!.id, shipping: delivery({ gateCode: "4521" }) });
  await store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: "a@example.com" });
  const order = { kind: "request" as const, id: r.id, actor: "a@example.com" };
  await store.claimOrder({ ...order, actorPersonId: null });
  row = (await store.recordPurchase({ ...order, retailer: "Shirt Shop", orderNumber: "PRIVATE-77", actualPaidCents: 1871, overPriceOk: false, token: TOKEN(7) })).redemption!;
});
afterEach(() => vi.unstubAllEnvs());

describe("sending", () => {
  it("goes out once per stage, with the same status link each time", async () => {
    expect(await send("ordered")).toEqual({ status: "sent" });
    expect(await send("ordered")).toEqual({ status: "skipped" });
    expect(await send("ordered", { retry: true })).toEqual({ status: "skipped" });
    row = (await store.shipOrder({ kind: "request", id: row.id, carrier: "UPS", trackingNumber: "1Z999", trackingUrl: null, actor: "a" })).redemption!;
    await send("shipped");
    row = await store.transitionRedemption({ redemptionId: row.id, to: "delivered", actor: "a" });
    await send("delivered");
    const dms = slack.postsTo("U0MAYA");
    expect(dms).toHaveLength(3);
    for (const dm of dms) expect(JSON.stringify(dm.blocks)).toContain(`<${SITE}/track/${TOKEN(7)}|See where it is>`);
    expect(JSON.stringify(dms[1]!.blocks)).toContain("https://www.ups.com/track?tracknum=1Z999");
  });

  it("two at the same moment: one DM", async () => {
    const results = await Promise.all([send("ordered"), send("ordered"), send("ordered")]);
    expect(results.map((r) => r.status).sort()).toEqual(["sent", "skipped", "skipped"]);
    expect(slack.postsTo("U0MAYA")).toHaveLength(1);
  });

  it("a failure is kept with the order, which stays as it is; an admin can send it again, once", async () => {
    const post = vi.spyOn(slack, "postMessage").mockRejectedValueOnce(new SlackApiError("chat.postMessage", "channel_not_found"));
    const failed = await send("ordered");
    expect(failed).toEqual({ status: "failed", problem: "Slack refused it (channel_not_found)." });
    expect(orderDmText(failed)).toContain("You can send it again from the order.");
    expect((await store.getRedemption(row.id))!.status).toBe("ordered");
    expect((await store.listOrderDms({ redemptionIds: [row.id], directGiftIds: [] }))[0]).toMatchObject({ stage: "ordered", sentAt: null, problem: "Slack refused it (channel_not_found)." });
    // The step itself, repeated, doesn't resend; the retry does.
    expect(await send("ordered")).toEqual({ status: "skipped" });
    expect(await send("ordered", { retry: true })).toEqual({ status: "sent" });
    expect(await send("ordered", { retry: true })).toEqual({ status: "skipped" });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("a failed DM can still be sent once the order has moved on; one that isn't due never goes", async () => {
    vi.spyOn(slack, "postMessage").mockRejectedValueOnce(new SlackApiError("chat.postMessage", "channel_not_found"));
    await send("ordered");
    expect(await send("shipped")).toEqual({ status: "skipped" });
    expect(await send("shipped", { retry: true })).toEqual({ status: "skipped" });
    row = (await store.shipOrder({ kind: "request", id: row.id, carrier: "UPS", trackingNumber: "1Z999", trackingUrl: null, actor: "a" })).redemption!;
    expect(await send("shipped")).toEqual({ status: "sent" });
    const order = { kind: "request" as const, id: row.id };
    const html = async () => renderToStaticMarkup(createElement(OrderDmStates, { order, dms: await store.listOrderDms({ redemptionIds: [row.id], directGiftIds: [] }), now: new Date(), timeZone: "Asia/Hebron" }));
    expect(await html()).toMatch(/“Ordered” Slack DM didn.*t go out.*Send the DM again.*“On its way” Slack DM sent/);
    expect(await send("ordered", { retry: true })).toEqual({ status: "sent" });
    expect(await html()).not.toContain("Ordered");
  });

  it("a DM nobody sent (the server stopped) can be sent 5 minutes later", async () => {
    expect(await send("ordered", { retry: true })).toEqual({ status: "skipped" });
    store.orderDms[0]!.claimedAt = new Date(Date.now() - 6 * 60_000);
    expect(await send("ordered", { retry: true })).toEqual({ status: "sent" });
  });

  it("our own error after taking it is saved as a failure; after Slack took it, it's never called one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(store, "getPerson").mockRejectedValueOnce(new Error("db"));
    expect(await send("ordered")).toEqual({ status: "failed", problem: "Kudos couldn't send it." });
    vi.spyOn(store, "finishOrderDm").mockRejectedValueOnce(new Error("db"));
    expect(await send("ordered", { retry: true })).toEqual({ status: "sent" });
    expect(await send("ordered", { retry: true })).toEqual({ status: "skipped" });
    expect(slack.postsTo("U0MAYA")).toHaveLength(1);
  });

  it("Slack not answering, not connected, or no Slack account: said plainly", async () => {
    vi.spyOn(slack, "postMessage").mockImplementationOnce(() => new Promise(() => {}));
    expect(await send("ordered", { timeoutMs: 5 })).toMatchObject({ status: "failed", problem: expect.stringContaining("may or may not have gone out") });
    expect(await sendOrderDm({ store, slack: null }, { kind: "request", row }, "ordered", { retry: true })).toEqual({ status: "failed", problem: "Slack isn't connected." });
    store.people.find((p) => p.id === row.personId)!.slackUserId = null;
    expect(await send("ordered", { retry: true })).toEqual({ status: "failed", problem: "They aren't linked to Slack." });
  });
});

describe("what it says", () => {
  it("never the address, instructions, order number, cost or points", async () => {
    row = (await store.shipOrder({ kind: "request", id: row.id, carrier: "UPS", trackingNumber: "1Z999", trackingUrl: null, actor: "a" })).redemption!;
    for (const stage of ["ordered", "shipped", "delivered"] as const) {
      const text = JSON.stringify(orderDm(row, stage, { status: `${SITE}/track/x`, request: null }));
      for (const secret of ["Example Street", "10001", "555", "front door", "4521", "Adams", "PRIVATE-77", "18.71", "Shirt Shop", "points"]) expect(text, `${stage} ${secret}`).not.toContain(secret);
      expect(text).toContain("Anyone with this link can see the status");
    }
  });

  it("without the site's address there's no link to give, and the DM still goes", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(await send("ordered")).toEqual({ status: "sent" });
    expect(JSON.stringify(slack.postsTo("U0MAYA")[0]!.blocks)).not.toContain("track/");
  });
});
