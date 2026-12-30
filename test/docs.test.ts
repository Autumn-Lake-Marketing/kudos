import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

const envExample = new Set(
  read(".env.example")
    .split("\n")
    .map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1])
    .filter((v): v is string => Boolean(v)),
);

describe(".env.example", () => {
  it("has only empty placeholders (no secrets)", () => {
    for (const line of read(".env.example").split("\n")) {
      if (/^[A-Z][A-Z0-9_]*=/.test(line)) expect(line, line).toMatch(/=$/);
    }
  });

  it("lists every env var mentioned in the README", () => {
    const mentioned = new Set(
      [...read("README.md").matchAll(/\b((?:NEXT_PUBLIC|SUPABASE|SLACK|KUDOS)_[A-Z0-9_]+|CRON_SECRET)\b/g)].map((m) => m[1]!),
    );
    expect(mentioned.size).toBeGreaterThanOrEqual(8);
    for (const name of mentioned) expect(envExample.has(name), `${name} is in the README but not .env.example`).toBe(true);
  });

  it("lists every env var the code reads", () => {
    const platform = new Set(["NODE_ENV", "VERCEL"]);
    const used = new Set(
      filesUnder(path.join(root, "src"))
        .filter((f) => !f.endsWith(".test.ts"))
        .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1]!)),
    );
    for (const name of used) {
      if (!platform.has(name)) expect(envExample.has(name), `${name} is used in src/ but not in .env.example`).toBe(true);
    }
  });
});

