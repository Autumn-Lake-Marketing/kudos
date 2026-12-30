import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as commandsPOST } from "@/app/api/slack/commands/route";
import { POST as eventsPOST } from "@/app/api/slack/events/route";
import { POST as interactionsPOST } from "@/app/api/slack/interactions/route";
import { signedSlackRequest, TEST_SIGNING_SECRET } from "./signing";

const routes = [
  { name: "commands", path: "/api/slack/commands", POST: commandsPOST },
  { name: "interactions", path: "/api/slack/interactions", POST: interactionsPOST },
  { name: "events", path: "/api/slack/events", POST: eventsPOST },
];

describe("Slack route handlers verify every request", () => {
  beforeEach(() => vi.stubEnv("SLACK_SIGNING_SECRET", TEST_SIGNING_SECRET));
  afterEach(() => vi.unstubAllEnvs());

  it("events: answers Slack's URL verification when signed correctly", async () => {
    const body = JSON.stringify({ type: "url_verification", challenge: "abc123" });
    const res = await eventsPOST(signedSlackRequest("/api/slack/events", body, { contentType: "application/json" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ challenge: "abc123" });
  });

  for (const route of routes) {
    it(`${route.name}: rejects a tampered body`, async () => {
      const body = route.name === "events" ? JSON.stringify({ type: "url_verification", challenge: "x" }) : "text=hi";
      const res = await route.POST(signedSlackRequest(route.path, body, { tamperBody: `${body}&evil=1` }));
      expect(res.status).toBe(401);
    });

    it(`${route.name}: rejects a stale timestamp`, async () => {
      const res = await route.POST(
        signedSlackRequest(route.path, "text=hi", { timestamp: Math.floor(Date.now() / 1000) - 60 * 10 }),
      );
      expect(res.status).toBe(401);
    });

    it(`${route.name}: rejects a request signed with the wrong secret`, async () => {
      const res = await route.POST(signedSlackRequest(route.path, "text=hi", { secret: "wrong" }));
      expect(res.status).toBe(401);
    });

    it(`${route.name}: rejects unsigned requests`, async () => {
      const res = await route.POST(new Request(`https://kudos.example.com${route.path}`, { method: "POST", body: "x" }));
      expect(res.status).toBe(401);
    });
  }

  it("fails closed with 500 when the signing secret is not configured", async () => {
    vi.stubEnv("SLACK_SIGNING_SECRET", "");
    const res = await commandsPOST(signedSlackRequest("/api/slack/commands", "text=hi"));
    expect(res.status).toBe(500);
  });
});
