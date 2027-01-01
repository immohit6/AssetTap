import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { removePlatformAdminAction, setPlatformAdminAction } from "../platform-actions";

export const metadata: Metadata = { title: "Platform staff", robots: { index: false, follow: false } };

interface Admin { user_id: string; email: string; role: "owner" | "service_admin"; created_at: string; has_factor: boolean }

export default async function AdminsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, user } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_list_admins");
  if (error) return <Alert tone="danger">Could not load platform staff. Please try again.</Alert>;
  const rows = (data ?? []) as Admin[];
  return (
    <>
      <PageHeader title="Platform staff" intro="People who run Asset Tap. Platform owners can do everything here. Service administrators can only view customer contacts and handle MFA recovery requests. Every change needs a fresh authenticator code and is logged. Platform staff must use a separate account from any customer organisation." />
      <Notice ok={sp.ok} error={sp.error} />
      <Card className="mb-4">
        <ul className="divide-y divide-slate-200">
          {rows.map((r) => (
            <li key={r.user_id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <span className="break-all font-medium">{r.email}</span>
              <Badge tone={r.role === "owner" ? "info" : "neutral"}>{r.role === "owner" ? "Platform owner" : "Service administrator"}</Badge>
              {!r.has_factor && <Badge tone="warning">No authenticator yet (cannot use the portal)</Badge>}
              <span className="text-slate-600">Added {platformWhen(r.created_at)}</span>
              {r.user_id !== user.id && (
                <form action={removePlatformAdminAction} className="ml-auto flex flex-wrap items-end gap-2">
                  <input type="hidden" name="user" value={r.user_id} />
                  <label className="sr-only" htmlFor={`r-${r.user_id}`}>Reason for removing {r.email}</label>
                  <input id={`r-${r.user_id}`} name="reason" required minLength={5} maxLength={200} placeholder="Reason" className="field w-48" />
                  <SubmitButton pendingText="Removing…" className="btn btn-secondary">Remove</SubmitButton>
                </form>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Add or change platform staff">
        <form action={setPlatformAdminAction} className="grid max-w-xl gap-4">
          <div><label htmlFor="email" className="label">Their Asset Tap account email</label><input id="email" name="email" type="email" required className="field" />
            <p className="mt-1 text-sm text-slate-600">They must have signed up first, with an account that is not part of any customer organisation.</p></div>
          <div><label htmlFor="role" className="label">Role</label>
            <select id="role" name="role" className="field" defaultValue="service_admin">
              <option value="service_admin">Service administrator (customer contacts and MFA recovery only)</option>
              <option value="owner">Platform owner (everything)</option>
            </select></div>
          <div><label htmlFor="reason" className="label">Reason</label><input id="reason" name="reason" required minLength={5} maxLength={200} className="field" /></div>
          <SubmitButton pendingText="Saving…">Save</SubmitButton>
        </form>
      </Card>
    </>
  );
}
