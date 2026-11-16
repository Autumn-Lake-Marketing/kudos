import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "@/lib/domain/default-templates";
import type { Kudos, Person } from "@/lib/domain/types";
import { weeklyRecapCard } from "./card";
import { buildWeeklyRecap, pickKudosMvps } from "./recap";
import { weekContaining } from "./week";

const [teamwork, compassion, extraMile] = DEFAULT_TEMPLATES;
const week = weekContaining(new Date("2026-11-11T12:00:00Z"), "Asia/Hebron");
const inWeek = new Date("2026-11-10T09:00:00Z");

let n = 0;
function k(giverId: string, recipientIds: string[], templateId: string | null = null, createdAt = inWeek): Kudos {
  n += 1;
  return {
    id: `k${n}`,
    giverId,
    recipientIds,
    templateId,
    message: "thanks",
    source: "slash_command",
    contextPermalink: null,
    slackChannelId: null,
    slackMessageTs: null,
    createdAt,
  };
}

function person(id: string, slackUserId: string | null = `U_${id}`): Person {
  return { id, slackUserId, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false };
}
const people = new Map(["ann", "ben", "cat", "dov", "eli"].map((id) => [id, person(id)]));

describe("Kudos MVP", () => {
  it("is the person with the most kudos received", () => {
    expect(pickKudosMvps([k("ann", ["ben"]), k("cat", ["ben"]), k("ben", ["cat"])])).toEqual([
      { personId: "ben", received: 2, distinctGivers: 2 },
    ]);
  });

  it("tie on kudos received → most distinct givers wins", () => {
    const kudos = [
      // ben: 3 kudos, all from ann
      k("ann", ["ben"]),
      k("ann", ["ben"]),
      k("ann", ["ben"]),
      // cat: 3 kudos from three different people
      k("ann", ["cat"]),
      k("dov", ["cat"]),
      k("eli", ["cat"]),
    ];
    expect(pickKudosMvps(kudos)).toEqual([{ personId: "cat", received: 3, distinctGivers: 3 }]);
  });

  it("still tied after the tie-break → co-MVPs", () => {
    const kudos = [k("ann", ["ben", "cat"]), k("dov", ["ben"]), k("dov", ["cat"]), k("eli", ["ann"])];
    expect(pickKudosMvps(kudos).map((m) => m.personId)).toEqual(["ben", "cat"]);
  });

  it("counts a multi-recipient kudos once for each recipient (and duplicates once)", () => {
    expect(pickKudosMvps([k("ann", ["ben", "ben", "cat"])])).toEqual([
      { personId: "ben", received: 1, distinctGivers: 1 },
      { personId: "cat", received: 1, distinctGivers: 1 },
    ]);
  });

  it("no kudos → no MVP", () => {
    expect(pickKudosMvps([])).toEqual([]);
  });
});

describe("no template line in the recap", () => {
  it("kudos sent from templates count like any other, and no template label or emoji is shown", () => {
    const kudos = [
      k("ann", ["ben"], extraMile!.id),
      k("ann", ["ben"], compassion!.id),
      k("ann", ["ben"], extraMile!.id),
      k("ann", ["ben"], teamwork!.id),
      k("ann", ["ben"], null),
    ];
    const recap = buildWeeklyRecap(kudos, week);
    expect(recap.totalKudos).toBe(5);
    expect(recap).not.toHaveProperty("topValues");
    const text = JSON.stringify(weeklyRecapCard(recap, week, people).blocks);
    expect(text).not.toMatch(/Top values|Top templates/);
    for (const t of DEFAULT_TEMPLATES) {
      expect(text).not.toContain(t.name);
      expect(text).not.toContain(t.emoji);
    }
  });
});

describe("weekly recap", () => {
  it("empty week: zero counts, no MVP, and a gentle nudge card", () => {
    const recap = buildWeeklyRecap([k("ann", ["ben"], null, new Date("2026-10-01T00:00:00Z"))], week);
    expect(recap).toEqual({ totalKudos: 0, peopleRecognized: 0, givers: 0, shoutOuts: [], mvps: [], topEarners: null });
    const card = weeklyRecapCard(recap, week, people);
    expect(JSON.stringify(card.blocks)).toContain("No kudos were shared last week");
    expect(JSON.stringify(card.blocks)).not.toContain("MVP");
  });

  it("only counts kudos inside the week window (local-time boundaries)", () => {
    const kudos = [
      k("ann", ["ben"], teamwork!.id, new Date("2026-11-07T21:59:59.999Z")), // Sat 23:59:59 local, previous week
      k("ann", ["ben"], teamwork!.id, new Date("2026-11-07T22:00:00.000Z")), // Sun 00:00 local, this week
      k("cat", ["dov"], teamwork!.id, new Date("2026-11-14T21:59:59.999Z")), // Sat 23:59:59 local, this week
      k("cat", ["dov"], teamwork!.id, new Date("2026-11-14T22:00:00.000Z")), // next week
    ];
    const recap = buildWeeklyRecap(kudos, week);
    expect(recap.totalKudos).toBe(2);
    expect(recap.givers).toBe(2);
    expect(recap.peopleRecognized).toBe(2);
  });

  it("card shows counts, MVP and shout-outs (no template line)", () => {
    const kudos = [k("ann", ["ben"], teamwork!.id), k("cat", ["ben"], teamwork!.id), k("ben", ["dov"], compassion!.id)];
    const card = weeklyRecapCard(buildWeeklyRecap(kudos, week), week, people);
    const text = JSON.stringify(card.blocks);
    expect(card.text).toBe("Weekly recognition recap (Nov 8 – Nov 14, 2026): 3 kudos shared");
    expect(text).toContain("*3 kudos* shared · *2 teammates* recognized · *3 people* giving thanks");
    expect(text).toContain(":trophy: *Kudos MVP:* <@U_ben>, with 2 kudos from 2 people");
    expect(text).not.toContain("Teamwork");
    expect(text).toContain("<@U_ben> (2), <@U_dov> (1)");
  });

  it("card names co-MVPs together", () => {
    const kudos = [k("ann", ["ben"]), k("ann", ["cat"])];
    const text = JSON.stringify(weeklyRecapCard(buildWeeklyRecap(kudos, week), week, people).blocks);
    expect(text).toContain("*Kudos MVPs:* <@U_ben> and <@U_cat>, with 1 kudos from 1 person each");
  });
});
