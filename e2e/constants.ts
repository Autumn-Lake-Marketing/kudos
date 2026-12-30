/**
 * Fixed names and ids of the e2e run (fake data only). The people come from TEST_USERS
 * (src/lib/test-mode.ts); their directory ids start with "e2e0" so test rows are easy to find.
 */
import { TEST_USERS, type TestUserKey } from "../src/lib/test-mode";

export const APP_PORT = Number(process.env.E2E_PORT || 3000);
export const SLACK_PORT = Number(process.env.E2E_SLACK_PORT || 4010);
export const BASE_URL = `http://localhost:${APP_PORT}`;
export const FAKE_SLACK_URL = `http://127.0.0.1:${SLACK_PORT}`;

/** The local fake of Google's Address Validation API (e2e/fake-google.ts). */
export const GOOGLE_PORT = Number(process.env.E2E_GOOGLE_PORT || 4011);
export const FAKE_GOOGLE_URL = `http://127.0.0.1:${GOOGLE_PORT}`;
/** A word in the street picks the fake's answer; any other street is confirmed as it's written. */
export const STREETS = { misspelled: "Mispelled", unknown: "Unknown", quota: "Quota", slow: "Slow" } as const;

/** The workspace every test teammate signs in to (KUDOS_SLACK_TEAM_ID for the app). */
export const E2E_TEAM_ID = "TE2E00000";
/** The kudos channel in Settings (only the fake Slack API ever sees it). */
export const E2E_KUDOS_CHANNEL = "CE2EKUDOS";
/** The fake bot token the app sends to the fake Slack API (not a real token). */
export const E2E_SLACK_BOT_TOKEN = "xoxb-e2e-not-a-real-token";

/** Directory ids of the test teammates. */
export const PERSON_IDS: Record<TestUserKey, string> = {
  member: "e2e00000-0000-4000-8000-000000000001",
  receiver: "e2e00000-0000-4000-8000-000000000002",
  rewards_manager: "e2e00000-0000-4000-8000-000000000003",
  admin: "e2e00000-0000-4000-8000-000000000004",
  super_admin: "e2e00000-0000-4000-8000-000000000005",
};

/** Supabase Auth user ids of the test teammates. */
export const AUTH_USER_IDS: Record<TestUserKey, string> = {
  member: "e2e0a000-0000-4000-8000-000000000001",
  receiver: "e2e0a000-0000-4000-8000-000000000002",
  rewards_manager: "e2e0a000-0000-4000-8000-000000000003",
  admin: "e2e0a000-0000-4000-8000-000000000004",
  super_admin: "e2e0a000-0000-4000-8000-000000000005",
};

/** Starting balances (one "adjust" each). */
export const STARTING_POINTS: Record<TestUserKey, number> = {
  member: 1000,
  receiver: 400,
  rewards_manager: 0,
  admin: 200,
  super_admin: 0,
};

/** The fake seed's prizes the e2e redemptions use (supabase/seed.sql). */
export const SEED_PRIZES = {
  teamLunch: { id: "40000000-0000-4000-8000-000000000002", name: "Team lunch on us", points: 300 },
  teeShirt: { id: "40000000-0000-4000-8000-000000000004", name: "Team T-shirt", points: 200, smallNavy: "50000000-0000-4000-8000-000000000201" },
  coffeeCard: { id: "40000000-0000-4000-8000-000000000005", name: "Coffee gift card", ten: "50000000-0000-4000-8000-000000000101" },
  donation: { id: "40000000-0000-4000-8000-000000000006", name: "Donate to a local food bank", points: 100 },
} as const;

/** The e2e's own prizes: custom rewards with known stock. */
export const E2E_PRIZES = {
  /** Plenty of stock: the plain redeem and the double-submit checks. */
  plant: { id: "e2e0b000-0000-4000-8000-000000000001", name: "E2E Desk plant", points: 120, stock: 5 },
  /** Exactly one left: two tabs at once may get only one. */
  tickets: { id: "e2e0b000-0000-4000-8000-000000000002", name: "E2E Concert tickets", points: 200, stock: 1 },
} as const;

/** The e2e's own requests (fixed dates, so pages that show them don't change from day to day). */
export const E2E_REDEMPTIONS = {
  /** The receiver asked for a team lunch (custom): waiting for approval. */
  lunchRequested: { id: "e2e0c000-0000-4000-8000-000000000001", person: "receiver", prize: "teamLunch", status: "requested", points: 300, requestedAt: "2026-12-01T09:00:00+02:00" },
  /** The member asked for a $10 coffee gift card: waiting for approval. */
  coffeeRequested: { id: "e2e0c000-0000-4000-8000-000000000002", person: "member", prize: "coffeeCard", status: "requested", points: 100, requestedAt: "2026-12-02T09:00:00+02:00" },
  /** The receiver's donation, approved: one step left ("Mark redeemed"). */
  donationApproved: { id: "e2e0c000-0000-4000-8000-000000000003", person: "receiver", prize: "donation", status: "approved", points: 100, requestedAt: "2026-12-03T09:00:00+02:00" },
  /** The member's T-shirt (S, Navy), approved: in the Order queue to buy. */
  shirtApproved: { id: "e2e0c000-0000-4000-8000-000000000004", person: "member", prize: "teeShirt", status: "approved", points: 200, requestedAt: "2026-12-04T09:00:00+02:00" },
} as const;

export { TEST_USERS, type TestUserKey };
