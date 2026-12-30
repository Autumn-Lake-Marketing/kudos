import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { PrizeFields, WizardSteps } from "@/components/admin/PrizeFields";
import { TYPE_ICONS } from "@/components/shop/PrizeImage";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { providerEnv } from "@/lib/fulfillment/registry";
import { loadCatalog } from "@/lib/fulfillment/tremendous/catalog";
import { PRIZE_TYPES, TYPE_DESCRIPTIONS, TYPE_LABELS } from "@/lib/points/catalogue";
import { isPrizeType } from "@/lib/points/prize-form";
import { refreshTremendousCatalogAction, savePrizeAction } from "../../points-actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Add a prize" };

export default async function NewPrizePage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  await requireAdminPage("/admin/prizes/new");
  const type = (await searchParams).type ?? "";

  if (!isPrizeType(type)) {
    return (
      <main>
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/admin/prizes">Prizes</Link> / Add prize
        </nav>
        <h1>Add a prize</h1>
        <WizardSteps current={0} />
        <p className="muted">What kind of prize is it?</p>
        <ul className="type-picker">
          {PRIZE_TYPES.map((t) => (
            <li key={t}>
              <Link href={`/admin/prizes/new?type=${t}`} className="type-card">
                <span className="type-icon" aria-hidden="true">
                  {TYPE_ICONS[t]}
                </span>
                <strong>{TYPE_LABELS[t]}</strong>
                <span className="muted small">{TYPE_DESCRIPTIONS[t]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    );
  }

  const [settings, catalog] = await Promise.all([
    (await getUserStore()).getSettings(),
    // Gift cards start from the gift card list (nothing is fetched when it's off).
    type === "gift_card" ? loadCatalog(providerEnv()) : Promise.resolve(null),
  ]);
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/prizes">Prizes</Link> / <Link href="/admin/prizes/new">Add prize</Link> / {TYPE_LABELS[type]}
      </nav>
      <h1>
        Add a prize: {TYPE_ICONS[type]} {TYPE_LABELS[type]}
      </h1>
      <WizardSteps current={1} />
      <p className="muted small">
        Step 1 done: <strong>{TYPE_LABELS[type]}</strong>. <Link href="/admin/prizes/new">Pick another type</Link>
      </p>
      <section className="card">
        <ActionForm action={savePrizeAction} submitLabel="Save prize" className="prize-form" id="prize-form">
          <PrizeFields type={type} dollarsPerPoint={settings.dollarsPerPoint} catalog={catalog} refreshCatalog={refreshTremendousCatalogAction} />
        </ActionForm>
      </section>
    </main>
  );
}
