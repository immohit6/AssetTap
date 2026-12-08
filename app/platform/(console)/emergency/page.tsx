import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { revokeSessionsAction, setControlAction } from "./actions";

export const metadata: Metadata = { title: "Emergency controls", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const CONTROLS = [
  { key: "maintenance_mode", title: "Maintenance mode", what: "Managers and sign-up see a short notice. Staff can still scan, collect and return." },
  { key: "registrations_paused", title: "Pause new sign-ups", what: "Nobody can create a new organisation. Existing customers are not affected." },
  { key: "optional_features_off", title: "Switch optional features off", what: "Only returns and history stay available. Everything else optional is hidden until you switch this back." },
] as const;

/** Break-glass controls. Owner only. Each action needs a fresh authenticator code and a reason, and is recorded in the audit history. Returns and safety alerts always stay available. */
export default async function EmergencyPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const { data } = await supabase.rpc("platform_health");
  const controls = ((data as { controls?: Record<string, { enabled: boolean; reason: string | null }> } | null)?.controls) ?? {};
  return (
    <>
      <PageHeader title="Emergency controls" intro="For a real problem only. Staff returns, history and safety alerts keep working whatever you switch here. Every action asks for your authenticator code and a reason, and is recorded." />
      <Notice ok={sp.ok} error={sp.error} />
      <ul className="space-y-4">
        {CONTROLS.map((c) => { const on = controls[c.key]?.enabled === true; return (
          <li key={c.key}><Card as="div">
            <h2 className="text-lg font-semibold">{c.title} <Badge tone={on ? "danger" : "success"}>{on ? "ON" : "Off"}</Badge></h2>
            <p className="text-sm text-slate-700">{c.what}</p>
            {on && controls[c.key]?.reason && <p className="mt-1 text-sm text-slate-600">Reason given: {controls[c.key]!.reason}</p>}
            <form action={setControlAction} className="mt-3 grid max-w-xl gap-2">
              <input type="hidden" name="key" value={c.key} /><input type="hidden" name="enabled" value={on ? "false" : "true"} />
              <label className="label" htmlFor={`r-${c.key}`}>Reason</label>
              <input id={`r-${c.key}`} name="reason" required minLength={5} maxLength={300} className="field" />
              <SubmitButton pendingText="Saving…">{on ? "Switch off" : "Switch on"}</SubmitButton>
            </form>
          </Card></li>); })}
        <li><Card as="div">
          <h2 className="text-lg font-semibold">Sign all managers out</h2>
          <p className="text-sm text-slate-700">Ends every manager login now. Use after a suspected stolen login. Platform staff stay signed in.</p>
          <form action={revokeSessionsAction} className="mt-3 grid max-w-xl gap-2">
            <label className="label" htmlFor="r-revoke">Reason</label>
            <input id="r-revoke" name="reason" required minLength={5} maxLength={300} className="field" />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirm" required /> I understand every manager will have to sign in again.</label>
            <SubmitButton pendingText="Working…">Sign everyone out</SubmitButton>
          </form>
        </Card></li>
        <li><Alert tone="info">To suspend one customer, open them from <Link href="/platform" className="underline">Organisations</Link> and use Suspend. To turn off a single feature for everyone, use <Link href="/platform/features" className="underline">Features</Link>. Both are recorded the same way.</Alert></li>
      </ul>
    </>
  );
}
