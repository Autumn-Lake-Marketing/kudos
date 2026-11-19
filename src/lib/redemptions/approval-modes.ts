/** The approval modes' names and help (Admin > Settings → Prize requests; our own words). */
import type { RedemptionApprovalMode } from "@/lib/domain/types";

export const APPROVAL_MODES: readonly RedemptionApprovalMode[] = ["manual", "auto_notify", "auto_silent"];

export const APPROVAL_MODE_LABELS: Readonly<Record<RedemptionApprovalMode, string>> = {
  manual: "Admins approve each request",
  auto_notify: "Approve automatically and tell admins",
  auto_silent: "Approve automatically, no admin DMs",
};

export const APPROVAL_MODE_HELP: Readonly<Record<RedemptionApprovalMode, string>> = {
  manual: "Every admin gets a Slack DM with Approve and Decline buttons for each new request (and it waits in Admin → Redemptions).",
  auto_notify: "Requests are approved as soon as they're placed and admins get a Slack DM saying so. Gift cards are ordered from Tremendous right away.",
  auto_silent: "Requests are approved as soon as they're placed, without a DM to admins. Gift cards are ordered from Tremendous right away.",
};

/** Said under the modes: what "automatically" can't do. */
export const APPROVAL_MODE_FOOTNOTE =
  "Gift cards are only approved automatically while Tremendous ordering is on; otherwise they wait for an admin. Other prizes are approved and wait for an admin to hand them over (Mark redeemed) or, for things that ship, to order and ship them.";

export const ONLY_SUPER_ADMINS_APPROVALS_TEXT = "Only super admins can change how prize requests are approved or the low balance alert.";

export function isApprovalMode(value: unknown): value is RedemptionApprovalMode {
  return typeof value === "string" && (APPROVAL_MODES as readonly string[]).includes(value);
}

/** "50", "$50", "1,250.50" → dollars; "" → null (off); anything else → undefined (invalid). */
export function parseThreshold(text: string): number | null | undefined {
  const value = text.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!value) return null;
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(value)) return undefined;
  return Number(value);
}
