"use client";

import type { MouseEvent, ReactNode } from "react";

/** The prize link owns navigation and keyboard focus. Forward only unhandled clicks so a
 * table row never covers its neighbours or prevents copying a name, date or answer. */
export function RequestRow({ children }: { children: ReactNode }) {
  function open(event: MouseEvent<HTMLTableRowElement>) {
    if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest("a, button, input, select, textarea, label, form, .manual-note") || window.getSelection()?.isCollapsed === false) return;
    const link = event.currentTarget.querySelector<HTMLAnchorElement>("a.row-link");
    if (!link) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey) window.open(link.href, "_blank", "noopener");
    else link.click();
  }
  return <tr role="row" onClick={open}>{children}</tr>;
}
