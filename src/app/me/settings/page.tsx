import type { Metadata } from "next";
import { DeliveryForm } from "@/components/address/DeliveryForm";
import { DeliverySummary } from "@/components/address/DeliverySummary";
import { Header } from "@/components/Header";
import { deliveryPrefill, PREFILL_TEXT } from "@/lib/address/mine";
import { requireUserPage } from "@/lib/auth/guards";
import { isCountedPerson } from "@/lib/awards/rules";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { pageNavigation } from "@/lib/nav/header";
import { reviewMyAddressAction, saveMyAddressAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "My settings" };

/** A teammate's own settings: the address their gifts go to. Only they can change it. */
export default async function MySettingsPage() {
  const user = await requireUserPage("/me/settings");
  const store = await getUserStore();
  const teammate = user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null);
  const [config, { isAdmin, sidebar }, mine] = await Promise.all([
    store.getPointsConfig(),
    pageNavigation(user),
    teammate.then(async (p) => {
      if (!p || !isCountedPerson(p)) return null;
      const [address, prefill] = await Promise.all([store.getSavedAddress(p.id), deliveryPrefill(store, p)]);
      return { address, prefill };
    }),
  ]);

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page narrow-page">
        <h1>My settings</h1>
        {!mine ? (
          <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so there&apos;s nothing to set here.</div>
        ) : (
          <>
            <section className="card" aria-labelledby="saved-address-title">
              <h2 id="saved-address-title">Saved address</h2>
              {mine.address ? (
                <>
                  <DeliverySummary address={mine.address.delivery} />
                  <p className="muted small">Saved {formatDate(mine.address.updatedAt, appTimezone())}.</p>
                </>
              ) : (
                <p className="muted">No address saved yet. Add one below, or it&apos;s saved with the first gift you have shipped.</p>
              )}
              <p className="muted small">We fill it in when you redeem something we ship. Only you and Kudos admins can see it, and only you can change it.</p>
            </section>
            <section className="card">
              <DeliveryForm
                action={saveMyAddressAction}
                review={reviewMyAddressAction}
                heading={mine.address ? "Change your address" : "Add your address"}
                initial={mine.prefill.initial}
                prefilled={mine.address ? "Orders you've already placed keep the address they were placed with." : PREFILL_TEXT[mine.prefill.source]}
                confirmLabel="Save this address"
                busyLabel="Saving…"
              />
            </section>
          </>
        )}
      </main>
    </>
  );
}
