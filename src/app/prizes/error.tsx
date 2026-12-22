"use client";

import { RewardsError } from "@/components/shop/RewardsError";

/** A store read failed: a clear message with Try again (see RewardsError). */
export default function StoreErrorPage({ reset }: { error: Error; reset: () => void }) {
  return <RewardsError reset={reset} />;
}
