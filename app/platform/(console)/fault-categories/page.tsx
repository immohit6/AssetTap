import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { saveFaultCategoryAction } from "./actions";

export const metadata: Metadata = { title: "Fault categories", robots: { index: false, follow: false } };

type Cat = { key: string; label: string; active: boolean; sort_order: number };

/** The short list of problem kinds staff can tap when reporting a fault. Optional for staff; never deleted, only switched off. */
export default async function FaultCategoriesPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_fault_categories");
  if (error) return <Alert tone="danger">Could not load the fault categories. Please try again.</Alert>;
  const cats = (data ?? []) as Cat[];
  const activeCount = cats.filter((c) => c.active).length;
  return (
    <>
      <PageHeader title="Fault categories" intro="The kinds of problem staff can tap when they report a fault. Choosing one is optional for staff. The choice is written at the start of the fault note. At most 12 can be on at a time. Categories are switched off, never deleted, so old notes always make sense. Every change needs a fresh authenticator code and is logged." />
      <Notice ok={sp.ok} error={sp.error} />
      <div className="mt-4 grid gap-6">
        <Card title={`Current list (${activeCount} on)`}>
          <div className="grid gap-4">
            {cats.map((c) => (
              <form key={c.key} action={saveFaultCategoryAction} className="grid max-w-2xl gap-2 border-b border-slate-100 pb-4">
                <input type="hidden" name="key" value={c.key} />
                <p className="text-sm">{c.active ? <Badge tone="success">On</Badge> : <Badge tone="neutral">Off</Badge>}</p>
                <div><label className="label" htmlFor={`l-${c.key}`}>Name</label><input id={`l-${c.key}`} name="label" required minLength={2} maxLength={40} defaultValue={c.label} className="field" /></div>
                <div><label className="label" htmlFor={`s-${c.key}`}>Position (1 to 999, lowest first)</label><input id={`s-${c.key}`} name="sort" type="number" required min={1} max={999} defaultValue={c.sort_order} className="field" /></div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={c.active} /> Show to staff</label>
                <div><label className="label" htmlFor={`r-${c.key}`}>Reason</label><input id={`r-${c.key}`} name="reason" required minLength={5} maxLength={300} className="field" /></div>
                <SubmitButton pendingText="Saving…">Save</SubmitButton>
              </form>
            ))}
          </div>
        </Card>
        <Card title="Add a category">
          <form action={saveFaultCategoryAction} className="grid max-w-2xl gap-3">
            <div><label className="label" htmlFor="new-label">Name</label><input id="new-label" name="label" required minLength={2} maxLength={40} className="field" /></div>
            <div><label className="label" htmlFor="new-sort">Position (1 to 999, lowest first)</label><input id="new-sort" name="sort" type="number" required min={1} max={999} defaultValue={60} className="field" /></div>
            <div><label className="label" htmlFor="new-reason">Reason</label><input id="new-reason" name="reason" required minLength={5} maxLength={300} className="field" /></div>
            <SubmitButton pendingText="Adding…">Add the category</SubmitButton>
          </form>
        </Card>
      </div>
    </>
  );
}
