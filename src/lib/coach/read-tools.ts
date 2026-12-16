/**
 * What the Kudos Coach read tools answer (/api/mcp). Each loads through the store it's given (the
 * service role, after the bot token check) and builds a plain JSON object. Points only: never a
 * dollar value, a cost, a gift card code, an email or a Slack id. Birthdays are a month and a day
 * only; anyone who turned off their birthday or work anniversary post is left out of those lists.
 * People's own words (a kudos message, a name) are passed through as data, never as instructions.
 */
import { awardWindow, isCountedPerson, usedInWindow } from "@/lib/awards/rules";
import { upcomingCelebrations } from "@/lib/celebrations/upcoming";
import type { KudosStore } from "@/lib/data/store";
import type { CuratedGif, Kudos, Person } from "@/lib/domain/types";
import { MONTH_NAMES } from "@/lib/celebrations/prefs";
import { curatedCandidates } from "@/lib/gifs/curated";
import type { GifEnv } from "@/lib/gifs/types";
import { isoOf, upcomingSpecialDates } from "@/lib/dates/special";
import { allowanceWindow, countedGiving, effectiveGiving } from "@/lib/points/giving";
import { allowanceSummary } from "@/lib/points/math";
import { mrkdwnToPlainText } from "@/lib/slack/mrkdwn";
import { addDays, startOfZonedDay, toIsoDate, zonedDate, type CalendarDate } from "@/lib/time/zoned";
import { LAST_KUDOS_LOOKBACK_DAYS, MAX_LIST, TOP_PEOPLE } from "./limits";

export interface ToolContext {
  store: KudosStore;
  now: Date;
  timeZone: string;
  /** The site and Storage hosts (curated GIF URLs are made absolute and checked against the allowlist). */
  env: GifEnv;
}

/** Above this many givers on a manual period that was never reset, every give is read once instead. */
const MAX_OWN_GIVE_READS = 10;
/** A kudos message in tool output is cut to this many characters. */
const MAX_MESSAGE = 500;

export function nameOf(p: Pick<Person, "displayName" | "realName"> | null | undefined): string {
  return p?.realName?.trim() || p?.displayName?.trim() || "Someone";
}

const clipText = (text: string, max: number) => {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
};

/** The local window of the last `days` days, today included. */
function windowOf(ctx: ToolContext, days: number) {
  const today = zonedDate(ctx.now, ctx.timeZone);
  const first = addDays(today, -(days - 1));
  return { today, first, from: startOfZonedDay(first, ctx.timeZone), label: { from: toIsoDate(first), to: toIsoDate(today), days, time_zone: ctx.timeZone } };
}

function capped<T>(items: T[], max = MAX_LIST): { items: T[]; truncated: boolean } {
  return { items: items.slice(0, max), truncated: items.length > max };
}

// ---------------------------------------------------------------------------
// kudos_recent_activity
// ---------------------------------------------------------------------------

export async function recentActivity(ctx: ToolContext, args: { days: number; limit: number }) {
  const w = windowOf(ctx, args.days);
  const [kudos, people, groups, types, config] = await Promise.all([
    ctx.store.listKudos({ from: w.from, to: new Date(ctx.now.getTime() + 1) }),
    ctx.store.listPeople(),
    ctx.store.listGroups(),
    ctx.store.listKudosTypes({ includeInactive: true }),
    ctx.store.getPointsConfig(),
  ]);
  const gives = config.pointsEnabled ? await ctx.store.listLedger({ kinds: ["give"], from: w.from }) : [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const bySlack = new Map(people.flatMap((p) => (p.slackUserId ? [[p.slackUserId, p] as const] : [])));
  const typeTitle = new Map(types.map((t) => [t.id, t.title]));
  const person = (id: string) => ({ person_id: id, name: nameOf(byId.get(id)) });

  const given = new Map<string, number>();
  const received = new Map<string, number>();
  const byType = new Map<string, number>();
  for (const k of kudos) {
    given.set(k.giverId, (given.get(k.giverId) ?? 0) + 1);
    for (const r of new Set(k.recipientIds)) received.set(r, (received.get(r) ?? 0) + 1);
    const type = k.typeId ? (typeTitle.get(k.typeId) ?? "Other") : "No type";
    byType.set(type, (byType.get(type) ?? 0) + 1);
  }
  const top = (m: Map<string, number>) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1] || nameOf(byId.get(a[0])).localeCompare(nameOf(byId.get(b[0]))))
      .slice(0, TOP_PEOPLE)
      .map(([id, count]) => ({ ...person(id), count }));
  const byGroup = groups
    .map((g) => {
      const members = new Set(g.memberIds);
      return {
        group_id: g.id,
        group: g.name,
        members: g.memberIds.length,
        given: kudos.filter((k) => members.has(k.giverId)).length,
        received: kudos.filter((k) => k.recipientIds.some((r) => members.has(r))).length,
      };
    })
    .sort((a, b) => b.given + b.received - (a.given + a.received) || a.group.localeCompare(b.group));
  const recent = kudos
    .slice()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, args.limit)
    .map((k: Kudos) => ({
      kudos_id: k.id,
      date: k.createdAt.toISOString(),
      giver: person(k.giverId),
      receivers: [...new Set(k.recipientIds)].map(person),
      type: k.typeId ? (typeTitle.get(k.typeId) ?? null) : null,
      message: clipText(mrkdwnToPlainText(k.message, bySlack), MAX_MESSAGE),
    }));
  const groupList = capped(byGroup);
  return {
    window: w.label,
    totals: {
      kudos: kudos.length,
      recognitions: kudos.reduce((n, k) => n + new Set(k.recipientIds).size, 0),
      givers: given.size,
      receivers: received.size,
      ...(config.pointsEnabled ? { points_given: gives.reduce((n, e) => n + e.amount, 0) } : {}),
    },
    points_enabled: config.pointsEnabled,
    by_type: [...byType.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([type, count]) => ({ type, count })),
    by_group: groupList.items,
    by_group_truncated: groupList.truncated,
    top_givers: top(given),
    top_receivers: top(received),
    recent,
  };
}

