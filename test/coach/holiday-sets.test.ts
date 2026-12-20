import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { lagBaomer, purim, sheminiAtzeret, shavuot, sukkot, tishaBav, tuBishvat, yomHaatzmaut, yomHashoah, yomHazikaron } from "@/lib/dates/hebrew";
import { BUILTIN_DATES, DEFAULT_HOLIDAY_SETS, everySpecialDate, HOLIDAY_SET_LABELS, HOLIDAY_SETS, normalizeHolidaySets, upcomingSpecialDates } from "@/lib/dates/special";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { BuiltinDateKey, KudosRole, Person, SpecialDate } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { toIsoDate, type CalendarDate } from "@/lib/time/zoned";
import { renderHtml } from "../render";

// Holiday sets (Avi, Dec 20, 2026): built-ins come in three sets (Secular / US, Jewish, Christian /
// other religious); Jewish and Secular are on by default, other religious holidays off. A built-in
// counts only while its set is on and it isn't hidden; custom dates always count. The Jewish set
// gained the main holidays it was missing, from the tested Hebrew calendar arithmetic.

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient | null,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getCoachStore: () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-kudos-path": "/admin/special-dates" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/special-dates",
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: SpecialDatesPage } = await import("@/app/admin/special-dates/page");
const dateActions = await import("@/app/admin/special-dates/actions");

const iso = (d: CalendarDate) => toIsoDate(d);
const setOf = (key: BuiltinDateKey) => BUILTIN_DATES.find((d) => d.key === key)!.set;
const hiddenRow = (key: BuiltinDateKey): SpecialDate => ({
  id: `h-${key}`,
  name: key,
  month: null,
  day: null,
  year: null,
  recurringYearly: true,
  note: null,
  builtinKey: key,
  hidden: true,
  createdBy: "a@example.com",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
});
const custom: SpecialDate = { ...hiddenRow("halloween"), id: "c1", name: "Founders' day", month: 1, day: 10, builtinKey: null, hidden: false };

describe("the sets", () => {
  it("group the built-ins as Avi asked: Secular / US, Jewish, Christian / other religious", () => {
    const keys = (set: string) => BUILTIN_DATES.filter((d) => d.set === set).map((d) => d.key).sort();
    expect(keys("secular")).toEqual(["halloween", "independence_day", "labor_day", "memorial_day", "new_years_day", "new_years_eve", "thanksgiving", "valentines_day"]);
    expect(keys("jewish")).toEqual(
      ["hanukkah", "lag_baomer", "passover", "purim", "rosh_hashanah", "shavuot", "shemini_atzeret", "sukkot", "tisha_bav", "tu_bishvat", "yom_haatzmaut", "yom_hashoah", "yom_hazikaron", "yom_kippur"].sort(),
    );
    expect(keys("other_religious")).toEqual(["christmas_day", "christmas_eve", "st_patricks_day"]);
    expect(BUILTIN_DATES).toHaveLength(25);
    expect(HOLIDAY_SET_LABELS).toEqual({ secular: "Secular / US holidays", jewish: "Jewish holidays", other_religious: "Christian / other religious holidays" });
  });

  it("default to Jewish + Secular on, other religious off (MemoryStore, like the column's default)", async () => {
    expect(DEFAULT_HOLIDAY_SETS).toEqual(["secular", "jewish"]);
    expect((await MemoryStore.fromFakeData(buildFakeData(), new Date()).getSettings()).holidaySets).toEqual(["secular", "jewish"]);
  });

  it("normalizeHolidaySets keeps the known sets once, in order", () => {
    expect(normalizeHolidaySets(["other_religious", "secular", "secular", "christmas", 3])).toEqual(["secular", "other_religious"]);
    expect(normalizeHolidaySets(null)).toEqual([]);
    expect(normalizeHolidaySets("secular")).toEqual([]);
  });
});

