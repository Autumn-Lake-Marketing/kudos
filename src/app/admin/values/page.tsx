import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Kudos types" };

/** Values became message templates, then kudos types: old links and bookmarks land on Kudos types. */
export default function OldValuesPage(): never {
  redirect("/admin/recognition/kudos-types");
}
