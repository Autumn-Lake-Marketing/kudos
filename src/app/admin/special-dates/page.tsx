import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { MONTH_NAMES } from "@/lib/celebrations/prefs";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { everySpecialDate, MAX_SPECIAL_DATE_NAME, MAX_SPECIAL_DATE_NOTE, nextCustom } from "@/lib/dates/special";
import type { SpecialDate } from "@/lib/domain/types";
import { formatCalendarDate, zonedDate } from "@/lib/time/zoned";
import { deleteSpecialDateAction, saveSpecialDateAction, setBuiltinHiddenAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Special dates" };

const inDaysText = (n: number) => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`);

/** The add / edit form's fields (a custom date). */
function DateFields({ date }: { date?: SpecialDate }) {
  return (
    <>
      <label className="field">
        <span>Name</span>
        <input name="name" required maxLength={MAX_SPECIAL_DATE_NAME} defaultValue={date?.name ?? ""} placeholder="Company anniversary" />
      </label>
      <div className="special-date-when">
        <label className="field">
          <span>Month</span>
          <select name="month" defaultValue={String(date?.month ?? 1)}>
            {MONTH_NAMES.map((m, i) => (
              <option key={m} value={String(i + 1)}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Day</span>
          <input name="day" type="number" min={1} max={31} required defaultValue={date?.day ?? ""} />
        </label>
        <label className="field">
          <span>Year (if it doesn&apos;t repeat)</span>
          <input name="year" type="number" min={2000} max={2100} defaultValue={date?.year ?? ""} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" name="recurringYearly" defaultChecked={date ? date.recurringYearly : true} /> Repeats every year
      </label>
      <label className="field">
        <span>Note (optional)</span>
        <input name="note" maxLength={MAX_SPECIAL_DATE_NOTE} defaultValue={date?.note ?? ""} />
      </label>
    </>
  );
}

/**
 * Admin > Recognition > Special dates (admins and super admins): the holidays and company dates the
 * Kudos Coach bot plans around. Built-in dates are worked out for each year (US holidays and the
 * Jewish holidays, labelled "Built-in"); admins hide the ones the team doesn't mark and add their
 * own. Sorted by when each comes round next, in KUDOS_TIMEZONE.
 */
export default async function SpecialDatesPage() {
  await requireAdminPage("/admin/special-dates");
  const store = await getUserStore();
  const saved = await store.listSpecialDates();
  const timeZone = appTimezone();
  const today = zonedDate(new Date(), timeZone);
  const hidden = new Set(saved.filter((s) => s.builtinKey && s.hidden).map((s) => s.builtinKey!));
  const upcoming = everySpecialDate({ today, saved });
  const customById = new Map(saved.filter((s) => !s.builtinKey).map((s) => [s.id, s]));
  const past = saved.filter((s) => !s.builtinKey && !nextCustom(s, today));

  return (
    <main>
      <h1>Special dates</h1>
      <p className="muted">
        Holidays and company dates the Kudos Coach bot can plan posts and incentives around. Built-in dates are worked out for each year; hide the
        ones your team doesn&apos;t mark. Jewish holidays start at sundown the evening before the date shown. Dates are in {timeZone}.
      </p>

      <section className="card" aria-labelledby="add-date-title">
        <h2 id="add-date-title">Add a date</h2>
        <ActionForm action={saveSpecialDateAction} submitLabel="Add date" resetOnSuccess>
          <DateFields />
        </ActionForm>
        <p className="muted small">A yearly February 29 is marked on February 28 in other years.</p>
      </section>

      <section className="card" aria-labelledby="upcoming-dates-title">
        <h2 id="upcoming-dates-title">Coming up</h2>
        <ul className="special-dates">
          {upcoming.map((d) => {
            const isHidden = d.builtinKey ? hidden.has(d.builtinKey) : false;
            const custom = d.customId ? customById.get(d.customId) : undefined;
            return (
              <li key={d.ref} className={isHidden ? "special-date hidden-date" : "special-date"}>
                <div>
                  <strong>{d.name}</strong> {d.builtin ? <span className="pill">Built-in</span> : <span className="pill ok">Custom</span>}
                  {isHidden ? <span className="pill warn">Hidden</span> : null}
                  {d.builtin ? null : d.recurringYearly ? <span className="muted small"> · every year</span> : <span className="muted small"> · once</span>}
                  <p className="muted small">
                    {formatCalendarDate(d.date, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} · {inDaysText(d.inDays)}
                    {d.note ? ` · ${d.note}` : ""}
                  </p>
                </div>
                {d.builtinKey ? (
                  <ActionForm action={setBuiltinHiddenAction} submitLabel={isHidden ? "Show" : "Hide"} variant="secondary" className="inline-form">
                    <input type="hidden" name="key" value={d.builtinKey} />
                    {isHidden ? null : <input type="hidden" name="hidden" value="on" />}
                  </ActionForm>
                ) : custom ? (
                  <details>
                    <summary className="small">Edit</summary>
                    <ActionForm action={saveSpecialDateAction} submitLabel="Save date">
                      <input type="hidden" name="id" value={custom.id} />
                      <DateFields date={custom} />
                    </ActionForm>
                    <ActionForm action={deleteSpecialDateAction} submitLabel="Delete date" variant="secondary" confirmText={`Delete “${custom.name}”?`}>
                      <input type="hidden" name="id" value={custom.id} />
                    </ActionForm>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {past.length > 0 ? (
        <section className="card" aria-labelledby="past-dates-title">
          <h2 id="past-dates-title">Past one-off dates</h2>
          <ul className="special-dates">
            {past.map((s) => (
              <li key={s.id} className="special-date">
                <div>
                  <strong>{s.name}</strong>
                  <p className="muted small">{s.year && s.month && s.day ? formatCalendarDate({ year: s.year, month: s.month, day: s.day }, { month: "short", day: "numeric", year: "numeric" }) : ""}</p>
                </div>
                <ActionForm action={deleteSpecialDateAction} submitLabel="Delete" variant="secondary" className="inline-form" confirmText={`Delete “${s.name}”?`}>
                  <input type="hidden" name="id" value={s.id} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
