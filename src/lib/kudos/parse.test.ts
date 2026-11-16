import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "@/lib/domain/default-templates";
import { parseKudosCommand, totalPoints, valueTag } from "./parse";

const values = [...DEFAULT_TEMPLATES];
const id = (name: string) => values.find((v) => v.name === name)!.id;

describe("parseKudosCommand", () => {
  it("reads one recipient, a #value and the message", () => {
    expect(parseKudosCommand("<@U0ALICE|alice> #teamwork thanks for jumping in!", values)).toEqual({
      kind: "kudos",
      recipientSlackIds: ["U0ALICE"],
      pointsBySlackId: { U0ALICE: 0 },
      templateId: id("Teamwork"),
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
    expect(parsed.templateId).toBeNull();
    expect(parsed.unknownValue).toBeNull();
    expect(parsed.message).toBe("thanks for the help");
  });

  it("flags an unknown #value instead of guessing", () => {
    const parsed = parseKudosCommand("<@U0ALICE> #teamwrk thanks", values);
    expect(parsed.templateId).toBeNull();
    expect(parsed.unknownValue).toBe("#teamwrk");
  });

  it("matches multi-word values by tag, compact tag or full name", () => {
    expect(parseKudosCommand("<@U0A> #going-the-extra-mile wow", values).templateId).toBe(id("Going the Extra Mile"));
    expect(parseKudosCommand("<@U0A> #GoingTheExtraMile wow", values).templateId).toBe(id("Going the Extra Mile"));
    const byName = parseKudosCommand("<@U0A> Going the extra mile: stayed late", values);
    expect(byName.templateId).toBe(id("Going the Extra Mile"));
    expect(byName.message).toBe("stayed late");
  });

  it("does not match a value name that is only the start of a word", () => {
    const parsed = parseKudosCommand("<@U0A> Growthy numbers this week", values);
    expect(parsed.templateId).toBeNull();
    expect(parsed.message).toBe("Growthy numbers this week");
  });

  it("accepts a value that Slack turned into a channel link", () => {
    expect(parseKudosCommand("<@U0A> <#C0TEAM|teamwork> thanks", values).templateId).toBe(id("Teamwork"));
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

describe("parseKudosCommand: subcommands", () => {
  it.each([
    ["help", "help"],
    ["?", "help"],
    ["HELP", "help"],
    ["balance", "balance"],
    [" Balance ", "balance"],
    ["prizes", "prizes"],
  ])("%j → %s", (text, kind) => {
    expect(parseKudosCommand(text, values).kind).toBe(kind);
  });

  it("still treats other text as kudos", () => {
    expect(parseKudosCommand("balance the books with <@U0ALICE>", values).kind).toBe("kudos");
  });
});

describe("parseKudosCommand: +points", () => {
  it("+N after one person is their points", () => {
    const parsed = parseKudosCommand("<@U0ALICE> +25 #teamwork thanks!", values);
    expect(parsed).toMatchObject({ recipientSlackIds: ["U0ALICE"], pointsBySlackId: { U0ALICE: 25 }, templateId: id("Teamwork"), message: "thanks!" });
  });

  it("+N after several people goes to each of them", () => {
    const parsed = parseKudosCommand("<@U0ALICE> <@U0BOB> +10 great launch", values);
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 10, U0BOB: 10 });
    expect(totalPoints(parsed.pointsBySlackId)).toBe(20);
    expect(parsed.message).toBe("great launch");
  });

  it("splits different amounts per recipient", () => {
    const parsed = parseKudosCommand("<@U0ALICE> +25, <@U0BOB> +10 and <@U0CARA> great launch", values);
    expect(parsed.recipientSlackIds).toEqual(["U0ALICE", "U0BOB", "U0CARA"]);
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 25, U0BOB: 10, U0CARA: 0 });
  });

  it("a trailing +N fills in only the people without their own amount", () => {
    const parsed = parseKudosCommand("<@U0ALICE> +50 <@U0BOB> <@U0CARA> +10 thanks", values);
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 50, U0BOB: 10, U0CARA: 10 });
  });

  it("accepts +N after the value, and pts / points suffixes", () => {
    expect(parseKudosCommand("<@U0ALICE> #growth +25 pts thanks", values)).toMatchObject({
      pointsBySlackId: { U0ALICE: 25 },
      templateId: id("Growth"),
      message: "thanks",
    });
    expect(parseKudosCommand("<@U0ALICE> +10 points: thanks", values)).toMatchObject({ pointsBySlackId: { U0ALICE: 10 }, message: "thanks" });
  });

  it("no +N means 0 points (plain kudos)", () => {
    const parsed = parseKudosCommand("<@U0ALICE> <@U0BOB> thanks", values);
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 0, U0BOB: 0 });
    expect(totalPoints(parsed.pointsBySlackId)).toBe(0);
  });

  it("a bare +N that isn't a point option, or isn't on its own, stays in the message", () => {
    expect(parseKudosCommand("<@U0ALICE> +1 for the great demo", values)).toMatchObject({
      pointsBySlackId: { U0ALICE: 0 },
      message: "+1 for the great demo",
    });
    expect(parseKudosCommand("<@U0ALICE> +25% signups this week", values)).toMatchObject({
      pointsBySlackId: { U0ALICE: 0 },
      message: "+25% signups this week",
    });
    expect(parseKudosCommand("<@U0ALICE> +100% effort", values).pointsBySlackId).toEqual({ U0ALICE: 0 });
    // Admin-set options decide what a bare +N means.
    expect(parseKudosCommand("<@U0ALICE> +5 thanks", values, [0, 5, 15]).pointsBySlackId).toEqual({ U0ALICE: 5 });
    expect(parseKudosCommand("<@U0ALICE> +25 thanks", values, [0, 5, 15]).pointsBySlackId).toEqual({ U0ALICE: 0 });
  });

  it("+N pts / points is always points (so an odd amount gets a clear error later)", () => {
    expect(parseKudosCommand("<@U0ALICE> +30 pts thanks", values)).toMatchObject({ pointsBySlackId: { U0ALICE: 30 }, message: "thanks" });
    expect(parseKudosCommand("<@U0ALICE> +1 point for this", values)).toMatchObject({ pointsBySlackId: { U0ALICE: 1 }, message: "for this" });
  });

  it("leaves + inside the message alone", () => {
    const parsed = parseKudosCommand("<@U0ALICE> thanks, +1 on the idea", values);
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 0 });
    expect(parsed.message).toBe("thanks, +1 on the idea");
    expect(parseKudosCommand("<@U0ALICE> +1234567 thanks", values).pointsBySlackId).toEqual({ U0ALICE: 0 });
  });

  it("keeps the first amount for a repeated person", () => {
    expect(parseKudosCommand("<@U0ALICE> +25 <@U0ALICE> +50 <@U0BOB> thanks", values).pointsBySlackId).toEqual({ U0ALICE: 25, U0BOB: 0 });
  });
});