// ---------------------------------------------------------------------------
// kudos_quiet_people / kudos_quiet_teams
// ---------------------------------------------------------------------------

/** The last day (local) each person gave or received kudos, from the lookback window. */
async function lastKudosByPerson(ctx: ToolContext): Promise<Map<string, Date>> {
  const since = new Date(ctx.now.getTime() - LAST_KUDOS_LOOKBACK_DAYS * 86_400_000);
  const kudos = await ctx.store.listKudos({ from: since });
  const last = new Map<string, Date>();
  const touch = (id: string, at: Date) => {
    const was = last.get(id);
    if (!was || at > was) last.set(id, at);
  };
  for (const k of kudos) {
    touch(k.giverId, k.createdAt);
    for (const r of k.recipientIds) touch(r, k.createdAt);
  }
  return last;
}

const localDay = (ctx: ToolContext, at: Date | undefined | null) => (at ? toIsoDate(zonedDate(at, ctx.timeZone)) : null);

export async function quietPeople(ctx: ToolContext, args: { days: number }) {
  const w = windowOf(ctx, args.days);
  const [people, groups, last] = await Promise.all([ctx.store.listPeople(), ctx.store.listGroups(), lastKudosByPerson(ctx)]);
  const counted = people.filter((p) => isCountedPerson(p));
  const groupNames = new Map<string, string[]>();
  for (const g of groups) for (const id of g.memberIds) groupNames.set(id, [...(groupNames.get(id) ?? []), g.name]);
  const quiet = counted
    .filter((p) => !(last.get(p.id) && last.get(p.id)! >= w.from))
    .map((p) => ({ person_id: p.id, name: nameOf(p), groups: (groupNames.get(p.id) ?? []).sort(), last_kudos_on: localDay(ctx, last.get(p.id)) }))
    .sort((a, b) => (a.last_kudos_on ?? "").localeCompare(b.last_kudos_on ?? "") || a.name.localeCompare(b.name));
  const list = capped(quiet);
  return {
    window: w.label,
    teammates: counted.length,
    quiet_count: quiet.length,
    quiet_people: list.items,
    truncated: list.truncated,
    last_kudos_lookback_days: LAST_KUDOS_LOOKBACK_DAYS,
  };
}

export async function quietTeams(ctx: ToolContext, args: { days: number }) {
  const w = windowOf(ctx, args.days);
  const [people, groups, last] = await Promise.all([ctx.store.listPeople(), ctx.store.listGroups(), lastKudosByPerson(ctx)]);
  const counted = new Set(people.filter((p) => isCountedPerson(p)).map((p) => p.id));
  const teams = groups
    .map((g) => {
      const members = g.memberIds.filter((id) => counted.has(id));
      const latest = members.reduce<Date | null>((m, id) => {
        const at = last.get(id);
        return at && (!m || at > m) ? at : m;
      }, null);
      return { group_id: g.id, group: g.name, members: members.length, latest };
    })
    .filter((g) => g.members > 0);
  const quiet = teams
    .filter((g) => !(g.latest && g.latest >= w.from))
    .map((g) => ({ group_id: g.group_id, group: g.group, members: g.members, last_kudos_on: localDay(ctx, g.latest) }))
    .sort((a, b) => (a.last_kudos_on ?? "").localeCompare(b.last_kudos_on ?? "") || a.group.localeCompare(b.group));
  const list = capped(quiet);
  return {
    window: w.label,
    teams: teams.length,
    quiet_count: quiet.length,
    quiet_teams: list.items,
    truncated: list.truncated,
    last_kudos_lookback_days: LAST_KUDOS_LOOKBACK_DAYS,
  };
}

