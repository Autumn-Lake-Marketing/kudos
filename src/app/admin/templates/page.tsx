import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Kudos types" };

/** Message templates became kudos types (each with its own ready-to-send messages): old links land there. */
export default function OldTemplatesPage(): never {
  redirect("/admin/recognition/kudos-types");
}
