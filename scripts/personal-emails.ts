/**
 * The repo-wide personal-email check (scripts/check-no-personal-emails.ts): finds the owner's
 * personal addresses and two domains in a file's text, or in a binary file's raw bytes and its
 * compressed text (PNG text chunks, PDF streams). Pure, so it's tested with a made-up address
 * (test/personal-emails.test.ts). The addresses are never written here: only the SHA-256 of each
 * (lowercase) address, and the domains are built from parts, so this file can't trip itself.
 */
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

/** SHA-256 (hex) of each blocked address, lowercase. */
export const BLOCKED_ADDRESS_HASHES: readonly string[] = [
  "fb02aee38c891c711b97955a829428cf84b999ef277686625272169c61c99fdc",
  "84df4f295a6d99af0725d18203a594541e1a1d31313edcb8812d5526488112a4",
  "e03c7756ad9d1b7cea158300130a7813bbfd73620693398b1f56b350cd6cf862",
];

/** The blocked addresses' lengths (to hash windows of exactly those lengths). */
export const BLOCKED_ADDRESS_LENGTHS: readonly number[] = [33, 19, 27];

/** Domains that may never appear anywhere (lowercase; built from parts so the literal isn't here). */
export const BLOCKED_DOMAINS: readonly string[] = [["autumn", "hc", ".", "net"].join(""), ["autumnlake", "marketing", ".", "com"].join("")];

export interface Rules {
  hashes: ReadonlySet<string>;
  lengths: readonly number[];
  domains: readonly string[];
}

export const DEFAULT_RULES: Rules = { hashes: new Set(BLOCKED_ADDRESS_HASHES), lengths: BLOCKED_ADDRESS_LENGTHS, domains: BLOCKED_DOMAINS };

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Rules for a test: its own made-up addresses (hashed here) and domains. */
export function rulesFor(addresses: readonly string[], domains: readonly string[] = []): Rules {
  const lower = addresses.map((a) => a.toLowerCase());
  return { hashes: new Set(lower.map(sha256)), lengths: [...new Set(lower.map((a) => a.length))], domains: domains.map((d) => d.toLowerCase()) };
}

/** Something email-like: the characters an address may have on each side of an "@". */
const TOKEN = /[a-z0-9._%+'=!#$&*/?^`{|}~-]+@[a-z0-9.-]+/g;

/** Encoded "@" forms (URL, HTML, JS escapes) read as "@". */
function decodeAt(text: string): string {
  return text.replace(/%40|&#0*64;|&#x0*40;|\\u0040|\\x40|&commat;/g, "@");
}

/** Whether a token is, or contains, a blocked address (every window of a blocked length around its "@"). */
function tokenHasBlockedAddress(token: string, rules: Rules): boolean {
  const at = token.indexOf("@");
  for (const length of rules.lengths) {
    if (length > token.length) continue;
    const first = Math.max(0, at - length + 1);
    const last = Math.min(at, token.length - length);
    for (let start = first; start <= last; start++) {
      if (rules.hashes.has(sha256(token.slice(start, start + length)))) return true;
    }
  }
  return false;
}

/** Whether `text` (any case) has a blocked address or domain. */
export function hasBlocked(text: string, rules: Rules = DEFAULT_RULES): boolean {
  const lower = decodeAt(text.toLowerCase());
  if (rules.domains.some((d) => lower.includes(d))) return true;
  for (const match of lower.matchAll(TOKEN)) if (tokenHasBlockedAddress(match[0], rules)) return true;
  return false;
}

/** The 1-based lines of a text file that have a blocked address or domain. */
export function blockedLines(text: string, rules: Rules = DEFAULT_RULES): number[] {
  return text.split("\n").flatMap((line, i) => (hasBlocked(line, rules) ? [i + 1] : []));
}

/** A file is binary when its start has a NUL byte (what git does). */
export function isBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8000).includes(0);
}

function inflate(bytes: Uint8Array): string | null {
  try {
    return Buffer.from(inflateSync(bytes)).toString("latin1");
  } catch {
    return null;
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A PNG's text chunks (tEXt, zTXt, iTXt), decompressed. */
export function pngTexts(bytes: Uint8Array): string[] {
  const buf = Buffer.from(bytes);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return [];
  const out: string[] = [];
  for (let at = 8; at + 8 <= buf.length; ) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const data = buf.subarray(at + 8, Math.min(buf.length, at + 8 + length));
    if (type === "tEXt") out.push(data.toString("latin1"));
    if (type === "zTXt") {
      const nul = data.indexOf(0);
      if (nul >= 0) out.push(data.toString("latin1", 0, nul), inflate(data.subarray(nul + 2)) ?? "");
    }
    if (type === "iTXt") {
      const nul = data.indexOf(0);
      if (nul >= 0) {
        const compressed = data[nul + 1] === 1;
        // keyword \0 flag method language \0 translated keyword \0 text
        const lang = data.indexOf(0, nul + 3);
        const translated = lang >= 0 ? data.indexOf(0, lang + 1) : -1;
        const text = translated >= 0 ? data.subarray(translated + 1) : Buffer.alloc(0);
        out.push(data.toString("latin1", 0, translated >= 0 ? translated : data.length), compressed ? (inflate(text) ?? "") : text.toString("utf8"));
      }
    }
    if (type === "IEND") break;
    at += 12 + length;
  }
  return out;
}

/** A PDF's streams (FlateDecode ones decompressed; others as they are). */
export function pdfStreams(bytes: Uint8Array): string[] {
  const text = Buffer.from(bytes).toString("latin1");
  if (!text.startsWith("%PDF")) return [];
  const out: string[] = [];
  for (const m of text.matchAll(/stream\r?\n/g)) {
    const start = m.index! + m[0].length;
    const end = text.indexOf("endstream", start);
    if (end < 0) break;
    const raw = Buffer.from(text.slice(start, end), "latin1");
    out.push(inflate(raw) ?? raw.toString("latin1"));
  }
  return out;
}

/**
 * Whether a binary file has a blocked address or domain: its raw bytes (as Latin-1, and with NUL
 * bytes taken out, for UTF-16 text), and its decompressed text. Pixels and video frames can't be
 * read this way; those are checked by looking at them.
 */
export function binaryHasBlocked(bytes: Uint8Array, rules: Rules = DEFAULT_RULES): boolean {
  const raw = Buffer.from(bytes).toString("latin1");
  const texts = [raw, raw.replace(/\0/g, ""), ...pngTexts(bytes), ...pdfStreams(bytes)];
  return texts.some((t) => hasBlocked(t, rules));
}

/** What the check found in one file: the lines of a text file, or "binary" (never the text found). */
export type Finding = { file: string; line: number } | { file: string; binary: true };

/** Check one file's bytes. */
export function checkFile(file: string, bytes: Uint8Array, rules: Rules = DEFAULT_RULES): Finding[] {
  if (isBinary(bytes)) return binaryHasBlocked(bytes, rules) ? [{ file, binary: true }] : [];
  return blockedLines(Buffer.from(bytes).toString("utf8"), rules).map((line) => ({ file, line }));
}

export function formatFinding(f: Finding): string {
  return "line" in f ? `${f.file}:${f.line}` : `${f.file} (binary)`;
}
