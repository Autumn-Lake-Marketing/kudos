import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { ChallengeFields } from "@/components/admin/ChallengeFields";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { saveChallengeAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New challenge" };

/** A new challenge (every admin; the points field only for super admins and owners while points are on). */
export default async function NewChallengePage() {
  const admin = await requireAdminPage("/admin/recognition/challenges/new");
  const store = await getUserStore();
  const [groups, config] = await Promise.all([store.listGroups(), store.getPointsConfig()]);
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/recognition/challenges">Challenges</Link> <span aria-hidden="true">/</span> New challenge
      </nav>
      <h1>New challenge</h1>
      <p className="muted">It starts as a draft. Go live from its page when it&apos;s ready.</p>
      <section className="card">
        <ActionForm action={saveChallengeAction} submitLabel="Save draft" className="settings-form">
          <ChallengeFields challenge={null} groups={groups} showPoints={canManageGiving(admin) && config.pointsEnabled} timeZone={appTimezone()} />
        </ActionForm>
      </section>
    </main>
  );
}
