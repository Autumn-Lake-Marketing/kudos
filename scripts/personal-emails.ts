/**
 * The repo-wide personal-email check (scripts/check-no-personal-emails.ts): finds the owner's
 * personal addresses and two domains in a file's text, or in a binary file's raw bytes and its
 * compressed text (PNG text chunks, PDF streams). Pure, so it's tested with a made-up address
 * (test/personal-emails.test.ts). The addresses are never written here. The two on a blocked
 * domain need no entry of their own (the domain rule finds every text that has them, and a hash of
 * a short address on a known domain could be guessed back), so only the third (a webmail address)
 * is listed, by its SHA-256; the domains are built from parts, so this file can't trip itself.
 */
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

/** SHA-256 (hex) of each blocked address that isn't on a blocked domain, lowercase. */
export const BLOCKED_ADDRESS_HASHES: readonly string[] = ["84df4f295a6d99af0725d18203a594541e1a1d31313edcb8812d5526488112a4"];

/** Domains that may never appear anywhere (lowercase; built from parts so the literal isn't here). */
export const BLOCKED_DOMAINS: readonly string[] = [["autumn", "hc", ".", "net"].join(""), ["autumnlake", "marketing", ".", "com"].join("")];

export interface Rules {
  hashes: ReadonlySet<string>;
  domains: readonly string[];
}

export const DEFAULT_RULES: Rules = { hashes: new Set(BLOCKED_ADDRESS_HASHES), domains: BLOCKED_DOMAINS };

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Rules for a test: its own made-up addresses (hashed here) and domains. */
export function rulesFor(addresses: readonly string[], domains: readonly string[] = []): Rules {
  return { hashes: new Set(addresses.map((a) => sha256(a.toLowerCase()))), domains: domains.map((d) => d.toLowerCase()) };
}

/** Something email-like: the characters an address may have on each side of an "@". */
const TOKEN = /[a-z0-9._%+'=!#$&*/?^`{|}~-]+@[a-z0-9.-]+/g;

/** Encoded "@" forms (URL, HTML, JS escapes) read as "@". */
function decodeAt(text: string): string {
  return text.replace(/%40|&#0*64;|&#x0*40;|\\u0040|\\x40|&commat;/g, "@");
}

/** Longest part of a token on each side of its "@" that a window looks at (addresses are short). */
const MAX_SIDE = 64;

/** Whether a token is, or contains, a blocked address (every window around its "@", hashed). */
function tokenHasBlockedAddress(token: string, rules: Rules): boolean {
  if (rules.hashes.size === 0) return false;
  const at = token.indexOf("@");
  for (let start = Math.max(0, at - MAX_SIDE); start < at; start++) {
    for (let end = at + 2; end <= Math.min(token.length, at + 1 + MAX_SIDE); end++) {
      if (rules.hashes.has(sha256(token.slice(start, end)))) return true;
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

/** Formats whose text may be compressed or encoded: always read as binary, whatever their start holds. */
const BINARY_SIGNATURES: readonly Buffer[] = [
  Buffer.from("%PDF", "latin1"),
  Buffer.from([0x89, 0x50, 0x4e, 0x47]), // PNG
  Buffer.from("GIF8", "latin1"),
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), // WebM / Matroska
  Buffer.from([0xff, 0xd8, 0xff]), // JPEG
  Buffer.from("RIFF", "latin1"), // WebP
];

/** A file is binary when it starts like one of those formats, or its start has a NUL byte (what git does). */
export function isBinary(bytes: Uint8Array): boolean {
  const start = Buffer.from(bytes.subarray(0, 8));
  if (BINARY_SIGNATURES.some((sig) => start.subarray(0, sig.length).equals(sig))) return true;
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