describe("upcomingSpecialDates() follows the sets", () => {
  const today = { year: 2026, month: 12, day: 16 };

  it("defaults: no Christmas or St. Patrick's Day; secular and Jewish ones; custom dates always", () => {
    const names = upcomingSpecialDates({ today, days: 366, saved: [custom], sets: DEFAULT_HOLIDAY_SETS }).map((d) => d.name);
    expect(names).not.toContain("Christmas Day");
    expect(names).not.toContain("Christmas Eve");
    expect(names).not.toContain("St. Patrick's Day");
    for (const n of ["New Year's Eve", "Thanksgiving", "Passover (first day)", "Rosh Hashanah", "Tu BiShvat", "Shavuot", "Founders' day"]) expect(names).toContain(n);
  });

  it("a hidden built-in stays out while its set is on; a set that's off leaves out its built-ins, hidden or not; no sets = custom dates only", () => {
    const saved = [custom, hiddenRow("new_years_eve"), hiddenRow("christmas_day")];
    const on = upcomingSpecialDates({ today, days: 30, saved, sets: HOLIDAY_SETS }).map((d) => d.name);
    expect(on).toEqual(["Christmas Eve", "New Year's Day", "Founders' day"]);
    expect(upcomingSpecialDates({ today, days: 30, saved, sets: ["jewish"] }).map((d) => d.name)).toEqual(["Founders' day"]);
    expect(upcomingSpecialDates({ today, days: 366, saved, sets: [] }).map((d) => d.name)).toEqual(["Founders' day"]);
    // includeHidden shows hidden ones, but still only from sets that are on.
    expect(upcomingSpecialDates({ today, days: 30, saved, sets: ["secular"], includeHidden: true }).map((d) => d.name)).toContain("New Year's Eve");
    expect(upcomingSpecialDates({ today, days: 30, saved, sets: ["secular"], includeHidden: true }).map((d) => d.name)).not.toContain("Christmas Day");
  });

  it("each entry says its set; the admin page's list keeps every built-in (so it can say a set is off)", () => {
    const every = everySpecialDate({ today, saved: [custom] });
    expect(every.filter((d) => d.builtin)).toHaveLength(BUILTIN_DATES.length);
    for (const d of every) expect(d.holidaySet).toBe(d.builtinKey ? setOf(d.builtinKey) : null);
  });
});

