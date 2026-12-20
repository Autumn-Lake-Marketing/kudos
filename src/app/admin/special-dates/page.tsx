import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { MONTH_NAMES } from "@/lib/celebrations/prefs";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { BUILTIN_DATES, everySpecialDate, HOLIDAY_SET_LABELS, HOLIDAY_SETS, MAX_SPECIAL_DATE_NAME, MAX_SPECIAL_DATE_NOTE, nextCustom, normalizeHolidaySets } from "@/lib/dates/special";
import type { SpecialDate } from "@/lib/domain/types";
import { formatCalendarDate, zonedDate } from "@/lib/time/zoned";
import { deleteSpecialDateAction, saveHolidaySetsAction, saveSpecialDateAction, setBuiltinHiddenAction } from "./actions";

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

/** "Secular / US holidays and Jewish holidays". */
const listText = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * Admin > Recognition > Special dates (admins and super admins): the holidays and company dates the
 * Kudos Coach bot plans around. Built-in dates are worked out for each year (labelled "Built-in")
 * and come in holiday sets admins turn on or off (default Secular / US and Jewish on, Christian /
 * other religious off); a built-in from a set that's off is listed as "Off (set turned off)". Admins
 * also hide single built-ins and add their own dates. Sorted by when each comes round next, in
 * KUDOS_TIMEZONE.
 */
export default async function SpecialDatesPage() {
  await requireAdminPage("/admin/special-dates");
  const store = await getUserStore();
  const [saved, settings] = await Promise.all([store.listSpecialDates(), store.getSettings()]);
  const sets = normalizeHolidaySets(settings.holidaySets);
  const onLabels = sets.map((set) => HOLIDAY_SET_LABELS[set]);
  const offLabels = HOLIDAY_SETS.filter((set) => !sets.includes(set)).map((set) => HOLIDAY_SET_LABELS[set]);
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
        Holidays and company dates the Kudos Coach bot can plan posts and incentives around. Built-in dates are worked out for each year: turn
        whole holiday sets on or off below, or hide single dates your team doesn&apos;t mark. Your own dates always count. Jewish holidays start at
        sundown the evening before the date shown. Dates are in {timeZone}.
      </p>

      <section className="card" aria-labelledby="holiday-sets-title">
        <h2 id="holiday-sets-title">Holiday sets</h2>
        <p className="muted" id="holiday-sets-now">
          {onLabels.length ? `On: ${listText(onLabels)}.` : "Every built-in holiday set is off."}
          {offLabels.length ? ` Off: ${listText(offLabels)}.` : ""}
        </p>
        <ActionForm action={saveHolidaySetsAction} submitLabel="Save holiday sets">
          <fieldset className="holiday-sets">
            <legend className="visually-hidden">Holiday sets that are on</legend>
            {HOLIDAY_SETS.map((set) => (
              <label key={set} className="check">
                <input type="checkbox" name="holidaySets" value={set} defaultChecked={sets.includes(set)} /> {HOLIDAY_SET_LABELS[set]}{" "}
                <span className="muted small">({BUILTIN_DATES.filter((b) => b.set === set).map((b) => b.name.replace(/ \(.*\)$/, "")).join(", ")})</span>
              </label>
            ))}
          </fieldset>
        </ActionForm>
        <p className="muted small">A built-in counts only while its set is on and it isn&apos;t hidden. The bot never sees the others.</p>
      </section>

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
            const isOff = d.holidaySet !== null && !sets.includes(d.holidaySet);
            const custom = d.customId ? customById.get(d.customId) : undefined;
            return (
              <li key={d.ref} className={isHidden ? "special-date hidden-date" : isOff ? "special-date off-date" : "special-date"}>
                <div>
                  <strong>{d.name}</strong> {d.builtin ? <span className="pill">Built-in</span> : <span className="pill ok">Custom</span>}
                  {isHidden ? <span className="pill warn">Hidden</span> : null}
                  {isOff ? <span className="pill">Off (set turned off)</span> : null}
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
