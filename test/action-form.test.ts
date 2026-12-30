// @vitest-environment jsdom
import { act, createElement, startTransition, use, useLayoutEffect, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/app/admin/actions";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { balanceOf } from "@/lib/points/math";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  /** What revalidatePath() does: in the browser, Next then refreshes the page. */
  onRevalidate: () => {},
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: new FakeSlackClient() }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => ctx.onRevalidate() }));
vi.mock("next/server", () => ({ after: () => {} }));

const { ActionForm } = await import("@/components/ActionForm");
const { adjustPointsAction } = await import("@/app/admin/points-actions");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A stand-in for Next's app router. After a server action that calls revalidatePath(), Next
 * resolves the action's result and then refreshes the page inside a transition. On Admin > Points
 * that refresh never settled, and because the form's pending state and result were tied to the
 * same transition, the button stayed on "Working…" (and no message showed) although the write
 * had saved. `refreshForever()` reproduces that: a transition that suspends and never finishes.
 */
const router = { refresh: (_p: Promise<void>) => {} };
function Router({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Promise<void> | null>(null);
  useLayoutEffect(() => {
    router.refresh = setPending;
  }, []);
  if (pending) use(pending);
  return children;
}
const refreshForever = () => startTransition(() => router.refresh(new Promise<void>(() => {})));

let container: HTMLDivElement;
let root: Root;

function render(
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>,
  extra: { resetOnSuccess?: boolean; requestKey?: string; confirmText?: string; confirmByField?: { name: string; texts: Record<string, string> } } = {},
  fields: ReactNode[] = [createElement("input", { key: "a", name: "amount", defaultValue: "50" }), createElement("input", { key: "r", name: "reason", defaultValue: "Prize never arrived" })],
) {
  act(() => {
    root.render(createElement(Router, null, createElement(ActionForm, { action, submitLabel: "Record adjustment", ...extra }, ...fields)));
  });
}

const button = () => container.querySelector("button")!;
const status = () => container.querySelector('[role="status"]')?.textContent ?? null;
const field = (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const submit = async () => {
  await act(async () => {
    button().click();
  });
};

beforeEach(() => {
  ctx.onRevalidate = () => {};
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("ActionForm", () => {
  it("returns to idle with the success message even if the page refresh after the action never finishes", async () => {
    const calls: string[] = [];
    render(async (_prev, formData) => {
      calls.push(String(formData.get("amount")));
      refreshForever();
      return { ok: true, message: "Added 50 points." };
    });
    expect(button().textContent).toBe("Record adjustment");
    await submit();
    expect(calls).toEqual(["50"]);
    expect(button().textContent).toBe("Record adjustment");
    expect(button().disabled).toBe(false);
    expect(status()).toBe("Added 50 points.");
    expect(container.querySelector(".result.ok")).not.toBeNull();
  });

  it("shows “Working…” only while the action runs, and ignores a second click meanwhile", async () => {
    let finish: (r: ActionResult) => void = () => {};
    let calls = 0;
    render(
      () =>
        new Promise<ActionResult>((resolve) => {
          calls += 1;
          finish = resolve;
        }),
    );
    await submit();
    expect(button().textContent).toBe("Working…");
    expect(button().disabled).toBe(true);
    await submit();
    expect(calls).toBe(1);
    await act(async () => finish({ ok: false, message: "Couldn't adjust: That would take the balance below zero (0 available)." }));
    expect(button().textContent).toBe("Record adjustment");
    expect(status()).toBe("Couldn't adjust: That would take the balance below zero (0 available).");
    expect(container.querySelector(".result.error")).not.toBeNull();
  });

  it("with confirmText it asks first: Cancel sends nothing, OK sends it once", async () => {
    let calls = 0;
    const answers = [false, true];
    const asked: string[] = [];
    const confirm = vi.spyOn(window, "confirm").mockImplementation((text?: string) => {
      asked.push(String(text));
      return answers.shift() ?? false;
    });
    try {
      render(
        async () => {
          calls += 1;
          return { ok: true, message: "Saved." };
        },
        { confirmText: "Make Maya a super admin?" },
      );
      await submit();
      expect(calls).toBe(0);
      expect(status()).toBeNull();
      await submit();
      expect(calls).toBe(1);
      expect(status()).toBe("Saved.");
      expect(asked).toEqual(["Make Maya a super admin?", "Make Maya a super admin?"]);
    } finally {
      confirm.mockRestore();
    }
  });

  it("with confirmByField it asks the question for the value picked (Cancel sends nothing); the saved value sends without asking", async () => {
    const sent: string[] = [];
    const answers = [false, true];
    const asked: string[] = [];
    const confirm = vi.spyOn(window, "confirm").mockImplementation((text?: string) => {
      asked.push(String(text));
      return answers.shift() ?? false;
    });
    try {
      render(
        async (_prev, formData) => {
          sent.push(String(formData.get("role")));
          return { ok: true, message: "Saved." };
        },
        { confirmByField: { name: "role", texts: { admin: "Make Maya an admin?", super_admin: "Make Maya a super admin?" } } },
        [
          createElement(
            "select",
            { key: "role", name: "role", defaultValue: "member" },
            ...["member", "admin", "super_admin", "constructor"].map((v) => createElement("option", { key: v, value: v }, v)),
          ),
        ],
      );
      const select = () => container.querySelector<HTMLSelectElement>('select[name="role"]')!;
      // The saved value (no text): no question.
      await submit();
      expect(asked).toEqual([]);
      expect(sent).toEqual(["member"]);
      select().value = "super_admin";
      await submit();
      expect(sent).toEqual(["member"]);
      await submit();
      expect(asked).toEqual(["Make Maya a super admin?", "Make Maya a super admin?"]);
      expect(sent).toEqual(["member", "super_admin"]);
      // A value that only looks like a key (inherited from Object) never asks with junk.
      select().value = "constructor";
      await submit();
      expect(asked).toHaveLength(2);
      expect(sent.at(-1)).toBe("constructor");
    } finally {
      confirm.mockRestore();
    }
  });

  it("without confirmText it never asks", async () => {
    const confirm = vi.spyOn(window, "confirm");
    try {
      render(async () => ({ ok: true, message: "Saved." }));
      await submit();
      expect(confirm).not.toHaveBeenCalled();
      expect(status()).toBe("Saved.");
    } finally {
      confirm.mockRestore();
    }
  });

  it("an action that throws comes back to idle with an error instead of hanging", async () => {
    render(async () => {
      throw new Error("network down");
    });
    await submit();
    expect(button().textContent).toBe("Record adjustment");
    expect(status()).toMatch(/^Something went wrong/);
  });

  it("a redirect (Next opening another page, e.g. a new prize) isn't shown as an error", async () => {
    render(async () => {
      throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/admin/prizes/p1?saved=1;307;" });
    });
    await submit();
    expect(status()).toBeNull();
    expect(button().disabled).toBe(false);
  });

  it("keeps what was typed (admins reuse values), unless the form asks to clear on success", async () => {
    render(async () => ({ ok: true, message: "Saved." }));
    field("amount").value = "75";
    await submit();
    expect(field("amount").value).toBe("75");

    act(() => root.unmount());
    root = createRoot(container);
    render(async () => ({ ok: true, message: "Added 75 points." }), { resetOnSuccess: true });
    field("amount").value = "75";
    await submit();
    expect(status()).toBe("Added 75 points.");
    expect(field("amount").value).toBe("50");
    // A failure keeps the fields so it can be fixed and sent again.
    render(async () => ({ ok: false, message: "Add a reason." }), { resetOnSuccess: true });
    field("amount").value = "80";
    await submit();
    expect(field("amount").value).toBe("80");
  });
});

describe("Admin > Points: adding points", () => {
  it("the real adjustment action saves, the button resets and the success message shows, even while the page refresh hangs", async () => {
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
    ctx.user = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
    ctx.onRevalidate = refreshForever;
    const person = ctx.store.people.find((p) => p.isActive && !p.isBot)!;
    const before = balanceOf(ctx.store.ledger, person.id).available;
    render(adjustPointsAction, { resetOnSuccess: true, requestKey: "11111111-2222-4333-8444-555555555555" }, [
      createElement("input", { key: "p", name: "personId", defaultValue: person.id }),
      createElement("input", { key: "a", name: "amount", defaultValue: "50" }),
      createElement("input", { key: "r", name: "reason", defaultValue: "Prize never arrived" }),
    ]);
    await submit();
    expect(balanceOf(ctx.store.ledger, person.id).available).toBe(before + 50);
    expect(button().textContent).toBe("Record adjustment");
    expect(button().disabled).toBe(false);
    expect(status()).toBe("Added 50 points.");
    // Exactly one entry: the form doesn't submit twice.
    expect(ctx.store.ledger.filter((e) => e.kind === "adjust" && e.personId === person.id && e.reason === "Prize never arrived")).toHaveLength(1);
  });
});

describe("F12: ActionForm's one-time key", () => {
  it("sends the key, and makes a new one after a success (a second deliberate adjustment isn't a repeat)", async () => {
    const seen: string[] = [];
    render(
      async (_prev, formData) => {
        seen.push(String(formData.get("requestKey")));
        return { ok: true, message: "Saved." };
      },
      { requestKey: "11111111-2222-4333-8444-555555555555" },
    );
    await submit();
    await submit();
    expect(seen[0]).toBe("11111111-2222-4333-8444-555555555555");
    expect(seen[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[1]).not.toBe(seen[0]);
  });
});