describe("the Jewish holidays added to the built-ins", () => {
  const table = (year: number) => ({
    tu_bishvat: iso(tuBishvat(year)),
    purim: iso(purim(year)),
    yom_hashoah: iso(yomHashoah(year)),
    yom_hazikaron: iso(yomHazikaron(year)),
    yom_haatzmaut: iso(yomHaatzmaut(year)),
    lag_baomer: iso(lagBaomer(year)),
    shavuot: iso(shavuot(year)),
    tisha_bav: iso(tishaBav(year)),
    sukkot: iso(sukkot(year)),
    shemini_atzeret: iso(sheminiAtzeret(year)),
  });

  it("fall on the published dates for 2026, 2027 and 2028", () => {
    expect(table(2026)).toEqual({
      tu_bishvat: "2026-02-02",
      purim: "2026-03-03",
      yom_hashoah: "2026-04-14",
      yom_hazikaron: "2026-04-21",
      yom_haatzmaut: "2026-04-22",
      lag_baomer: "2026-05-05",
      shavuot: "2026-05-22",
      tisha_bav: "2026-07-23",
      sukkot: "2026-09-26",
      shemini_atzeret: "2026-10-03",
    });
    expect(table(2027)).toEqual({
      tu_bishvat: "2027-01-23",
      purim: "2027-03-23",
      yom_hashoah: "2027-05-04",
      yom_hazikaron: "2027-05-11",
      yom_haatzmaut: "2027-05-12",
      lag_baomer: "2027-05-25",
      shavuot: "2027-06-11",
      tisha_bav: "2027-08-12",
      sukkot: "2027-10-16",
      shemini_atzeret: "2027-10-23",
    });
    // 2028: 27 Nisan is a Sunday (Yom HaShoah moves to Monday) and 5 Iyar a Monday (Yom HaAtzmaut moves to Tuesday).
    expect(table(2028)).toEqual({
      tu_bishvat: "2028-02-12",
      purim: "2028-03-12",
      yom_hashoah: "2028-04-24",
      yom_hazikaron: "2028-05-01",
      yom_haatzmaut: "2028-05-02",
      lag_baomer: "2028-05-14",
      shavuot: "2028-05-31",
      tisha_bav: "2028-08-01",
      sukkot: "2028-10-05",
      shemini_atzeret: "2028-10-12",
    });
  });

  it("Israel's moved days: Yom HaShoah off Friday (2021) and Sunday (2024); Yom HaAtzmaut off Saturday (2021) and Monday (2024); Tisha B'Av off Saturday (2022)", () => {
    expect([iso(yomHashoah(2021)), iso(yomHazikaron(2021)), iso(yomHaatzmaut(2021))]).toEqual(["2021-04-08", "2021-04-14", "2021-04-15"]);
    expect([iso(yomHashoah(2024)), iso(yomHazikaron(2024)), iso(yomHaatzmaut(2024))]).toEqual(["2024-05-06", "2024-05-13", "2024-05-14"]);
    expect(iso(tishaBav(2022))).toBe("2022-08-07");
  });

  it("match the runtime's own Hebrew calendar (Intl / ICU) every year 2000–2080, and keep Israel's weekday rules", () => {
    const hebrew = new Intl.DateTimeFormat("en-u-ca-hebrew", { timeZone: "UTC", month: "long", day: "numeric" });
    const name = (d: CalendarDate) => hebrew.format(new Date(Date.UTC(d.year, d.month - 1, d.day)));
    const weekday = (d: CalendarDate) => new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
    for (let y = 2000; y <= 2080; y++) {
      expect(name(tuBishvat(y)), `${y} Tu BiShvat`).toBe("15 Shevat");
      expect(["14 Adar", "14 Adar II"], `${y} Purim`).toContain(name(purim(y)));
      expect(name(lagBaomer(y)), `${y} Lag BaOmer`).toBe("18 Iyar");
      expect(name(shavuot(y)), `${y} Shavuot`).toBe("6 Sivan");
      expect(name(sukkot(y)), `${y} Sukkot`).toBe("15 Tishri");
      expect(name(sheminiAtzeret(y)), `${y} Shemini Atzeret`).toBe("22 Tishri");
      // Yom HaShoah: 27 Nisan, or the Thursday before / the Monday after; never Friday, Saturday or Sunday.
      expect(["26 Nisan", "27 Nisan", "28 Nisan"], `${y} Yom HaShoah`).toContain(name(yomHashoah(y)));
      expect([5, 6, 0], `${y} Yom HaShoah weekday`).not.toContain(weekday(yomHashoah(y)));
      // Yom HaAtzmaut: 3–6 Iyar, never Friday, Saturday, Sunday or Monday; Yom HaZikaron the day before.
      expect(["3 Iyar", "4 Iyar", "5 Iyar", "6 Iyar"], `${y} Yom HaAtzmaut`).toContain(name(yomHaatzmaut(y)));
      expect([5, 6, 0, 1], `${y} Yom HaAtzmaut weekday`).not.toContain(weekday(yomHaatzmaut(y)));
      expect(Date.UTC(yomHaatzmaut(y).year, yomHaatzmaut(y).month - 1, yomHaatzmaut(y).day) - Date.UTC(yomHazikaron(y).year, yomHazikaron(y).month - 1, yomHazikaron(y).day)).toBe(86_400_000);
      // Tisha B'Av: 9 Av, or Sunday 10 Av when 9 Av is a Saturday.
      const av = name(tishaBav(y));
      expect(["9 Av", "10 Av"], `${y} Tisha B'Av`).toContain(av);
      expect(weekday(tishaBav(y)), `${y} Tisha B'Av weekday`).not.toBe(6);
      if (av === "10 Av") expect(weekday(tishaBav(y))).toBe(0);
    }
  });

  it("each says it starts at sundown the evening before", () => {
    for (const key of ["tu_bishvat", "purim", "yom_hashoah", "yom_hazikaron", "yom_haatzmaut", "lag_baomer", "shavuot", "tisha_bav", "sukkot", "shemini_atzeret"] as BuiltinDateKey[]) {
      expect(BUILTIN_DATES.find((d) => d.key === key)!.note, key).toContain("Starts at sundown the evening before.");
    }
  });
});

