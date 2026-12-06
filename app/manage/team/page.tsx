import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { setMemberFacilityAction, setMemberRoleAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Team" };

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  org_admin: "Administrator",
  facility_manager: "Manager",
  viewer: "Viewer (read-only)",
  maintenance_technician: "Maintenance technician",
  maintenance_coordinator: "Maintenance coordinator",
  auditor: "Auditor (read-only)",
  shift_coordinator: "Shift coordinator",
};
const ROLE_HELP: Record<string, string> = {
  owner: "Everything, including billing.",
  org_admin: "Everything except billing; every facility.",
  facility_manager: "Runs the facilities they are given.",
  viewer: "Can look, cannot change.",
  maintenance_technician: "Jobs only: take and complete repair and inspection jobs.",
  maintenance_coordinator: "Jobs and inspection plans: create, assign and cancel jobs.",
  auditor: "Can look at records, cannot change anything.",
  shift_coordinator: "Can add, extend and revoke guest staff at the facilities they are given. No other management rights.",
};

type Member = { user_id: string; email: string; role: string; facility_ids: string[]; is_you: boolean };

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, orgId, facilities, can } = await getManagerContext();
  if (!can("manage_members")) redirect("/manage");
  const { data } = await supabase.rpc("list_team", { p_org: orgId });
  const team = (data ?? []) as Member[];
  const isOwner = can("manage_billing"); // only owners hold billing rights; only owners may hand out or take away owner/administrator
  return (
    <>
      <PageHeader title="Team" intro="People with a manager sign-in. Staff who scan equipment are on the Staff page, not here." />
      <Flash ok={sp.ok} error={sp.error} />
      <Alert tone="info" className="mb-4">New people need their own account first. Adding someone by e-mail will come with e-mail invitations; until then, ask support to add the person, then set their role and facilities here.</Alert>
      <div className="space-y-4">
        {team.map((m) => {
          const locked = m.is_you || (!isOwner && (m.role === "owner" || m.role === "org_admin"));
          const allAccess = m.role === "owner" || m.role === "org_admin";
          const roles = Object.keys(ROLE_LABEL).filter((r) => isOwner || (r !== "owner" && r !== "org_admin"));
          return (
            <Card key={m.user_id} as="article">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">{m.email}{m.is_you && <span className="ml-2 text-sm font-normal text-slate-600">(you)</span>}</h2>
                  <p className="text-slate-700">{ROLE_HELP[m.role]}</p>
                </div>
                <Badge tone="info">{ROLE_LABEL[m.role] ?? m.role}</Badge>
              </div>
              {locked ? (
                <p className="mt-3 text-sm text-slate-600">{m.is_you ? "You can't change your own role." : "Only an owner can change an owner or administrator."}</p>
              ) : (
                <form action={setMemberRoleAction} className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                  <input type="hidden" name="userId" value={m.user_id} />
                  <div><label htmlFor={`role-${m.user_id}`} className="label">Role</label>
                    <select id={`role-${m.user_id}`} name="role" defaultValue={m.role} className="field">{roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
                  <SubmitButton pendingText="Saving…">Save role</SubmitButton>
                </form>
              )}
              {allAccess ? (
                <p className="mt-3 text-sm text-slate-600">Has access to every facility.</p>
              ) : (
                <fieldset className="mt-3">
                  <legend className="label">Facilities</legend>
                  <ul className="space-y-2">
                    {facilities.map((f) => {
                      const has = m.facility_ids.includes(f.id);
                      return (
                        <li key={f.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span>{f.name} {has ? <Badge tone="success">Has access</Badge> : <span className="text-sm text-slate-600">No access</span>}</span>
                          <form action={setMemberFacilityAction}>
                            <input type="hidden" name="userId" value={m.user_id} /><input type="hidden" name="facilityId" value={f.id} /><input type="hidden" name="granted" value={has ? "no" : "yes"} />
                            <SubmitButton className="btn btn-secondary min-h-10" pendingText="Saving…">{has ? "Remove access" : "Give access"}</SubmitButton>
                          </form>
                        </li>
                      );
                    })}
                  </ul>
                </fieldset>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}
