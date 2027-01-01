import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState } from "@/components/ui";
import { asDefinition, describeField, FIELD_TYPES, KIND_LABEL, KINDS, type Definition, type Field } from "@/lib/forms";
import { addFieldAction, archiveAction, copyAction, createTemplateAction, moveFieldAction, publishAction, removeFieldAction, saveDetailsAction } from "@/app/manage/templates/actions";

export type Where = "manage" | "platform";
const base = (w: Where) => (w === "manage" ? "/manage/templates" : "/platform/templates");

export interface TemplateRow { id: string; name: string; kind: string; category: string; description: string; global?: boolean; archived: boolean; published_version: number | null; has_draft: boolean }
export interface TemplateDetail {
  id: string; name: string; kind: string; category: string; description: string; global: boolean; archived: boolean; can_edit: boolean;
  versions: { version: number; status: "draft" | "published" | "retired"; definition: unknown; published_at: string | null }[];
}

function Hidden({ where, id }: { where: Where; id?: string }) {
  return <><input type="hidden" name="where" value={where} />{id && <input type="hidden" name="id" value={id} />}</>;
}

/** The list of templates, a create form and (for a facility) a "use this starter" copy form. */
export function TemplateList({ where, facilityId, rows, canEdit, available }: { where: Where; facilityId?: string; rows: TemplateRow[]; canEdit: boolean; available: boolean }) {
  const mine = rows.filter((r) => !r.global);
  const starters = rows.filter((r) => r.global);
  return (
    <div className="grid gap-6">
      {where === "manage" && !available && <Alert tone="info">Custom forms are not part of your plan yet. You can look at the starter templates below. To build your own, ask Asset Tap about the pilot.</Alert>}
      <Card title={where === "platform" ? "Starter templates (every facility can see the published ones)" : "Your templates"}>
        {(where === "platform" ? rows : mine).length === 0 ? <EmptyState title="No templates yet">{where === "manage" ? "Create one below, or copy a starter template." : "Create one below."}</EmptyState> : (
          <ul className="divide-y divide-slate-200">
            {(where === "platform" ? rows : mine).map((t) => <Row key={t.id} t={t} where={where} />)}
          </ul>
        )}
      </Card>
      {where === "manage" && starters.length > 0 && (
        <Card title="Starter templates">
          <ul className="divide-y divide-slate-200">
            {starters.map((t) => (
              <li key={t.id} className="py-3">
                <Row t={t} where={where} bare />
                {canEdit && available && facilityId && (
                  <form action={copyAction} className="mt-2 flex flex-wrap items-end gap-2">
                    <Hidden where={where} id={t.id} /><input type="hidden" name="facility" value={facilityId} />
                    <div><label className="label" htmlFor={`copy-${t.id}`}>Copy as</label><input id={`copy-${t.id}`} name="name" required minLength={3} maxLength={80} defaultValue={t.name} className="field w-72" /></div>
                    <SubmitButton pendingText="Copying…">Copy to my facility</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {canEdit && (where === "platform" || available) && (
        <Card title={where === "platform" ? "Create a starter template" : "Create a template"}>
          <form action={createTemplateAction} className="grid max-w-xl gap-3">
            <Hidden where={where} />
            {where === "manage" && facilityId && <input type="hidden" name="facility" value={facilityId} />}
            <div><label className="label" htmlFor="t-name">Name</label><input id="t-name" name="name" required minLength={3} maxLength={80} className="field" /></div>
            <div><label className="label" htmlFor="t-kind">What is it for?</label>
              <select id="t-kind" name="kind" className="field">{KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select></div>
            <div><label className="label" htmlFor="t-cat">Category</label><input id="t-cat" name="category" required minLength={2} maxLength={40} defaultValue="General" className="field" /></div>
            <div><label className="label" htmlFor="t-desc">Description (optional)</label><input id="t-desc" name="description" maxLength={300} className="field" /></div>
            <SubmitButton pendingText="Creating…">Create the template</SubmitButton>
          </form>
        </Card>
      )}
    </div>
  );
}

function Row({ t, where, bare }: { t: TemplateRow; where: Where; bare?: boolean }) {
  const body = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <Link href={`${base(where)}/${t.id}`} className="font-semibold text-brand-700 underline-offset-4 hover:underline">{t.name}</Link>
        <p className="text-sm text-slate-700">{KIND_LABEL[t.kind] ?? t.kind}, {t.category}{t.description ? `. ${t.description}` : ""}</p>
      </div>
      <div className="flex gap-2">
        {t.archived && <Badge tone="neutral">Archived</Badge>}
        {t.published_version ? <Badge tone="success">Version {t.published_version}</Badge> : <Badge tone="warning">Not published</Badge>}
        {t.has_draft && t.published_version ? <Badge tone="info">Draft changes</Badge> : null}
      </div>
    </div>
  );
  return bare ? body : <li className="py-3">{body}</li>;
}

/** One template: details, the fields of its draft (or newest published version), add/remove/move, publish, preview, versions, archive. */
export function TemplateDetailView({ where, t, answers, problem, previewed }: { where: Where; t: TemplateDetail; answers: Record<string, string | string[]>; problem: string | null; previewed: boolean }) {
  const draft = t.versions.find((v) => v.status === "draft");
  const published = t.versions.find((v) => v.status === "published");
  const shown = draft ?? published;
  const def: Definition = asDefinition(shown?.definition);
  const editable = t.can_edit && !t.archived;
  return (
    <div className="grid gap-6">
      <p><Link href={base(where)} className="text-sm underline underline-offset-4">Back to templates</Link></p>
      <Card title={`${t.name}${t.archived ? " (archived)" : ""}`}>
        <p className="text-sm text-slate-700">{KIND_LABEL[t.kind] ?? t.kind}, {t.category}. {t.global ? "Starter template." : ""} {published ? `Published version ${published.version}.` : "Not published yet."} {draft ? `Draft version ${draft.version} has changes not yet published.` : ""}</p>
        {editable && (
          <form action={saveDetailsAction} className="mt-3 grid max-w-xl gap-3">
            <Hidden where={where} id={t.id} />
            <div><label className="label" htmlFor="d-name">Name</label><input id="d-name" name="name" required minLength={3} maxLength={80} defaultValue={t.name} className="field" /></div>
            <div><label className="label" htmlFor="d-cat">Category</label><input id="d-cat" name="category" required minLength={2} maxLength={40} defaultValue={t.category} className="field" /></div>
            <div><label className="label" htmlFor="d-desc">Description</label><input id="d-desc" name="description" maxLength={300} defaultValue={t.description} className="field" /></div>
            <SubmitButton pendingText="Saving…">Save the details</SubmitButton>
          </form>
        )}
      </Card>

      <Card title={draft ? `Fields (draft version ${draft.version})` : `Fields (published version ${published?.version ?? ""})`}>
        {def.fields.length === 0 ? <EmptyState title="No fields">This version has no fields.</EmptyState> : (
          <ol className="divide-y divide-slate-200">
            {def.fields.map((f, i) => (
              <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div><p className="font-medium text-slate-900">{i + 1}. {f.label}</p><p className="text-sm text-slate-700">{describeField(f, def.fields)}</p></div>
                {editable && (
                  <div className="flex gap-2">
                    {(["up", "down"] as const).map((dir) => (
                      <form key={dir} action={moveFieldAction}><Hidden where={where} id={t.id} /><input type="hidden" name="key" value={f.key} /><input type="hidden" name="dir" value={dir} />
                        <button className="rounded border border-slate-300 px-2 py-1 text-sm" aria-label={`Move ${f.label} ${dir}`}>{dir === "up" ? "Up" : "Down"}</button></form>
                    ))}
                    <form action={removeFieldAction}><Hidden where={where} id={t.id} /><input type="hidden" name="key" value={f.key} />
                      <button className="rounded border border-red-300 px-2 py-1 text-sm text-red-800" aria-label={`Remove ${f.label}`}>Remove</button></form>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        {editable && <AddField where={where} id={t.id} fields={def.fields} />}
        {editable && draft && (
          <form action={publishAction} className="mt-6">
            <Hidden where={where} id={t.id} />
            <p className="mb-2 text-sm text-slate-700">Publishing freezes this version. New forms use it; anything already recorded keeps the version it used.</p>
            <SubmitButton pendingText="Publishing…">Publish version {draft.version}</SubmitButton>
          </form>
        )}
      </Card>

      <Card title="Try it">
        <p className="mb-3 text-sm text-slate-700">Fill in some answers to see whether they would be accepted. Nothing is saved.</p>
        <form method="get" className="grid max-w-xl gap-3">
          {def.fields.map((f) => <Try key={f.key} f={f} value={answers[`a_${f.key}`]} />)}
          <div><button className="rounded bg-brand-700 px-4 py-2 font-semibold text-white">Check these answers</button></div>
        </form>
        {previewed && (problem ? <Alert tone="warning" className="mt-3">{problem}</Alert> : <Alert tone="success" className="mt-3">These answers would be accepted.</Alert>)}
      </Card>

      {t.can_edit && (
        <Card title="Versions">
          <ul className="text-sm text-slate-700">
            {t.versions.map((v) => <li key={v.version}>Version {v.version}: {v.status}{v.published_at ? `, published ${new Date(v.published_at).toISOString().slice(0, 10)}` : ""}</li>)}
          </ul>
          <form action={archiveAction} className="mt-4">
            <Hidden where={where} id={t.id} /><input type="hidden" name="archived" value={t.archived ? "false" : "true"} />
            <SubmitButton pendingText="Saving…">{t.archived ? "Restore the template" : "Archive the template"}</SubmitButton>
          </form>
        </Card>
      )}
    </div>
  );
}

function AddField({ where, id, fields }: { where: Where; id: string; fields: Field[] }) {
  const ruleable = fields.filter((f) => ["yes_no", "pass_fail", "single_choice", "multi_choice"].includes(f.type));
  return (
    <form action={addFieldAction} className="mt-6 grid max-w-xl gap-3 border-t border-slate-200 pt-4">
      <Hidden where={where} id={id} />
      <h3 className="font-semibold text-slate-900">Add a field</h3>
      <div><label className="label" htmlFor="f-label">Label (what people see)</label><input id="f-label" name="label" required maxLength={120} className="field" /></div>
      <div><label className="label" htmlFor="f-type">Type</label>
        <select id="f-type" name="type" className="field">{FIELD_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="required" /> Required</label>
      <div><label className="label" htmlFor="f-help">Help text (optional)</label><input id="f-help" name="help" maxLength={200} className="field" /></div>
      <div><label className="label" htmlFor="f-options">Choices (for Pick one or Pick any), separated by commas or new lines</label><textarea id="f-options" name="options" rows={2} maxLength={2000} className="field" /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label" htmlFor="f-min">Smallest number (optional)</label><input id="f-min" name="min" inputMode="decimal" className="field" /></div>
        <div><label className="label" htmlFor="f-max">Largest number (optional)</label><input id="f-max" name="max" inputMode="decimal" className="field" /></div>
      </div>
      {ruleable.length > 0 && (
        <fieldset className="grid gap-2 rounded border border-slate-200 p-3">
          <legend className="px-1 text-sm font-medium">Only show this field if… (optional)</legend>
          <div><label className="label" htmlFor="f-sf">An earlier field</label>
            <select id="f-sf" name="showField" className="field"><option value="">Always show</option>{ruleable.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></div>
          <div><label className="label" htmlFor="f-se">is answered</label><input id="f-se" name="showEquals" maxLength={30} placeholder="yes, no, pass, fail, or the choice's name in lower case" className="field" /></div>
        </fieldset>
      )}
      <SubmitButton pendingText="Adding…">Add the field</SubmitButton>
    </form>
  );
}

function Try({ f, value }: { f: Field; value: string | string[] | undefined }) {
  const name = `a_${f.key}`;
  const v = Array.isArray(value) ? value[0] : value;
  const label = <label className="label" htmlFor={`try-${f.key}`}>{f.label}{f.required ? " *" : ""}{f.show_if ? " (shown only in some cases)" : ""}</label>;
  switch (f.type) {
    case "yes_no": return <div>{label}<select id={`try-${f.key}`} name={name} defaultValue={v ?? ""} className="field"><option value="">No answer</option><option value="yes">Yes</option><option value="no">No</option></select></div>;
    case "pass_fail": return <div>{label}<select id={`try-${f.key}`} name={name} defaultValue={v ?? ""} className="field"><option value="">No answer</option><option value="pass">Pass</option><option value="fail">Fail</option></select></div>;
    case "single_choice": return <div>{label}<select id={`try-${f.key}`} name={name} defaultValue={v ?? ""} className="field"><option value="">No answer</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>;
    case "multi_choice": return <fieldset><legend className="label">{f.label}{f.required ? " *" : ""}</legend>{f.options?.map((o) => <label key={o.value} className="mr-4 text-sm"><input type="checkbox" name={name} value={o.value} defaultChecked={Array.isArray(value) ? value.includes(o.value) : value === o.value} /> {o.label}</label>)}</fieldset>;
    case "date": return <div>{label}<input id={`try-${f.key}`} name={name} type="date" defaultValue={v ?? ""} className="field" /></div>;
    case "number": case "rating": return <div>{label}<input id={`try-${f.key}`} name={name} inputMode="decimal" defaultValue={v ?? ""} className="field" /></div>;
    default: return <div>{label}<input id={`try-${f.key}`} name={name} defaultValue={v ?? ""} className="field" /></div>;
  }
}

/** Turn the "try it" query string into answers the database understands. Empty means unanswered. */
export function answersFromQuery(def: Definition, q: Record<string, string | string[] | undefined>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of def.fields) {
    const raw = q[`a_${f.key}`];
    if (raw === undefined || raw === "" || (Array.isArray(raw) && raw.length === 0)) continue;
    const first = Array.isArray(raw) ? raw[0]! : raw;
    if (f.type === "multi_choice") out[f.key] = Array.isArray(raw) ? raw : [raw];
    else if (f.type === "yes_no") out[f.key] = first === "yes" ? true : first === "no" ? false : first;
    else if (f.type === "number" || f.type === "rating") out[f.key] = first.trim() !== "" && Number.isFinite(Number(first)) ? Number(first) : first;
    else out[f.key] = first;
  }
  return out;
}
