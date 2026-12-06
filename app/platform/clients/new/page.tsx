import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Card, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { createClientAction } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up a client", robots: { index: false, follow: false } };

const ZONES = ["Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Adelaide", "Australia/Perth", "Australia/Hobart", "Australia/Darwin", "Australia/Canberra", "Pacific/Auckland"];

export default async function NewClientPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: ok } = await supabase.rpc("is_platform_admin");
  if (ok !== true) notFound();
  return (
    <>
      <p className="mb-2"><Link className="underline" href="/platform">← Organisations</Link></p>
      <PageHeader title="Set up a client" intro="Creates the organisation and its first facility. You stay the owner (billing, and the only person who can create administrators). The person you name becomes the administrator and runs everything else, including setting up their own staff and roles." />
      <Flash error={sp.error} />
      <Alert tone="info" className="mb-4">The administrator must <strong>sign up first</strong> at the sign-up page with their own e-mail. They should stop at the &quot;set up your organisation&quot; screen and not complete it. Then enter the same e-mail here. As owner you can see and change this client&apos;s data, and the client&apos;s Team page shows you as owner. Tell the client this in your agreement.</Alert>
      <Card>
        <form action={createClientAction} className="grid max-w-xl gap-4">
          <div><label htmlFor="orgName" className="label">Client (organisation) name</label><input id="orgName" name="orgName" required maxLength={120} className="field" placeholder="Sunny Gardens Aged Care" /></div>
          <div><label htmlFor="facilityName" className="label">First facility</label><input id="facilityName" name="facilityName" required maxLength={120} className="field" placeholder="East Wing" /></div>
          <div><label htmlFor="timezone" className="label">Time zone</label>
            <select id="timezone" name="timezone" defaultValue="Australia/Sydney" className="field">{ZONES.map((z) => <option key={z} value={z}>{z}</option>)}</select></div>
          <div><label htmlFor="adminEmail" className="label">Administrator&apos;s e-mail (they have already signed up)</label><input id="adminEmail" name="adminEmail" type="email" required maxLength={254} autoComplete="off" className="field" /></div>
          <div><SubmitButton pendingText="Setting up…">Set up client</SubmitButton></div>
        </form>
      </Card>
    </>
  );
}
