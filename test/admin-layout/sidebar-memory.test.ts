import { describe, expect, it } from "vitest";
import { requestsBadge } from "@/lib/nav/badge";
import {
  ADMIN_GROUP_IDS,
  afterToggle,
  formatSidebarCookie,
  groupIsOpen,
  parseSidebarCookie,
  SIDEBAR_COOKIE,
  SIDEBAR_COOKIE_MAX_AGE,
  sidebarCookieString,
} from "@/lib/nav/sidebar-memory";

const KEY = "0123456789ab";

describe("the kudos_sidebar cookie (pure)", () => {
  it("parses a valid value for this person: the collapsed ids, in sidebar order", () => {
    expect(parseSidebarCookie(`${KEY}:settings,recognition`, KEY)).toEqual(["recognition", "settings"]);
    expect(parseSidebarCookie(`${KEY}:people,recognition,rewards,reports,settings`, KEY)).toEqual([...ADMIN_GROUP_IDS]);
    expect(parseSidebarCookie(`${KEY}:`, KEY)).toEqual([]);
    expect(parseSidebarCookie(`${KEY}:rewards,rewards`, KEY)).toEqual(["rewards"]);
  });

  it("ignores another person's value (a different key)", () => {
    expect(parseSidebarCookie(`ba9876543210:recognition`, KEY)).toEqual([]);
  });

  it("ignores malformed values and a bad key", () => {
    for (const value of [
      undefined,
      null,
      "",
      "recognition",
      `${KEY}`,
      `${KEY}recognition`,
      `${KEY}:Recognition`,
      `${KEY}:recognition,`,
      `${KEY}:,recognition`,
      `${KEY}:recognition settings`,
      `${KEY}:recognition;settings`,
      `${KEY.toUpperCase()}:recognition`,
      `${KEY}0:recognition`,
      `${KEY}:${"a".repeat(41)}`,
      `${KEY}:${Array.from({ length: 21 }, () => "people").join(",")}`,
      `${KEY}:${"people,".repeat(80)}people`,
      `${KEY}:recognition%2Csettings`,
    ]) {
      expect(parseSidebarCookie(value, KEY), String(value)).toEqual([]);
    }
    for (const key of [null, undefined, "", "short", "avi@example.com", KEY.toUpperCase()]) expect(parseSidebarCookie(`${KEY}:recognition`, key)).toEqual([]);
  });

  it("drops unknown ids (an old group, a typo) and keeps the known ones", () => {
    expect(parseSidebarCookie(`${KEY}:feedback,recognition,templates,settings`, KEY)).toEqual(["recognition", "settings"]);
    expect(parseSidebarCookie(`${KEY}:feedback`, KEY)).toEqual([]);
  });

  it("formats `<key>:<id>,<id>` with known ids only, in sidebar order, once each", () => {
    expect(formatSidebarCookie(KEY, ["settings", "recognition", "settings", "nope"])).toBe(`${KEY}:recognition,settings`);
    expect(formatSidebarCookie(KEY, [])).toBe(`${KEY}:`);
    expect(parseSidebarCookie(formatSidebarCookie(KEY, new Set(["reports", "people"])), KEY)).toEqual(["people", "reports"]);
  });

  it("the document.cookie string: encoded value, path=/, SameSite=Lax, a year, Secure on https", () => {
    expect(SIDEBAR_COOKIE).toBe("kudos_sidebar");
    expect(SIDEBAR_COOKIE_MAX_AGE).toBe(31_536_000);
    expect(sidebarCookieString(KEY, ["rewards", "people"])).toBe(`kudos_sidebar=${KEY}%3Apeople%2Crewards; path=/; max-age=31536000; samesite=lax`);
    expect(sidebarCookieString(KEY, [], { secure: true })).toBe(`kudos_sidebar=${KEY}%3A; path=/; max-age=31536000; samesite=lax; secure`);
    // What the server reads back (its cookie reader decodes the value).
    expect(parseSidebarCookie(decodeURIComponent(`${KEY}%3Apeople%2Crewards`), KEY)).toEqual(["people", "rewards"]);
  });
});

describe("toggling a group", () => {
  const none = new Set<string>();

  it("closing a group collapses it (and writes); opening it again un-collapses it", () => {
    const closed = afterToggle("recognition", false, { collapsed: none, current: null, closedHere: null });
    expect(closed.changed).toBe(true);
    expect([...closed.collapsed]).toEqual(["recognition"]);
    expect(sidebarCookieString(KEY, closed.collapsed)).toContain(`${KEY}%3Arecognition;`);
    const opened = afterToggle("recognition", true, { collapsed: closed.collapsed, current: null, closedHere: null });
    expect(opened.changed).toBe(true);
    expect([...opened.collapsed]).toEqual([]);
  });

  it("a toggle that matches what's drawn (the browser's own event on load) changes nothing", () => {
    expect(afterToggle("people", true, { collapsed: none, current: null, closedHere: null }).changed).toBe(false);
    expect(afterToggle("people", false, { collapsed: new Set(["people"]), current: null, closedHere: null }).changed).toBe(false);
    // The current page's group is drawn open even though it's saved collapsed: its load event isn't a change.
    const forced = { collapsed: new Set(["rewards"]), current: "rewards", closedHere: null };
    expect(groupIsOpen("rewards", forced)).toBe(true);
    const event = afterToggle("rewards", true, forced);
    expect(event.changed).toBe(false);
    expect([...event.collapsed]).toEqual(["rewards"]);
  });

  it("the current page's group can still be closed: it stays collapsed and stays closed on this page", () => {
    const state = { collapsed: none, current: "rewards", closedHere: null };
    const closed = afterToggle("rewards", false, state);
    expect(closed).toMatchObject({ changed: true, closedHere: "rewards" });
    expect([...closed.collapsed]).toEqual(["rewards"]);
    expect(groupIsOpen("rewards", { collapsed: closed.collapsed, current: "rewards", closedHere: closed.closedHere })).toBe(false);
    // Another page in the same group (closedHere cleared by the Sidebar on navigation): shown open again.
    expect(groupIsOpen("rewards", { collapsed: closed.collapsed, current: "rewards", closedHere: null })).toBe(true);
  });

  it("groupIsOpen: open unless collapsed; the current group open unless closed on this page", () => {
    const collapsed = new Set(["people", "settings"]);
    expect(groupIsOpen("people", { collapsed, current: null, closedHere: null })).toBe(false);
    expect(groupIsOpen("reports", { collapsed, current: null, closedHere: null })).toBe(true);
    expect(groupIsOpen("settings", { collapsed, current: "settings", closedHere: null })).toBe(true);
    expect(groupIsOpen("settings", { collapsed, current: "settings", closedHere: "settings" })).toBe(false);
  });
});

describe("the Requests badge", () => {
  it("is hidden at 0 or unknown; the number up to 99, then 99+; words for screen readers", () => {
    for (const n of [0, -1, null, undefined, Number.NaN]) expect(requestsBadge(n)).toBeNull();
    expect(requestsBadge(1)).toEqual({ text: "1", label: "1 request needs action" });
    expect(requestsBadge(3)).toEqual({ text: "3", label: "3 requests need action" });
    expect(requestsBadge(99)).toEqual({ text: "99", label: "99 requests need action" });
    expect(requestsBadge(100)).toEqual({ text: "99+", label: "100 requests need action" });
    expect(requestsBadge(1234)).toEqual({ text: "99+", label: "1,234 requests need action" });
  });
});
