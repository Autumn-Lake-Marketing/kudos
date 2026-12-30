import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import { APP_PORT, BASE_URL, E2E_SLACK_BOT_TOKEN, E2E_TEAM_ID, FAKE_GOOGLE_URL, FAKE_SLACK_URL, GOOGLE_PORT, SLACK_PORT } from "./e2e/constants";

/**
 * Browser tests (Playwright, Chromium only) against `next start` on a throwaway local Supabase, in
 * test mode (src/lib/test-mode.ts). How to run them: .cursor/skills/verify-kudos/SKILL.md.
 *
 * Per-run secrets: made here once (the workers and the app inherit them). They are not credentials:
 * they only exist for this run, on this machine.
 */
process.env.KUDOS_TEST_AUTH_SECRET ||= randomBytes(32).toString("hex");
process.env.E2E_SLACK_SIGNING_SECRET ||= randomBytes(32).toString("hex");
// The cron routes' Bearer secret (e2e/specs/coach-scheduled.spec.ts calls /api/cron/coach-scheduled with it).
process.env.E2E_CRON_SECRET ||= randomBytes(32).toString("hex");

const CI = Boolean(process.env.CI);

/** The app's environment on top of the shell's: test mode on, every outside service off or faked. */
const appEnv: Record<string, string> = {
  KUDOS_TEST_AUTH: "1",
  KUDOS_ENVIRONMENT: "test",
  KUDOS_TEST_AUTH_SECRET: process.env.KUDOS_TEST_AUTH_SECRET,
  NEXT_PUBLIC_SITE_URL: BASE_URL,
  KUDOS_TEST_SLACK_API_URL: `${FAKE_SLACK_URL}/api`,
  SLACK_BOT_TOKEN: E2E_SLACK_BOT_TOKEN,
  // Address checks go to the local fake with a made-up key, whatever the shell has.
  KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY: "e2e-not-a-real-key",
  KUDOS_TEST_GOOGLE_ADDRESS_URL: `${FAKE_GOOGLE_URL}/validate`,
  SLACK_SIGNING_SECRET: process.env.E2E_SLACK_SIGNING_SECRET,
  CRON_SECRET: process.env.E2E_CRON_SECRET,
  KUDOS_SLACK_TEAM_ID: E2E_TEAM_ID,
  KUDOS_TIMEZONE: "Asia/Hebron",
  // Never on in a test run, whatever the shell has.
  VERCEL: "",
  KUDOS_OPEN_ACCESS: "",
  KUDOS_DEMO_MODE: "",
  KUDOS_PRODUCTION_HOSTS: "",
  KUDOS_TREMENDOUS_ENABLED: "",
  KUDOS_TREMENDOUS_API_KEY: "",
  KUDOS_PRINTFUL_ENABLED: "",
  KUDOS_EMAIL_MODE: "",
  RESEND_API_KEY: "",
  KUDOS_GIF_PROVIDER: "",
  KLIPY_APP_KEY: "",
  GIPHY_API_KEY: "",
  NEXT_TELEMETRY_DISABLED: "1",
};

export default defineConfig({
  testDir: "./e2e/specs",
  // Baselines live next to the specs' folder, one per screenshot name (Linux, Chromium).
  snapshotPathTemplate: "e2e/__screenshots__/{testFileName}/{arg}{ext}",
  outputDir: "test-results",
  globalSetup: "./e2e/global-setup.ts",
  // One shared database: one test at a time, each starting from the seed.
  workers: 1,
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  // In CI a missing baseline fails (never written and passed on the retry); `npm run e2e:update` or
  // the workflow's update_screenshots input makes new ones on purpose.
  updateSnapshots: CI ? "none" : "missing",
  timeout: 60_000,
  reporter: CI ? [["list"], ["github"], ["html", { open: "never", outputFolder: "playwright-report" }]] : [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      // Up to 0.2% of the pixels may differ (anti-aliasing), each by a small colour step; a moved
      // block, a missing button or a new colour is far more than that.
      maxDiffPixelRatio: 0.002,
      threshold: 0.2,
      animations: "disabled",
      caret: "hide",
      scale: "css",
    },
  },
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: CI ? "on" : "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: "Asia/Hebron", locale: "en-US", colorScheme: "light" },
    },
  ],
  webServer: [
    {
      command: "npx tsx e2e/fake-slack.ts",
      url: `${FAKE_SLACK_URL}/__health`,
      reuseExistingServer: !CI,
      env: { E2E_SLACK_PORT: String(SLACK_PORT) },
      stdout: "pipe",
    },
    {
      command: "npx tsx e2e/fake-google.ts",
      url: `${FAKE_GOOGLE_URL}/__health`,
      reuseExistingServer: !CI,
      env: { E2E_GOOGLE_PORT: String(GOOGLE_PORT) },
      stdout: "pipe",
    },
    {
      // The production build (`npm run build` first, with the same NEXT_PUBLIC_ values).
      command: `npx next start -p ${APP_PORT}`,
      url: `${BASE_URL}/login`,
      timeout: 120_000,
      reuseExistingServer: !CI,
      env: appEnv,
      stdout: "pipe",
    },
  ],
});
