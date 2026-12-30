// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminNav, memberNav, requestsNav } from "@/lib/nav/sidebar";

// The client side of the remembered groups: toggling writes the cookie, the current page's group
// shows open, closing it on its page keeps it closed there, and any navigation forgets that.

const nav = vi.hoisted(() => ({ pathname: "/admin/people" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
// Like the real Link, `prefetch` never reaches the <a>.
vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: unknown; prefetch?: boolean }) => createElement("a", { href, ...rest }, children as never),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { Sidebar } = await import("@/components/Sidebar");

const KEY = "0123456789ab";
let root: Root | null = null;
let host: HTMLElement;

const props = (collapsed: string[] = []) => ({ member: [...memberNav(null), ...requestsNav("owner")], admin: adminNav("owner"), collapsed, userKey: KEY, requestCount: 2 });
const open = () => Object.fromEntries([...host.querySelectorAll<HTMLDetailsElement>("details[data-group]")].map((d) => [d.dataset.group!, d.open]));
const cookie = () => decodeURIComponent(document.cookie.split("; ").find((c) => c.startsWith("kudos_sidebar="))?.slice("kudos_sidebar=".length) ?? "");

/** A user's click on a group's summary (the browser toggles the details and fires "toggle"). */
async function click(id: string) {
  const details = host.querySelector<HTMLDetailsElement>(`details[data-group="${id}"]`)!;
  await act(async () => {
    details.open = !details.open;
    details.dispatchEvent(new Event("toggle"));
  });
}
async function render(collapsed: string[] = []) {
  await act(async () => root!.render(createElement(Sidebar, props(collapsed))));
}

beforeEach(() => {
  document.cookie = "kudos_sidebar=; max-age=0; path=/";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  nav.pathname = "/admin/overview";
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
});

describe("the sidebar's groups in the browser", () => {
  it("hydrates the server's HTML as it is (no mismatch), saved groups closed and the current page's group open", async () => {
    nav.pathname = "/admin/rewards/orders";
    const element = createElement(Sidebar, props(["recognition", "rewards"]));
    root!.unmount();
    root = null;
    host.innerHTML = renderToString(element);
    expect(host.querySelector('details[data-group="recognition"]')!.hasAttribute("open")).toBe(false);
    expect(host.querySelector('details[data-group="rewards"]')!.hasAttribute("open")).toBe(true);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let hydrated: Root | null = null;
    await act(async () => {
      hydrated = hydrateRoot(host, element);
    });
    expect(errors).not.toHaveBeenCalled();
    expect(open()).toEqual({ people: true, recognition: false, rewards: true, reports: true, settings: true });
    // The browser's own "toggle" on load for an open <details> changes nothing.
    host.querySelector<HTMLDetailsElement>('details[data-group="rewards"]')!.dispatchEvent(new Event("toggle"));
    expect(cookie()).toBe("");
    await act(async () => (hydrated as unknown as Root).unmount());
    errors.mockRestore();
  });

  it("closing and opening a group writes the cookie (path=/, a year, SameSite=Lax)", async () => {
    const set = vi.spyOn(document, "cookie", "set");
    await render();
    await click("recognition");
    expect(cookie()).toBe(`${KEY}:recognition`);
    expect(set.mock.calls.at(-1)![0]).toBe(`kudos_sidebar=${KEY}%3Arecognition; path=/; max-age=31536000; samesite=lax`);
    await click("settings");
    expect(cookie()).toBe(`${KEY}:recognition,settings`);
    await click("recognition");
    expect(cookie()).toBe(`${KEY}:settings`);
    expect(open()).toMatchObject({ recognition: true, settings: false });
    set.mockRestore();
  });

  it("the current page's group: closed on its page it stays closed there; after navigating away and back it shows open again (still saved collapsed)", async () => {
    nav.pathname = "/admin/people";
    await render();
    expect(open().people).toBe(true);
    await click("people");
    expect(open().people).toBe(false);
    expect(cookie()).toBe(`${KEY}:people`);
    // Away: collapsed (saved), not the current page's group.
    nav.pathname = "/admin/overview";
    await render();
    expect(open().people).toBe(false);
    // Back: the current page's group shows open again, and the saved preference is unchanged.
    nav.pathname = "/admin/people";
    await render();
    expect(open().people).toBe(true);
    expect(cookie()).toBe(`${KEY}:people`);
  });

  it("no user key: works on the page but saves nothing", async () => {
    await act(async () => root!.render(createElement(Sidebar, { ...props(), userKey: null })));
    await click("reports");
    expect(open().reports).toBe(false);
    expect(cookie()).toBe("");
  });
});
