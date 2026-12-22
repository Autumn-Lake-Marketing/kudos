"use client";

import { useLinkStatus } from "next/link";
import { useEffect } from "react";

/** Keep the live region mounted across navigations, outside the link's accessible name. */
function Pending() {
  useEffect(() => {
    const status = document.getElementById("navigation-status");
    if (!status) return;
    status.textContent = "Loading…";
    return () => { status.textContent = ""; };
  }, []);
  return <span className="link-progress" aria-hidden="true" />;
}

export function LinkProgress() {
  const { pending } = useLinkStatus();
  return pending ? <Pending /> : null;
}
