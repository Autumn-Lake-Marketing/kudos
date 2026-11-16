import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Values became message templates: old links and bookmarks land on the new page. */
export default function OldValuesPage(): never {
  redirect("/admin/templates");
}
