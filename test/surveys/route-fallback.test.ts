/**
 * The Slack interactions route (anonymity rule 4): a survey submit that fails anywhere (even a
 * read before the survey's own error handling) answers with a survey notice, never the kudos form's
 * error block, and logs the error's name only, never the answers or the error's text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SURVEY_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { setup } from "../slack/fixtures";
import { signedSlackRequest, TEST_SIGNING_SECRET } from "../slack/signing";

const ctx = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import("../slack/fixtures").setup> }));
vi.mock("@/lib/slack/deps", () => ({ getSlackDeps: () => ctx.current!.deps }));
// A failure outside the survey code's own try: the handler itself throws.
vi.mock("@/lib/slack/surveys", async (original) => {
  const real = await original<typeof import("@/lib/slack/surveys")>();
  return {
    ...real,
    submitSurveyModal: async () => {
      throw new Error("boom with SECRET-ANSWER inside");
    },
  };
});

const { POST: interactionsPOST } = await import("@/app/api/slack/interactions/route");

beforeEach(() => {
  vi.stubEnv("SLACK_SIGNING_SECRET", TEST_SIGNING_SECRET);
  ctx.current = setup();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("survey submit fallback in the interactions route", () => {
  it("answers with a survey notice and logs only the error's name", async () => {
    const logs: unknown[][] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logs.push(args));
    const payload = {
      type: "view_submission",
      user: { id: "U0ALICE" },
      view: { id: "V0SURVEY", callback_id: SURVEY_MODAL_CALLBACK_ID, private_metadata: JSON.stringify({ roundId: "r1" }), state: { values: { q_x: { value: { value: "SECRET-ANSWER" } } } } },
    };
    const res = await interactionsPOST(signedSlackRequest("/api/slack/interactions", new URLSearchParams({ payload: JSON.stringify(payload) }).toString()));
    const body = (await res.json()) as { response_action: string; view: { blocks: { text: { text: string } }[] } };
    expect(body.response_action).toBe("update");
    expect(body.view.blocks[0]!.text.text).toBe("Sorry, your answers couldn't be saved. Please try again.");
    expect(logs).toEqual([["survey submit failed", "Error"]]);
    expect(JSON.stringify(logs)).not.toContain("SECRET-ANSWER");
  });
});
