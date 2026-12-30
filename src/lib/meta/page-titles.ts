import "server-only";
import type { Metadata } from "next";
import { isAdminUser } from "@/lib/auth/guards";
import { getSessionUser } from "@/lib/auth/session";
import { getUserStore } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import { titleFrom } from "./titles";

type ReadName = (store: KudosStore) => Promise<string | null | undefined>;

/**
 * An admin detail page's tab: the item's name, read only for an admin (the same check as
 * requireAdminPage(), without redirecting; metadata can run before the layout's redirect), else
 * `fallback`. A signed-out visitor or a member never gets more than the generic label.
 */
export function adminTitleFrom(fallback: string, read: ReadName): Promise<Metadata> {
  return titleFrom(fallback, async () => ((await isAdminUser(await getSessionUser())) ? read(await getUserStore()) : null));
}

/** A member page's tab: the item's name only for a signed-in teammate (as requireUserPage()), else `fallback`. */
export function memberTitleFrom(fallback: string, read: ReadName): Promise<Metadata> {
  return titleFrom(fallback, async () => {
    const user = await getSessionUser();
    return user && user.signInMethod !== "other" ? read(await getUserStore()) : null;
  });
}