describe("Admin > Recognition > Special dates: the holiday set toggles", () => {
  const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true });
  let admin: Person;
  let boss: Person;
  let manager: Person;
  let member: Person;
  const setRole = (p: Person, role: KudosRole) => ctx.store.giving.set(p.id, { personId: p.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role });
  const form = (sets: string[]) => {
    const f = new FormData();
    for (const s of sets) f.append("holidaySets", s);
    return f;
  };
  /** The page's line for a date: its name, pills and buttons. */
  const lineOf = (html: string, name: string) => {
    const at = html.indexOf(`<strong>${name}</strong>`);
    return html.slice(html.lastIndexOf("<li", at), html.indexOf("</li>", at));
  };

  beforeEach(() => {
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
    ctx.slack = new FakeSlackClient();
    const people = ctx.store.people.filter((p) => p.email && p.isActive && !p.isGuest && !p.isBot && !PLACEHOLDER_OWNER_EMAILS.includes(p.email));
    [admin, boss, manager, member] = [people[0]!, people[1]!, people[2]!, people[3]!];
    setRole(admin, "admin");
    setRole(boss, "super_admin");
    setRole(manager, "rewards_manager");
    ctx.user = as(admin.email!);
  });

  it("by default says Secular / US and Jewish are on and Christian / other religious off; their built-ins show as Off (set turned off)", async () => {
    const page = await renderHtml(SpecialDatesPage());
    expect(page).toContain("On: Secular / US holidays and Jewish holidays. Off: Christian / other religious holidays.");
    expect(page).toContain('<input type="checkbox" name="holidaySets" checked="" value="secular"/>');
    expect(page).toContain('<input type="checkbox" name="holidaySets" checked="" value="jewish"/>');
    expect(page).toContain('<input type="checkbox" name="holidaySets" value="other_religious"/>');
    expect(lineOf(page, "Christmas Day")).toContain('<span class="pill">Off (set turned off)</span>');
    expect(lineOf(page, "St. Patrick&#x27;s Day")).toContain("Off (set turned off)");
    expect(lineOf(page, "Hanukkah (first day)")).not.toContain("Off (set turned off)");
    expect(lineOf(page, "Halloween")).not.toContain("Off (set turned off)");
    // Per-date Hide/Show is still there for every built-in.
    expect(lineOf(page, "Halloween")).toContain(">Hide</button>");
  });

  it("admins and super admins save the toggles; they persist (the page after a reload shows them) and change what's off", async () => {
    expect(await dateActions.saveHolidaySetsAction(null, form(["other_religious", "secular"]))).toEqual({ ok: true, message: "Saved. On: Secular / US holidays, Christian / other religious holidays." });
    expect((await ctx.store.getSettings()).holidaySets).toEqual(["secular", "other_religious"]);
    let page = await renderHtml(SpecialDatesPage());
    expect(page).toContain("On: Secular / US holidays and Christian / other religious holidays. Off: Jewish holidays.");
    expect(lineOf(page, "Christmas Day")).not.toContain("Off (set turned off)");
    expect(lineOf(page, "Hanukkah (first day)")).toContain("Off (set turned off)");
    ctx.user = as(boss.email!);
    expect(await dateActions.saveHolidaySetsAction(null, form([]))).toEqual({ ok: true, message: "Saved. Every built-in holiday is off; your own dates still show." });
    page = await renderHtml(SpecialDatesPage());
    expect(page).toContain("Every built-in holiday set is off. Off: Secular / US holidays, Jewish holidays and Christian / other religious holidays.");
    // Unknown values are dropped, never saved.
    expect(await dateActions.saveHolidaySetsAction(null, form(["jewish", "pagan", "jewish"]))).toMatchObject({ ok: true });
    expect((await ctx.store.getSettings()).holidaySets).toEqual(["jewish"]);
  });

  it("a hidden built-in whose set is off shows both; hide and show still work", async () => {
    await ctx.store.updateSettings({ holidaySets: ["jewish"] });
    const hide = new FormData();
    hide.append("key", "halloween");
    hide.append("hidden", "on");
    expect(await dateActions.setBuiltinHiddenAction(null, hide)).toMatchObject({ ok: true });
    const line = lineOf(await renderHtml(SpecialDatesPage()), "Halloween");
    expect(line).toContain('<span class="pill">Built-in</span><span class="pill warn">Hidden</span><span class="pill">Off (set turned off)</span>');
    expect(line).toContain(">Show</button>");
  });

  it("rewards managers and members can't change them (or open the page); nothing is saved", async () => {
    for (const who of [manager, member]) {
      ctx.user = as(who.email!);
      await expect(dateActions.saveHolidaySetsAction(null, form(["other_religious"])), who.displayName).rejects.toThrow(/Admin access required/);
      await expect(SpecialDatesPage(), who.displayName).rejects.toThrow("REDIRECT:/not-allowed?reason=admin");
    }
    expect((await ctx.store.getSettings()).holidaySets).toEqual(["secular", "jewish"]);
  });
});
