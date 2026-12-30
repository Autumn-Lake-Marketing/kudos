import "server-only";
import { cache } from "react";
import { getOwnerReader } from "@/lib/data";
import { isOwner, readOwnerEmails, type OwnerEmails } from "./allowlist";

/**
 * The owners (every email in the `admin_allowlist` table, allowlist.ts), read once per request on
 * the server with the service role (getOwnerReader()): row level security shows the table only to
 * admins, and this check runs before anyone is known to be one. Fail closed: when it can't be read
 * (or is empty) nobody is an owner, and one error is logged without any email.
 */
export const getOwnerEmails = cache(async (): Promise<OwnerEmails> => readOwnerEmails(async () => (await getOwnerReader()).listOwnerEmails()));

/** Whether `email` is an owner's (getOwnerEmails(); case and spaces ignored). */
export async function isOwnerEmail(email: string | null | undefined): Promise<boolean> {
  if (!email?.trim()) return false;
  return isOwner(await getOwnerEmails(), email);
}
