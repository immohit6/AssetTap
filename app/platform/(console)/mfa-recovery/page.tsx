import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { resolveMfaRequestAction } from "../platform-actions";
import { PasswordResetPanel } from "./PasswordResetPanel";

export const metadata: Metadata = { title: "Sign-in recovery", robots: { index: false, follow: false } };

interface Req {
  id: string; email: string; full_name: string; phone_on_file: string; callback_phone: string | null; reason: string; status: string;
  created_at: string; handled_at: string | null; verification: string | null; outcome_note: string | null; is_platform_staff: boolean;
  organisations: { name: string; role: string }[]; factors: number;
}

export default async function MfaRecoveryPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("mfa_recovery");
  const { data, error } = await supabase.rpc("platform_mfa_requests");
  if (error) return <Alert tone="danger">Could not load requests. Please try again.</Alert>;
  const rows = (data ?? []) as Req[];
  const open = rows.filter((r) => r.status === "open");
  const done = rows.filter((r) => r.status !== "open");
  return (
    <>
      <PageHeader title="MFA recovery requests" intro="Customer managers who have lost their authenticator. Never reset because of an email or a request alone: call the person back on the phone number on file (not a number given only in the request), confirm who they are, and record how you checked. Each decision needs a fresh authenticator code and is permanently logged." />
      <Notice ok={sp.ok} error={sp.error} />
      <PasswordResetPanel />
      <h2 className="mb-2 text-lg font-semibold">Open ({open.length})</h2>
      {open.length === 0 ? <EmptyState title="No open requests" /> : open.map((r) => (
        <Card key={r.id} className="mb-4">
          <div className="grid gap-1 text-sm sm:grid-cols-2">
            <p><strong>{r.full_name || r.email}</strong> · <span className="break-all">{r.email}</span></p>
            <p>Requested {platformWhen(r.created_at)}</p>
            <p>Phone on file: {r.phone_on_file || <em>none</em>}</p>
            <p>Call-back number given: {r.callback_phone || <em>none</em>}</p>
            <p className="sm:col-span-2">Organisations: {r.organisations.length ? r.organisations.map((o) => `${o.name} (${o.role.replace(/_/g, " ")})`).join(", ") : "none"}</p>
            <p className="sm:col-span-2">What happened: {r.reason}</p>
          </div>
          {r.is_platform_staff ? (
            <Alert tone="warning" className="mt-3">This is a platform staff account. It can only be recovered through the separate platform recovery procedure (docs/RUNBOOK_MFA_RECOVERY.md). Reject this request here.</Alert>
          ) : null}
          <form action={resolveMfaRequestAction} className="mt-3 grid gap-3">
            <input type="hidden" name="id" value={r.id} />
            <div><label htmlFor={`v-${r.id}`} className="label">How did you verify their identity?</label>
              <input id={`v-${r.id}`} name="verification" maxLength={300} className="field" placeholder="e.g. Called the number on file, confirmed name, organisation and last sign-in" /></div>
            <div><label htmlFor={`n-${r.id}`} className="label">Reason for your decision</label>
              <input id={`n-${r.id}`} name="note" required minLength={5} maxLength={300} className="field" /></div>
            <div className="flex flex-wrap gap-3">
              {!r.is_platform_staff && <SubmitButton name="action" value="reset" pendingText="Resetting…">Reset authenticator</SubmitButton>}
              <SubmitButton name="action" value="reject" pendingText="Rejecting…" className="btn btn-secondary">Reject</SubmitButton>
            </div>
          </form>
        </Card>
      ))}
      {done.length > 0 && (
        <Card title="Decided">
          <ul className="divide-y divide-slate-200 text-sm">
            {done.map((r) => (
              <li key={r.id} className="py-2"><Badge tone={r.status === "completed" ? "success" : "neutral"}>{r.status === "completed" ? "Reset" : "Rejected"}</Badge>{" "}
                {r.full_name || r.email} · {platformWhen(r.handled_at)} · {r.outcome_note}</li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
