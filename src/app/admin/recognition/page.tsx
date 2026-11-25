import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

/** Admin → Recognition: the kudos types (cards). */
export default async function RecognitionPage() {
  await requireAdminPage("/admin/recognition");
  redirect("/admin/recognition/kudos-types");
}
