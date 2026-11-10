/**
 * Tremendous settings from the environment. Sandbox is the default: production is only used
 * when KUDOS_TREMENDOUS_BASE_URL is set to it explicitly. The API key is passed to the client
 * and nowhere else; nothing here ever returns or prints it.
 */
import type { Env } from "../provider";

export const TREMENDOUS_FLAG = "KUDOS_TREMENDOUS_ENABLED";
export const TREMENDOUS_SANDBOX_URL = "https://testflight.tremendous.com/api/v2";
export const TREMENDOUS_PRODUCTION_URL = "https://api.tremendous.com/api/v2";

/** Tremendous ids (products, orders, rewards, funding sources): 4-20 capital letters and digits. */
export const TREMENDOUS_ID = /^[A-Z0-9]{4,20}$/;

export interface TremendousConfig {
  apiKey: string;
  fundingSourceId: string;
  baseUrl: string;
}

export function tremendousEnabled(env: Env): boolean {
  return env[TREMENDOUS_FLAG] === "1";
}

/** The API base URL: KUDOS_TREMENDOUS_BASE_URL if set (https only), otherwise the sandbox. */
export function tremendousBaseUrl(env: Env): string {
  const raw = env.KUDOS_TREMENDOUS_BASE_URL?.trim();
  return (raw || TREMENDOUS_SANDBOX_URL).replace(/\/+$/, "");
}

/** Whether orders go to the Tremendous sandbox (test money) rather than a live account. */
export function isSandbox(env: Env): boolean {
  try {
    return new URL(tremendousBaseUrl(env)).hostname === new URL(TREMENDOUS_SANDBOX_URL).hostname;
  } catch {
    return false;
  }
}

/**
 * The full config, or the names of what's missing or wrong (never the values). The funding
 * source id is read from the env; it isn't pinned to any one value.
 */
export function tremendousConfig(env: Env): { ok: true; config: TremendousConfig } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const apiKey = env.KUDOS_TREMENDOUS_API_KEY?.trim() ?? "";
  const fundingSourceId = env.KUDOS_TREMENDOUS_FUNDING_SOURCE_ID?.trim() ?? "";
  if (!apiKey) problems.push("KUDOS_TREMENDOUS_API_KEY is empty");
  if (!fundingSourceId) problems.push("KUDOS_TREMENDOUS_FUNDING_SOURCE_ID is empty");
  else if (!TREMENDOUS_ID.test(fundingSourceId) && !/^(BALANCE|INVOICE|INVOICE_THEN_BALANCE)$/i.test(fundingSourceId)) {
    problems.push("KUDOS_TREMENDOUS_FUNDING_SOURCE_ID doesn't look like a Tremendous funding source id");
  }
  const baseUrl = tremendousBaseUrl(env);
  let url: URL | null = null;
  try {
    url = new URL(baseUrl);
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "https:") problems.push("KUDOS_TREMENDOUS_BASE_URL must be an https:// URL");
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, config: { apiKey, fundingSourceId, baseUrl } };
}

/** "abcd1234 " → "ABCD1234", or null if empty (check the result with TREMENDOUS_ID). */
export function normalizeProductId(text: string): string | null {
  const value = text.trim().toUpperCase();
  return value || null;
}
