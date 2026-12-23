import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { axisLabels, chartSummary, labelWidth, weekAxis, type AxisLabel } from "@/lib/analytics/axis";
import { DEFAULT_RANGE, kudosCsvFilename, parseRange, RANGES, rangeWeeks, type RangeId } from "@/lib/analytics/ranges";
import { buildFakeData } from "@/lib/seed/fake-data";
import { addMonths } from "@/lib/time/zoned";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: AnalyticsPage } = await import("@/app/admin/page");
const { GET: exportCsv } = await import("@/app/admin/export/route");

const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const HEBRON = "Asia/Hebron";
/** Sunday Nov 15 2026, noon in Hebron. */
const NOW = new Date("2026-11-15T10:00:00Z");

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.user = ADMIN;
});

describe("parseRange", () => {
  it("takes the new ids", () => {
    for (const id of ["4w", "3m", "6m", "12m"] as RangeId[]) expect(parseRange({ range: id })).toBe(id);
    expect(parseRange({ range: " 6M " })).toBe("6m");
  });

  it("maps old ?weeks= links to the smallest range that still covers them", () => {
    expect(parseRange({ weeks: "4" })).toBe("4w");
    expect(parseRange({ weeks: "8" })).toBe("3m");
    expect(parseRange({ weeks: "12" })).toBe("3m");
    expect(parseRange({ weeks: "26" })).toBe("6m");
    expect(parseRange({ weeks: "52" })).toBe("12m");
    expect(parseRange({ weeks: "1" })).toBe("4w");
  });

  it("a repeated param (an array from Next) uses the first value instead of crashing", () => {
    expect(parseRange({ range: ["6m", "3m"] })).toBe("6m");
    expect(parseRange({ range: [], weeks: ["26", "4"] })).toBe("6m");
    expect(parseRange({ range: ["bogus"] })).toBeNull();
  });

  it("prefers ?range= and ignores junk", () => {
    expect(parseRange({ range: "12m", weeks: "4" })).toBe("12m");
    expect(parseRange({ range: "bogus", weeks: "26" })).toBe("6m");
    for (const weeks of [undefined, null, "", "0", "-4", "2.5", "abc"]) expect(parseRange({ weeks }), String(weeks)).toBeNull();
    expect(parseRange({ range: "26w" })).toBeNull();
    expect(parseRange({})).toBeNull();
  });

  it("labels are human ranges and the default is 3 months", () => {
    expect(RANGES.map((r) => r.label)).toEqual(["Last 4 weeks", "Last 3 months", "Last 6 months", "Last 12 months"]);
    expect(DEFAULT_RANGE).toBe("3m");
  });
});

describe("rangeWeeks (calendar months, in the app timezone)", () => {
  const keys = (id: RangeId, now = NOW, tz = HEBRON) => rangeWeeks(id, now, tz).map((w) => w.key);

  it("4 weeks is the current week and the three before it", () => {
    expect(keys("4w")).toEqual(["2026-10-25", "2026-11-01", "2026-11-08", "2026-11-15"]);
  });

  it("6 months starts with the week containing the same day six months ago", () => {
    // Nov 15 − 6 months = Fri May 15, whose week starts Sun May 10.
    const weeks = keys("6m");
    expect(weeks[0]).toBe("2026-05-10");
    expect(weeks.at(-1)).toBe("2026-11-15");
    expect(weeks).toHaveLength(28);
  });

  it("3 and 12 months the same way", () => {
    expect(keys("3m")[0]).toBe("2026-08-09"); // Sat Aug 15 → Sun Aug 9
    expect(keys("12m")[0]).toBe("2025-11-09"); // Sat Nov 15 2025 → Sun Nov 9
    expect(keys("12m")).toHaveLength(54);
  });

  it("weeks are consecutive and the range ends with the week containing now", () => {
    for (const r of RANGES) {
      const weeks = rangeWeeks(r.id, NOW, HEBRON);
      for (let i = 1; i < weeks.length; i++) expect(weeks[i]!.start.getTime()).toBe(weeks[i - 1]!.end.getTime());
      expect(weeks.at(-1)!.start <= NOW && NOW < weeks.at(-1)!.end).toBe(true);
    }
  });

  it("uses the local date: 01:30 Sunday in Hebron is still Saturday in UTC", () => {
    const lateSaturdayUtc = new Date("2026-11-14T23:30:00Z");
    expect(keys("4w", lateSaturdayUtc, HEBRON).at(-1)).toBe("2026-11-15");
    expect(keys("4w", lateSaturdayUtc, "UTC").at(-1)).toBe("2026-11-08");
  });

  it("month math clamps to the end of shorter months", () => {
    expect(addMonths({ year: 2026, month: 8, day: 31 }, -6)).toEqual({ year: 2026, month: 2, day: 28 });
    expect(addMonths({ year: 2024, month: 8, day: 31 }, -6)).toEqual({ year: 2024, month: 2, day: 29 });
    expect(addMonths({ year: 2026, month: 1, day: 31 }, -1)).toEqual({ year: 2025, month: 12, day: 31 });
    expect(addMonths({ year: 2026, month: 11, day: 15 }, -12)).toEqual({ year: 2025, month: 11, day: 15 });
    expect(addMonths({ year: 2026, month: 11, day: 15 }, 2)).toEqual({ year: 2027, month: 1, day: 15 });
  });
});