describe("vercel.json crons", () => {
  const crons = (JSON.parse(read("vercel.json")) as { crons: { path: string; schedule: string }[] }).crons;

  it("schedules the weekly recap, daily celebrations, the daily gift card catalog sync, surveys, challenges, the QR run, the weekly reminder's daily check, the hourly request reminders, the scheduled Coach posts every 5 minutes, the daily price check and the weekly requests digest", () => {
    expect(crons).toEqual([
      { path: "/api/cron/weekly-recap", schedule: "0 6 * * 0" },
      { path: "/api/cron/celebrations", schedule: "0 5 * * *" },
      { path: "/api/cron/tremendous-catalog", schedule: "0 4 * * *" },
      // V1 launch hardening: the daily price and shipping check of the premium gifts' store pages.
      { path: "/api/cron/price-check", schedule: "0 3 * * *" },
      { path: "/api/cron/surveys", schedule: "0 6 * * *" },
      { path: "/api/cron/challenges", schedule: "30 5 * * *" },
      { path: "/api/cron/qr-recognition", schedule: "45 5 * * *" },
      { path: "/api/cron/kudos-reminder", schedule: "0 9 * * *" },
      { path: "/api/cron/request-reminders", schedule: "0 * * * *" },
      // V1 launch hardening: the weekly requests digest (Mondays).
      { path: "/api/cron/requests-digest", schedule: "0 6 * * 1" },
      { path: "/api/cron/coach-scheduled", schedule: "*/5 * * * *" },
    ]);
  });

  it("the Phase 2, Tremendous, giving-controls, admin-polish, round-3 polish, review-fixes, message-templates, super-admins and giving-mode branches never deploy on their own (they need their migrations applied first)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-phase2"]).toBe(false);
    expect(config.git?.deploymentEnabled?.["feat/kudos-tremendous"]).toBe(false);
    expect(config.git?.deploymentEnabled?.["feat/kudos-giving-controls"]).toBe(false);
    expect(config.git?.deploymentEnabled?.["feat/kudos-admin-polish"]).toBe(false);
    expect(config.git?.deploymentEnabled?.["feat/kudos-round3-polish"]).toBe(false);
    expect(config.git?.deploymentEnabled?.["feat/kudos-review-fixes"]).toBe(false);
    expect(config.git?.deploymentEnabled?.["feat/kudos-message-templates"]).toBe(false);
    expect(config.git?.deploymentEnabled?.["feat/kudos-super-admins"]).toBe(false);
    expect(config.git?.deploymentEnabled?.["feat/kudos-giving-mode"]).toBe(false);
  });

  it("the command-menu branch never deploys on its own either", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-cmd-menu"]).toBe(false);
  });

  it("the Slack approvals branch never deploys on its own either", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-slack-approve"]).toBe(false);
  });

  it("the Tremendous catalog sync branch never deploys on its own either", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-tremendous-catalog"]).toBe(false);
  });

  it("surveys are documented for staging: one migration, no new env vars or Slack changes, the anonymity rules, the cron", () => {
    const file = "20261130000100_kudos_surveys.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    const readme = read("README.md");
    for (const heading of ["## Surveys", "### Anonymity rules", "### Points for finishing a survey", "## Turning on surveys for staging (Avi)"]) expect(readme).toContain(heading);
    const section = readme.slice(readme.indexOf("## Turning on surveys for staging (Avi)"));
    for (const words of [file, "No new environment variables", "no Slack app change", "Smoke test"]) expect(section).toContain(words);
    expect(readme).toContain("| Surveys | Daily 06:00 |");
    expect(read("supabase/README.md")).toContain(file);
    for (const words of ["kudos_submit_survey_response()", "kudos_survey_results()", "Ledger kind `reward`", "never log, store or echo answers"]) expect(read("CLAUDE.md")).toContain(words);
  });

  it("the surveys branch never deploys on its own either (its migration is applied by hand first)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-surveys"]).toBe(false);
  });

  it("spot awards and challenges are documented for staging: one migration, no new env vars or Slack changes, the cron", () => {
    const file = "20261130000200_kudos_awards_challenges.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    const readme = read("README.md");
    for (const heading of ["## Spot awards and challenges", "### Spot awards", "### Challenges", "### Groups", "## Turning on spot awards and challenges for staging (Avi)"]) expect(readme).toContain(heading);
    const section = readme.slice(readme.indexOf("## Turning on spot awards and challenges for staging (Avi)"));
    for (const words of [file, "No new environment variables", "no Slack app change", "Smoke test"]) expect(section).toContain(words);
    expect(readme).toContain("| Challenges | Daily 05:30 |");
    expect(read("supabase/README.md")).toContain(file);
    for (const words of ["kudos_give_award()", "kudos_review_challenge_claim()", "kudos-challenge-evidence", "Points off = no points words"]) expect(read("CLAUDE.md")).toContain(words);
  });

  it("QR code recognition is documented for staging: one migration, the new env vars, no Slack app change, the cron", () => {
    const file = "20261130000300_kudos_qr_recognition.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    const readme = read("README.md");
    for (const heading of ["## QR code recognition", "### Branding", "### QR codes", "### Approving notes (QR inbox)", "### Abuse protection", "## Turning on QR code recognition for staging (Avi)"]) expect(readme).toContain(heading);
    const section = readme.slice(readme.indexOf("## Turning on QR code recognition for staging (Avi)"));
    for (const words of [file, "KUDOS_QR_HASH_KEY", "KUDOS_TURNSTILE_SITE_KEY", "KUDOS_TURNSTILE_SECRET_KEY", "No Slack app change", "Smoke test"]) expect(section).toContain(words);
    expect(readme).toContain("| QR codes | Daily 05:45 |");
    expect(read("supabase/README.md")).toContain(file);
    for (const name of ["KUDOS_QR_HASH_KEY", "KUDOS_TURNSTILE_SITE_KEY", "KUDOS_TURNSTILE_SECRET_KEY"]) expect(envExample.has(name), name).toBe(true);
    for (const words of ["resolveQrCode()", "kudos_qr_moderate()", "slackSafe()", "kudos-branding", "never the IP"]) expect(read("CLAUDE.md")).toContain(words);
  });

  it("celebrations, the weekly reminder and the data export are documented for staging: one migration, no env vars, no Slack app change, the cron", () => {
    const file = "20261201000300_kudos_celebrations_export.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    const readme = read("README.md");
    for (const heading of [
      "## Celebrations, the weekly reminder and the data export",
      "### Birthdays and work anniversaries",
      "### Weekly recognition reminder",
      "### Analytics segments",
      "### Downloading the raw data",
      "## Turning on celebrations and the data export for staging (Avi)",
    ]) {
      expect(readme).toContain(heading);
    }
    const section = readme.slice(readme.indexOf("## Turning on celebrations and the data export for staging (Avi)"));
    for (const words of [file, "No new environment variables", "no Slack app change", "Smoke test", "/api/cron/kudos-reminder"]) expect(section).toContain(words);
    expect(readme).toContain("| Weekly reminder | Daily 09:00 |");
    expect(read("supabase/README.md")).toContain(file);
    for (const words of ["kudos_grant_celebration_reward()", "runKudosReminder()", "kudosForSegment()", "neutralizeFormula()", "kudos_log_export()", "resultsLock()"]) expect(read("CLAUDE.md")).toContain(words);
  });

  it("the security pass is documented for staging: one migration, code first, no env vars or Slack change, the re-run note", () => {
    const file = "20261209000100_kudos_security_pass.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    const readme = read("README.md");
    const heading = "## Security pass and foreign key indexes for staging (Avi)";
    expect(readme).toContain(heading);
    const section = readme.slice(readme.indexOf(heading), readme.indexOf("\n## ", readme.indexOf(heading) + heading.length));
    for (const words of [file, "No new environment variables", "no Slack app change", "Code first", "Then the database", "run this one again after it", "Smoke test", "SECURITY-PASS-TODOS.md"]) {
      expect(section, words).toContain(words);
    }
    expect(section.indexOf("Code first")).toBeLessThan(section.indexOf("Then the database"));
    expect(read("supabase/README.md")).toContain(file);
    expect(existsSync(path.join(root, "SECURITY-PASS-TODOS.md"))).toBe(true);
    for (const words of ["kudos_cancel_redemption_for()", "test/db/security-pass.test.ts", "never executable by `public` or `anon`"]) expect(read("CLAUDE.md")).toContain(words);
  });

  it("the celebrations and export branch never deploys on its own either (its migration is applied by hand first)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-celebrations-export"]).toBe(false);
  });

  it("the tab titles branch never deploys on its own either (like every feature branch)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-tab-titles"]).toBe(false);
  });

  it("the 404 title branch never deploys on its own either (like every feature branch)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-404-title"]).toBe(false);
  });

  it("the security pass branch never deploys on its own either (its migration is applied by hand)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-security-pass"]).toBe(false);
  });

  it("the QR recognition branch never deploys on its own either (its migration is applied by hand first)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-qr-recognition"]).toBe(false);
  });

  it("the awards and challenges branch never deploys on its own either (its migration is applied by hand first)", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-awards-challenges"]).toBe(false);
  });

  it("the gift photos build is documented for staging: no migrations, the import, the licensing note, screenshots", () => {
    const readme = read("README.md");
    expect(readme).toContain("## Gift photos, product pages and Rewards sort");
    expect(readme).toContain("## Turning on gift photos for staging (Avi)");
    expect(readme).toContain("**No database migrations, no new environment variables**");
    expect(readme).toContain("**30 gifts and 118 photos**");
    expect(readme).toContain("### Photo licensing");
    for (const shot of ["import-check-folder", "import-done", "admin-gallery", "product-page-desktop", "product-page-mobile", "rewards-sort-group"]) {
      expect(existsSync(path.join(root, "docs", "screenshots", "gift-pages", `${shot}.png`)), shot).toBe(true);
    }
    expect(read("CLAUDE.md")).toContain("MAX_IMAGES_PER_PRIZE");
  });

  it("the gift photos and product pages branch never deploys on its own either", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-gift-pages"]).toBe(false);
  });

  it("the gift card fix is documented for staging: no migrations, no Slack app change, screenshots", () => {
    expect(read("README.md")).toContain("## Gift card editor and `/kudos prizes` fix for staging (Avi)");
    expect(read("README.md")).toContain("No database migrations,\nno Slack app or manifest change");
    for (const shot of ["before-edit-desktop", "after-edit-any-desktop", "after-edit-any-mobile", "after-new-chosen-mobile", "after-edit-fixed-desktop"]) {
      expect(existsSync(path.join(root, "docs", "screenshots", "giftfix", `${shot}.png`)), shot).toBe(true);
    }
    expect(read("CLAUDE.md")).toContain("src/lib/slack/blockkit.ts");
  });

  it("the gift card fix branch never deploys on its own either", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-giftfix"]).toBe(false);
  });

  it("the prize order migration is documented for staging (README, supabase/README.md) and in CLAUDE.md, with no Slack app change", () => {
    const file = "20261122000100_kudos_prize_order.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    const readme = read("README.md");
    const section = readme.slice(readme.indexOf("## Max claim, prize order and admin views for staging (Avi)"));
    expect(section.length).toBeLessThan(readme.length);
    expect(section).toContain(file);
    expect(section).toContain("No Slack app or manifest change, no new");
    expect(readme).toContain("### Prize order");
    expect(read("supabase/README.md")).toContain(file);
    expect(read("CLAUDE.md")).toContain("kudos_reorder_prizes()");
    expect(read("CLAUDE.md")).toContain("maxClaim()");
  });

  it("the roles UI branch never deploys on its own either", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-roles-ui"]).toBe(false);
  });

  it("super give (any amount, the gift card line) is documented: README, staging steps, supabase/README.md, CLAUDE.md", () => {
    const file = "20261123000100_kudos_super_give.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    const readme = read("README.md");
    expect(readme).toContain("### Super admins: any amount");
    const section = readme.slice(readme.indexOf("## Super admins: any amount, for staging (Avi)"));
    expect(section.length).toBeLessThan(readme.length);
    expect(section).toContain(file);
    expect(section).toContain("No Slack app or manifest change");
    expect(section).toContain("no new environment variables");
    expect(read("supabase/README.md")).toContain(file);
    expect(read("CLAUDE.md")).toContain("giftCardValueText()");
    expect(read("CLAUDE.md")).toContain("MAX_POINTS_PER_PERSON");
  });

  it("the super give branch never deploys on its own either", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-super-give"]).toBe(false);
  });

  it("round 1 is documented for staging: the four migrations in order, the manifest change, the bucket, the seed, no new env vars", () => {
    const files = [
      "20261125000100_kudos_premium_gifts.sql",
      "20261125000200_kudos_premium_shelf_seed.sql",
      "20261125000300_kudos_direct_gifts.sql",
      "20261125000400_kudos_types.sql",
    ];
    const readme = read("README.md");
    const section = readme.slice(readme.indexOf("## Turning on round 1 for staging (Avi)"));
    expect(section.length).toBeLessThan(readme.length);
    let last = -1;
    for (const file of files) {
      expect(existsSync(path.join(root, "supabase", "migrations", file)), file).toBe(true);
      expect(section.indexOf(file), file).toBeGreaterThan(last);
      last = section.indexOf(file);
      expect(read("supabase/README.md")).toContain(file);
    }
    for (const words of ["app_home_opened", "kudos-type-images", "the seed step", "No new environment variables"]) expect(section).toContain(words);
    // The kudos types and GIFs build merged "Message templates" and "Kudos types and cards" into one "Kudos types".
    for (const heading of ["### Premium gift shelf", "### Kudos types\n", "### Slack Home tab", "### Admin sidebar"]) expect(readme).toContain(heading);
    // Round 1 files are the last migrations before the gift card catalog column.
    // (The gift card catalog column comes next, then the surveys build's migration, then the awards
    // and challenges build's, then the QR recognition build's, then the celebrations and export
    // build's, then the security pass, then Slack sign-in, then the Rewards store's featured flag, then kudos types and GIFs,
    // then the admin layout, the Coach connector and the scheduled announcements builds'.)
    const all = readdirSync(path.join(root, "supabase", "migrations")).sort();
    expect(all.slice(-files.length - 19, -19)).toEqual(files);
    expect(all.at(-19)).toBe("20261126000100_kudos_gift_card_catalog.sql");
    expect(all.at(-18)).toBe("20261130000100_kudos_surveys.sql");
    expect(all.at(-17)).toBe("20261130000200_kudos_awards_challenges.sql");
    expect(all.at(-16)).toBe("20261130000300_kudos_qr_recognition.sql");
    expect(all.at(-15)).toBe("20261201000300_kudos_celebrations_export.sql");
    expect(all.at(-14)).toBe("20261209000100_kudos_security_pass.sql");
    expect(all.at(-13)).toBe("20261213000100_kudos_slack_signin.sql");
    expect(all.at(-12)).toBe("20261215000100_kudos_rewards_featured.sql");
    expect(all.at(-11)).toBe("20261216000100_kudos_types_messages_gifs.sql");
    // Then the admin layout build's (the Rewards manager role, request notifications).
    expect(all.at(-10)).toBe("20261217000100_kudos_rewards_manager.sql");
    // Then the Kudos Coach connector build's.
    expect(all.at(-9)).toBe("20261218000100_kudos_coach_connector.sql");
    // Then the scheduled announcements and holiday sets build's.
    expect(all.at(-8)).toBe("20261220000100_kudos_scheduled_announcements.sql");
    // V1 launch hardening.
    expect(all.at(-7)).toBe("20261221000100_kudos_v1_launch_hardening.sql");
    // Then order tracking and delivery details.
    expect(all.at(-6)).toBe("20261228000100_kudos_order_tracking.sql");
    // Then the store upgrade build's two (product types, more starter shelf gifts).
    expect(all.at(-5)).toBe("20261229000100_kudos_product_types.sql");
    expect(all.at(-4)).toBe("20261229000200_kudos_starter_shelf_more.sql");
    // Then the store finish build's three (the 18 drafts, 46 more gifts, the first 30 checked again).
    expect(all.slice(-3)).toEqual(["20261230000100_kudos_catalog_drafts.sql", "20261230000200_kudos_catalog_expansion.sql", "20261230000300_kudos_catalog_refresh.sql"]);
    expect(read("CLAUDE.md")).toContain("premiumPoints()");
    expect(read("CLAUDE.md")).toContain("rateRuleText()");
  });

  it("the gift card catalog sync is documented for staging: one migration, no new env vars, the smoke test", () => {
    const file = "20261126000100_kudos_gift_card_catalog.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    const readme = read("README.md");
    expect(readme).toContain("## The full Tremendous gift card catalog in Rewards");
    const section = readme.slice(readme.indexOf("## Turning on the gift card catalog for staging (Avi)"));
    expect(section.length).toBeLessThan(readme.length);
    for (const words of [file, "No new environment variables", "Sync all gift cards", "Smoke test against the sandbox"]) expect(section).toContain(words);
    expect(read("supabase/README.md")).toContain(file);
    expect(readme).toContain("| Gift card catalog | Daily 04:00 |");
    expect(read("CLAUDE.md")).toContain("syncTremendousCatalog()");
    for (const shot of ["admin-sync-first-run-desktop", "admin-sync-second-run-desktop", "admin-hidden-card-desktop", "rewards-gift-cards-desktop", "rewards-gift-cards-mobile", "rewards-all-desktop"]) {
      expect(existsSync(path.join(root, "docs", "screenshots", "catalog", `${shot}.png`)), shot).toBe(true);
    }
  });

  it("the round 1 branch never deploys on its own either", () => {
    const config = JSON.parse(read("vercel.json")) as { git?: { deploymentEnabled?: Record<string, boolean> } };
    expect(config.git?.deploymentEnabled?.["feat/kudos-round1"]).toBe(false);
  });

  it("the super admins migration is documented for staging (README, supabase/README.md) and in CLAUDE.md", () => {
    const file = "20261117000200_kudos_super_admins.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    expect(read("README.md")).toContain("## Turning on super admins for staging (Avi)");
    expect(read("README.md")).toContain(file);
    expect(read("README.md")).toContain("### Super admins");
    expect(read("supabase/README.md")).toContain(file);
    expect(read("CLAUDE.md")).toContain("is_super_admin");
  });

  it("the Slack approvals migrations are documented for staging, in order (README, supabase/README.md), with no Slack app change", () => {
    const files = [
      "20261119000100_kudos_slack_approvals.sql",
      "20261119000200_kudos_cancel_redemption.sql",
      "20261119000300_kudos_custom_amounts.sql",
      "20261119000400_kudos_approval_modes.sql",
      "20261119000500_kudos_low_balance.sql",
    ];
    const readme = read("README.md");
    const section = readme.slice(readme.indexOf("## Turning on Slack approvals, any-amount gift cards and the rest for staging (Avi)"));
    expect(section.length).toBeLessThan(readme.length);
    let last = -1;
    for (const file of files) {
      expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
      expect(section.indexOf(file), file).toBeGreaterThan(last);
      last = section.indexOf(file);
      expect(read("supabase/README.md")).toContain(file);
    }
    expect(section).toContain("The Slack app doesn't need to change");
    for (const heading of ["### Approving in Slack", "### Redeeming in Slack", "### Any-amount gift cards", "### Approval modes", "### Low balance alert"]) {
      expect(readme).toContain(heading);
    }
    expect(read("CLAUDE.md")).toContain("kudos_act_on_redemption()");
    expect(read("CLAUDE.md")).toContain("redemption_approval_mode");
  });

  it("the roles and giving mode migration is documented for staging (README, supabase/README.md) and in CLAUDE.md", () => {
    const file = "20261117000300_kudos_roles_and_giving_mode.sql";
    expect(existsSync(path.join(root, "supabase", "migrations", file))).toBe(true);
    expect(read("README.md")).toContain("## Turning on roles and admin-only point giving for staging (Avi)");
    expect(read("README.md")).toContain(file);
    // The admin layout build added Rewards manager (between Member and Admin).
    expect(read("README.md")).toContain("### Roles: Member, Rewards manager, Admin, Super admin");
    expect(read("README.md")).toContain("**Admin-only point giving**");
    expect(read("README.md")).toContain("**Everyone point giving**");
    expect(read("supabase/README.md")).toContain(file);
    expect(read("CLAUDE.md")).toContain("people_giving_settings.role");
    expect(read("CLAUDE.md")).toContain("assertSuperAdmin()");
  });

  it("every cron path is a route guarded by the cron secret", () => {
    for (const cron of crons) {
      const file = path.join(root, "src", "app", ...cron.path.split("/").filter(Boolean), "route.ts");
      expect(existsSync(file), cron.path).toBe(true);
      const source = readFileSync(file, "utf8");
      expect(source).toMatch(/if \(!isAuthorizedCronRequest\(request\)\) return unauthorizedCron\(\);/);
    }
  });
});

