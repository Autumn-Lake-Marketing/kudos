import { describe, expect, it } from "vitest";
import { parseKudosCommand, totalPoints } from "./parse";

describe("parseKudosCommand", () => {
  it("reads one recipient and the message; a #word is part of the message (there are no value tags)", () => {
    expect(parseKudosCommand("<@U0ALICE|alice> #teamwork thanks for jumping in!")).toEqual({
      kind: "kudos",
      recipientSlackIds: ["U0ALICE"],
      pointsBySlackId: { U0ALICE: 0 },
      message: "#teamwork thanks for jumping in!",
    });
  });

  it("reads multiple recipients separated by spaces, commas, & and 'and'", () => {
    const parsed = parseKudosCommand("<@U0ALICE>, <@U0BOB> &amp; <@U0CARA> and <@U0DAN> great launch");
    expect(parsed.recipientSlackIds).toEqual(["U0ALICE", "U0BOB", "U0CARA", "U0DAN"]);
    expect(parsed.message).toBe("great launch");
  });

  it("de-duplicates repeated recipients", () => {
    expect(parseKudosCommand("<@U0ALICE> <@U0ALICE> thanks").recipientSlackIds).toEqual(["U0ALICE"]);
  });

  it("a plain message is all the message", () => {
    const parsed = parseKudosCommand("<@U0ALICE> thanks for the help");
    expect(parsed).toEqual({ kind: "kudos", recipientSlackIds: ["U0ALICE"], pointsBySlackId: { U0ALICE: 0 }, message: "thanks for the help" });
  });

  it("any #word stays in the message as written, known template name or not (nothing is refused)", () => {
    expect(parseKudosCommand("<@U0ALICE> #teamwrk thanks").message).toBe("#teamwrk thanks");
    expect(parseKudosCommand("<@U0ALICE> #heroics thanks").message).toBe("#heroics thanks");
    expect(parseKudosCommand("<@U0A> #going-the-extra-mile wow").message).toBe("#going-the-extra-mile wow");
    expect(parseKudosCommand("<@U0A> thanks for the #launch and #docs").message).toBe("thanks for the #launch and #docs");
  });

  it("a template's name at the start is just words (it isn't taken out of the message)", () => {
    expect(parseKudosCommand("<@U0A> Going the extra mile: stayed late").message).toBe("Going the extra mile: stayed late");
    expect(parseKudosCommand("<@U0A> Growthy numbers this week").message).toBe("Growthy numbers this week");
  });

  it("a channel link stays in the message as Slack sent it", () => {
    expect(parseKudosCommand("<@U0A> <#C0TEAM|teamwork> thanks").message).toBe("<#C0TEAM|teamwork> thanks");
  });

  it("only a #word opens the form with it as the message (no recipients yet)", () => {
    expect(parseKudosCommand("#growth")).toMatchObject({ recipientSlackIds: [], message: "#growth" });
  });

  it("keeps mentions later in the message as part of the message", () => {
    const parsed = parseKudosCommand("<@U0ALICE> for helping <@U0BOB> with the deck");
    expect(parsed.recipientSlackIds).toEqual(["U0ALICE"]);
    expect(parsed.message).toBe("for helping <@U0BOB> with the deck");
  });

  it("returns no recipients for plain text or an empty command", () => {
    expect(parseKudosCommand("").recipientSlackIds).toEqual([]);
    expect(parseKudosCommand("@alice thanks").recipientSlackIds).toEqual([]);
  });

  it("recognizes help", () => {
    expect(parseKudosCommand("help").kind).toBe("help");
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
    expect(parseKudosCommand(text).kind).toBe(kind);
  });

  it("still treats other text as kudos", () => {
    expect(parseKudosCommand("balance the books with <@U0ALICE>").kind).toBe("kudos");
  });
});

