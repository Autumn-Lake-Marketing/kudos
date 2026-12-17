import { afterEach, describe, expect, it, vi } from "vitest";
import { isDemoMode } from "./demo";

describe("demo mode (mocked sign-in for local previews)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("only turns on under next dev with KUDOS_DEMO_MODE=1", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("KUDOS_DEMO_MODE", "1");
    expect(isDemoMode()).toBe(true);
    vi.stubEnv("KUDOS_DEMO_MODE", "");
    expect(isDemoMode()).toBe(false);
  });

  it("can never turn on in a production build", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("KUDOS_DEMO_MODE", "1");
    expect(isDemoMode()).toBe(false);
  });

  it("can never turn on on Vercel", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("KUDOS_DEMO_MODE", "1");
    expect(isDemoMode()).toBe(false);
  });

  it("is not affected by staging open access", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("KUDOS_DEMO_MODE", "");
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    expect(isDemoMode()).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("KUDOS_DEMO_MODE", "1");
    expect(isDemoMode()).toBe(false);
  });
});
