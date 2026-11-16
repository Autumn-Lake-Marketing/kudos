import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "@/lib/domain/default-templates";
import type { Kudos, Person } from "@/lib/domain/types";
import { anyTemplateUsed, kudosByPerson, kudosByTemplate, kudosPerWeek, lastWeeks, participation } from "./analytics";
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
const k = (giverId: string, recipientIds: string[], createdAt: string, templateId: string | null = null, message = "thanks"): Kudos => ({
  id: `${giverId}-${createdAt}`,
  giverId,
  recipientIds,
  templateId,
  message,
  source: "modal",
  contextPermalink: null,
  slackChannelId: null,
  slackMessageTs: null,
  createdAt: new Date(createdAt),
});
const teamwork = DEFAULT_TEMPLATES[0]!;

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

  it("counts by template, including templates nobody used and kudos written from scratch", () => {
    const rows = kudosByTemplate([k("ann", ["ben"], "2026-11-10T10:00:00Z", teamwork.id), k("ann", ["ben"], "2026-11-10T11:00:00Z")], [...DEFAULT_TEMPLATES]);
    expect(rows[0]).toEqual({ template: teamwork, count: 1 });
    expect(rows.find((r) => r.template === null)).toEqual({ template: null, count: 1 });
    expect(rows).toHaveLength(6);
    expect(anyTemplateUsed(rows)).toBe(true);
  });

  it("a turned-off template shows only if it was used; no template used at all hides the card", () => {
    const off = { ...DEFAULT_TEMPLATES[1]!, isActive: false };
    const templates = [DEFAULT_TEMPLATES[0]!, off];
    expect(kudosByTemplate([k("ann", ["ben"], "2026-11-10T10:00:00Z", off.id)], templates).map((r) => r.template?.name)).toEqual(["Compassion", "Teamwork"]);
    const scratch = kudosByTemplate([k("ann", ["ben"], "2026-11-10T10:00:00Z")], templates);
    expect(scratch.map((r) => [r.template?.name ?? null, r.count])).toEqual([[null, 1], ["Teamwork", 0]]);
    expect(anyTemplateUsed(scratch)).toBe(false);
    expect(anyTemplateUsed(kudosByTemplate([], templates))).toBe(false);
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

  it("exports one row per kudos with names, emails, template label and plain-text message", () => {
    const csv = kudosToCsv(
      [k("ann", ["ben", "cat"], "2026-11-07T22:30:00Z", teamwork.id, "great &amp; fast, =1+1")],
      people,
      [...DEFAULT_TEMPLATES],
      "Asia/Hebron",
    );
    const [header, row] = csv.trim().split("\r\n");
    expect(header).toBe("created_at_utc,local_date,giver,giver_email,recipients,recipient_emails,template,message,source");
    expect(row).toBe(
      '2026-11-07T22:30:00.000Z,2026-11-08,ann Example,ann@example.com,ben Example; cat Example,ben@example.com; cat@example.com,Teamwork,"great & fast, =1+1",modal',
    );
  });
});
