import { describe, expect, it } from "vitest";
import { DEFAULT_VALUES } from "@/lib/domain/default-values";
import { parseKudosCommand, valueTag } from "./parse";

const values = [...DEFAULT_VALUES];
const id = (name: string) => values.find((v) => v.name === name)!.id;

describe("parseKudosCommand", () => {
  it("reads one recipient, a #value and the message", () => {
    expect(parseKudosCommand("<@U0ALICE|alice> #teamwork thanks for jumping in!", values)).toEqual({
      kind: "kudos",
      recipientSlackIds: ["U0ALICE"],
      valueId: id("Teamwork"),
      unknownValue: null,
      message: "thanks for jumping in!",
    });
  });

  it("reads multiple recipients separated by spaces, commas, & and 'and'", () => {
    const parsed = parseKudosCommand("<@U0ALICE>, <@U0BOB> &amp; <@U0CARA> and <@U0DAN> great launch", values);
    expect(parsed.recipientSlackIds).toEqual(["U0ALICE", "U0BOB", "U0CARA", "U0DAN"]);
    expect(parsed.message).toBe("great launch");
  });

  it("de-duplicates repeated recipients", () => {
    expect(parseKudosCommand("<@U0ALICE> <@U0ALICE> thanks", values).recipientSlackIds).toEqual(["U0ALICE"]);
  });

  it("treats the value as optional", () => {
    const parsed = parseKudosCommand("<@U0ALICE> thanks for the help", values);
    expect(parsed.valueId).toBeNull();
    expect(parsed.unknownValue).toBeNull();
    expect(parsed.message).toBe("thanks for the help");
  });

  it("flags an unknown #value instead of guessing", () => {
    const parsed = parseKudosCommand("<@U0ALICE> #teamwrk thanks", values);
    expect(parsed.valueId).toBeNull();
    expect(parsed.unknownValue).toBe("#teamwrk");
  });

  it("matches multi-word values by tag, compact tag or full name", () => {
    expect(parseKudosCommand("<@U0A> #going-the-extra-mile wow", values).valueId).toBe(id("Going the Extra Mile"));
    expect(parseKudosCommand("<@U0A> #GoingTheExtraMile wow", values).valueId).toBe(id("Going the Extra Mile"));
    const byName = parseKudosCommand("<@U0A> Going the extra mile: stayed late", values);
    expect(byName.valueId).toBe(id("Going the Extra Mile"));
    expect(byName.message).toBe("stayed late");
  });

  it("does not match a value name that is only the start of a word", () => {
    const parsed = parseKudosCommand("<@U0A> Growthy numbers this week", values);
    expect(parsed.valueId).toBeNull();
    expect(parsed.message).toBe("Growthy numbers this week");
  });

  it("accepts a value that Slack turned into a channel link", () => {
    expect(parseKudosCommand("<@U0A> <#C0TEAM|teamwork> thanks", values).valueId).toBe(id("Teamwork"));
  });

  it("ignores inactive values", () => {
    const inactive = values.map((v) => (v.name === "Growth" ? { ...v, isActive: false } : v));
    expect(parseKudosCommand("<@U0A> #growth nice", inactive).unknownValue).toBe("#growth");
  });

  it("keeps mentions later in the message as part of the message", () => {
    const parsed = parseKudosCommand("<@U0ALICE> for helping <@U0BOB> with the deck", values);
    expect(parsed.recipientSlackIds).toEqual(["U0ALICE"]);
    expect(parsed.message).toBe("for helping <@U0BOB> with the deck");
  });

  it("returns no recipients for plain text or an empty command", () => {
    expect(parseKudosCommand("", values).recipientSlackIds).toEqual([]);
    expect(parseKudosCommand("@alice thanks", values).recipientSlackIds).toEqual([]);
  });

  it("recognizes help", () => {
    expect(parseKudosCommand("help", values).kind).toBe("help");
  });

  it("builds tags from value names", () => {
    expect(values.map((v) => valueTag(v.name))).toEqual([
      "#teamwork",
      "#compassion",
      "#going-the-extra-mile",
      "#integrity",
      "#growth",
    ]);
  });
});
