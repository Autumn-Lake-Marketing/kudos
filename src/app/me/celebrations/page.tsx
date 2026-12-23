import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { Header } from "@/components/Header";
import { requireUserPage } from "@/lib/auth/guards";
import { pageNavigation } from "@/lib/nav/header";
import { isCountedPerson } from "@/lib/awards/rules";
import { birthdayLabel, MONTH_NAMES } from "@/lib/celebrations/prefs";
import { getUserStore, ownCelebrations } from "@/lib/data";
import { clearMyBirthdayAction, saveMyBirthdayAction, saveMyCelebrationPrefsAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Celebrations" };

/**
 * A teammate's own celebrations: their birthday (a month and a day, never a year) and whether
 * Kudos posts their birthday and work anniversary in Slack. Nobody else's dates are ever shown.
 */
export default async function MyCelebrationsPage() {
  const user = await requireUserPage("/me/celebrations");
  const store = await getUserStore();
  const teammate = user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null);
  const [config, { isAdmin, sidebar }, mine] = await Promise.all([
    store.getPointsConfig(),
    pageNavigation(user),
    teammate.then(async (p) => {
      if (!p || !isCountedPerson(p)) return null;
      return (await ownCelebrations(p.id)).read().catch((error: unknown) => {
        console.error("read own celebrations failed", error instanceof Error ? error.name : typeof error);
        return null;
      });
    }),
  ]);

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page narrow-page">
        <h1>Celebrations</h1>
        <p className="muted">Kudos posts birthdays and work anniversaries in Slack so the team can cheer you on. It&apos;s up to you.</p>
        {!mine ? (
          <div className="notice">We couldn&apos;t match your sign-in email to a teammate, so there&apos;s nothing to set here.</div>
        ) : (
          <>
            <section className="card">
              <h2>Your birthday</h2>
              <p className="muted small">Just the month and day: Kudos never asks for or keeps the year. Feb 29 birthdays are celebrated on Feb 28 in other years.</p>
              <p>{mine.birthday ? <strong>{birthdayLabel(mine.birthday)}</strong> : <span className="muted">Not set yet.</span>}</p>
              <ActionForm action={saveMyBirthdayAction} submitLabel={mine.birthday ? "Change birthday" : "Save birthday"} className="inline-form">
                <label className="field">
                  <span>Month</span>
                  <select name="month" defaultValue={mine.birthday ? String(mine.birthday.month) : ""} required>
                    <option value="" disabled>
                      Month
                    </option>
                    {MONTH_NAMES.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Day</span>
                  <select name="day" defaultValue={mine.birthday ? String(mine.birthday.day) : ""} required>
                    <option value="" disabled>
                      Day
                    </option>
                    {Array.from({ length: 31 }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
              </ActionForm>
              {mine.birthday ? <ActionForm action={clearMyBirthdayAction} submitLabel="Remove my birthday" variant="secondary" confirmText="Remove your birthday from Kudos?" /> : null}
            </section>

            <section className="card">
              <h2>What Kudos posts</h2>
              <ActionForm action={saveMyCelebrationPrefsAction} submitLabel="Save" className="settings-form">
                <label className="check">
                  <input type="checkbox" name="birthdayPost" defaultChecked={mine.birthdayPost} /> Post my birthday in Slack
                </label>
                <label className="check">
                  <input type="checkbox" name="anniversaryPost" defaultChecked={mine.anniversaryPost} /> Post my work anniversary in Slack
                </label>
              </ActionForm>
              <p className="muted small">
                Turned off, you&apos;re left out of the celebration post and the weekly reminder&apos;s upcoming list.{" "}
                {mine.hasStartDate ? "Your work start date is set by a Kudos admin." : "A Kudos admin adds work start dates."} You can also change
                these from the Kudos home tab in Slack.
              </p>
            </section>
          </>
        )}
      </main>
    </>
  );
}
