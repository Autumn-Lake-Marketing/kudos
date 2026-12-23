import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { Header } from "@/components/Header";
import { giverAwards } from "@/lib/awards/give";
import { awardPointsLine, budgetLine, MAX_AWARD_MESSAGE } from "@/lib/awards/rules";
import { awardRecipients, webEmoji } from "@/lib/awards/web";
import { requireUserPage } from "@/lib/auth/guards";
import { pageNavigation } from "@/lib/nav/header";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { giveAwardAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Give an award" };

/**
 * Give a spot award (delegated givers and admins). Only awards with budget left can be picked; each
 * shows what's left this period. The server checks everything again when it's sent.
 */
export default async function GiveAwardPage() {
  const user = await requireUserPage("/awards/give");
  const store = await getUserStore();
  const [me, people, config, { isAdmin, sidebar }] = await Promise.all([
    user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null),
    store.listPeople(),
    store.getPointsConfig(),
    pageNavigation(user),
  ]);
  const mine = me ? await giverAwards(store, me, new Date(), appTimezone()).catch(() => ({ isAdmin: false, awards: [] })) : { isAdmin: false, awards: [] };
  const open = mine.awards.filter((a) => a.left === null || a.left > 0);
  const recipients = me ? awardRecipients(people, me.id) : [];

  return (
    <>
      <Header email={user.email} isAdmin={isAdmin} sidebar={sidebar} points={config} />
      <main className="page narrow-page">
        <h1>Give an award</h1>
        {mine.awards.length === 0 ? (
          <p className="notice">You can&apos;t give any awards right now. Admins and the givers each award names can give them.</p>
        ) : (
          <>
            <p className="muted">It&apos;s posted in the kudos channel in Slack, and they get a DM. You can also give awards from Kudos&apos;s home tab in Slack.</p>
            <section className="card">
              <h2>Left this period</h2>
              <ul className="award-budgets">
                {mine.awards.map((a) => {
                  const points = awardPointsLine(a.award.points, config.pointsEnabled);
                  return (
                    <li key={a.award.id}>
                      <span aria-hidden="true">{webEmoji(a.award)}</span> <strong>{a.award.name}</strong>
                      <span className="muted small">
                        {" "}
                        · {budgetLine(a.award, a.used, a.window)}
                        {points ? ` · ${points} each` : ""}
                      </span>
                      {a.award.description ? <p className="muted small">{a.award.description}</p> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
            {open.length === 0 ? (
              <p className="notice">Every award you can give has used its budget for this period. It resets at the start of the next one.</p>
            ) : (
              <section className="card">
                <ActionForm action={giveAwardAction} submitLabel="Give award" requestKey={randomUUID()} resetOnSuccess className="settings-form">
                  <label className="field">
                    <span>Award</span>
                    <select name="awardId" required defaultValue={open.length === 1 ? open[0]!.award.id : ""}>
                      {open.length > 1 ? (
                        <option value="" disabled>
                          Pick an award
                        </option>
                      ) : null}
                      {open.map((a) => (
                        <option key={a.award.id} value={a.award.id}>
                          {webEmoji(a.award)} {a.award.name}
                          {a.left !== null ? ` (${a.left} left)` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Who gets it</span>
                    <select name="recipientId" required defaultValue="">
                      <option value="" disabled>
                        Pick a teammate
                      </option>
                      {recipients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.realName ?? p.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Why they&apos;re getting it</span>
                    <textarea name="message" required rows={4} maxLength={MAX_AWARD_MESSAGE} placeholder="What did they do?" />
                  </label>
                </ActionForm>
              </section>
            )}
          </>
        )}
        <p className="small">
          <Link href="/feedback">← Feedback</Link>
        </p>
      </main>
    </>
  );
}
