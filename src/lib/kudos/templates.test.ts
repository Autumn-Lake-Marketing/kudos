import { describe, expect, it } from "vitest";
import { MAX_MESSAGE_LENGTH, applyTemplate, capText } from "./templates";

const TEAMWORK = "Thank you for being such a great teammate. You jumped in when it mattered, and the whole team is better for it.";
const GROWTH = "It's been great watching you grow. The progress you've made is real, and we're proud of you.";

describe("applyTemplate (the prefill rule)", () => {
  it("empty box: the template replaces it", () => {
    expect(applyTemplate({ current: "", lastInserted: null, template: TEAMWORK })).toBe(TEAMWORK);
    // Only spaces or line breaks count as empty too.
    expect(applyTemplate({ current: "  \n ", lastInserted: null, template: TEAMWORK })).toBe(TEAMWORK);
  });

  it("the previous template, unedited: the new template replaces it", () => {
    expect(applyTemplate({ current: TEAMWORK, lastInserted: TEAMWORK, template: GROWTH })).toBe(GROWTH);
    // Slack may hand the box back with its ends trimmed or with \r\n line breaks: still unedited.
    expect(applyTemplate({ current: `${TEAMWORK}\n`, lastInserted: TEAMWORK, template: GROWTH })).toBe(GROWTH);
    expect(applyTemplate({ current: "Line one\r\nLine two", lastInserted: "Line one\nLine two", template: GROWTH })).toBe(GROWTH);
  });

  it("their own words: never thrown away, the template goes after them with a blank line", () => {
    const edited = `${TEAMWORK} Especially on the launch.`;
    expect(applyTemplate({ current: edited, lastInserted: TEAMWORK, template: GROWTH })).toBe(`${edited}\n\n${GROWTH}`);
    // Typed before clicking anything.
    expect(applyTemplate({ current: "You rock!  \n\n", lastInserted: null, template: GROWTH })).toBe(`You rock!\n\n${GROWTH}`);
  });

  it("the same template twice (still unedited): no change", () => {
    expect(applyTemplate({ current: TEAMWORK, lastInserted: TEAMWORK, template: TEAMWORK })).toBe(TEAMWORK);
    // Already added after their words and unchanged: not added a second time.
    const appended = `You rock!\n\n${TEAMWORK}`;
    expect(applyTemplate({ current: appended, lastInserted: TEAMWORK, template: TEAMWORK })).toBe(appended);
  });

  it("their own words that merely end like a short template still get it added (only a whole or blank-line-added copy counts)", () => {
    expect(applyTemplate({ current: "Alice, thanks!", lastInserted: null, template: "thanks!" })).toBe("Alice, thanks!\n\nthanks!");
    expect(applyTemplate({ current: "Great work, thanks!", lastInserted: null, template: "Thanks!" })).toBe("Great work, thanks!\n\nThanks!");
    // Their words, a blank line, then the template unchanged: already there.
    expect(applyTemplate({ current: "Alice,\n\nthanks!", lastInserted: null, template: "thanks!" })).toBe("Alice,\n\nthanks!");
  });

  it("their words, then the last message unchanged: that message is swapped (never theirs), so wordings don't pile up", () => {
    const mine = "Especially on Friday.";
    expect(applyTemplate({ current: `${mine}\n\n${TEAMWORK}`, lastInserted: TEAMWORK, template: GROWTH })).toBe(`${mine}\n\n${GROWTH}`);
    expect(applyTemplate({ current: `${mine}\r\n\r\n${TEAMWORK}\n`, lastInserted: TEAMWORK, template: GROWTH })).toBe(`${mine}\n\n${GROWTH}`);
    // They edited the message they got: kept, and the new one goes after it.
    const edited = `${mine}\n\n${TEAMWORK} Truly.`;
    expect(applyTemplate({ current: edited, lastInserted: TEAMWORK, template: GROWTH })).toBe(`${edited}\n\n${GROWTH}`);
  });

  it("caps the result at the message limit without splitting an emoji", () => {
    const long = "a".repeat(MAX_MESSAGE_LENGTH - 5);
    const result = applyTemplate({ current: long, lastInserted: null, template: GROWTH });
    expect(result).toHaveLength(MAX_MESSAGE_LENGTH);
    expect(result.startsWith(`${long}\n\nIt'`)).toBe(true);

    // The limit falls in the middle of 🎉 (two UTF-16 units): the half emoji is dropped.
    const nearly = "b".repeat(MAX_MESSAGE_LENGTH - 3);
    const capped = applyTemplate({ current: nearly, lastInserted: null, template: "🎉🎉" });
    expect(capped).toBe(`${nearly}\n\n`);
    expect(capped.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(/[\ud800-\udbff]$/.test(capped)).toBe(false);
  });

  it("a template with no text changes nothing", () => {
    expect(applyTemplate({ current: "Mine", lastInserted: null, template: "  " })).toBe("Mine");
  });
});

describe("capText", () => {
  it("leaves short text alone and never ends on half an emoji", () => {
    expect(capText("hello", 10)).toBe("hello");
    expect(capText("ab🎉", 3)).toBe("ab");
    expect(capText("ab🎉c", 4)).toBe("ab🎉");
  });
});
