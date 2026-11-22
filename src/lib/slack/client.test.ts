import { describe, expect, it, vi } from "vitest";
import { SlackApiError, WebSlackClient } from "./client";

function fakeFetch(responses: Record<string, unknown>) {
  return vi.fn(async (url: string | URL | Request) => {
    const method = String(url).split("/api/")[1] ?? String(url);
    return new Response(JSON.stringify(responses[method] ?? { ok: true }), { status: 200 });
  });
}

describe("WebSlackClient", () => {
  it("posts messages with the bot token and without unfurls", async () => {
    const fetchImpl = fakeFetch({ "chat.postMessage": { ok: true, channel: "C1", ts: "1.2" } });
    const client = new WebSlackClient("xoxb-test-not-real", fetchImpl as unknown as typeof fetch);
    await expect(client.postMessage({ channel: "C1", text: "hi" })).resolves.toEqual({ channel: "C1", ts: "1.2" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://slack.com/api/chat.postMessage");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer xoxb-test-not-real");
    expect(JSON.parse(init.body as string)).toMatchObject({ channel: "C1", text: "hi", unfurl_links: false });
  });

  it("updates a modal with views.update, passing the view id and hash; a hash_conflict is a SlackApiError", async () => {
    const fetchImpl = fakeFetch({});
    const client = new WebSlackClient("xoxb-test-not-real", fetchImpl as unknown as typeof fetch);
    const view = { type: "modal", title: { type: "plain_text", text: "Kudos" }, blocks: [{ type: "section", text: { type: "mrkdwn", text: "Hi" } }] };
    await client.updateView({ viewId: "V0MODAL", hash: "1700000000.abc", view });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://slack.com/api/views.update");
    expect(JSON.parse(init.body as string)).toEqual({ view_id: "V0MODAL", hash: "1700000000.abc", view });

    const conflict = new WebSlackClient("t", fakeFetch({ "views.update": { ok: false, error: "hash_conflict" } }) as unknown as typeof fetch);
    await expect(conflict.updateView({ viewId: "V0MODAL", hash: "old", view })).rejects.toEqual(new SlackApiError("views.update", "hash_conflict"));
  });

  it("throws SlackApiError when Slack says ok: false", async () => {
    const client = new WebSlackClient("t", fakeFetch({ "chat.postMessage": { ok: false, error: "channel_not_found" } }) as unknown as typeof fetch);
    await expect(client.postMessage({ channel: "C1", text: "hi" })).rejects.toEqual(new SlackApiError("chat.postMessage", "channel_not_found"));
  });

  it("follows users.list pagination", async () => {
    let call = 0;
    const fetchImpl = vi.fn(async () => {
      call += 1;
      const body =
        call === 1
          ? { ok: true, members: [{ id: "U1" }], response_metadata: { next_cursor: "abc" } }
          : { ok: true, members: [{ id: "U2" }], response_metadata: { next_cursor: "" } };
      return new Response(JSON.stringify(body));
    });
    const client = new WebSlackClient("t", fetchImpl as unknown as typeof fetch);
    expect((await client.listUsers()).map((u) => u.id)).toEqual(["U1", "U2"]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("only replies to Slack response URLs", async () => {
    const client = new WebSlackClient("t", fakeFetch({}) as unknown as typeof fetch);
    await expect(client.respond("https://evil.example.com/hook", { text: "x" })).rejects.toThrow(/response_url/);
  });

  it("returns null for unknown users and missing permalinks", async () => {
    const client = new WebSlackClient(
      "t",
      fakeFetch({
        "users.info": { ok: false, error: "user_not_found" },
        "chat.getPermalink": { ok: false, error: "channel_not_found" },
      }) as unknown as typeof fetch,
    );
    await expect(client.getUser("U404")).resolves.toBeNull();
    await expect(client.getPermalink("C1", "1.2")).resolves.toBeNull();
  });
});
