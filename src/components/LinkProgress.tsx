"use client";

import { useLinkStatus } from "next/link";
import { useEffect, useState } from "react";

/** Announce slower transitions without flashing on a quick click. Each pending
 * link owns one announcement, so a cancelled navigation can't clear another. */
function Pending() {
  const [visible, show] = useState(false);
  useEffect(() => {
    const delay = window.setTimeout(() => show(true), 150);
    return () => window.clearTimeout(delay);
  }, []);
  useEffect(() => {
    const status = document.getElementById("navigation-status");
    if (!visible || !status) return;
    status.textContent = "Loading…";
    return () => {
      if (!document.querySelector(".link-progress")) status.textContent = "";
    };
  }, [visible]);
  return <span className={visible ? "link-progress" : "link-pending"} aria-hidden="true" />;
}

export function LinkProgress() {
  const { pending } = useLinkStatus();
  return pending ? <Pending /> : null;
}