describe("kudosCsvFilename", () => {
  it("names the range in words", () => {
    const today = { year: 2026, month: 11, day: 15 };
    expect(kudosCsvFilename("6m", today)).toBe("kudos-last-6-months-2026-11-15.csv");
    expect(kudosCsvFilename("4w", today)).toBe("kudos-last-4-weeks-2026-11-15.csv");
    expect(kudosCsvFilename("12m", today)).toBe("kudos-last-12-months-2026-11-15.csv");
    expect(kudosCsvFilename(null, today)).toBe("kudos-2026-11-15.csv");
  });
});

describe("x-axis labels never overlap", () => {
  /** Where each visible label starts and ends, in plot pixels. */
  const spans = (labels: AxisLabel[], n: number, plotWidth: number) =>
    labels.map((l) => {
      const band = plotWidth / n;
      const w = labelWidth(l.text);
      const x = l.anchor === "start" ? band * l.index : band * (l.index + 0.5) - w / 2;
      return { ...l, from: x, to: x + w };
    });
  const weekKeys = (id: RangeId) => rangeWeeks(id, NOW, HEBRON).map((w) => w.key);

  // A 320px phone leaves about 200px of plot; a wide desktop card about 1000px.
  for (const id of ["3m", "6m", "12m"] as RangeId[]) {
    for (const plotWidth of [200, 280, 600, 1000]) {
      it(`${id} at ${plotWidth}px: sparse month labels, none adjacent or touching`, () => {
        const columns = weekAxis(weekKeys(id));
        const labels = axisLabels(columns, plotWidth);
        expect(labels.length).toBeGreaterThanOrEqual(1);
        expect(labels.length).toBeLessThanOrEqual(13);
        expect(labels.length).toBeLessThan(columns.length);
        const placed = spans(labels, columns.length, plotWidth);
        for (let i = 1; i < placed.length; i++) {
          expect(placed[i]!.index - placed[i - 1]!.index).toBeGreaterThan(1);
          expect(placed[i]!.from).toBeGreaterThanOrEqual(placed[i - 1]!.to);
        }
        expect(placed.at(-1)!.to).toBeLessThanOrEqual(plotWidth + 8);
        for (const l of labels) expect(l.text).toMatch(/^[A-Z][a-z]{2}( \d{4})?$/);
      });
    }
  }

  it("4 weeks labels every week when it fits, and thins from the latest when it doesn't", () => {
    const columns = weekAxis(weekKeys("4w"));
    expect(axisLabels(columns, 600).map((l) => l.text)).toEqual(["Oct 25", "Nov 1", "Nov 8", "Nov 15"]);
    const narrow = axisLabels(columns, 120);
    expect(narrow.map((l) => l.index)).toEqual([1, 3]);
  });

  it("month labels sit at the first week of each month; January carries the year", () => {
    const columns = weekAxis(["2026-12-20", "2026-12-27", "2027-01-03", "2027-01-10", "2027-02-07"]);
    expect(columns.map((c) => c.group)).toEqual([null, null, "Jan 2027", null, "Feb"]);
    expect(columns.map((c) => c.label)).toEqual(["Dec 20", "Dec 27", "Jan 3", "Jan 10", "Feb 7"]);
  });

  it("nothing to label, nothing drawn", () => {
    expect(axisLabels([], 600)).toEqual([]);
  });
});

describe("chartSummary", () => {
  it("says the total, the busiest and the latest column", () => {
    const columns = [
      { title: "Week of Nov 1, 2026", value: 3 },
      { title: "Week of Nov 8, 2026", value: 7 },
      { title: "Week of Nov 15, 2026", value: 1 },
    ];
    expect(chartSummary(columns, "kudos")).toBe(
      "3 weeks, 11 kudos in all. Most: Week of Nov 8, 2026 (7). Latest: Week of Nov 15, 2026 (1).",
    );
    expect(chartSummary([{ title: "Week of Nov 15, 2026", value: 0 }], "kudos")).toBe("1 week, no kudos yet.");
    expect(chartSummary([], "kudos")).toBe("No kudos to show.");
  });
});

