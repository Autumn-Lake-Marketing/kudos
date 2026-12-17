import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  BLOCKED_ADDRESS_HASHES,
  BLOCKED_DOMAINS,
  blockedLines,
  checkFile,
  formatFinding,
  hasBlocked,
  rulesFor,
  sha256,
} from "../scripts/personal-emails";

// Made-up addresses and domains, built at run time: the real ones are never written in the repo.
const FAKE = ["pat.owner", "inbox.example.net"].join("@");
const FAKE_DOMAIN = ["blocked-co", "example", "org"].join(".");
const RULES = rulesFor([FAKE], [FAKE_DOMAIN]);
const root = path.resolve(import.meta.dirname, "..");

function png(chunks: { type: string; data: Buffer }[]): Buffer {
  const chunk = ({ type, data }: { type: string; data: Buffer }) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
  };
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  return Buffer.concat([signature, ...[{ type: "IHDR", data: ihdr }, ...chunks, { type: "IEND", data: Buffer.alloc(0) }].map(chunk)]);
}

describe("the personal-email check's rules", () => {
  it("knows the one address off the blocked domains only by its SHA-256 (no length), and the two domains only from parts", () => {
    // The other two addresses are on a blocked domain: the domain rule finds them, and no hash of
    // a short address on a known domain (which could be guessed back) is kept for them.
    expect(BLOCKED_ADDRESS_HASHES).toEqual(["84df4f295a6d99af0725d18203a594541e1a1d31313edcb8812d5526488112a4"]);
    expect(BLOCKED_DOMAINS.map(sha256)).toEqual([
      "fecc0814fe5939da89e7692e2f496aae981da0b2a5794962eaa56d769b300e63",
      "b5d0cd97d595d20e51d37dc5af9250a4df492df6453602aac9ec6c0b5f6c735c",
    ]);
    const source = readFileSync(path.join(root, "scripts", "personal-emails.ts"), "utf8").toLowerCase();
    for (const d of BLOCKED_DOMAINS) expect(source.includes(d), "a domain literal in the script").toBe(false);
  });
});

describe("text", () => {
  it("finds the address itself, in any case, and says which lines", () => {
    expect(hasBlocked(`write to ${FAKE} today`, RULES)).toBe(true);
    expect(hasBlocked(FAKE.toUpperCase(), RULES)).toBe(true);
    expect(blockedLines(`one\ntwo <${FAKE}>\nthree\n'${FAKE}'`, RULES)).toEqual([2, 4]);
  });

  it("finds the address among several in a long token, and in a token with a long local part", () => {
    expect(hasBlocked(`${"a".repeat(90)}.${FAKE}`, RULES)).toBe(true);
    expect(hasBlocked(`list:${FAKE},maya.cohen@example.com`, RULES)).toBe(true);
  });

  it("finds a token that contains the address (lookalikes built on it)", () => {
    for (const token of [`x${FAKE}`, `${FAKE}.example.com`, `mailto:${FAKE}?subject=hi`, `a.b+${FAKE}x`]) {
      expect(hasBlocked(token, RULES), token).toBe(true);
    }
  });

  it("finds encoded forms of the @", () => {
    for (const encoded of ["%40", "&#64;", "&#x40;", "\\u0040"]) expect(hasBlocked(FAKE.replace("@", encoded), RULES), encoded).toBe(true);
  });

  it("finds a blocked domain anywhere, in any case, even in another address or a URL", () => {
    expect(hasBlocked(`someone@${FAKE_DOMAIN}`, RULES)).toBe(true);
    expect(hasBlocked(`https://www.${FAKE_DOMAIN.toUpperCase()}/about`, RULES)).toBe(true);
  });

  it("leaves other addresses alone, including near misses", () => {
    const [local, domain] = FAKE.split("@") as [string, string];
    for (const other of ["maya.cohen@example.com", `${local}@example.com`, `${local.slice(1)}@${domain}`, `${local}@${domain.slice(0, -1)}`, `${local}x@${domain}`, "no address here"]) {
      expect(hasBlocked(other, RULES), other).toBe(false);
    }
  });

  it("reports file and line only, never the text it found", () => {
    const findings = checkFile("docs/x.md", Buffer.from(`ok\nmail ${FAKE}\n`), RULES);
    expect(findings).toEqual([{ file: "docs/x.md", line: 2 }]);
    expect(findings.map(formatFinding)).toEqual(["docs/x.md:2"]);
    expect(JSON.stringify(findings)).not.toContain("@");
  });
});

