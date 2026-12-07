import type { Metadata } from "next";
import Link from "next/link";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Card, PageHeader } from "@/components/ui";
import { requirePlatform } from "@/lib/platform";
import { createClientAction } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up a client", robots: { index: false, follow: false } };

const ZONES = ["Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Adelaide", "Australia/Perth", "Australia/Hobart", "Australia/Darwin", "Australia/Canberra", "Pacific/Auckland"];

export default async function NewClientPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  await requirePlatform("owner");
  return (
    <>
      <p className="mb-2"><Link className="underline" href="/platform">← Organisations</Link></p>
      <PageHeader title="Set up a client" intro="Creates the organisation and its first facility. The person you name becomes the client's Organisation owner. You do not become a member of the client's organisation and cannot see its data from the customer area. The organisation waits for payment unless you approve a pilot or complimentary plan." />
      <Flash error={sp.error} />
      <Alert tone="info" className="mb-4">The administrator must <strong>sign up first</strong> at the sign-up page with their own e-mail. They should stop at the &quot;set up your organisation&quot; screen and not complete it. Then enter the same e-mail here.</Alert>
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
