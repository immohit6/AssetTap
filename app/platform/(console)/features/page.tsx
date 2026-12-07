import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { editFeatureAction, setFeatureDependenciesAction, setFeatureStateAction } from "./actions";

export const metadata: Metadata = { title: "Features", robots: { index: false, follow: false } };

type State = "development" | "internal_testing" | "pilot" | "available" | "deprecated" | "disabled";
interface Feature {
  key: string; name: string; description: string; category: string; state: State; core: boolean;
  requires: string[]; needed_by: string[]; plans: string[]; grants: number;
}
const LABEL: Record<State, string> = { development: "In development", internal_testing: "Internal testing", pilot: "Pilot", available: "Available", deprecated: "Deprecated", disabled: "Disabled" };
const TONE: Record<State, "neutral" | "info" | "warning" | "success" | "danger"> = { development: "neutral", internal_testing: "neutral", pilot: "info", available: "success", deprecated: "warning", disabled: "danger" };
const MEANING: Record<State, string> = {
  development: "Being built. Nobody can have it.",
  internal_testing: "Built and being tested by us. Nobody can have it.",
  pilot: "Works, but only for chosen facilities, custom plans and the pilot plan. Never on a public plan.",
  available: "Works and may be on public plans.",
  deprecated: "Still works for whoever has it. Cannot be added to any plan.",
  disabled: "Switched off for everyone straight away.",
};

/** What each feature is, how ready it is and what it needs. Platform owners only. Every change needs a fresh authenticator code and is logged. */
export default async function FeaturesPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_features_overview");
  if (error || !data) return <Alert tone="danger">Could not load features. Please try again.</Alert>;
  const features = data as Feature[];
  const byCategory = new Map<string, Feature[]>();
  for (const f of features) byCategory.set(f.category, [...(byCategory.get(f.category) ?? []), f]);
  const name = (key: string) => features.find((f) => f.key === key)?.name ?? key;
  return (
    <>
      <PageHeader title="Features" intro="Only an Available feature can be put on a public plan. Core features (returns and equipment history) are always on for everyone and can never be switched off. Disabling a feature is a kill switch: it stops working for every customer at once." />
      <Notice ok={sp.ok} error={sp.error} />
      <div className="mt-4 grid gap-6">
        {[...byCategory.entries()].map(([category, list]) => (
          <Card key={category} title={category}>
            <ul className="divide-y divide-slate-200">
              {list.map((f) => (
                <li key={f.key} className="py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold text-slate-900">{f.name}</h3>
                    <Badge tone={TONE[f.state]}>{LABEL[f.state]}</Badge>
                    {f.core && <Badge tone="info">Core: always on</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-slate-700">{f.description}</p>
                  <p className="mt-1 text-sm text-slate-600">
                    On plans: {f.plans.length ? f.plans.join(", ") : "none"}. Given to {f.grants} {f.grants === 1 ? "facility" : "facilities"} individually.
                    {f.requires.length > 0 && <> Needs: {f.requires.map(name).join(", ")}.</>}
                    {f.needed_by.length > 0 && <> Needed by: {f.needed_by.map(name).join(", ")}.</>}
                  </p>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm font-medium text-slate-900">Change this feature</summary>
                    <div className="mt-3 grid gap-5 sm:grid-cols-2">
                      <form action={setFeatureStateAction} className="grid gap-2">
                        <input type="hidden" name="feature" value={f.key} />
                        <label className="label" htmlFor={`state-${f.key}`}>State</label>
                        <select id={`state-${f.key}`} name="state" className="field" defaultValue={f.state}>
                          {(Object.keys(LABEL) as State[]).map((s) => <option key={s} value={s}>{LABEL[s]}: {MEANING[s]}</option>)}
                        </select>
                        <label className="label" htmlFor={`state-reason-${f.key}`}>Reason</label>
                        <input id={`state-reason-${f.key}`} name="reason" required minLength={5} maxLength={300} className="field" />
                        <SubmitButton pendingText="Saving…">Change state</SubmitButton>
                      </form>
                      <form action={editFeatureAction} className="grid gap-2">
                        <input type="hidden" name="feature" value={f.key} />
                        <label className="label" htmlFor={`name-${f.key}`}>Name</label>
                        <input id={`name-${f.key}`} name="name" required minLength={2} maxLength={60} defaultValue={f.name} className="field" />
                        <label className="label" htmlFor={`desc-${f.key}`}>Description</label>
                        <input id={`desc-${f.key}`} name="description" required minLength={5} maxLength={200} defaultValue={f.description} className="field" />
                        <label className="label" htmlFor={`cat-${f.key}`}>Category</label>
                        <input id={`cat-${f.key}`} name="category" required minLength={2} maxLength={40} defaultValue={f.category} className="field" />
                        <SubmitButton pendingText="Saving…">Save wording</SubmitButton>
                      </form>
                      <form action={setFeatureDependenciesAction} className="grid gap-2 sm:col-span-2">
                        <input type="hidden" name="feature" value={f.key} />
                        <fieldset>
                          <legend className="label">This feature needs</legend>
                          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                            {features.filter((o) => o.key !== f.key).map((o) => (
                              <label key={o.key} className="flex items-center gap-1 text-sm text-slate-800">
                                <input type="checkbox" name="requires" value={o.key} defaultChecked={f.requires.includes(o.key)} /> {o.name}
                              </label>
                            ))}
                          </div>
                        </fieldset>
                        <label className="label" htmlFor={`dep-reason-${f.key}`}>Reason</label>
                        <input id={`dep-reason-${f.key}`} name="reason" required minLength={5} maxLength={300} className="field" />
                        <SubmitButton pendingText="Saving…">Save what it needs</SubmitButton>
                      </form>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}