describe("parseKudosCommand: +points", () => {
  it("+N after one person is their points; a #word after it is message text", () => {
    const parsed = parseKudosCommand("<@U0ALICE> +25 #teamwork thanks!");
    expect(parsed).toEqual({ kind: "kudos", recipientSlackIds: ["U0ALICE"], pointsBySlackId: { U0ALICE: 25 }, message: "#teamwork thanks!" });
  });

  it("+N after several people goes to each of them", () => {
    const parsed = parseKudosCommand("<@U0ALICE> <@U0BOB> +10 great launch");
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 10, U0BOB: 10 });
    expect(totalPoints(parsed.pointsBySlackId)).toBe(20);
    expect(parsed.message).toBe("great launch");
  });

  it("splits different amounts per recipient", () => {
    const parsed = parseKudosCommand("<@U0ALICE> +25, <@U0BOB> +10 and <@U0CARA> great launch");
    expect(parsed.recipientSlackIds).toEqual(["U0ALICE", "U0BOB", "U0CARA"]);
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 25, U0BOB: 10, U0CARA: 0 });
  });

  it("a trailing +N fills in only the people without their own amount", () => {
    const parsed = parseKudosCommand("<@U0ALICE> +50 <@U0BOB> <@U0CARA> +10 thanks");
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 50, U0BOB: 10, U0CARA: 10 });
  });

  it("accepts pts / points suffixes; a +N after other words (e.g. a #word) is message text", () => {
    expect(parseKudosCommand("<@U0ALICE> +10 points: thanks")).toMatchObject({ pointsBySlackId: { U0ALICE: 10 }, message: "thanks" });
    expect(parseKudosCommand("<@U0ALICE> +25 pts #growth thanks")).toMatchObject({ pointsBySlackId: { U0ALICE: 25 }, message: "#growth thanks" });
    // Points go right after the people: once the message starts, it's all message.
    expect(parseKudosCommand("<@U0ALICE> #growth +25 pts thanks")).toMatchObject({ pointsBySlackId: { U0ALICE: 0 }, message: "#growth +25 pts thanks" });
  });

  it("no +N means 0 points (plain kudos)", () => {
    const parsed = parseKudosCommand("<@U0ALICE> <@U0BOB> thanks");
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 0, U0BOB: 0 });
    expect(totalPoints(parsed.pointsBySlackId)).toBe(0);
  });

  it("a bare +N that isn't a point option, or isn't on its own, stays in the message", () => {
    expect(parseKudosCommand("<@U0ALICE> +1 for the great demo")).toMatchObject({
      pointsBySlackId: { U0ALICE: 0 },
      message: "+1 for the great demo",
    });
    expect(parseKudosCommand("<@U0ALICE> +25% signups this week")).toMatchObject({
      pointsBySlackId: { U0ALICE: 0 },
      message: "+25% signups this week",
    });
    expect(parseKudosCommand("<@U0ALICE> +100% effort").pointsBySlackId).toEqual({ U0ALICE: 0 });
    // Admin-set options decide what a bare +N means.
    expect(parseKudosCommand("<@U0ALICE> +5 thanks", [0, 5, 15]).pointsBySlackId).toEqual({ U0ALICE: 5 });
    expect(parseKudosCommand("<@U0ALICE> +25 thanks", [0, 5, 15]).pointsBySlackId).toEqual({ U0ALICE: 0 });
  });

  it("+N pts / points is always points (so an odd amount gets a clear error later)", () => {
    expect(parseKudosCommand("<@U0ALICE> +30 pts thanks")).toMatchObject({ pointsBySlackId: { U0ALICE: 30 }, message: "thanks" });
    expect(parseKudosCommand("<@U0ALICE> +1 point for this")).toMatchObject({ pointsBySlackId: { U0ALICE: 1 }, message: "for this" });
  });

  it("leaves + inside the message alone", () => {
    const parsed = parseKudosCommand("<@U0ALICE> thanks, +1 on the idea");
    expect(parsed.pointsBySlackId).toEqual({ U0ALICE: 0 });
    expect(parsed.message).toBe("thanks, +1 on the idea");
    expect(parseKudosCommand("<@U0ALICE> +1234567 thanks").pointsBySlackId).toEqual({ U0ALICE: 0 });
  });

  it("keeps the first amount for a repeated person", () => {
    expect(parseKudosCommand("<@U0ALICE> +25 <@U0ALICE> +50 <@U0BOB> thanks").pointsBySlackId).toEqual({ U0ALICE: 25, U0BOB: 0 });
  });
});

describe("a super admin's +N with commas (the +1,,500 fix)", () => {
  const read = (text: string) => parseKudosCommand(`<@U0ALICE> ${text}`, [10, 25, 50], { anyAmount: true });

  for (const bad of ["+1,,500", "+1,,", "+,1500", "+1,5000", "+15,00", "+1,500,,000"]) {
    it(`refuses ${bad} (NaN), never a smaller amount`, () => {
      expect(read(`${bad} thanks`).pointsBySlackId.U0ALICE).toBeNaN();
      expect(read(bad).pointsBySlackId.U0ALICE).toBeNaN();
    });
  }

  const good: [string, number, string][] = [
    ["+1,500 thanks", 1500, "thanks"],
    ["+1500 thanks", 1500, "thanks"],
    ["+100,000 thanks", 100000, "thanks"],
    ["+25, thanks", 25, "thanks"],
    ["+1,500, great job", 1500, "great job"],
    ["+1,500 pts", 1500, ""],
    ["+1,500pts for the launch", 1500, "for the launch"],
    ["+1,000,000 thanks", 1000000, "thanks"],
  ];
  for (const [text, amount, message] of good) {
    it(`reads ${text} as ${amount}`, () => {
      expect(read(text)).toMatchObject({ pointsBySlackId: { U0ALICE: amount }, message });
    });
  }

  it("members and regular admins (presets) are unchanged", () => {
    expect(parseKudosCommand("<@U0ALICE> +25, thanks").pointsBySlackId.U0ALICE).toBe(25);
    expect(parseKudosCommand("<@U0ALICE> +1,,500 thanks")).toMatchObject({ pointsBySlackId: { U0ALICE: 0 }, message: "+1,,500 thanks" });
    expect(parseKudosCommand("<@U0ALICE> +1,500 thanks")).toMatchObject({ pointsBySlackId: { U0ALICE: 0 }, message: "+1,500 thanks" });
  });
});
