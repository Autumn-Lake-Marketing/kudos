import { describe, expect, it } from "vitest";
import { escapeMrkdwn, joinNames, mention, mrkdwnToPlainText, quote } from "./mrkdwn";

describe("mrkdwn helpers", () => {
  it("escapes Slack control characters", () => {
    expect(escapeMrkdwn("a <b> & c")).toBe("a &lt;b&gt; &amp; c");
  });

  it("mentions Slack users and bolds people without a Slack id", () => {
    expect(mention({ slackUserId: "U1", displayName: "Maya" })).toBe("<@U1>");
    expect(mention({ slackUserId: null, displayName: "Liam <O'Brien>" })).toBe("*Liam &lt;O'Brien&gt;*");
  });

  it("joins names naturally", () => {
    expect(joinNames(["a"])).toBe("a");
    expect(joinNames(["a", "b"])).toBe("a and b");
    expect(joinNames(["a", "b", "c"])).toBe("a, b and c");
  });

  it("quotes every line", () => {
    expect(quote("one\ntwo")).toBe(">one\n>two");
  });

  it("turns stored messages into plain text for the web app", () => {
    const people = new Map([["U0BOB", { displayName: "Bob" }]]);
    expect(
      mrkdwnToPlainText("thanks <@U0BOB> &amp; <@U0ZED|zed> in <#C1|general> &lt;3 <https://example.com|docs>", people),
    ).toBe("thanks @Bob & @zed in #general <3 docs");
  });
});
