"use client";

import { useState } from "react";
import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES_PER_SAVE } from "@/lib/points/prize-form";
import { MAX_IMAGES_PER_PRIZE, MAX_UPLOAD_BYTES_PER_REQUEST, PHOTO_CAP_TEXT, UPLOAD_TOO_BIG_TEXT } from "@/lib/points/prize-photos";

/** Why these picked files can't go in one save (null = they can). The server checks the same. */
export function pickedFilesProblem(files: readonly { size: number; name: string }[], room: number): string | null {
  if (files.length === 0) return null;
  if (room <= 0) return PHOTO_CAP_TEXT;
  const most = Math.min(room, MAX_IMAGES_PER_SAVE);
  if (files.length > most) return `Pick up to ${most} photo${most === 1 ? "" : "s"} at a time (${MAX_IMAGES_PER_PRIZE} photos max).`;
  const big = files.find((f) => f.size > MAX_IMAGE_BYTES);
  if (big) return `${big.name}: each image must be 2 MB or smaller.`;
  if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES_PER_REQUEST) return UPLOAD_TOO_BIG_TEXT;
  return null;
}

/**
 * The prize form's photo picker: checks the picked files before the form is sent (count, 2 MB
 * each, the per-request byte budget), so a save never goes over the upload limit. Without
 * JavaScript the server refuses the same with the same words.
 */
export function PhotoFileInput({ room }: { room: number }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <input
        type="file"
        name="images"
        multiple
        accept={Object.keys(ALLOWED_IMAGE_TYPES).join(",")}
        aria-describedby="photo-pick-problem"
        onChange={(event) => {
          const input = event.currentTarget;
          const found = pickedFilesProblem([...(input.files ?? [])], room);
          input.setCustomValidity(found ?? "");
          setProblem(found);
        }}
      />
      <span id="photo-pick-problem" className={problem ? "result error small" : "small"} role="status" aria-live="polite">
        {problem ?? ""}
      </span>
    </>
  );
}
