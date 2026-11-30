/**
 * The QR code editor (pure): what kudos_save_qr_code() saves, and the form's parsing. Mirrors the
 * database's checks (MemoryStore uses qrCodeProblem() too).
 */
import type { QrMode, QrScope } from "@/lib/domain/types";
import { charLength, MAX_QR_HEADLINE, MAX_QR_LABEL } from "./text";

export interface QrCodeInput {
  label: string;
  mode: QrMode;
  /** Forced on for external codes. */
  moderated: boolean;
  scope: QrScope;
  groupIds: string[];
  personIds: string[];
  headline: string | null;
  prompt: string | null;
  active: boolean;
  /** New codes only: the token (newQrToken()), made on the server. */
  token?: string;
  /** The admin's email (new codes). */
  actor?: string;
}

export const QR_MODE_LABELS: Record<QrMode, string> = { internal: "Teammates (sign-in)", external: "Visitors (moderated)" };
export const QR_SCOPE_LABELS: Record<QrScope, string> = { everyone: "Everyone", groups: "Some groups", people: "Some people" };

export const DEFAULT_HEADLINES: Record<QrMode, string> = {
  internal: "Recognize a teammate",
  external: "Thank someone on our team",
};
export const DEFAULT_PROMPTS: Record<QrMode, string> = {
  internal: "Pick who you'd like to recognize and say what they did.",
  external: "Who helped you today? Tell us what they did and we'll pass it on.",
};

const one = (v: string | null | undefined) => (v ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();

/** What's wrong with it (the database's words), or null. */
export function qrCodeProblem(input: QrCodeInput): string | null {
  if (!one(input.label) || charLength(one(input.label)) > MAX_QR_LABEL) return `Give the code a name (up to ${MAX_QR_LABEL} characters)`;
  if (input.mode !== "internal" && input.mode !== "external") return "Pick who uses the code: teammates or visitors";
  if (!["everyone", "groups", "people"].includes(input.scope)) return "Pick who can be recognized";
  if (charLength(input.headline ?? "") > MAX_QR_HEADLINE || charLength(input.prompt ?? "") > MAX_QR_HEADLINE) return "Keep the headline and the prompt to 200 characters each";
  if (input.scope === "groups" && input.groupIds.length === 0) return "Pick at least one group";
  if (input.scope === "people" && input.personIds.length === 0) return "Pick at least one person";
  return null;
}

/** The editor's fields → the input (the token and actor are added by the action). */
export function parseQrCodeForm(form: FormData): { ok: true; value: QrCodeInput } | { ok: false; message: string } {
  const text = (name: string) => form.get(name)?.toString() ?? "";
  const mode = text("mode") === "internal" ? "internal" : text("mode") === "external" ? "external" : null;
  if (!mode) return { ok: false, message: "Pick who uses the code: teammates or visitors." };
  const scope = (["everyone", "groups", "people"] as const).find((s) => s === text("scope")) ?? null;
  if (!scope) return { ok: false, message: "Pick who can be recognized." };
  const ids = (name: string) => [...new Set(form.getAll(name).map((v) => v.toString()).filter(Boolean))];
  const value: QrCodeInput = {
    label: one(text("label")),
    mode,
    moderated: mode === "external" ? true : form.get("moderated") === "on",
    scope,
    groupIds: scope === "groups" ? ids("groupIds") : [],
    personIds: scope === "people" ? ids("personIds") : [],
    headline: one(text("headline")) || null,
    prompt: one(text("prompt")) || null,
    active: form.get("active") === "on",
  };
  const problem = qrCodeProblem(value);
  return problem ? { ok: false, message: `${problem}.` } : { ok: true, value };
}