describe("Admin > Analytics page", () => {
  // The page reads the real clock; pin it to NOW so the 12-month window's start doesn't move
  // with the calendar (it shifted a week when the date rolled past Nov 15 2026).
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const page = async (params: Record<string, string> = {}) => renderToStaticMarkup(await AnalyticsPage({ searchParams: Promise.resolve(params) }));

  it("offers the four ranges as links and marks the selected one", async () => {
    const html = await page({ range: "6m" });
    for (const r of RANGES) expect(html).toContain(`href="/admin?range=${r.id}"`);
    expect(html).toMatch(/aria-current="true"[^>]*>✓ (<!-- -->)?Last 6 months</);
    expect(html).toContain('href="/admin/export?range=6m"');
    expect(html).toMatch(/Export CSV \((<!-- -->)?last 6 months(<!-- -->)?\)/);
    expect(html).toContain("Last 6 months");
  });

  it("a repeated ?range= still renders (the first one wins)", async () => {
    const html = renderToStaticMarkup(await AnalyticsPage({ searchParams: Promise.resolve({ range: ["12m", "3m"] }) }));
    expect(html).toMatch(/✓ (<!-- -->)?Last 12 months/);
  });

  it("defaults to 3 months and keeps old ?weeks= links working", async () => {
    expect(await page()).toMatch(/✓ (<!-- -->)?Last 3 months/);
    expect(await page({ weeks: "26" })).toMatch(/✓ (<!-- -->)?Last 6 months/);
    expect(await page({ weeks: "8" })).toMatch(/✓ (<!-- -->)?Last 3 months/);
    expect(await page({ weeks: "4" })).toMatch(/✓ (<!-- -->)?Last 4 weeks/);
  });

  it("never says '26 weeks' (or any 'N weeks' range) in its copy", async () => {
    for (const params of [{}, { range: "6m" }, { range: "12m" }, { weeks: "26" }] as Record<string, string>[]) {
      const html = (await page(params)).replace(/<!-- -->/g, "");
      expect(html).not.toMatch(/\b26 weeks\b/i);
      expect(html).not.toMatch(/Last (8|12|26) weeks/i);
    }
  });

  it("the chart gives every week its full date and a text summary", async () => {
    const html = await page({ range: "12m" });
    expect(html).toMatch(/aria-label="Week of Nov 15, 2026: \d+ kudos"/);
    expect(html).toMatch(/<title>Week of Nov 9, 2025: \d+ kudos<\/title>/);
    expect(html).toMatch(/<p id="[^"]+" class="visually-hidden">54 weeks, \d+ kudos in all\./);
    expect(html).toMatch(/Kudos shared per week, (<!-- -->)?Nov 9, 2025(<!-- -->)? to (<!-- -->)?Nov 21, 2026/);
  });

  it("no source file in the admin UI still hard-codes weeks ranges", () => {
    const source = readFileSync(path.join(process.cwd(), "src/app/admin/page.tsx"), "utf8");
    expect(source).not.toMatch(/\b26\b/);
    expect(source).not.toContain("weeksCount");
  });
});

describe("CSV export route", () => {
  const get = (query = "") => exportCsv(new Request(`http://localhost/admin/export${query}`));
  const filename = (res: Response) => /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1];

  it("names the file after the range, including for old ?weeks= links", async () => {
    expect(filename(await get("?range=6m"))).toMatch(/^kudos-last-6-months-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(filename(await get("?weeks=26"))).toMatch(/^kudos-last-6-months-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(filename(await get("?weeks=8"))).toMatch(/^kudos-last-3-months-/);
    expect(filename(await get())).toMatch(/^kudos-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it("only exports kudos in the range; no range is everything", async () => {
    const lines = async (query: string) => (await (await get(query)).text()).trim().split("\n").length - 1;
    const all = await lines("");
    const month = await lines("?range=4w");
    expect(all).toBe(ctx.store.kudos.length);
    expect(month).toBeLessThan(all);
    expect(await lines("?range=12m")).toBeGreaterThanOrEqual(await lines("?range=6m"));
  });

  it("is admins only", async () => {
    ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
    expect((await get("?range=6m")).status).toBe(403);
  });
});