// ---------------------------------------------------------------------------
// kudos_point_budget
// ---------------------------------------------------------------------------

const resetDay = (d: CalendarDate | null) => (d ? toIsoDate(d) : null);

export async function pointBudget(ctx: ToolContext, args: { groupId: string | null }) {
  const settings = await ctx.store.getSettings();
  if (!settings.pointsEnabled) return { points_enabled: false };
  const [people, overrides, groups, awards] = await Promise.all([
    ctx.store.listPeople(),
    ctx.store.listPersonGiving(),
    args.groupId ? ctx.store.listGroups() : Promise.resolve([]),
    ctx.store.listAwards(),
  ]);
  const group = args.groupId ? groups.find((g) => g.id === args.groupId) : null;
  if (args.groupId && !group) return { error: "No group with that id." };
  const own = new Map(overrides.map((o) => [o.personId, o]));
  const counted = people.filter((p) => isCountedPerson(p) && (!group || group.memberIds.includes(p.id)));
  const giving = new Map(counted.map((p) => [p.id, effectiveGiving(settings, countedGiving(p, own.get(p.id)))]));
  // Gives inside each person's current window (the same bounded reads as Admin > Points).
  const windows = counted.flatMap((p) => {
    const g = giving.get(p.id)!;
    return g.canGive && !g.unlimited ? [{ id: p.id, start: allowanceWindow(ctx.now, ctx.timeZone, g.period, g.resetAt).start }] : [];
  });
  const since = windows.reduce<Date | undefined>((a, x) => (x.start && (!a || x.start < a) ? x.start : a), undefined);
  const unbounded = windows.filter((x) => !x.start).map((x) => x.id);
  const readAll = unbounded.length > MAX_OWN_GIVE_READS;
  const [windowed, ownGives] = await Promise.all([
    readAll ? ctx.store.listLedger({ kinds: ["give"] }) : since ? ctx.store.listLedger({ kinds: ["give"], from: since }) : Promise.resolve([]),
    readAll ? Promise.resolve([]) : Promise.all(unbounded.map((giverId) => ctx.store.listLedger({ giverId, kinds: ["give"] }))),
  ]);
  const gives = [...new Map([...windowed, ...ownGives.flat()].map((e) => [e.id, e])).values()];
  const rows = counted.map((p) => {
    const g = giving.get(p.id)!;
    if (!g.canGive) return { person_id: p.id, name: nameOf(p), can_give: false, unlimited: false, allowance: null, used: null, left: null, period: g.period, resets_on: null };
    if (g.unlimited) return { person_id: p.id, name: nameOf(p), can_give: true, unlimited: true, allowance: null, used: null, left: null, period: null, resets_on: null };
    const a = allowanceSummary(gives, p.id, g, ctx.now, ctx.timeZone);
    return { person_id: p.id, name: nameOf(p), can_give: true, unlimited: false, allowance: a.allowance, used: a.used, left: a.remaining, period: a.period, resets_on: resetDay(a.resetsOn) };
  });
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const limited = rows.filter((r) => r.can_give && !r.unlimited);
  const list = capped(rows);

  const active = awards.filter((a) => a.active && a.archivedAt === null);
  const awardWindows = new Map(active.map((a) => [a.id, awardWindow(ctx.now, ctx.timeZone, a.period, a.budgetResetAt)]));
  const earliest = [...awardWindows.values()].reduce<Date | null>((m, x) => (x.start === null ? null : m === null ? null : x.start < m ? x.start : m), ctx.now);
  const grants = active.length ? await ctx.store.listAwardGrants({ awardIds: active.map((a) => a.id), ...(earliest ? { from: earliest } : {}) }) : [];
  const spotAwards = active
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((a) => {
      const aw = awardWindows.get(a.id)!;
      const used = usedInWindow(grants.filter((g) => g.awardId === a.id), aw);
      return {
        award_id: a.id,
        name: a.name,
        points_each: a.points,
        period: a.period,
        budget: a.budgetCount,
        used,
        left: a.budgetCount === null ? null : Math.max(0, a.budgetCount - used),
        resets_on: resetDay(aw.resetsOn),
      };
    });

  return {
    points_enabled: true,
    giving_mode: settings.givingMode,
    ...(group ? { group: { group_id: group.id, group: group.name } } : {}),
    company: {
      people_who_can_give: rows.filter((r) => r.can_give).length,
      unlimited_givers: rows.filter((r) => r.unlimited).length,
      allowance: limited.reduce((n, r) => n + (r.allowance ?? 0), 0),
      used: limited.reduce((n, r) => n + (r.used ?? 0), 0),
      left: limited.reduce((n, r) => n + (r.left ?? 0), 0),
    },
    people: list.items,
    truncated: list.truncated,
    spot_awards: spotAwards,
  };
}

