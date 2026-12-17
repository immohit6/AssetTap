"use client";
import { useState } from "react";
import { finishInspectionAction, startInspectionAction } from "@/app/a/[token]/inspect/actions";
import { Icon, StaffError, StaffNotice, staffPrimary } from "@/components/StaffPresentation";
import { visibleFields, type Definition, type Field } from "@/lib/forms";
import { preparePhoto } from "@/lib/photo-client";

interface Plan { plan_id: string; title: string; due_at: string; overdue: boolean }
export type Answers = Record<string, string | boolean | number | string[]>;

export function InspectionFlow({ token, assetName, plans }: { token: string; assetName: string; plans: Plan[] }) {
  const [plan, setPlan] = useState<Plan | null>(plans.length === 1 ? plans[0]! : null);
  const [ref, setRef] = useState(""); const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<{ token: string; def: Definition; who: string; title: string; photoRequired: boolean } | null>(null);
  const [photos, setPhotos] = useState(0); const [photoBusy, setPhotoBusy] = useState(false);
  const [answers, setAnswers] = useState<Answers>({});
  const [note, setNote] = useState("");
  const [done, setDone] = useState<"pass" | "fail" | null>(null);

  async function start(e: React.FormEvent) {
    e.preventDefault(); if (!plan || busy) return;
    setBusy(true); setError(null);
    setPin("");
    try {
      const r = await startInspectionAction({ token, employeeRef: ref, pin, planId: plan.plan_id });
      if (!r.ok || !r.run_token) { setError(r.message ?? "Something went wrong. Please try again."); return; }
      setRun({ token: r.run_token, def: r.definition as Definition, who: r.staff_name ?? "", title: r.plan_title ?? plan.title, photoRequired: r.evidence_required === true });
      setRef("");
    } catch {
      setError("We couldn't start the inspection. Check your connection, enter your PIN and try again.");
    } finally {
      setBusy(false);
    }
  }
  const shown = run ? visibleFields(run.def, answers) : [];
  const failed = shown.some((f) => f.type === "pass_fail" && answers[f.key] === "fail");
  async function finish(e: React.FormEvent) {
    e.preventDefault(); if (!run || busy) return;
    setBusy(true); setError(null);
    const payload: Record<string, unknown> = {};
    for (const f of shown) { const v = answers[f.key]; if (v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0)) payload[f.key] = v; }
    const outcome = failed ? "fail" : "pass";
    try {
      const r = await finishInspectionAction({ runToken: run.token, answers: payload, outcome, note: note.trim() || undefined });
      if (!r.ok) { setError(r.message ?? "Something went wrong. Please try again."); return; }
      setDone(r.outcome ?? outcome);
    } catch {
      setError("We couldn't confirm the inspection. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  async function addPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file || !run || photoBusy) return;
    setPhotoBusy(true); setError(null);
    try {
      const prepared = await preparePhoto(file);
      if (!prepared) { setError("That photo could not be used. Please take it again."); return; }
      const body = new FormData();
      body.set("runToken", run.token); body.set("dhash", prepared.dhash); body.set("photo", prepared.blob, "photo.jpg");
      const res = await fetch("/api/inspection-photo", { method: "POST", body });
      const r = (await res.json()) as { ok: boolean; message?: string };
      if (r.ok) setPhotos((n) => n + 1); else setError(r.message ?? "Something went wrong. Please try again.");
    } catch { setError("The photo could not be added. Check your connection and try again."); }
    finally { setPhotoBusy(false); }
  }
  const set = (k: string, v: string | boolean | number | string[]) => setAnswers((a) => ({ ...a, [k]: v }));

  if (done) {
    return (
      <div role="status" className="mt-6 overflow-hidden rounded-[28px] bg-white text-center shadow-[0_24px_56px_-32px_rgba(18,43,69,.55)] ring-1 ring-brand-line">
        <div className={`px-5 py-9 ${done === "pass" ? "bg-brand-100 text-brand-900" : "bg-amber-50 text-amber-950"}`}>
          <span aria-hidden="true" className={`staff-pop mx-auto grid size-20 place-items-center rounded-full text-white ${done === "pass" ? "bg-brand-700" : "bg-amber-700"}`}><Icon name={done === "pass" ? "check" : "alert"} className="size-10" /></span>
          <p className="mt-5 text-4xl font-extrabold tracking-tight">{done === "pass" ? "Inspection passed" : "Inspection failed"}</p>
        </div>
        <p className="px-5 py-6 text-lg text-slate-800">{done === "pass" ? "Thank you. It is recorded." : "It is recorded, and the item is marked faulty so a manager can look at it."}</p>
      </div>
    );
  }
  if (!run) {
    return (
      <form onSubmit={start} className="mt-6 grid gap-4">
        {plans.length === 0 && <p className="text-slate-700">There is no inspection set up for {assetName} that staff can do here.</p>}
        {plans.length > 1 && (
          <fieldset><legend className="label">Which inspection?</legend>
            {plans.map((p) => <label key={p.plan_id} className="mb-2 flex min-h-14 items-center gap-3 rounded-2xl border-2 border-brand-line bg-white px-4 text-lg font-semibold has-checked:border-brand-700 has-checked:bg-brand-100"><input type="radio" className="size-6 accent-brand-700" name="plan" checked={plan?.plan_id === p.plan_id} onChange={() => setPlan(p)} /> {p.title}{p.overdue ? " (due now)" : ""}</label>)}
          </fieldset>
        )}
        {plans.length === 1 && <p className="text-xl font-bold text-brand-900">{plans[0]!.title}{plans[0]!.overdue ? " (due now)" : ""}</p>}
        {plans.length > 0 && (
          <>
            <div><label className="label" htmlFor="ins-ref">Employee ID</label><input id="ins-ref" className="field" autoComplete="off" value={ref} onChange={(e) => setRef(e.target.value)} required maxLength={60} /></div>
            <div><label className="label" htmlFor="ins-pin">PIN</label><input id="ins-pin" className="field" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} required pattern="[0-9]{6}" maxLength={6} /></div>
            <StaffError message={error} />
            <button className={staffPrimary} disabled={busy || !plan || !ref || pin.length !== 6}>{busy ? "Starting…" : "Start the inspection"}</button>
          </>
        )}
      </form>
    );
  }
  return (
    <form onSubmit={finish} className="mt-6 grid gap-4">
      <p className="text-xl font-bold text-brand-900">{run.title} <span className="font-semibold text-slate-700">· {run.who}</span></p>
      {shown.map((f) => <FieldInput key={f.key} f={f} value={answers[f.key]} onChange={(v) => set(f.key, v)} />)}
      <div>
        <label className="label" htmlFor="ins-photo">Photos of the equipment{run.photoRequired ? " (at least one needed)" : " (optional)"}</label>
        <p className="text-sm text-slate-700">Photograph the equipment only. Do not include residents, faces or name labels.</p>
        <input id="ins-photo" className="field mt-1" type="file" accept="image/*" capture="environment" onChange={addPhoto} disabled={photoBusy || photos >= 5} />
        <p className="mt-1 text-sm text-slate-700" role="status">{photoBusy ? "Adding the photo…" : photos === 0 ? "No photos added yet." : `${photos} ${photos === 1 ? "photo" : "photos"} added.`}</p>
      </div>
      <div><label className="label" htmlFor="ins-note">Note (optional)</label><input id="ins-note" className="field" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {failed && <StaffNotice tone="warn">An item is marked as failed, so this inspection will be recorded as failed.</StaffNotice>}
      <StaffError message={error} />
      <button className={staffPrimary} disabled={busy || photoBusy || (run.photoRequired && photos === 0)}>{busy ? "Saving…" : "Finish the inspection"}</button>
    </form>
  );
}

