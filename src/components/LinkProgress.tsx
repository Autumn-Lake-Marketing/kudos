"use client";

import { useLinkStatus } from "next/link";

/** Inside a Next link. Pending starts on navigation, even while the server checks the session. */
export function LinkProgress() {
  const { pending } = useLinkStatus();
  return pending ? <span className="link-progress" role="status"><span className="visually-hidden">Loading…</span></span> : null;
}