// ---------------------------------------------------------------------------
// kudos_upcoming_dates
// ---------------------------------------------------------------------------

export async function upcomingDates(ctx: ToolContext, args: { days: number }) {
  const today = zonedDate(ctx.now, ctx.timeZone);
  const [saved, dates, people, prefs] = await Promise.all([
    ctx.store.listSpecialDates(),
    ctx.store.listCelebrations(),
    ctx.store.listPeople(),
    ctx.store.listCelebrationPrefs(),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const special = upcomingSpecialDates({ today, days: args.days, saved }).map((d) => ({
    date: isoOf(d.date),
    in_days: d.inDays,
    name: d.name,
    built_in: d.builtin,
    repeats_yearly: d.recurringYearly,
    note: d.note,
  }));
  // Opt-outs respected: someone who turned off their post isn't listed at all.
  const celebrations = upcomingCelebrations({ today, days: args.days, dates, people, prefs }).filter((c) => c.posted);
  const inDays = (d: CalendarDate) => Math.round((Date.UTC(d.year, d.month - 1, d.day) - Date.UTC(today.year, today.month - 1, today.day)) / 86_400_000);
  const birthdays = celebrations
    .filter((c) => c.kind === "birthday")
    // Month and day only: never a year or an age.
    .map((c) => ({ person_id: c.personId, name: nameOf(byId.get(c.personId)), month: c.date.month, day: c.date.day, label: `${MONTH_NAMES[c.date.month - 1]} ${c.date.day}`, in_days: inDays(c.date) }));
  const anniversaries = celebrations
    .filter((c) => c.kind === "work_anniversary")
    .map((c) => ({ person_id: c.personId, name: nameOf(byId.get(c.personId)), date: toIsoDate(c.date), in_days: inDays(c.date), years: c.years }));
  const b = capped(birthdays);
  const a = capped(anniversaries);
  return {
    window: { from: toIsoDate(today), to: toIsoDate(addDays(today, args.days - 1)), days: args.days, time_zone: ctx.timeZone },
    special_dates: special,
    birthdays: b.items,
    work_anniversaries: a.items,
    truncated: b.truncated || a.truncated,
  };
}

// ---------------------------------------------------------------------------
// kudos_curated_gifs
// ---------------------------------------------------------------------------

export async function curatedGifs(ctx: ToolContext) {
  const types = await ctx.store.listKudosTypes();
  const urlOf = (g: CuratedGif) => ctx.store.curatedGifUrl(g);
  const shape = (gifs: CuratedGif[]) => curatedCandidates(gifs, urlOf, ctx.env).map((g) => ({ gif_id: g.id, url: g.url, alt: g.alt ?? "GIF" }));
  const [perType, pool] = await Promise.all([
    Promise.all(types.filter((t) => t.isActive).map(async (t) => ({ type: t, gifs: shape(await ctx.store.listCuratedGifs({ kind: "type", typeId: t.id })) }))),
    ctx.store.listCuratedGifs({ kind: "announcement" }),
  ]);
  return {
    kudos_types: perType.map(({ type, gifs }) => ({ type_id: type.id, title: type.title, emoji: type.emoji, gifs })),
    announcement_gifs: shape(pool),
  };
}

/** One curated GIF a draft may use (an absolute, allowlisted URL), with where it's from. */
export interface CuratedGifOption {
  id: string;
  url: string;
  alt: string;
  /** "Announcements", or the kudos type's title. */
  from: string;
}

/** Every curated GIF a draft may use: the announcement pool, then each active type's. */
export async function curatedGifOptions(ctx: Pick<ToolContext, "store" | "env">): Promise<CuratedGifOption[]> {
  const types = (await ctx.store.listKudosTypes()).filter((t) => t.isActive);
  const lists = await Promise.all([
    ctx.store.listCuratedGifs({ kind: "announcement" }).then((gifs) => ({ from: "Announcements", gifs })),
    ...types.map((t) => ctx.store.listCuratedGifs({ kind: "type", typeId: t.id }).then((gifs) => ({ from: t.title, gifs }))),
  ]);
  return lists.flatMap(({ from, gifs }) =>
    curatedCandidates(gifs, (x) => ctx.store.curatedGifUrl(x), ctx.env).flatMap((g) => (g.id ? [{ id: g.id, url: g.url, alt: g.alt ?? "GIF", from }] : [])),
  );
}

/** The same, by id. */
export async function curatedGifIndex(ctx: Pick<ToolContext, "store" | "env">): Promise<Map<string, { url: string; alt: string }>> {
  return new Map((await curatedGifOptions(ctx)).map((g) => [g.id, { url: g.url, alt: g.alt }]));
}
