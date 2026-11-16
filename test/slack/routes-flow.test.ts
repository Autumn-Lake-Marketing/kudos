import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KUDOS_CHANNEL, setup, slashParams } from "./fixtures";
import { signedSlackRequest, TEST_SIGNING_SECRET } from "./signing";

const ctx = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import("./fixtures").setup> }));
vi.mock("@/lib/slack/deps", () => ({ getSlackDeps: () => ctx.current!.deps }));

const { POST: commandsPOST } = await import("@/app/api/slack/commands/route");
const { POST: interactionsPOST } = await import("@/app/api/slack/interactions/route");

describe("Slack routes end to end (fake Slack client)", () => {
  beforeEach(() => {
    vi.stubEnv("SLACK_SIGNING_SECRET", TEST_SIGNING_SECRET);
    ctx.current = setup();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("a signed /kudos request posts one card and one DM per recipient", async () => {
    const res = await commandsPOST(
      signedSlackRequest("/api/slack/commands", slashParams("<@U0ALICE> <@U0BOB> #integrity owned up and fixed it").toString()),
    );
    expect(res.status).toBe(200);
    await ctx.current!.flush();
    const { slack } = ctx.current!;
    expect(slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
    expect(slack.postsTo("U0ALICE")).toHaveLength(1);
    expect(slack.postsTo("U0BOB")).toHaveLength(1);
  });

  it("a tampered /kudos request does nothing", async () => {
    const body = slashParams("<@U0ALICE> thanks").toString();
    const res = await commandsPOST(
      signedSlackRequest("/api/slack/commands", body, { tamperBody: body.replace("U0ALICE", "U0BOB") }),
    );
    expect(res.status).toBe(401);
    expect(ctx.current!.store.kudos).toHaveLength(0);
    expect(ctx.current!.slack.posted).toHaveLength(0);
  });

  it("interactions: a signed template click answers 200 and updates the form through the same URL (no manifest change)", async () => {
    const teamwork = ctx.current!.store.values[0]!;
    const payload = {
      type: "block_actions",
      user: { id: "U0GIVER" },
      view: { id: "V0ROUTE", hash: "h1", callback_id: "kudos_modal", private_metadata: JSON.stringify({ source: "modal" }), state: { values: {} } },
      actions: [{ block_id: "templates", action_id: `template:${teamwork.id}`, value: teamwork.id, type: "button" }],
    };
    const res = await interactionsPOST(signedSlackRequest("/api/slack/interactions", new URLSearchParams({ payload: JSON.stringify(payload) }).toString()));
    expect(res.status).toBe(200);
    await ctx.current!.flush();
    expect(ctx.current!.slack.updatedViews).toHaveLength(1);
    expect(ctx.current!.slack.updatedViews[0]).toMatchObject({ viewId: "V0ROUTE", hash: "h1" });
  });

  it("interactions: an unexpected failure on send shows the error on the current message box (message_<n>)", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    ctx.current!.store.findKudosBySlackRequestKey = async () => {
      throw new Error("database down");
    };
    const payload = {
      type: "view_submission",
      user: { id: "U0GIVER" },
      view: {
        id: "V0BOOM",
        callback_id: "kudos_modal",
        private_metadata: JSON.stringify({ source: "modal", rev: 2 }),
        state: { values: { recipients: { value: { selected_users: ["U0ALICE"] } }, message_2: { value: { value: "Thanks" } } } },
      },
    };
    const res = await interactionsPOST(signedSlackRequest("/api/slack/interactions", new URLSearchParams({ payload: JSON.stringify(payload) }).toString()));
    expect(await res.json()).toEqual({ response_action: "errors", errors: { message_2: "Sorry, something went wrong. Please try again." } });
    quiet.mockRestore();
  });

  it("interactions: rejects a malformed payload", async () => {
    const res = await interactionsPOST(signedSlackRequest("/api/slack/interactions", "payload=not-json"));
    expect(res.status).toBe(400);
  });
});
