import { afterEach, describe, expect, it, vi } from "vitest";
import { appTimezone, DEFAULT_TIMEZONE } from "./config";

describe("config", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults the timezone to Asia/Hebron", () => {
    vi.stubEnv("KUDOS_TIMEZONE", "");
    expect(DEFAULT_TIMEZONE).toBe("Asia/Hebron");
    expect(appTimezone()).toBe("Asia/Hebron");
  });

  it("lets an env var override the timezone", () => {
    vi.stubEnv("KUDOS_TIMEZONE", "Europe/London");
    expect(appTimezone()).toBe("Europe/London");
  });
});
