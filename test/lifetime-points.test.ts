import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PointsCards } from "@/components/shop/PointsCards";
import type { LedgerEntry } from "@/lib/domain/types";
import { balanceOf, lifetimeReceived } from "@/lib/points/math";
import { pointsSnapshot } from "@/lib/points/service";
import { handleSlashCommand } from "@/lib/slack/handlers";
import { setup, slashParams } from "./slack/fixtures";

let n = 0;
const entry = (kind: LedgerEntry["kind"], personId: string, amount: number, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: `e${++n}`,
  kind,
  personId,
  amount,
  giverId: null,
  kudosId: null,
  redemptionId: null,
  reason: null,
  createdBy: null,
  createdAt: new Date("2026-11-05T10:00:00Z"),
  ...extra,
});

describe("points received all time", () => {
  it("counts kudos points and admin additions; spending, holds and deductions don't lower it", () => {
    const ledger = [
      entry("give", "ana", 25, { giverId: "gil" }),
      entry("give", "ana", 50, { giverId: "cy" }),
      entry("adjust", "ana", 100, { reason: "Welcome bonus" }),
      entry("adjust", "ana", -30, { reason: "Duplicate kudos" }),
      entry("hold", "ana", 80, { redemptionId: "r1" }),
      entry("spend", "ana", 80, { redemptionId: "r1" }),
      entry("give", "cy", 10, { giverId: "ana" }),
    ];
    expect(lifetimeReceived(ledger, "ana")).toBe(175);
    expect(lifetimeReceived(ledger, "cy")).toBe(10);
    expect(lifetimeReceived(ledger, "nobody")).toBe(0);
    // Unlike what's left to spend.
    expect(balanceOf(ledger, "ana").available).toBe(65);
  });

  it("/kudos balance shows it", async () => {
    const { deps, store } = setup();
    const send = async (text: string, user = "U0GIVER") => ((await (await handleSlashCommand(deps, slashParams(text, user))).json()) as { text: string }).text;
    expect(await send("balance")).toContain("• *0 points* received all time");
    await send("<@U0ALICE> +25 great demo");
    const alice = store.people.find((p) => p.slackUserId === "U0ALICE")!;
    await store.adjustPoints({ personId: alice.id, amount: 40, reason: "Welcome bonus", actor: "admin@example.com" });
    await store.adjustPoints({ personId: alice.id, amount: -15, reason: "Fix", actor: "admin@example.com" });
    const text = await send("balance", "U0ALICE");
    expect(text).toContain("• *65 points* received all time :tada:");
    expect(text).toContain("*50 points* to spend");
    // The giving line is still there.
    expect(text).toContain("points left to give this month");
  });

  it("the home points card shows it next to the balance", async () => {
    const { deps, store } = setup();
    await handleSlashCommand(deps, slashParams("<@U0ALICE> +25 great demo"));
    const alice = store.people.find((p) => p.slackUserId === "U0ALICE")!;
    const snap = await pointsSnapshot(store, alice.id, new Date(), "Asia/Hebron");
    expect(snap.received).toBe(25);
    const html = renderToStaticMarkup(PointsCards({ balance: snap.balance, allowance: snap.allowance, received: snap.received }));
    expect(html).toContain("<strong>25</strong> points received all time");
    expect(renderToStaticMarkup(PointsCards({ balance: snap.balance, allowance: snap.allowance }))).not.toContain("received all time");
  });
});
