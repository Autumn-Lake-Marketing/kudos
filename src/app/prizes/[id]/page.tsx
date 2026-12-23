import type { Metadata } from "next";
import { permanentRedirect } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Reward" };

/**
 * Old links to a prize's page: a permanent redirect (308) to /rewards/[id], keeping the picked
 * option and photo. Checkout stays at /prizes/[id]/checkout.
 */
export default async function OldPrizePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const keep = new URLSearchParams();
  for (const name of ["option", "image"]) {
    const value = query[name];
    const one = Array.isArray(value) ? value[0] : value;
    if (one) keep.set(name, one);
  }
  const rest = keep.toString();
  permanentRedirect(`/rewards/${encodeURIComponent(id)}${rest ? `?${rest}` : ""}`);
}
