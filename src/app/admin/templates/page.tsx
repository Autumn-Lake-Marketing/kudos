import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import type { MessageTemplate } from "@/lib/domain/types";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { MAX_TEMPLATE_EMOJI_LENGTH, MAX_TEMPLATE_LABEL_LENGTH, MAX_TEMPLATE_TEXT_LENGTH, TEMPLATES_HELP } from "@/lib/kudos/templates";
import { templateButtonText } from "@/lib/slack/views";
import { deleteTemplateAction, saveTemplateAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Message templates" };

function TemplateFields({ template }: { template?: MessageTemplate }) {
  const key = template?.id ?? "new";
  return (
    <div className="template-fields">
      {template ? <input type="hidden" name="id" value={template.id} /> : null}
      <label className="field emoji">
        <span>Emoji</span>
        <input name="emoji" defaultValue={template?.emoji ?? ""} maxLength={MAX_TEMPLATE_EMOJI_LENGTH} placeholder="✨" />
      </label>
      <label className="field grow">
        <span>Label</span>
        <input
          name="name"
          defaultValue={template?.name ?? ""}
          required
          maxLength={MAX_TEMPLATE_LABEL_LENGTH}
          placeholder="e.g. Great teamwork"
          aria-describedby={`label-hint-${key}`}
        />
        <span id={`label-hint-${key}`} className="muted small">
          The button text, up to {MAX_TEMPLATE_LABEL_LENGTH} characters.
        </span>
      </label>
      <label className="field order">
        <span>Order</span>
        <input name="sortOrder" type="number" defaultValue={template?.sortOrder ?? 10} min={0} max={999} step={1} />
      </label>
      <label className="field full">
        <span>Message</span>
        <textarea
          name="templateText"
          defaultValue={template?.templateText ?? ""}
          required
          rows={3}
          maxLength={MAX_TEMPLATE_TEXT_LENGTH}
          placeholder="Thanks for ___! It made a real difference."
        />
      </label>
      <label className="check">
        <input type="checkbox" name="isActive" defaultChecked={template?.isActive ?? true} /> Show as a button in Slack
      </label>
    </div>
  );
}

export default async function TemplatesPage() {
  await requireAdminPage("/admin/templates");
  const templates = await (await getUserStore()).listTemplates({ includeInactive: true });
  return (
    <main>
      <h1>Message templates</h1>
      <p className="muted">{TEMPLATES_HELP}</p>
      <p className="muted small">
        Lower order numbers come first. Write <code>___</code> where people add their own details. Turned off, a template stops showing as a
        button; kudos already sent don&apos;t change.
      </p>
      <div className="stack">
        {templates.length === 0 ? <p className="muted empty">No templates yet, so the Slack form has no template buttons. Add one below.</p> : null}
        {templates.map((t) => (
          <section key={t.id} className={t.isActive ? "card" : "card inactive"} aria-label={`Template: ${t.name}`}>
            <p className="template-preview">
              <span className="template-chip">{templateButtonText(t)}</span>
              {t.isActive ? null : <span className="muted small">Off</span>}
            </p>
            <ActionForm action={saveTemplateAction} submitLabel="Save" variant="secondary">
              <TemplateFields template={t} />
            </ActionForm>
            <details className="template-delete">
              <summary>Delete…</summary>
              <p className="muted small">
                Kudos already sent from this template stay as they are; in Analytics they&apos;ll count as written from scratch. To keep
                its count, turn it off instead.
              </p>
              <ActionForm action={deleteTemplateAction} submitLabel={`Delete “${t.name}”`} variant="secondary">
                <input type="hidden" name="id" value={t.id} />
              </ActionForm>
            </details>
          </section>
        ))}
        <section className="card">
          <h2>Add a template</h2>
          <ActionForm action={saveTemplateAction} submitLabel="Add template" resetOnSuccess>
            <TemplateFields />
          </ActionForm>
        </section>
      </div>
    </main>
  );
}
