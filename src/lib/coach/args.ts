/**
 * The Kudos Coach tools' arguments: each tool publishes a small JSON Schema (tools/list) and the
 * same schema checks what a call sends (pure). Only the subset the tools use: an object with known
 * properties (anything else is refused), integers with a range, strings with lengths / a pattern /
 * an enum / a format (uuid, date), and arrays of uuids. Errors are plain words, never the value.
 */

export type ArgSchema =
  | { type: "integer"; description: string; minimum: number; maximum: number; default?: number }
  | { type: "string"; description: string; minLength?: number; maxLength: number; pattern?: string; enum?: readonly string[]; format?: "date" }
  | { type: "array"; description: string; items: { type: "string"; pattern: string; maxLength: number }; maxItems: number };

/** An id the read tools return (a uuid in the database). */
export const ID_PATTERN = "^[A-Za-z0-9][A-Za-z0-9-]{0,63}$";
const ID = new RegExp(ID_PATTERN);
export const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

/** A schema property for one id. */
export const idArg = (description: string) => ({ type: "string" as const, description, maxLength: 64, pattern: ID_PATTERN });

export interface ToolSchema {
  type: "object";
  properties: Record<string, ArgSchema>;
  required?: readonly string[];
  additionalProperties: false;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const charLength = (text: string) => [...text].length;

export type ArgValues = Record<string, number | string | string[] | undefined>;

/** Checks `args` against `schema`: the values (defaults filled in) or the first problem. */
export function checkArgs(schema: ToolSchema, args: unknown): { ok: true; value: ArgValues } | { ok: false; error: string } {
  if (args === undefined || args === null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) return { ok: false, error: "Arguments must be an object" };
  const given = args as Record<string, unknown>;
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(schema.properties, key)) return { ok: false, error: `Unknown argument: ${key.slice(0, 40).replace(/[^\w-]/g, "?")}` };
  }
  const out: ArgValues = {};
  for (const [key, s] of Object.entries(schema.properties)) {
    const v = given[key];
    if (v === undefined || v === null) {
      if (schema.required?.includes(key)) return { ok: false, error: `${key} is required` };
      if (s.type === "integer" && s.default !== undefined) out[key] = s.default;
      continue;
    }
    if (s.type === "integer") {
      if (typeof v !== "number" || !Number.isInteger(v)) return { ok: false, error: `${key} must be a whole number` };
      if (v < s.minimum || v > s.maximum) return { ok: false, error: `${key} must be from ${s.minimum} to ${s.maximum}` };
      out[key] = v;
    } else if (s.type === "string") {
      if (typeof v !== "string") return { ok: false, error: `${key} must be text` };
      if (charLength(v) < (s.minLength ?? 0) || charLength(v) > s.maxLength) return { ok: false, error: `${key} must be ${s.minLength ?? 0} to ${s.maxLength} characters` };
      if (s.enum && !s.enum.includes(v)) return { ok: false, error: `${key} must be one of: ${s.enum.join(", ")}` };
      if (s.format === "date" && !DATE.test(v)) return { ok: false, error: `${key} must be a date (YYYY-MM-DD)` };
      if (s.pattern === ID_PATTERN && !ID.test(v)) return { ok: false, error: `${key} must be an id` };
      if (s.pattern && !new RegExp(s.pattern).test(v)) return { ok: false, error: `${key} isn't in the expected format` };
      out[key] = v;
    } else {
      if (!Array.isArray(v)) return { ok: false, error: `${key} must be a list` };
      if (v.length > s.maxItems) return { ok: false, error: `${key} can have at most ${s.maxItems} items` };
      if (v.some((x) => !isId(x))) return { ok: false, error: `${key} must be a list of ids` };
      out[key] = [...new Set(v as string[])];
    }
  }
  return { ok: true, value: out };
}

/**
 * A short summary of a call's arguments for the call log, by the tool's schema: only its own
 * argument names; numbers as they are; a string only when it's one of the schema's enum values
 * (e.g. kind=giveaway), any other as its length; lists as their size; arguments the schema doesn't
 * have only as a count. Never more than 200 characters, never the text, never the token.
 */
export function argsSummary(args: unknown, schema: ToolSchema): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "";
  const parts: string[] = [];
  let unknown = 0;
  for (const [key, v] of Object.entries(args as Record<string, unknown>)) {
    const s = Object.hasOwn(schema.properties, key) ? schema.properties[key]! : null;
    if (!s) {
      unknown += 1;
      continue;
    }
    if (typeof v === "number" && Number.isFinite(v)) parts.push(`${key}=${v}`);
    else if (typeof v === "string") parts.push(s.type === "string" && s.enum?.includes(v) ? `${key}=${v}` : `${key}=${charLength(v)} chars`);
    else if (Array.isArray(v)) parts.push(`${key}=${v.length} items`);
    else parts.push(`${key}=…`);
  }
  if (unknown > 0) parts.push(`${unknown} unknown`);
  return parts.join("; ").slice(0, 200);
}
