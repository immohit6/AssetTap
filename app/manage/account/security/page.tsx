import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { removeAuthenticatorAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Account security" };

interface Security { has_factor: boolean; reenrol_required: boolean; mfa_mandatory: boolean; snoozed_until: string | null; open_recovery_request: boolean }

const ERR: Record<string, string> = {
  mandatory: "Two-step sign-in can't be turned off for this account.",
  failed: "We couldn't turn it off. Sign out, sign in again with your code, then try once more.",
};

export default async function SecurityPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, user } = await getManagerContext();
  const { data } = await supabase.rpc("my_security");
  const s = (data ?? { has_factor: false }) as Security;
  return (
    <>
      <PageHeader title="Account security" intro={`Signed in as ${user.email ?? "you"}.`} />
      {sp.ok === "removed" && <Alert tone="success" className="mb-4">Two-step sign-in is off. You can turn it back on at any time.</Alert>}
      {sp.error && ERR[sp.error] && <Alert tone="danger" className="mb-4">{ERR[sp.error]}</Alert>}
      <Card title="Two-step sign-in (authenticator app)">
        <p className="mb-3">Status: {s.has_factor ? <Badge tone="success">On</Badge> : <Badge tone="warning">Off</Badge>}</p>
        <p className="mb-4 text-slate-700">With two-step sign-in, logging in needs your password and a 6-digit code from an authenticator app on your phone, so a stolen password alone is not enough. We recommend it for everyone who manages equipment and staff.</p>
        {s.has_factor ? (
          !s.mfa_mandatory && (
            <form action={removeAuthenticatorAction}>
              <SubmitButton className="btn btn-secondary" pendingText="Turning off…">Turn off two-step sign-in</SubmitButton>
            </form>
          )
        ) : (
          <Link href="/mfa?setup=1" className="btn btn-primary">Set up two-step sign-in</Link>
        )}
      </Card>
      <Card title="Lost your phone or authenticator?" className="mt-4">
        <p className="text-slate-700">Unable to access your authenticator? Contact your service administrator to reset your multi-factor authentication. You can ask for a reset from the code screen when you log in. For your security, Asset Tap calls you back to confirm who you are before resetting anything.</p>
        {s.open_recovery_request && <p className="mt-2 font-medium">You have a reset request waiting for review.</p>}
      </Card>
      <Card title="Password" className="mt-4">
        <p className="text-slate-700">To change your password, log out and use <Link className="underline" href="/forgot-password">Forgot password</Link>. We&apos;ll email you a secure link.</p>
      </Card>
    </>
  );
}
