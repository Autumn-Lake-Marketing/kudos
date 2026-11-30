/**
 * Claim evidence files (pure): the type sniffed from the file's first bytes (PNG, JPEG, WebP or
 * PDF; never the name or the type the browser claimed), the size cap and the Storage path. Files
 * go in the private kudos-challenge-evidence bucket (5 MB, those four types) at
 * claims/<person id>/<random uuid>.<ext>, uploaded by the server (service role) only after the
 * person was matched from the sign-in; kudos_submit_challenge_claim() accepts a path only under
 * the claimant's own id. Only the claimant and admins can read a file (Storage RLS), through
 * short-lived signed URLs; Slack messages link to the claim's page, never to the file.
 */
import { MAX_UPLOAD_BYTES_PER_REQUEST } from "@/lib/points/prize-photos";

/** The bucket (private). */
export const EVIDENCE_BUCKET = "kudos-challenge-evidence";

/**
 * The most one evidence file may be on the site. The bucket takes 5 MB, but a server action's
 * whole request is capped at 4 MB (next.config.ts) and Vercel refuses bodies over ~4.5 MB, so the
 * site's limit is the per-request budget the photo uploads use.
 */
export const MAX_EVIDENCE_BYTES = MAX_UPLOAD_BYTES_PER_REQUEST;

export const EVIDENCE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
} as const;

export type EvidenceType = keyof typeof EVIDENCE_TYPES;

export const EVIDENCE_HINT_TEXT = "A PNG, JPG, WebP or PDF, up to 3.75 MB.";
export const EVIDENCE_TOO_BIG_TEXT = "That file is over 3.75 MB. Attach a smaller one, or add a link instead.";
export const EVIDENCE_TYPE_TEXT = "Attach a PNG, JPG, WebP or PDF file.";

/** The evidence type from the first bytes, or null for anything else. */
export function sniffEvidenceType(head: Uint8Array): EvidenceType | null {
  const at = (i: number) => head[i];
  const ascii = (from: number, text: string) => [...text].every((c, i) => at(from + i) === c.charCodeAt(0));
  if (at(0) === 0x89 && ascii(1, "PNG")) return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(0, "%PDF-")) return "application/pdf";
  return null;
}

/** A file's checks: size, then the type from its bytes. */
export async function checkEvidenceFile(file: Blob): Promise<{ ok: true; contentType: EvidenceType } | { ok: false; message: string }> {
  if (file.size === 0) return { ok: false, message: EVIDENCE_TYPE_TEXT };
  if (file.size > MAX_EVIDENCE_BYTES) return { ok: false, message: EVIDENCE_TOO_BIG_TEXT };
  const type = sniffEvidenceType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (!type) return { ok: false, message: EVIDENCE_TYPE_TEXT };
  return { ok: true, contentType: type };
}

/** Where a person's evidence file goes: claims/<person id>/<uuid>.<ext>. */
export function evidencePath(personId: string, fileId: string, type: EvidenceType): string {
  return `claims/${personId}/${fileId}.${EVIDENCE_TYPES[type]}`;
}

/** The same check the database makes: a path under this person's own folder. */
export function isOwnEvidencePath(path: string, personId: string): boolean {
  return new RegExp(`^claims/${personId.replace(/[^0-9a-z-]/gi, "")}/[0-9a-f-]{36}\\.(png|jpg|webp|pdf)$`).test(path) && path.split("/")[1] === personId;
}

/** A file name to show (one line, at most 200 characters), from what the browser sent. */
export function cleanFileName(name: string): string {
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return [...(clean || "evidence")].slice(0, 200).join("");
}
