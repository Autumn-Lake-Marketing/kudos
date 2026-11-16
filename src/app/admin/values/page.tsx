import { ActionForm } from "@/components/ActionForm";
import type { MessageTemplate } from "@/lib/domain/types";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { valueTag } from "@/lib/kudos/parse";
import { saveValueAction } from "../actions";

export const dynamic = "force-dynamic";

function ValueFields({ value }: { value?: MessageTemplate }) {
  return (
    <div className="value-fields">
      {value ? <input type="hidden" name="id" value={value.id} /> : null}
      <label className="field emoji">
        <span>Emoji</span>
        <input name="emoji" defaultValue={value?.emoji ?? ""} maxLength={16} placeholder="✨" />
      </label>
      <label className="field grow">
        <span>Name</span>
        <input name="name" defaultValue={value?.name ?? ""} required maxLength={80} placeholder="e.g. Curiosity" />
      </label>
      <label className="field order">
        <span>Order</span>
        <input name="sortOrder" type="number" defaultValue={value?.sortOrder ?? 10} min={0} max={999} />
      </label>
      <label className="field full">
        <span>Description</span>
        <input name="description" defaultValue={value?.description ?? ""} maxLength={300} placeholder="What does living this value look like?" />
      </label>
      <label className="check">
        <input type="checkbox" name="isActive" defaultChecked={value?.isActive ?? true} /> Show in Slack
      </label>
    </div>
  );
}

export default async function ValuesPage() {
  await requireAdminPage("/admin/values");
  const values = await (await getUserStore()).listTemplates({ includeInactive: true });
  return (
    <main>
      <h1>Company values</h1>
      <p className="muted">
        People pick a value when they give kudos (it&apos;s optional). In Slack they can also type it as a tag, like{" "}
        <code>/kudos @teammate #teamwork thanks!</code>. Hidden values stay on old kudos but can&apos;t be picked anymore.
      </p>
      <div className="stack">
        {values.map((v) => (
          <section key={v.id} className={v.isActive ? "card" : "card inactive"}>
            <p className="muted small">
              Slack tag: <code>{valueTag(v.name)}</code>
              {v.isActive ? "" : " · hidden"}
            </p>
            <ActionForm action={saveValueAction} submitLabel="Save" variant="secondary">
              <ValueFields value={v} />
            </ActionForm>
          </section>
        ))}
        <section className="card">
          <h2>Add a value</h2>
          <ActionForm action={saveValueAction} submitLabel="Add value">
            <ValueFields />
          </ActionForm>
        </section>
      </div>
    </main>
  );
}
