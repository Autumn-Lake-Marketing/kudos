"use client";

import { useRef, useState } from "react";
import { MAX_IMAGE_BYTES } from "@/lib/points/prize-form";
import { MAX_UPLOAD_BYTES_PER_REQUEST, sniffImageType } from "@/lib/points/prize-photos";
import { checkImportPath, IMPORT_MANIFEST, IMPORT_TYPES, parseImportManifest, pathInFolder, type ImportItem, type ImportResult } from "@/lib/premium/photo-import";

type Planned = { item: ImportItem; files: File[] };

const STATUS_LABELS: Record<ImportResult["status"], string> = { ready: "Ready", added: "Added", skipped: "Skipped", error: "Error" };

/** A listed gift's own files, checked in the browser first (the server checks them again). */
export async function planItem(item: ImportItem, byPath: Map<string, File>): Promise<Planned | ImportResult> {
  const files: File[] = [];
  for (const path of item.images) {
    const file = byPath.get(path);
    if (!file) return { slug: item.slug, status: "error", message: `${path} isn't in the folder.` };
    const checked = checkImportPath(path, item.slug);
    if (!checked.ok) return { slug: item.slug, status: "error", message: checked.message };
    if (file.size > MAX_IMAGE_BYTES) return { slug: item.slug, status: "error", message: `${path} is over 2 MB.` };
    const type = sniffImageType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
    if (type !== IMPORT_TYPES[checked.ext]) return { slug: item.slug, status: "error", message: `${path} isn't a .${checked.ext} image.` };
    files.push(file);
  }
  if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES_PER_REQUEST) {
    return { slug: item.slug, status: "error", message: "Its photos add up to more than 3.75 MB; make them smaller first." };
  }
  return { item, files };
}

/**
 * Admin > Rewards > Gift shelf > Import photos: pick a folder laid out like the gift photo folder
 * (descriptions.json plus <slug>/01.jpg…), "Check folder" to see what would happen, then Import,
 * which sends one request per gift (its photos and description) and shows each gift's result.
 */
export function GiftPhotoImport({
  check,
  importGift,
}: {
  check: (slugs: string[], replace: boolean) => Promise<ImportResult[]>;
  importGift: (formData: FormData) => Promise<ImportResult>;
}) {
  const [planned, setPlanned] = useState<Planned[]>([]);
  // Problems found in the folder itself (kept as they are, whatever the server says later).
  const [local, setLocal] = useState<ImportResult[]>([]);
  const [results, setResults] = useState<ImportResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  // Only the latest folder read may set the plan (an earlier, slower read is dropped).
  const reading = useRef(0);

  async function readFolder(list: FileList | null) {
    const mine = ++reading.current;
    const stale = () => mine !== reading.current;
    setError(null);
    setResults([]);
    setLocal([]);
    setPlanned([]);
    setChecked(false);
    const files = [...(list ?? [])];
    const byPath = new Map(files.map((f) => [pathInFolder(f.webkitRelativePath || f.name), f]));
    const manifest = byPath.get(IMPORT_MANIFEST);
    if (!manifest) return setError(`That folder has no ${IMPORT_MANIFEST} at its top level.`);
    let json: unknown;
    try {
      json = JSON.parse(await manifest.text());
    } catch {
      if (!stale()) setError(`${IMPORT_MANIFEST} isn't valid JSON.`);
      return;
    }
    if (stale()) return;
    const parsed = parseImportManifest(json);
    if ("error" in parsed) return setError(parsed.error);
    const ok: Planned[] = [];
    const out: ImportResult[] = parsed.problems.map((p) => ({ slug: p.slug, status: "error", message: p.message }));
    for (const item of parsed.items) {
      const plan = await planItem(item, byPath);
      if ("status" in plan) out.push(plan);
      else ok.push(plan);
    }
    if (stale()) return;
    setPlanned(ok);
    setLocal(out);
  }

  async function runCheck() {
    setBusy("Checking…");
    setError(null);
    try {
      const answer = await check(planned.map((p) => p.item.slug), replace);
      const byslug = new Map(answer.map((r) => [r.slug, r]));
      setResults(planned.map((p) => ({ ...(byslug.get(p.item.slug) ?? { slug: p.item.slug, status: "error" as const, message: "No answer." }), photos: p.files.length })));
      setChecked(true);
    } catch {
      setError("Couldn't check the folder. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    setError(null);
    const done: ImportResult[] = [];
    for (const [i, p] of planned.entries()) {
      setBusy(`Importing ${i + 1} of ${planned.length}…`);
      const fd = new FormData();
      fd.set("slug", p.item.slug);
      fd.set("description", p.item.description);
      fd.set("highlights", JSON.stringify(p.item.highlights));
      if (replace) fd.set("replace", "1");
      for (const file of p.files) fd.append("photos", file, file.name);
      let result: ImportResult;
      try {
        result = await importGift(fd);
      } catch {
        // The server may have stored part of it already, and a plain rerun skips a gift with photos.
        result = { slug: p.item.slug, status: "error", message: "Couldn't send this gift. Run the import again with Replace ticked." };
      }
      done.push(result);
      setResults([...done]);
    }
    setBusy(null);
  }

  const rows = [...local, ...results];
  const counts = (["added", "ready", "skipped", "error"] as const).map((s) => [s, rows.filter((r) => r.status === s).length] as const).filter(([, n]) => n > 0);
  return (
    <div className="gift-import">
      <div className="inline-form">
        <label className="field inline">
          <span>Folder</span>
          <input type="file" multiple disabled={busy !== null} {...{ webkitdirectory: "", directory: "" }} onChange={(e) => void readFolder(e.currentTarget.files)} />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={replace}
            // Not while a check or import runs (its answer is for the setting it started with).
            disabled={busy !== null}
            onChange={(e) => {
              setReplace(e.currentTarget.checked);
              // What Check folder said no longer holds: check again before importing.
              setChecked(false);
              setResults([]);
            }}
          />{" "}
          Replace existing photos
        </label>
        <button type="button" className="button secondary small" disabled={planned.length === 0 || busy !== null} onClick={() => void runCheck()}>
          Check folder
        </button>
        <button type="button" className="button primary small" disabled={planned.length === 0 || busy !== null || !checked} onClick={() => void runImport()}>
          Import
        </button>
      </div>
      <p className="muted small" role="status" aria-live="polite">
        {busy ?? (error ? "" : planned.length > 0 ? `${planned.length} gift${planned.length === 1 ? "" : "s"} found. ${checked ? "Import when you're ready." : "Check the folder first."}` : "")}
      </p>
      {error ? <p className="result error">{error}</p> : null}
      {rows.length > 0 ? (
        <>
          <p className="small">{counts.map(([s, n]) => `${STATUS_LABELS[s]}: ${n}`).join(" · ")}</p>
          <div className="table-scroll">
            <table className="import-table">
              <thead>
                <tr>
                  <th scope="col">Gift</th>
                  <th scope="col" className="num">
                    Photos
                  </th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.slug}-${i}`} className={`import-${r.status}`}>
                    <td>
                      <strong>{r.name ?? r.slug}</strong>
                      {r.name ? <span className="muted small block">{r.slug}</span> : null}
                    </td>
                    <td className="num">{r.photos ?? "—"}</td>
                    <td>
                      <span className={r.status === "error" ? "pill warn" : r.status === "added" ? "pill ok" : "pill"}>{STATUS_LABELS[r.status]}</span> {r.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
