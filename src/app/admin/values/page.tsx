import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Message templates" };

/** Values became message templates: old links and bookmarks land on the new page. */
export default function OldValuesPage(): never {
  redirect("/admin/templates");
}
