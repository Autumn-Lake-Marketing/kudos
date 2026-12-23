/**
 * Fails (exit 1) when any tracked file has one of the owner's personal addresses or the blocked
 * domains (scripts/personal-emails.ts), so they can't come back once the repo is public. Text files
 * line by line; binary files by their raw bytes and compressed text (pixels and video frames are
 * checked by looking at them). Prints only the file and line, never what it found.
 *
 *   npm run check:personal-emails                 # the working tree's tracked files (git ls-files)
 *   npm run check:personal-emails -- --ref <rev>  # the files of a commit, e.g. to prove it fails on an old one
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { checkFile, formatFinding, type Finding } from "./personal-emails";

function git(args: string[]): Buffer {
  return execFileSync("git", args, { maxBuffer: 512 * 1024 * 1024 });
}

function listFiles(ref: string | null): string[] {
  const out = ref ? git(["ls-tree", "-r", "-z", "--name-only", ref]) : git(["ls-files", "-z"]);
  return out.toString("utf8").split("\0").filter(Boolean);
}

function readBytes(ref: string | null, file: string): Buffer | null {
  if (ref) return git(["cat-file", "blob", `${ref}:${file}`]);
  // A tracked file deleted in the working tree (or a submodule) has nothing to read.
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  return readFileSync(file);
}

function main(argv: string[]): number {
  const refAt = argv.indexOf("--ref");
  const ref = refAt >= 0 ? (argv[refAt + 1] ?? null) : null;
  if (refAt >= 0 && !ref) {
    console.error("--ref needs a commit (e.g. --ref origin/feat/kudos-phase1)");
    return 2;
  }
  const files = listFiles(ref);
  const findings: Finding[] = [];
  for (const file of files) {
    const bytes = readBytes(ref, file);
    if (bytes) findings.push(...checkFile(file, bytes));
  }
  const where = ref ? `commit ${ref}` : "the working tree";
  if (findings.length === 0) {
    console.log(`Personal-email check: OK (${files.length} tracked files in ${where}).`);
    return 0;
  }
  console.error(`Personal-email check FAILED: a personal address or blocked domain is in ${where} (file and line only):`);
  for (const f of findings) console.error(`  ${formatFinding(f)}`);
  console.error("Use an @example.com placeholder instead (owners live in the admin_allowlist table, never in the repo).");
  return 1;
}

process.exit(main(process.argv.slice(2)));
