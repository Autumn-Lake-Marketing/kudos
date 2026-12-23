import { describe, expect, it } from "vitest";
import { LEGACY_TEMPLATES } from "@/lib/domain/legacy-templates";
import type { Kudos, Person } from "@/lib/domain/types";
import { builtinKudosTypes } from "@/lib/kudos/types";
import { anyTypeUsed, kudosByPerson, kudosByType, kudosPerWeek, lastWeeks, participation } from "./analytics";
import { csvCell, kudosToCsv } from "./export";

const person = (id: string, extra: Partial<Person> = {}): Person => ({
  id,
  slackUserId: null,
  email: `${id}@example.com`,
  displayName: id,
  realName: `${id} Example`,
  avatarUrl: null,
  title: null,
  isActive: true,
  isBot: false,
  ...extra,
});
const people = [person("ann"), person("ben"), person("cat"), person("dov", { isActive: false })];
const k = (giverId: string, recipientIds: string[], createdAt: string, templateId: string | null = null, message = "thanks", typeId: string | null = null): Kudos => ({
  id: `${giverId}-${createdAt}`,
  giverId,
  recipientIds,
  templateId,
  typeId,
  message,
  source: "modal",
  contextPermalink: null,
  slackChannelId: null,
  slackMessageTs: null,
  createdAt: new Date(createdAt),
});
/** An old kudos's template (kudos.value_id) and the types that replaced the templates. */
const oldTeamwork = LEGACY_TEMPLATES[0]!;
const types = builtinKudosTypes();
const type = (key: string) => types.find((t) => t.builtinKey === key)!;

describe("analytics", () => {
  it("builds consecutive local weeks ending with the current one", () => {
    const weeks = lastWeeks(new Date("2026-11-11T12:00:00Z"), "Asia/Hebron", 3);
    expect(weeks.map((w) => w.key)).toEqual(["2026-10-25", "2026-11-01", "2026-11-08"]);
  });

  it("counts kudos per week", () => {
    const weeks = lastWeeks(new Date("2026-11-11T12:00:00Z"), "Asia/Hebron", 2);
    const counts = kudosPerWeek([k("ann", ["ben"], "2026-11-03T10:00:00Z"), k("ann", ["ben"], "2026-11-10T10:00:00Z"), k("ben", ["ann"], "2026-11-10T11:00:00Z")], weeks);
    expect(counts.map((c) => c.count)).toEqual([1, 2]);
  });

  it("Kudos types used: by the kudos's type, an old kudos's template through legacy_value_id, else No type; only types used", () => {
    const rows = kudosByType(
      [
        k("ann", ["ben"], "2026-11-10T10:00:00Z", null, "x", type("big-win").id),
        k("ann", ["ben"], "2026-11-10T11:00:00Z", null, "x", type("big-win").id),
        // Sent before kudos types, from the old Teamwork template: counts for the Teamwork type.
        k("ann", ["ben"], "2026-11-10T12:00:00Z", oldTeamwork.id),
        k("ann", ["ben"], "2026-11-10T13:00:00Z", null, "x", type("teamwork").id),
        k("ann", ["ben"], "2026-11-10T14:00:00Z"),
        // A template no type replaces, or a type deleted since: No type.
        k("ann", ["ben"], "2026-11-10T15:00:00Z", "00000000-0000-4000-8000-0000000000aa"),
        k("ann", ["ben"], "2026-11-10T16:00:00Z", null, "x", "kudos-type-gone"),
      ],
      types,
    );
    expect(rows.map((r) => [r.type?.title ?? null, r.count])).toEqual([
      ["Teamwork", 2],
      ["Big win", 2],
      [null, 3],
    ]);
    expect(anyTypeUsed(rows)).toBe(true);
  });

  it("no type used at all hides the card", () => {
    const rows = kudosByType([k("ann", ["ben"], "2026-11-10T10:00:00Z")], types);
    expect(rows).toEqual([{ type: null, count: 1 }]);
    expect(anyTypeUsed(rows)).toBe(false);
    expect(anyTypeUsed(kudosByType([], types))).toBe(false);
  });

  it("counts by person", () => {
    const stats = kudosByPerson([k("ann", ["ben", "cat"], "2026-11-10T10:00:00Z"), k("cat", ["ben"], "2026-11-10T11:00:00Z")], people);
    expect(stats.map((s) => [s.person.id, s.received, s.given, s.distinctGivers])).toEqual([
      ["ben", 2, 0, 2],
      ["cat", 1, 1, 1],
      ["ann", 0, 1, 0],
    ]);
  });

  it("participation is measured against active people only", () => {
    const p = participation([k("ann", ["ben"], "2026-11-10T10:00:00Z"), k("dov", ["ann"], "2026-11-10T11:00:00Z")], people);
    expect(p).toEqual({ activePeople: 3, givers: 1, receivers: 2, givingRate: 1 / 3, receivingRate: 2 / 3 });
    expect(participation([], []).givingRate).toBe(0);
  });
});

describe("CSV export", () => {
  it("quotes cells and neutralizes formulas", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell(null)).toBe("");
  });

  it("exports one row per kudos with names, emails, the kudos type (an old template's replacement too) and plain-text message", () => {
    const csv = kudosToCsv(
      [k("ann", ["ben", "cat"], "2026-11-07T22:30:00Z", oldTeamwork.id, "great &amp; fast, =1+1"), k("ann", ["ben"], "2026-11-08T22:30:00Z", null, "x", type("big-win").id), k("ann", ["ben"], "2026-11-09T22:30:00Z")],
      people,
      types,
      "Asia/Hebron",
    );
    const [header, row, second, third] = csv.trim().split("\r\n");
    // The "template" column became "type", in the same place.
    expect(header).toBe("created_at_utc,local_date,giver,giver_email,recipients,recipient_emails,type,message,source");
    expect(second).toContain(",Big win,");
    expect(third).toBe("2026-11-09T22:30:00.000Z,2026-11-10,ann Example,ann@example.com,ben Example,ben@example.com,,thanks,modal");
    expect(row).toBe(
      '2026-11-07T22:30:00.000Z,2026-11-08,ann Example,ann@example.com,ben Example; cat Example,ben@example.com; cat@example.com,Teamwork,"great & fast, =1+1",modal',
    );
  });
});
