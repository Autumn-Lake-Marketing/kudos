/**
 * Regression: `/kudos balance` showed only "0 points to spend" with no "left to give" line, for
 * someone with no people_giving_settings row and giving on for the company. The giving default
 * was read from points_config(); when that answer didn't carry giving_enabled_default (a
 * points_config() from before the giving-controls migration), `own ?? default` was undefined
 * and giving read as "off" for everyone. The home card shared that path; the form's picker read
 * the settings row, so the two disagreed.
 */
import { describe, expect, it } from "vitest";
import { SupabaseStore } from "@/lib/data/supabase-store";
import type { PointsConfig } from "@/lib/domain/types";
import { effectiveGiving } from "@/lib/points/giving";
import { pointsSnapshot } from "@/lib/points/service";
import { handleInteraction, handleSlashCommand } from "@/lib/slack/handlers";
import { MESSAGE_SHORTCUT_CALLBACK_ID } from "@/lib/slack/ids";
import { setup, slashParams } from "./fixtures";

type Ephemeral = { response_type: string; text: string };

/** What a Phase 2 points_config() returns: no giving columns. */
const PHASE2_CONFIG_ROW = { points_enabled: true, monthly_allowance: 100, point_options: [0, 10, 25, 50], leaderboard_enabled: true };

/** A store whose points_config() answer is missing the giving columns (as the old function returns). */
function withOldPointsConfig() {
  const s = setup();
  const real = s.store.getPointsConfig.bind(s.store);
  s.store.getPointsConfig = async () => {
    const { pointsEnabled, monthlyAllowance, pointOptions, leaderboardEnabled } = await real();
    return { pointsEnabled, monthlyAllowance, pointOptions, leaderboardEnabled } as PointsConfig;
  };
  return s;
}

const send = async (deps: ReturnType<typeof setup>["deps"], text: string) =>
  (await (await handleSlashCommand(deps, slashParams(text))).json()) as Ephemeral;

describe("/kudos balance always shows the giving line when giving is on", () => {
  it("someone with no giving row sees 100 of 100 left to give, even if points_config() lacks the giving columns", async () => {
    const { deps, store } = withOldPointsConfig();
    const body = await send(deps, "balance");
    expect(body.text).toContain("*100 of 100* points left to give this month (resets on ");
    expect(body.text).toContain("to spend");
    expect(store.giving.size).toBe(0);
  });

  it("the home card (pointsSnapshot without Slack's settings) also keeps the allowance", async () => {
    const { deps, store } = withOldPointsConfig();
    await send(deps, "balance");
    const me = store.people.find((p) => p.slackUserId === "U0GIVER")!;
    const snap = await pointsSnapshot(store, me.id, new Date(), "Asia/Hebron");
    expect(snap.giving.canGive).toBe(true);
    expect(snap.allowance).toMatchObject({ allowance: 100, remaining: 100, period: "monthly" });
  });

  it("balance, the form's picker and help agree for someone without a row", async () => {
    const { deps, slack } = withOldPointsConfig();
    expect((await send(deps, "balance")).text).toContain("left to give");
    expect((await send(deps, "help")).text).toContain("+25 thanks!");
    await handleInteraction(deps, {
      type: "message_action",
      callback_id: MESSAGE_SHORTCUT_CALLBACK_ID,
      trigger_id: "t",
      user: { id: "U0GIVER" },
      channel: { id: "C0X" },
      message: { user: "U0ALICE", ts: "1.2" },
    });
    const view = slack.openedViews.at(-1)!.view as { blocks: { block_id?: string; hint?: { text: string } }[] };
    expect(view.blocks.find((b) => b.block_id === "points")?.hint?.text).toMatch(/^You have 100 of 100 points left to give this month\./);
  });

  it("giving still turns off when the company switch or their own row says so", async () => {
    const { deps, store } = setup();
    store.settings.givingEnabledDefault = false;
    expect((await send(deps, "balance")).text).not.toContain("left to give");
    store.settings.givingEnabledDefault = true;
    const me = store.people.find((p) => p.slackUserId === "U0GIVER")!;
    await store.savePersonGiving({ personId: me.id, canGive: false, allowance: null, resetPeriod: null });
    expect((await send(deps, "balance")).text).not.toContain("left to give");
  });

  it("effectiveGiving: a missing default is the documented default (on, monthly), not off", () => {
    const missing = { monthlyAllowance: 100, allowanceResetAt: null } as unknown as Parameters<typeof effectiveGiving>[0];
    expect(effectiveGiving(missing, null)).toMatchObject({ canGive: true, allowance: 100, period: "monthly" });
    expect(effectiveGiving(missing, { personId: "p", canGive: null, allowance: null, resetPeriod: null, manualResetAt: null }).canGive).toBe(true);
  });

  it("SupabaseStore.getPointsConfig maps a points_config() row without the giving columns to giving on, monthly", async () => {
    const db = { rpc: () => ({ single: async () => ({ data: PHASE2_CONFIG_ROW, error: null }) }) };
    const config = await new SupabaseStore(db as never).getPointsConfig();
    expect(config).toMatchObject({ givingEnabledDefault: true, allowancePeriod: "monthly", allowanceResetAt: null, monthlyAllowance: 100 });
  });

  it("SupabaseStore.getPointsConfig keeps an explicit off", async () => {
    const row = { ...PHASE2_CONFIG_ROW, giving_enabled_default: false, allowance_period: "weekly", allowance_reset_at: null };
    const db = { rpc: () => ({ single: async () => ({ data: row, error: null }) }) };
    expect(await new SupabaseStore(db as never).getPointsConfig()).toMatchObject({ givingEnabledDefault: false, allowancePeriod: "weekly" });
  });
});