export function FieldInput({ f, value, onChange }: { f: Field; value: Answers[string] | undefined; onChange: (v: string | boolean | number | string[]) => void }) {
  const id = `ins-${f.key}`;
  const label = <label className="label" htmlFor={id}>{f.label}{f.required ? " *" : ""}</label>;
  const help = f.help ? <p className="text-sm text-slate-600">{f.help}</p> : null;
  switch (f.type) {
    case "yes_no":
    case "pass_fail": {
      const opts = f.type === "yes_no" ? [["Yes", true], ["No", false]] as const : [["Pass", "pass"], ["Fail", "fail"]] as const;
      return <fieldset><legend className="label">{f.label}{f.required ? " *" : ""}</legend>{help}<div className="mt-1 flex gap-3">{opts.map(([t, v]) => <label key={t} className="flex min-h-16 flex-1 cursor-pointer items-center justify-center gap-3 rounded-2xl border-2 border-brand-line bg-white px-5 py-3 text-xl font-bold has-checked:border-brand-700 has-checked:bg-brand-100 has-checked:text-brand-900 has-focus-visible:outline-4 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-700"><input type="radio" name={id} className="size-6 accent-brand-700" checked={value === v} onChange={() => onChange(v)} /> {t}</label>)}</div></fieldset>;
    }
    case "single_choice":
      return <div>{label}{help}<select id={id} className="field" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>;
    case "multi_choice": {
      const cur = Array.isArray(value) ? value : [];
      return <fieldset><legend className="label">{f.label}{f.required ? " *" : ""}</legend>{help}{f.options?.map((o) => <label key={o.value} className="flex min-h-14 items-center gap-3 text-lg"><input type="checkbox" className="size-6 accent-brand-700" checked={cur.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value))} /> {o.label}</label>)}</fieldset>;
    }
    case "date": return <div>{label}{help}<input id={id} className="field" type="date" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} /></div>;
    case "number":
    case "rating": return <div>{label}{help}<input id={id} className="field" inputMode="decimal" value={value === undefined ? "" : String(value)} onChange={(e) => { const t = e.target.value; onChange(t.trim() !== "" && Number.isFinite(Number(t)) ? Number(t) : t); }} /></div>;
    case "long_text": return <div>{label}{help}<textarea id={id} className="field" rows={3} maxLength={2000} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} /></div>;
    default: return <div>{label}{help}<input id={id} className="field" maxLength={200} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} /></div>;
  }
}