describe("the Slack command", () => {
  /** The commands an older manifest registered (still answered, never in copy). */
  const OLD_COMMANDS = /\/kudos-(?:balance|prizes|help)\b/;
  /** Source without its comments. */
  const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("the README says /kudos is the only command, and that the manifest must be saved again", () => {
    const readme = read("README.md");
    expect(readme).toContain("## Update the Slack app (Avi)");
    expect(readme).toContain("click **App Manifest** in the");
    expect(readme).toContain("**your current staging address**");
    expect(readme).toContain("**Reinstall to Workspace**");
    expect(readme).toContain("`/kudos` is the only slash command");
    expect(readme).toContain("**That only stops\nonce you save the app's manifest again**");
    for (const command of ["`/kudos`", "`/kudos balance`", "`/kudos prizes`", "`/kudos help`"]) expect(readme).toContain(`| ${command} |`);
    expect(readme).not.toMatch(/\| `\/kudos-/);
  });

  it("the manifest's description uses /kudos and its subcommands", () => {
    const manifest = read("slack/manifest.yml");
    expect(manifest).toContain('Type /kudos on its own for your points and prizes, or "/kudos help" for everything you can do.');
    expect(manifest).not.toMatch(OLD_COMMANDS);
  });

  it("no reply, DM or page in src names the old commands (only the ids that route them do)", () => {
    const files = filesUnder(path.join(root, "src")).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(50);
    const naming = files.filter((file) => OLD_COMMANDS.test(withoutComments(readFileSync(file, "utf8")))).map((file) => path.relative(root, file));
    expect(naming).toEqual(["src/lib/slack/ids.ts"]);
    // Their constants are for routing only.
    const using = files.filter((file) => /\b(?:BALANCE|PRIZES|HELP)_COMMAND\b/.test(readFileSync(file, "utf8"))).map((file) => path.relative(root, file));
    expect(using.sort()).toEqual(["src/lib/slack/handlers.ts", "src/lib/slack/ids.ts"]);
  });

  it("no doc or test writes a real staging address (kudos-staging.example.com stands for it)", () => {
    for (const file of ["README.md", "TYPESGIFS-TODOS.md", "slack/manifest.yml", "test/test-auth/sign-in.test.ts"]) {
      expect(read(file), file).not.toMatch(/kudos-staging[\w-]*\.vercel\.app/);
    }
    expect(read("TYPESGIFS-TODOS.md")).toContain("https://kudos-staging.example.com/api/slack/options");
  });

  it("this branch isn't built on Vercel", () => {
    const config = JSON.parse(read("vercel.json")) as { git: { deploymentEnabled: Record<string, boolean> } };
    expect(config.git.deploymentEnabled["feat/slack-kudos-role-hub"]).toBe(false);
  });
});

describe("our own naming", () => {
  it("user-facing copy never mentions the other product or its Friday ritual", () => {
    const userFacing = [
      "README.md",
      "slack/manifest.yml",
      ...filesUnder(path.join(root, "src")).map((f) => path.relative(root, f)),
      ...filesUnder(path.join(root, "supabase")).map((f) => path.relative(root, f)),
    ].filter((f) => /\.(md|ya?ml|tsx?|sql|css|toml)$/.test(f));
    for (const file of userFacing) {
      const text = read(file);
      expect(text, file).not.toMatch(/\bmatter(app)?\b/i);
      expect(text, file).not.toMatch(/feedback\s+friday/i);
    }
  });
});

describe("the V1 launch hardening is documented", () => {
  const readme = read("README.md");
  const file = "20261221000100_kudos_v1_launch_hardening.sql";

  it("for staging: the migration before the code, no new env vars, the two crons, email and the roles", () => {
    const start = readme.indexOf("## Turning on the V1 launch hardening for staging (Avi)");
    const section = readme.slice(start, readme.indexOf("\n## ", start + 5));
    expect(section).toContain(`\`${file}\``);
    expect(section.indexOf("The database first")).toBeLessThan(section.indexOf("Then the code"));
    expect(section).toMatch(/No new environment\s+variables/);
    for (const words of ["/api/cron/price-check", "/api/cron/requests-digest", "KUDOS_EMAIL_MODE=send", "RESEND_API_KEY", "KUDOS_EMAIL_FROM", "Rewards manager"]) expect(section, words).toContain(words);
    expect(read("supabase/README.md")).toContain(file);
    expect((JSON.parse(read("vercel.json")) as { git: { deploymentEnabled: Record<string, boolean> } }).git.deploymentEnabled["feat/kudos-v1-hardening"]).toBe(false);
  });

  it("no new environment variable: every KUDOS_ / RESEND_ name the new code reads is already in .env.example", () => {
    const example = read(".env.example");
    for (const src of ["src/lib/redemptions/digest.ts", "src/lib/premium/price-check.ts", "src/lib/premium/fetch-page.ts", "src/app/api/cron/price-check/route.ts", "src/app/api/cron/requests-digest/route.ts"]) {
      expect(read(src), src).not.toContain("process.env");
    }
    for (const name of ["KUDOS_EMAIL_MODE=", "RESEND_API_KEY=", "KUDOS_EMAIL_FROM=", "CRON_SECRET="]) expect(example).toMatch(new RegExp(`^${name}$`, "m"));
  });
});