describe("binary files", () => {
  it("raw bytes, and UTF-16 text", () => {
    const raw = Buffer.concat([Buffer.from([0, 1, 2, 255]), Buffer.from(`author=${FAKE}`, "latin1"), Buffer.from([0, 0])]);
    expect(checkFile("a.webm", raw, RULES)).toEqual([{ file: "a.webm", binary: true }]);
    const utf16 = Buffer.concat([Buffer.from([0, 0, 0]), Buffer.from(FAKE, "utf16le")]);
    expect(checkFile("a.bin", utf16, RULES)).toEqual([{ file: "a.bin", binary: true }]);
    expect(formatFinding({ file: "a.webm", binary: true })).toBe("a.webm (binary)");
  });

  it("a PNG's compressed text chunks (zTXt, iTXt) and plain ones (tEXt)", () => {
    const zTXt = Buffer.concat([Buffer.from("Author\0\0", "latin1"), deflateSync(Buffer.from(FAKE))]);
    const iTXt = Buffer.concat([Buffer.from("Comment\0\x01\0en\0\0", "latin1"), deflateSync(Buffer.from(`by ${FAKE}`))]);
    const tEXt = Buffer.from(`Author\0${FAKE}`, "latin1");
    for (const [type, data] of [["zTXt", zTXt], ["iTXt", iTXt], ["tEXt", tEXt]] as const) {
      expect(checkFile("shot.png", png([{ type, data }]), RULES), type).toEqual([{ file: "shot.png", binary: true }]);
    }
    expect(checkFile("clean.png", png([{ type: "zTXt", data: Buffer.concat([Buffer.from("Author\0\0", "latin1"), deflateSync(Buffer.from("maya.cohen@example.com"))]) }]), RULES)).toEqual([]);
  });

  it("a PDF's compressed streams", () => {
    const stream = deflateSync(Buffer.from(`BT (${FAKE}) Tj ET`));
    const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n%\0\xff\n1 0 obj << /Filter /FlateDecode >>\nstream\n", "latin1"), stream, Buffer.from("\nendstream\nendobj\n%%EOF", "latin1")]);
    expect(checkFile("doc.pdf", pdf, RULES)).toEqual([{ file: "doc.pdf", binary: true }]);
  });

  it("a PDF whose first 8,000 bytes are plain text (no NUL) is still read as a PDF", () => {
    const stream = deflateSync(Buffer.from(`BT (${FAKE}) Tj ET`));
    const head = `%PDF-1.7\n${"% a long plain-text header line\n".repeat(400)}1 0 obj << /Filter /FlateDecode >>\nstream\n`;
    expect(head.length).toBeGreaterThan(8000);
    const pdf = Buffer.concat([Buffer.from(head, "latin1"), stream, Buffer.from("\nendstream\nendobj\n%%EOF", "latin1")]);
    expect(pdf.subarray(0, 8000).includes(0)).toBe(false);
    expect(checkFile("doc.pdf", pdf, RULES)).toEqual([{ file: "doc.pdf", binary: true }]);
  });
});

describe("the repo", () => {
  it("has none of the blocked addresses or domains in any tracked file (npm run check:personal-emails)", () => {
    const out = execFileSync("npx", ["tsx", path.join("scripts", "check-no-personal-emails.ts")], { cwd: root, encoding: "utf8" });
    expect(out).toMatch(/Personal-email check: OK/);
  }, 120_000);

  it("CI runs the check in the checks job, before the tests", () => {
    const ci = readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
    const checks = ci.slice(ci.indexOf("  checks:"), ci.indexOf("\n  e2e:"));
    expect(checks).toContain("npm run check:personal-emails");
    expect(checks.indexOf("npm run check:personal-emails")).toBeLessThan(checks.indexOf("npm test"));
  });
});
